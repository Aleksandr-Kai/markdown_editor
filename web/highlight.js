// Подсветка синтаксиса в блоках кода. Только оформление: текст не меняется.
// Язык берётся из подписи блока, сам он не угадывается.
import { common, createLowlight } from "lowlight";
import { $prose } from "@milkdown/kit/utils";
import { Plugin } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

const lowlight = createLowlight(common);
const LIMIT = 50000; // огромный блок разбирался бы заметно при каждом нажатии
const parsed = new WeakMap(); // неизменённый блок повторно не разбирается

/** [начало, конец, классы] относительно начала текста блока. */
function ranges(node) {
  let found = parsed.get(node);
  if (found) return found;
  found = [];
  parsed.set(node, found);
  const language = node.attrs.language?.toLowerCase();
  const text = node.textContent;
  if (!language || text.length > LIMIT || !lowlight.registered(language)) return found;
  let at = 0;
  const walk = (part, classes) => {
    if (part.type === "text") {
      if (classes.length) found.push([at, at + part.value.length, classes.join(" ")]);
      at += part.value.length;
      return;
    }
    const own = part.properties?.className;
    for (const child of part.children) walk(child, own ? [...classes, ...own] : classes);
  };
  walk(lowlight.highlight(language, text), []);
  return found;
}

function decorate(doc) {
  const found = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "code_block") return true;
    for (const [from, to, classes] of ranges(node))
      found.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: classes }));
    return false;
  });
  return DecorationSet.create(doc, found);
}

export const highlighting = $prose(() => new Plugin({
  state: {
    init: (_config, state) => decorate(state.doc),
    apply: (tr, set) => (tr.docChanged ? decorate(tr.doc) : set),
  },
  props: {
    decorations(state) { return this.getState(state); },
  },
}));
