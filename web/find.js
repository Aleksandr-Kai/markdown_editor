// Поиск и замена: в документе (подсветка найденного) или в поле разметки.
import { t } from "./i18n.js";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

const key = new PluginKey("find");
let query = "";
let matchCase = false;
let current = 0;

const fold = (text) => (matchCase ? text : text.toLowerCase());

function occurrences(text, wanted) {
  const found = [];
  if (!wanted) return found;
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length))
    found.push(at);
  return found;
}

/** Найденное в документе. Совпадение не выходит за абзац или ячейку. */
function inDocument(doc) {
  const found = [];
  if (!query) return found;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = "";
    // Картинки и формулы занимают по позиции, чтобы счёт не сбивался.
    node.forEach((child) => { text += child.isText ? child.text : "\u0000".repeat(child.nodeSize); });
    for (const at of occurrences(fold(text), fold(query)))
      found.push({ from: pos + 1 + at, to: pos + 1 + at + query.length });
    return false;
  });
  return found;
}

export const findPlugin = $prose(() => new Plugin({
  key,
  props: {
    decorations(state) {
      return DecorationSet.create(state.doc, inDocument(state.doc).map((m, i) =>
        Decoration.inline(m.from, m.to, { class: i === current ? "found current" : "found" })));
    },
  },
}));

/** view() — редактор; source() — поле разметки, если искать надо в нём, иначе null. */
export function finder({ view, source }) {
  const bar = document.getElementById("find");
  const $ = (name) => bar.querySelector(`[data-find="${name}"]`);
  const input = $("query");
  const replacement = $("replacement");
  const count = $("count");

  const matches = () => {
    const box = source();
    return box
      ? occurrences(fold(box.value), fold(query)).map((at) => ({ from: at, to: at + query.length }))
      : inDocument(view().state.doc);
  };

  function show(scroll) {
    const found = matches();
    current = found.length ? (current + found.length) % found.length : 0;
    count.textContent = !query ? "" : found.length ? t("{} из {}", current + 1, found.length) : t("нет");
    view().dispatch(view().state.tr.setMeta(key, true));
    const match = found[current];
    if (!scroll || !match) return;
    const box = source();
    if (box) {
      box.setSelectionRange(match.from, match.to);
      const line = box.value.slice(0, match.from).split("\n").length - 1;
      box.scrollTop = line * parseFloat(getComputedStyle(box).lineHeight) - box.clientHeight / 2;
    } else {
      view().dom.querySelector(".found.current")?.scrollIntoView({ block: "center" });
    }
  }

  const step = (by) => { current += by; show(true); };

  /** Замена в поле разметки идёт как набор, чтобы её можно было отменить. */
  function typeInto(box, from, to, text) {
    box.focus();
    box.setSelectionRange(from, to);
    document.execCommand(text ? "insertText" : "delete", false, text);
  }

  function replace(all) {
    const found = matches();
    if (!found.length) return;
    const chosen = all ? found : [found[current % found.length]];
    const text = replacement.value;
    const box = source();
    if (box) {
      let value = box.value;
      for (const m of [...chosen].reverse()) value = value.slice(0, m.from) + text + value.slice(m.to);
      if (all) typeInto(box, 0, box.value.length, value);
      else typeInto(box, chosen[0].from, chosen[0].to, text);
      replacement.focus();
    } else {
      const { tr } = view().state;
      for (const m of [...chosen].reverse()) tr.insertText(text, m.from, m.to);
      view().dispatch(tr);
    }
    // Заменённое может снова содержать искомое: переходим за него.
    if (!all && fold(text).includes(fold(query))) current++;
    show(true);
  }

  function open(withReplace) {
    bar.hidden = false;
    $("replace-row").hidden = !withReplace;
    const { selection, doc } = view().state;
    const box = source();
    const selected = box ? box.value.slice(box.selectionStart, box.selectionEnd)
      : doc.textBetween(selection.from, selection.to, "\n");
    if (selected && !selected.includes("\n")) input.value = selected;
    query = input.value;
    current = 0;
    input.focus();
    input.select();
    show(true);
  }

  function close() {
    if (bar.hidden) return;
    bar.hidden = true;
    const match = matches()[current];
    query = "";
    view().dispatch(view().state.tr.setMeta(key, true));
    const box = source();
    if (box) return box.focus();
    // Курсор остаётся на найденном.
    if (match) {
      const { tr } = view().state;
      view().dispatch(tr.setSelection(TextSelection.create(tr.doc, match.from, match.to)));
    }
    view().focus();
  }

  input.addEventListener("input", () => { query = input.value; current = 0; show(true); });
  $("case").addEventListener("change", (e) => { matchCase = e.target.checked; current = 0; show(true); });
  $("prev").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  $("close").addEventListener("click", close);
  $("one").addEventListener("click", () => replace(false));
  $("all").addEventListener("click", () => replace(true));
  bar.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.target === input) step(e.shiftKey ? -1 : 1);
    else if (e.key === "Enter" && e.target === replacement) replace(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  return { open, close, refresh: () => { if (!bar.hidden) show(false); } };
}
