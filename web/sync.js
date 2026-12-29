// Двойной вид: место курсора в одной половине подсвечивается в другой — слово,
// а если курсор в конце строки, то вся строка. Другая половина прокручивается так,
// чтобы это место оказалось на той же высоте, что и курсор.
// Места сопоставляются по словам: они идут в документе и в разметке в одном
// порядке, разметка лишь добавляет между ними служебные символы.
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

const key = new PluginKey("sync");
const WORD = /[\p{L}\p{N}]+/gu;
const AHEAD = 300; // дальше этого слово уже не то

const words = (text) => [...text.matchAll(WORD)].map((m) =>
  ({ word: m[0], at: m.index, end: m.index + m[0].length }));

/** Адреса ссылок и картинки в документе не видны: в них не ищем. */
const hideService = (source) => source.replace(
  /!\[[^\]\n]*\]\([^)\n]*\)|(?<=\])\([^)\n]*\)|^[ \t>]*(```|~~~).*$/gm,
  (found) => " ".repeat(found.length));

/** Слова документа с позициями; формулы — словами своей записи. */
function documentWords(doc) {
  const found = [];
  const formula = (node, pos) => {
    for (const w of words(node.attrs.value))
      found.push({ word: w.word, from: pos, to: pos + node.nodeSize });
  };
  doc.descendants((node, pos) => {
    if (node.type.name === "math_block") formula(node, pos);
    if (!node.isTextblock) return true;
    let text = "";
    const flush = (end) => {
      const base = end - text.length;
      for (const w of words(text)) found.push({ word: w.word, from: base + w.at, to: base + w.end });
      text = "";
    };
    node.forEach((child, offset) => {
      if (child.isText) { text += child.text; return; }
      flush(pos + 1 + offset);
      if (child.type.name === "math_inline") formula(child, pos + 1 + offset);
    });
    flush(pos + node.nodeSize - 1);
    return false;
  });
  return found;
}

/** [{from, to — в документе; start, end — в разметке}] */
export function align(doc, source) {
  const there = words(hideService(source));
  const pairs = [];
  let next = 0;
  for (const here of documentWords(doc)) {
    for (let i = next; i < Math.min(there.length, next + AHEAD); i++) {
      if (there[i].word !== here.word) continue;
      pairs.push({ from: here.from, to: here.to, start: there[i].at, end: there[i].end });
      next = i + 1;
      break;
    }
  }
  return pairs;
}

/** Слово в позиции или ближайшее из переданных. */
const nearest = (list, at, from, to) => list.reduce((best, p) => {
  const gap = (q) => Math.max(q[from] - at, at - q[to], 0);
  return !best || gap(p) < gap(best) ? p : best;
}, null);

/** Что подсветить в разметке по курсору документа: [начало, конец] или null. */
export function sourceRange(state, source, pairs) {
  const { $head } = state.selection;
  const at = $head.pos;
  if (!$head.parent.isTextblock) { // выбрана формула блоком
    const found = pairs.filter((p) => p.from === at || p.to === at);
    return found.length ? [found[0].start, found.at(-1).end] : null;
  }
  // Строка документа: абзац или его часть между переносами.
  let start = $head.start();
  let end = $head.end();
  $head.parent.forEach((child, offset) => {
    if (child.type.name !== "hardbreak") return;
    const pos = $head.start() + offset;
    if (pos < at) start = Math.max(start, pos + 1);
    else end = Math.min(end, pos);
  });
  const line = pairs.filter((p) => p.from >= start && p.to <= end);
  if (!line.length) return null;
  if (at === end && at > start) {
    const from = source.lastIndexOf("\n", line[0].start) + 1;
    const to = source.indexOf("\n", line.at(-1).end);
    return [from, to < 0 ? source.length : to];
  }
  const word = nearest(line, at, "from", "to");
  return [word.start, word.end];
}

/** Что подсветить в документе по курсору разметки: {from, to} или null. */
export function documentRange(source, cursor, pairs) {
  const start = source.lastIndexOf("\n", cursor - 1) + 1;
  let end = source.indexOf("\n", cursor);
  if (end < 0) end = source.length;
  const line = pairs.filter((p) => p.start >= start && p.end <= end);
  if (!line.length) return null;
  if (cursor > start && !source.slice(cursor, end).trim()) {
    return { from: Math.min(...line.map((p) => p.from)), to: Math.max(...line.map((p) => p.to)) };
  }
  const word = nearest(line, cursor, "start", "end");
  return { from: word.from, to: word.to };
}

export const syncPlugin = $prose(() => new Plugin({
  key,
  state: {
    init: () => null,
    apply(tr, range) {
      const next = tr.getMeta(key);
      if (next !== undefined) return next;
      return tr.docChanged ? null : range;
    },
  },
  props: {
    decorations(state) {
      const range = this.getState(state);
      if (!range) return null;
      const found = [Decoration.inline(range.from, range.to, { class: "synced" })];
      state.doc.nodesBetween(range.from, range.to, (node, pos) => {
        if (node.type.name === "math_block")
          found.push(Decoration.node(pos, pos + node.nodeSize, { class: "synced" }));
      });
      return DecorationSet.create(state.doc, found);
    },
  },
}));

/** enabled() — двойной вид; layer — слой разметки: подсветка и положение знаков. */
export function cursorSync({ view, source, enabled, layer }) {
  const mark = (range) => layer.mark(range, enabled());
  let timer = 0;
  let cache = null; // {doc, text, pairs}
  const box = source();

  const pairs = () => {
    const { doc } = view().state;
    if (cache?.doc !== doc || cache.text !== box.value)
      cache = { doc, text: box.value, pairs: align(doc, box.value) };
    return cache.pairs;
  };

  function show(range) {
    const old = key.getState(view().state);
    if (old?.from === range?.from && old?.to === range?.to) return false;
    view().dispatch(view().state.tr.setMeta(key, range));
    return true;
  }

  function update() {
    if (!enabled()) {
      mark(null);
      show(null);
      return;
    }
    if (document.activeElement === box) {
      mark(null);
      const cursor = box.selectionStart;
      const range = documentRange(box.value, cursor, pairs());
      show(range);
      if (!range) return;
      let end = box.value.indexOf("\n", cursor);
      if (end < 0) end = box.value.length;
      // В конце строки равняемся по концу подсвеченного, иначе по началу.
      const to = box.value.slice(cursor, end).trim() ? range.from : range.to;
      const y = layer.top(cursor);
      if (y !== null)
        document.getElementById("editor").scrollTop += view().coordsAtPos(to).top - y;
    } else if (view().hasFocus()) {
      show(null);
      const range = sourceRange(view().state, box.value, pairs());
      mark(range);
      if (!range) return;
      const { $head } = view().state.selection;
      const atEnd = $head.parent.isTextblock && $head.pos === $head.end();
      layer.scrollTo(range[atEnd ? 1 : 0], view().coordsAtPos($head.pos).top);
    }
  }

  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(update, 60);
  };
  for (const name of ["keyup", "mouseup", "input", "focus"]) box.addEventListener(name, soon);
  return { update: soon };
}
