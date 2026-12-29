// Записи расширений, которые редактор не показывает особо, но и не должен портить:
// алерты GitHub «[!NOTE]», вики-ссылки «[[…]]» и одиночная «~» (нижний индекс).
import { strict, unescapeExtensions } from "./strict.js";

const ALERT = /^\\\[!([\w-]+)\\?\]/;
const WIKI = /\\\[\\\[((?:\\.|[^\\\]\n])+)\\?\]\\?\]/g;
const TILDE = /(?<!~)\\~(?!~|\\~)/g; // «~~» остаётся экранированной: это зачёркивание

/** Настройки записи поверх тех, что уже заданы. */
export function keepStringify(previous) {
  const text = previous.handlers.text;
  return {
    ...previous,
    handlers: {
      ...previous.handlers,
      text(node, parent, state, info) {
        let out = text(node, parent, state, info)
          .replace(WIKI, (_all, name) => `[[${name.replace(/\\([_*[\]~|&])/g, "$1")}]]`)
          .replace(TILDE, "~");
        if (strict.on) out = unescapeExtensions(out);
        if (parent?.type === "paragraph" && parent.children[0] === node
            && state.stack.includes("blockquote")) out = out.replace(ALERT, "[!$1]");
        return out;
      },
    },
  };
}
