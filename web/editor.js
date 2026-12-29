// Общее ядро редактора: WYSIWYG поверх Milkdown (ProseMirror + remark).
// Оболочки (GTK, pywebview) общаются с ним через window.md.
import {
  Editor, rootCtx, editorViewCtx, preserveSourceCtx, remarkStringifyOptionsCtx, remarkCtx,
} from "@milkdown/kit/core";
import {
  commonmark, imageSchema, linkSchema, htmlSchema,
} from "@milkdown/kit/preset/commonmark";
import { gfm, taskCheckboxPlugin, insertTableCommand,
  addRowBeforeCommand, addRowAfterCommand, columnResizingPlugin } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { trailing } from "@milkdown/kit/plugin/trailing";
import { cursor } from "@milkdown/kit/plugin/cursor";
import { frontmatter } from "@milkdown/kit/plugin/frontmatter";
import { $prose, $view, getMarkdown, replaceAll, callCommand } from "@milkdown/kit/utils";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { setBlockType, wrapIn, lift, toggleMark } from "@milkdown/kit/prose/commands";
import { wrapInList, liftListItem, sinkListItem } from "@milkdown/kit/prose/schema-list";
import {
  isInTable, selectedRect, addColumnBefore, addColumnAfter, deleteColumn,
  deleteRow, deleteTable,
} from "@milkdown/kit/prose/tables";
import { undo, redo } from "@milkdown/kit/prose/history";
import { keymap } from "@milkdown/kit/prose/keymap";
import { splitImages, imageIcon, replaceButton, hideHint } from "./preview.js";
import { takeWidths, widthEntries, matchWidths, applyWidths } from "./tablewidth.js";
import { sourceEditor } from "./sourcebox.js";
import { startDrag } from "./imagedrag.js";
import { notesPlugin, highlight, comment, loadNotes, serializeNotes } from "./notes.js";

let editor = null;
let base = "";
let saved = "";
let savedNotes = "";
let stateTimer = 0;
let mode = "rich"; // "rich", "source" (разметка вместо документа) или "split"
const options = { resizeColumns: false };
const listeners = [];

export function send(message) {
  const text = JSON.stringify(message);
  const gtk = window.webkit?.messageHandlers?.host;
  if (gtk) gtk.postMessage(text);
  else if (window.pywebview?.api?.message) window.pywebview.api.message(text);
  // Мост pywebview появляется уже после загрузки страницы.
  else window.addEventListener("pywebviewready",
    () => window.pywebview.api.message(text), { once: true });
}

const view = () => editor.ctx.get(editorViewCtx);
/** Содержимое файла заметок: маркер, комментарии и ширины колонок. */
const notesText = () => serializeNotes(widthEntries(view().state.doc));
const isDirty = () => markdown() !== saved || notesText() !== savedNotes;
const parse = (text) => editor.ctx.get(remarkCtx).parse(text);
const sourceBox = () => document.getElementById("source");

// Набранное в разметке сохраняется буква в букву: пока документ не меняли
// мимо неё, источник текста — она, а не повторная сборка из документа.
let raw = null; // {text, doc}
let rawTimer = 0;
let sourceHistory = null;

function markdown() {
  if (raw && view().state.doc.eq(raw.doc)) return raw.text;
  raw = null;
  return editor.action(getMarkdown());
}

/** Переносит набранную разметку в документ. */
function applyRaw() {
  clearTimeout(rawTimer);
  if (!rawTimer || !raw) return;
  rawTimer = 0;
  const source = takeWidths(raw.text, parse);
  const kept = widthEntries(view().state.doc);
  editor.action(replaceAll(source.text, true));
  const v = view();
  const widths = matchWidths(v.state.doc, kept);
  source.widths.forEach((w, i) => { if (w) widths[i] = w; });
  const tr = applyWidths(v.state, widths);
  v.dispatch(tr.setSelection(TextSelection.atStart(tr.doc)));
  raw.doc = view().state.doc;
  reportSoon();
}

// ---------------------------------------------------------------- состояние

function ancestor($pos, test) {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (test(node)) return { node, pos: $pos.before(d), depth: d };
  }
  return null;
}

const isList = (n) => n.type.name === "bullet_list" || n.type.name === "ordered_list";

function markActive(state, name) {
  const type = state.schema.marks[name];
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks || $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

/** Ссылка под курсором или в начале выделения. */
function linkAt(state) {
  const { $from } = state.selection;
  const type = state.schema.marks.link;
  const node = $from.parent.maybeChild($from.index());
  return node && type.isInSet(node.marks);
}

/** Сколько разных локальных картинок в документе. */
function localImages(doc) {
  const found = new Set();
  const add = (src) => { if (src && !/^(https?|data|mailto):/i.test(src)) found.add(src); };
  doc.descendants((node) => {
    if (node.type.name === "image") add(node.attrs.src);
    else if (node.type.name === "html")
      splitImages(node.attrs.value).forEach((part) => add(part.src));
  });
  return found.size;
}

function currentState() {
  const state = view().state;
  const { $from } = state.selection;
  const parent = $from.parent;
  const list = ancestor($from, isList);
  const item = ancestor($from, (n) => n.type.name === "list_item");
  const text = state.doc.textBetween(0, state.doc.content.size, " ", " ");
  return {
    type: "state",
    bold: markActive(state, "strong"),
    italic: markActive(state, "emphasis"),
    strike: markActive(state, "strike_through"),
    code: markActive(state, "inlineCode"),
    link: linkAt(state)?.attrs.href ?? null,
    block: parent.type.name === "heading" ? `h${parent.attrs.level}`
      : parent.type.name === "code_block" ? "code" : "p",
    quote: !!ancestor($from, (n) => n.type.name === "blockquote"),
    list: !list ? null : item?.node.attrs.checked != null ? "task"
      : list.node.type.name === "ordered_list" ? "ordered" : "bullet",
    table: isInTable(state),
    selection: state.doc.textBetween(state.selection.from, state.selection.to, " "),
    words: (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length,
    chars: text.length,
    // Кнопки оформления работают с документом, а не с разметкой.
    tools: mode !== "source" && document.activeElement !== sourceBox(),
    dirty: isDirty(),
    images: localImages(state.doc),
    notes: notesText() !== "",
  };
}

function reportSoon() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    if (!editor) return;
    const state = currentState();
    showSource();
    send(state);
    listeners.forEach((f) => f(state));
  }, 80);
}

function showSource() {
  if (mode === "rich") return;
  const source = sourceBox();
  const text = markdown();
  if (source.value === text) return;
  const top = source.scrollTop;
  source.value = text;
  source.scrollTop = top;
  sourceHistory.reset();
}

function setView(next) {
  applyRaw();
  mode = ["source", "split"].includes(next) ? next : "rich";
  document.getElementById("editor").hidden = mode === "source";
  sourceBox().hidden = mode === "rich";
  showSource();
  if (mode === "source") sourceBox().focus();
  else view().focus();
  reportSoon();
}

function watchSource() {
  const source = sourceBox();
  sourceHistory = sourceEditor(source, () => {
    raw = { text: source.value, doc: view().state.doc };
    clearTimeout(rawTimer);
    rawTimer = setTimeout(applyRaw, 250);
  });
  source.addEventListener("focus", reportSoon);
  source.addEventListener("blur", () => { applyRaw(); reportSoon(); });
}

export const onState = (f) => listeners.push(f);

// ---------------------------------------------------------------- команды

const run = (command) => command(view().state, view().dispatch, view());
const nodeType = (name) => view().state.schema.nodes[name];

function setHeading(level) {
  if (!level) return run(setBlockType(nodeType("paragraph")));
  return run(setBlockType(nodeType("heading"), { level }));
}

function toggleQuote() {
  if (ancestor(view().state.selection.$from, (n) => n.type.name === "blockquote"))
    return run(lift);
  return run(wrapIn(nodeType("blockquote")));
}

function toggleCodeBlock() {
  const inCode = view().state.selection.$from.parent.type.name === "code_block";
  return run(setBlockType(nodeType(inCode ? "paragraph" : "code_block")));
}

/** Задаёт вид всем пунктам списка pos: обычный (null) или задача (false). */
function setItems(tr, pos, kind) {
  const list = tr.doc.nodeAt(pos);
  list.forEach((item, offset, index) => {
    tr.setNodeMarkup(pos + 1 + offset, undefined, {
      ...item.attrs,
      checked: kind === "task" ? item.attrs.checked ?? false : null,
      listType: kind === "ordered" ? "ordered" : "bullet",
      label: kind === "ordered" ? `${index + 1}.` : "•",
    });
  });
}

function toggleList(kind) {
  const target = nodeType(kind === "ordered" ? "ordered_list" : "bullet_list");
  let { state } = view();
  const list = ancestor(state.selection.$from, isList);
  if (list) {
    if (currentState().list === kind) return run(liftListItem(nodeType("list_item")));
    const tr = state.tr.setNodeMarkup(list.pos, target, { spread: list.node.attrs.spread });
    setItems(tr, list.pos, kind);
    view().dispatch(tr);
    return true;
  }
  if (!run(wrapInList(target))) return false;
  state = view().state;
  const made = ancestor(state.selection.$from, isList);
  if (made) {
    const tr = state.tr;
    setItems(tr, made.pos, kind);
    view().dispatch(tr);
  }
  return true;
}

function toggleInline(name) {
  return run(toggleMark(view().state.schema.marks[name]));
}

function clearFormat() {
  const { state } = view();
  const { from, to } = state.selection;
  view().dispatch(state.tr.removeMark(from, to).setStoredMarks([]));
  return setHeading(0);
}

/** href пустой — убрать ссылку. */
function setLink({ href, text }) {
  const { state } = view();
  const type = linkSchema.type(editor.ctx);
  let { from, to, empty, $from } = state.selection;
  if (empty && linkAt(state)) {
    // Расширяем до всей ссылки под курсором.
    const mark = linkAt(state);
    const start = $from.start();
    $from.parent.forEach((child, offset) => {
      const a = start + offset;
      const b = a + child.nodeSize;
      if (mark.isInSet(child.marks)) {
        if (a <= $from.pos && b >= $from.pos) { from = a; to = b; empty = false; }
        else if (!empty && a === to) to = b;
      }
    });
  }
  const tr = state.tr;
  const current = state.doc.textBetween(from, to);
  if (!href) return view().dispatch(tr.removeMark(from, to, type));
  const label = text || current || href;
  if (label !== current) {
    tr.insertText(label, from, to);
    to = from + label.length;
  }
  tr.removeMark(from, to, type).addMark(from, to, type.create({ href }));
  view().dispatch(tr);
}

function insertImage({ src, alt }) {
  if (!src) return;
  const image = imageSchema.type(editor.ctx).create({ src, alt: alt || "", title: "" });
  view().dispatch(view().state.tr.replaceSelectionWith(image).scrollIntoView());
  // Оболочка проверит, не ведёт ли ссылка выше папки документа.
  send({ type: "image-added", src });
}

/** Переводит картинки с одного адреса на другой (после копирования файла). */
function retargetImage(from, to) {
  const tr = view().state.tr;
  view().state.doc.descendants((node, pos) => {
    if (node.type.name === "image" && node.attrs.src === from)
      tr.setNodeAttribute(pos, "src", to);
  });
  if (tr.docChanged) view().dispatch(tr);
}

function insertTable({ rows, cols }) {
  const { $from } = view().state.selection;
  if (isInTable(view().state) || $from.parent.type.name === "code_block") return;
  editor.action(callCommand(insertTableCommand.key, { row: rows, col: cols }));
}

/** Выравнивание в markdown задаётся для всего столбца. */
function alignColumn(alignment) {
  const { state } = view();
  if (!isInTable(state)) return;
  const rect = selectedRect(state);
  const tr = state.tr;
  for (let row = 0; row < rect.map.height; row++) {
    for (let col = rect.left; col < rect.right; col++) {
      const pos = rect.tableStart + rect.map.map[row * rect.map.width + col];
      tr.setNodeMarkup(pos, undefined, { ...tr.doc.nodeAt(pos).attrs, alignment });
    }
  }
  view().dispatch(tr);
}

function insertRule() {
  const { state } = view();
  view().dispatch(state.tr.replaceSelectionWith(nodeType("hr").create()).scrollIntoView());
}

const COMMANDS = {
  undo: () => run(undo),
  redo: () => run(redo),
  bold: () => toggleInline("strong"),
  italic: () => toggleInline("emphasis"),
  strike: () => toggleInline("strike_through"),
  code: () => toggleInline("inlineCode"),
  clear: clearFormat,
  heading: setHeading,
  quote: toggleQuote,
  codeblock: toggleCodeBlock,
  bullet: () => toggleList("bullet"),
  ordered: () => toggleList("ordered"),
  task: () => toggleList("task"),
  indent: () => run(sinkListItem(nodeType("list_item"))),
  outdent: () => run(liftListItem(nodeType("list_item"))),
  hr: insertRule,
  link: setLink,
  image: insertImage,
  replaceImage,
  retargetImage: ({ from, to }) => retargetImage(from, to),
  table: insertTable,
  highlight: (color) => highlight(view(), color),
  comment: () => comment(view()),
  rowBefore: () => editor.action(callCommand(addRowBeforeCommand.key)),
  rowAfter: () => editor.action(callCommand(addRowAfterCommand.key)),
  // Без строки заголовков таблица в markdown невозможна.
  rowDelete: () => isInTable(view().state) && selectedRect(view().state).top > 0
    && run(deleteRow),
  colBefore: () => run(addColumnBefore),
  colAfter: () => run(addColumnAfter),
  colDelete: () => run(deleteColumn),
  tableDelete: () => run(deleteTable),
  align: alignColumn,
};

// ---------------------------------------------------------------- плагины

const reporter = $prose(() => new Plugin({
  view: () => ({ update: reportSoon }),
  props: {
    handleDOMEvents: {
      // Обычный щелчок по ссылке ставит курсор, Ctrl+щелчок открывает её.
      click: (_view, event) => {
        const a = event.target.closest?.("a[href]");
        if (!a) return false;
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) send({ type: "open-link", href: a.getAttribute("href") });
        return false;
      },
    },
  },
}));

// Растягивание колонок выключено по умолчанию: без mousemove у границы
// плагин columnResizing не появляется. Должен стоять перед ним.
const resizeGate = $prose(() => new Plugin({
  props: { handleDOMEvents: { mousemove: () => !options.resizeColumns } },
}));

const notes = $prose(notesPlugin);

const keys = $prose(() => keymap({
  "Mod-Shift-m": () => { highlight(view(), "yellow"); return true; },
  "Mod-Alt-m": () => { comment(view()); return true; },
  "Mod-k": () => { send({ type: "ask-link" }); listeners.forEach((f) => f(null, "link")); return true; },
  "Mod-0": () => { setHeading(0); return true; },
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) =>
    [`Mod-${n}`, () => { setHeading(n); return true; }])),
}));

/** Относительные пути картинок считаются от папки открытого файла. */
export function resolve(src) {
  if (/^[a-z][a-z0-9+.-]+:/i.test(src) || !base) return src;
  try {
    return new URL(src.replace(/#/g, "%23").replace(/\?/g, "%3F"), base).href;
  } catch {
    return src;
  }
}

/** Положение картинки, которую меняют: функция, пока идёт выбор файла. */
let replacing = null;

const imageView = $view(imageSchema.node, () => (node, editorView, getPos) => {
  const dom = document.createElement("span");
  dom.className = "img-wrap";
  const img = document.createElement("img");
  img.dataset.src = node.attrs.src;
  img.src = resolve(node.attrs.src);
  img.alt = node.attrs.alt;
  img.title = node.attrs.title || node.attrs.alt;
  const button = replaceButton(() => {
    replacing = getPos;
    send({ type: "replace-image" });
  });
  dom.append(img, button);
  img.draggable = false;
  img.addEventListener("mousedown", (event) => startDrag(editorView, getPos, event));
  dom.addEventListener("dragstart", (event) => event.preventDefault());
  return {
    dom,
    // Мышь над картинкой ProseMirror не обрабатывает: иначе начал бы своё перетаскивание.
    stopEvent: (event) => !!event.target.closest?.(".img-replace")
      || event.type === "mousedown" || event.type === "dragstart",
    ignoreMutation: () => true,
  };
});

/** Меняет только адрес: описание и ссылка вокруг картинки остаются. */
function replaceImage(src) {
  const pos = replacing?.();
  replacing = null;
  if (pos == null || view().state.doc.nodeAt(pos)?.type.name !== "image") return;
  view().dispatch(view().state.tr.setNodeAttribute(pos, "src", src));
  send({ type: "image-added", src });
}

/** <br> показывается переносом строки, прочий HTML приглушённым текстом. */
const htmlView = $view(htmlSchema.node, () => (node) => {
  const dom = document.createElement("span");
  dom.dataset.type = "html";
  dom.dataset.value = node.attrs.value;
  if (/^<br\s*\/?>$/i.test(node.attrs.value)) dom.append(document.createElement("br"));
  else {
    // Тег остаётся текстом, а картинку можно посмотреть по значку после него.
    for (const part of splitImages(node.attrs.value)) {
      dom.append(part.text);
      if (part.src) dom.append(imageIcon(part.src, part.alt, resolve));
    }
  }
  const onIcon = (event) => !!event.target.closest?.(".img-icon");
  return { dom, stopEvent: onIcon, ignoreMutation: () => true, destroy: hideHint };
});

// ---------------------------------------------------------------- API

export async function start(root) {
  editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(preserveSourceCtx, true);
      ctx.update(remarkStringifyOptionsCtx, (prev) => ({ ...prev, bullet: "-", rule: "-" }));
    })
    .use(commonmark).use(resizeGate).use(columnResizingPlugin).use(gfm).use(frontmatter).use(taskCheckboxPlugin)
    .use(history).use(clipboard).use(trailing).use(cursor)
    .use(imageView).use(htmlView).use(keys).use(notes).use(reporter)
    .create();

  window.md = {
    load(text, baseUrl = "", notesFile = "") {
      base = baseUrl;
      hideHint();
      clearTimeout(rawTimer);
      rawTimer = 0;
      raw = null;
      sourceHistory?.reset();
      const source = takeWidths(text, parse);
      editor.action(replaceAll(source.text, true));
      const widths = matchWidths(view().state.doc, loadNotes(view(), notesFile, reportSoon));
      source.widths.forEach((w, i) => { if (w) widths[i] = w; });
      view().dispatch(applyWidths(view().state, widths));
      saved = markdown();
      savedNotes = notesText();
      const v = view();
      v.dispatch(v.state.tr.setSelection(TextSelection.atStart(v.state.doc)));
      window.scrollTo(0, 0);
      v.focus();
      reportSoon();
    },
    /** Для сохранения и проверки перед закрытием. */
    get: () => JSON.stringify(
      { markdown: markdown(), notes: notesText(), dirty: isDirty() }),
    markSaved(text, baseUrl, notesFile) {
      // text — то, что реально записано: пока писали файл, правки могли продолжиться.
      saved = text;
      savedNotes = notesFile ?? notesText();
      if (baseUrl !== undefined && baseUrl !== base) {
        base = baseUrl;
        view().dom.querySelectorAll("img[data-src]").forEach((img) => {
          img.src = resolve(img.dataset.src);
        });
      }
      reportSoon();
    },
    run(name, arg) {
      // Курсор в разметке: отменяем набранное в ней, документ вслепую не меняем.
      if (mode === "source" || document.activeElement === sourceBox()) {
        if (name === "undo" || name === "redo") {
          sourceBox().focus();
          sourceHistory[name]();
        }
        return;
      }
      COMMANDS[name]?.(arg);
      view().focus();
      reportSoon();
    },
    /** "light", "dark" или null — как в системе. */
    setTheme(theme) {
      if (theme) document.documentElement.dataset.theme = theme;
      else delete document.documentElement.dataset.theme;
    },
    focus: () => view().focus(),
    setView,
    getView: () => mode,
    options,
    setOptions: (values) => Object.assign(options, values),
  };
  watchSource();
  window.md.load("");
  send({ type: "ready" });
}
