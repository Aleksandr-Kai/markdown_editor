// Маркер и комментарии на полях. Документ они не меняют: это оформление поверх
// него, а на диске — отдельный файл. Фрагмент запоминается цитатой и текстом
// вокруг, поэтому находится и после правок в другой программе.
import { t } from "./i18n.js";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

export const COLORS = ["yellow", "green", "blue", "pink"];
const CONTEXT = 32;
const key = new PluginKey("notes");

let items = []; // {id, type, color, text, quote, prefix, suffix, start, created, from, to}
let active = null;
let margin = null;
let changed = () => {};
let currentView = null;

/** Текст документа и позиция в нём каждого символа. */
function index(doc) {
  let text = "";
  const at = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock && text) { text += "\n"; at.push(-1); }
    if (node.isText) {
      for (let i = 0; i < node.text.length; i++) at.push(pos + i);
      text += node.text;
    }
  });
  return { text, at };
}

function describe(item, { text, at }) {
  const first = at.findIndex((p) => p >= item.from);
  let end = first;
  while (end >= 0 && end < at.length && at[end] < item.to) end++;
  if (first < 0 || end <= first) return;
  item.quote = text.slice(first, end);
  item.prefix = text.slice(Math.max(0, first - CONTEXT), first);
  item.suffix = text.slice(end, end + CONTEXT);
  item.start = first;
}

const common = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};
const reverse = (s) => [...s].reverse().join("");

/** Ищет фрагмент: лучше всего совпавшее окружение, затем ближайшее место. */
function anchor(item, { text, at }, strict) {
  item.from = item.to = null;
  if (!item.quote) return;
  let best = null;
  for (let k = text.indexOf(item.quote); k >= 0; k = text.indexOf(item.quote, k + 1)) {
    const score = common(reverse(text.slice(Math.max(0, k - CONTEXT), k)), reverse(item.prefix))
      + common(text.slice(k + item.quote.length), item.suffix);
    const far = Math.abs(k - item.start);
    if (!best || score > best.score || (score === best.score && far < best.far))
      best = { k, score, far };
  }
  // Во время правки короткое слово без знакомого окружения — скорее всего не то.
  if (!best || (strict && !best.score && item.quote.length < 8)) return;
  item.from = at[best.k];
  item.to = at[best.k + item.quote.length - 1] + 1;
}

const found = (item) => item.from != null;

function decorations(doc) {
  return DecorationSet.create(doc, items.filter(found).map((item) =>
    Decoration.inline(item.from, item.to, {
      class: `note note-${item.type === "comment" ? "comment" : item.color}`
        + (item.id === active ? " active" : ""),
      "data-note": item.id,
    })));
}

function follow(tr, doc) {
  let text = null;
  const idx = () => (text ??= index(doc));
  for (const item of items) {
    if (found(item)) {
      const from = tr.mapping.mapResult(item.from, 1);
      const to = tr.mapping.mapResult(item.to, -1);
      if (from.pos < to.pos) {
        item.from = from.pos;
        item.to = to.pos;
        describe(item, idx());
      } else item.from = item.to = null;
    }
    // Вернули отменой, переставили или заменили весь текст — ищем заново.
    if (!found(item)) anchor(item, idx(), true);
  }
}

const redraw = () => currentView.dispatch(currentView.state.tr.setMeta(key, true));

function select(id) {
  active = id;
  redraw();
  for (const card of margin.children) card.classList.toggle("active", card.dataset.id === id);
}

export const notesPlugin = () => new Plugin({
  key,
  state: {
    init: (_, state) => decorations(state.doc),
    apply(tr, old, _, state) {
      if (tr.docChanged) follow(tr, state.doc);
      return tr.docChanged || tr.getMeta(key) ? decorations(state.doc) : old;
    },
  },
  props: {
    decorations: (state) => key.getState(state),
    handleClick(_view, _pos, event) {
      const id = event.target.closest?.("[data-note]")?.dataset.note ?? null;
      if (id !== active) setTimeout(() => select(id));
      return false;
    },
  },
  view(view) {
    currentView = view;
    const root = document.getElementById("editor");
    margin = document.getElementById("notes") ?? root.appendChild(
      Object.assign(document.createElement("aside"), { id: "notes" }));
    // Высота меняется и без правок: перенос строк, загрузка картинок.
    const resized = new ResizeObserver(() => render());
    resized.observe(view.dom);
    return {
      update: (v, previous) => {
        currentView = v;
        if (v.state.doc !== previous.doc) render();
      },
      destroy: () => resized.disconnect(),
    };
  },
});

// ---------------------------------------------------------------- поля

const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

function card(item) {
  const node = el("div", { className: "card" });
  node.dataset.id = item.id;
  const quote = el("div", { className: "quote" });
  const input = el("textarea", { value: item.text ?? "", placeholder: t("Комментарий"), rows: 1 });
  const remove = el("button", { textContent: t("Удалить") });
  input.oninput = () => { item.text = input.value; place(); changed(); };
  input.onfocus = () => select(item.id);
  // Отменить удаление нельзя, поэтому кнопка переспрашивает.
  remove.onclick = () => {
    if (item.text && remove.textContent === t("Удалить")) {
      remove.textContent = t("Точно удалить?");
      return;
    }
    items = items.filter((other) => other !== item);
    redraw();
    render();
    changed();
  };
  remove.onblur = () => { remove.textContent = t("Удалить"); };
  const foot = el("div", { className: "foot" });
  const date = item.created ? new Date(item.created) : null;
  foot.append(el("span", { textContent: date && !isNaN(date) ? date.toLocaleDateString("ru-RU") : "" }), remove);
  node.append(quote, input, foot);
  return node;
}

function place() {
  const root = document.getElementById("editor");
  if (!margin || root.hidden) return;
  const origin = root.getBoundingClientRect().top - root.scrollTop;
  const top = (item) => found(item)
    ? currentView.coordsAtPos(item.from).top - origin : Infinity;
  const cards = [...margin.children].map((node) =>
    ({ node, at: top(items.find((i) => i.id === node.dataset.id)) }));
  cards.sort((a, b) => a.at - b.at);
  let free = 8;
  for (const { node, at } of cards) {
    const input = node.querySelector("textarea");
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
    const y = Math.max(free, at === Infinity ? free : at);
    node.style.top = `${y}px`;
    free = y + node.offsetHeight + 8;
  }
}

function render() {
  if (!margin) return;
  const comments = items.filter((i) => i.type === "comment");
  const nodes = new Map([...margin.children].map((n) => [n.dataset.id, n]));
  for (const item of comments) {
    const node = nodes.get(item.id) ?? margin.appendChild(card(item));
    nodes.delete(item.id);
    node.classList.toggle("orphan", !found(item));
    node.classList.toggle("active", item.id === active);
    const quote = found(item) ? item.quote : t("Фрагмент не найден: {}", item.quote);
    node.querySelector(".quote").textContent = quote;
  }
  for (const node of nodes.values()) node.remove();
  document.getElementById("editor").classList.toggle("has-notes", !!comments.length);
  place();
}

// ---------------------------------------------------------------- команды

const overlapping = (from, to, type) => items.filter((i) =>
  i.type === type && found(i) && i.from < to && i.to > from);

function add(view, type, from, to, extra) {
  const item = {
    id: Math.random().toString(36).slice(2, 10), type, created: new Date().toISOString(),
    from, to, quote: "", ...extra,
  };
  describe(item, index(view.state.doc));
  if (!item.quote) return null; // выделена, например, только картинка
  items.push(item);
  return item;
}

/** color === null — снять маркер. Повтор того же цвета тоже снимает. */
export function highlight(view, color) {
  let { from, to, empty } = view.state.selection;
  if (empty) to = from + 1; // маркер под курсором
  const old = overlapping(from, to, "mark");
  const repeat = old.some((i) => i.color === color && i.from <= from && i.to >= to);
  if (color && COLORS.includes(color) && !repeat && !empty) {
    items = items.filter((i) => !old.includes(i));
    add(view, "mark", Math.min(from, ...old.map((i) => i.from)),
      Math.max(to, ...old.map((i) => i.to)), { color });
  } else if (!color || repeat) items = items.filter((i) => !old.includes(i));
  redraw();
  changed();
}

export function comment(view) {
  let { from, to, empty, $from } = view.state.selection;
  if (empty) { // без выделения — слово под курсором
    const text = $from.parent.textBetween(0, $from.parent.content.size, "", " ");
    let a = $from.parentOffset;
    let b = a;
    while (a > 0 && /[\p{L}\p{N}_]/u.test(text[a - 1])) a--;
    while (b < text.length && /[\p{L}\p{N}_]/u.test(text[b])) b++;
    from = $from.start() + a;
    to = $from.start() + b;
  }
  if (from >= to) return;
  const item = add(view, "comment", from, to, { text: "" });
  if (!item) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to)));
  active = item.id;
  redraw();
  render();
  changed();
  requestAnimationFrame(() =>
    margin.querySelector(`[data-id="${item.id}"] textarea`)?.focus());
}

// ---------------------------------------------------------------- файл

/** Текст для файла заметок; "" — заметок нет. */
export function serializeNotes(tables = []) {
  if (!items.length && !tables.length) return "";
  const clean = items.map(({ from, to, ...rest }) => rest);
  return JSON.stringify(
    { version: 1, items: clean, ...(tables.length && { tables }) }, null, 2) + "\n";
}

export function loadNotes(view, text, onChange) {
  changed = onChange;
  currentView = view;
  active = null;
  let data = {};
  try { data = JSON.parse(text || "{}"); } catch { /* оболочка предупредит */ }
  const list = data.items ?? [];
  const idx = index(view.state.doc);
  items = list.filter((i) => i && typeof i.quote === "string").map((i, n) => {
    const item = {
      ...i, id: String(i.id ?? n), type: i.type === "comment" ? "comment" : "mark",
      color: COLORS.includes(i.color) ? i.color : "yellow",
      prefix: String(i.prefix ?? ""), suffix: String(i.suffix ?? ""), start: Number(i.start) || 0,
    };
    anchor(item, idx, false);
    return item;
  });
  margin?.replaceChildren();
  redraw();
  render();
  return data.tables;
}
