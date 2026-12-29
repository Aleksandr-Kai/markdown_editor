// «Только стандартный markdown»: расширения не разбираются и показываются как
// текст, создать их из редактора нельзя. Маркер и комментарии отключены.
import { $prose, $remark } from "@milkdown/kit/utils";
import { Plugin } from "@milkdown/kit/prose/state";

export const strict = { on: false };

// Имена конструкций micromark, которых нет в CommonMark.
const CONSTRUCTS = ["table", "strikethrough", "tasklistCheck", "wwwAutolink", "protocolAutolink",
  "emailAutolink", "gfmFootnoteDefinition", "gfmFootnoteCall", "gfmPotentialFootnoteCall",
  "mathFlow", "mathText", "inlineFormula"];
const disabled = []; // micromark читает список при каждом разборе

export function setStrict(on) {
  strict.on = on;
  disabled.splice(0, disabled.length, ...(on ? CONSTRUCTS : []));
  document.body.classList.toggle("strict", on);
}

export const strictRemark = $remark("strictMarkdown", () => function () {
  const data = this.data();
  (data.micromarkExtensions ||= []).push({ disable: { null: disabled } });
  return (tree) => strict.on && unlinkBare(tree);
});

/** Голые адреса GFM делает ссылками уже после разбора: такие ссылки (у них нет
 *  места в исходном тексте) снова становятся текстом. */
function unlinkBare(node) {
  if (!node.children) return;
  node.children = node.children.map((child) => {
    if (child.type === "link" && !child.position)
      return { type: "text", value: child.children.map((c) => c.value ?? "").join("") };
    unlinkBare(child);
    return child;
  });
}

const NODES = /^(table|footnote_|math_)/;

/** Есть ли в документе или куске документа что-то кроме CommonMark. */
export function hasExtensions(content) {
  let found = false;
  content.descendants((node) => {
    found ||= NODES.test(node.type.name) || node.attrs.checked != null
      || node.marks.some((mark) => mark.type.name === "strike_through");
    return !found;
  });
  return found;
}

/** Команды, вставка и набор не должны создавать расширения. */
export const strictGuard = $prose(() => new Plugin({
  filterTransaction: (tr) => !strict.on || !tr.docChanged || !hasExtensions(tr.doc),
  props: {
    // Оформленный фрагмент с расширениями вставляется простым текстом.
    handlePaste(view, event, slice) {
      if (!strict.on || !hasExtensions(slice.content)) return false;
      const text = event.clipboardData?.getData("text/plain");
      if (text) view.dispatch(view.state.tr.insertText(text).scrollIntoView());
      return true;
    },
  },
}));

/** Автозамены («~~x~~», «$x$», «[ ] ») в строгом режиме оставляют набранное как есть. */
export function guardInputRules(rules) {
  for (const rule of rules) {
    const handler = rule.handler;
    rule.handler = (...args) => {
      const tr = handler(...args);
      return tr && strict.on && hasExtensions(tr.doc) ? null : tr;
    };
  }
}

/** Записывает обратно то, что экранировано только из-за расширений. */
export function unescapeExtensions(text) {
  return text
    .replace(/\$\$?[^$]*?\\?\$\$?/g, (formula) => formula.replace(/\\([\\`*_[\]~|&<$])/g, "$1"))
    .replace(/\\([|~$])/g, "$1")
    .replace(/\\\[(?=[ xX]\\?\]|\^)/g, "[")
    .replace(/(www|https?)\\([.:])/g, "$1$2")
    .replace(/\\@/g, "@");
}
