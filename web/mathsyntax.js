// Формулы в markdown: $…$ в строке и $$…$$ (в строке или отдельным блоком).
// Это расширение в духе GitHub и Pandoc. Свой разбор строчных формул нужен,
// чтобы цены вроде «$5 и $10» не становились формулой: открывающий $ не стоит
// перед пробелом, закрывающий — после пробела и перед цифрой.
import { math } from "micromark-extension-math";
import { mathFromMarkdown, mathToMarkdown } from "mdast-util-math";

const DOLLAR = 36;
const isEol = (code) => code === -5 || code === -4 || code === -3;
const isSpace = (code) => code === null || code === -2 || code === -1 || code === 32 || isEol(code);

function tokenize(effects, ok, nok) {
  let open = 0;
  let close = 0;
  let last = null; // символ перед возможным закрывающим $
  let escaped = false;

  const start = (code) => {
    effects.enter("inlineFormula");
    effects.enter("inlineFormulaFence");
    return opening(code);
  };
  const opening = (code) => {
    if (code === DOLLAR && open < 2) {
      effects.consume(code);
      open++;
      return opening;
    }
    if (code === DOLLAR || code === null || (open === 1 && isSpace(code))) return nok(code);
    effects.exit("inlineFormulaFence");
    return between(code);
  };
  const between = (code) => {
    if (code === null) return nok(code);
    if (isEol(code)) {
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      last = code;
      escaped = false;
      return between;
    }
    if (code === DOLLAR && !escaped) {
      if (open === 1 && isSpace(last)) return nok(code);
      effects.enter("inlineFormulaFence");
      close = 0;
      return closing(code);
    }
    effects.enter("inlineFormulaData");
    return data(code);
  };
  const data = (code) => {
    if (code === null || isEol(code) || (code === DOLLAR && !escaped)) {
      effects.exit("inlineFormulaData");
      return between(code);
    }
    effects.consume(code);
    escaped = !escaped && code === 92; // «\$» внутри формулы — знак доллара
    last = code;
    return data;
  };
  const closing = (code) => {
    if (code === DOLLAR && close < open) {
      effects.consume(code);
      close++;
      return closing;
    }
    if (close !== open || code === DOLLAR || (open === 1 && code >= 48 && code <= 57))
      return nok(code);
    effects.exit("inlineFormulaFence");
    effects.exit("inlineFormula");
    return ok(code);
  };
  return start;
}

const inlineFormula = {
  name: "inlineFormula",
  tokenize,
  previous(code) {
    return code !== DOLLAR || this.events.at(-1)?.[1].type === "characterEscape";
  },
};

const fromMarkdown = {
  enter: {
    inlineFormula(token) {
      const source = this.sliceSerialize(token);
      const size = source.startsWith("$$") ? 2 : 1;
      this.enter({
        type: "inlineMath", double: size === 2,
        value: source.slice(size, -size).replace(/\r?\n/g, " ").trim(),
      }, token);
    },
  },
  exit: { inlineFormula(token) { this.exit(token); } },
};

export function remarkFormulas() {
  const data = this.data();
  const add = (key, value) => (data[key] ||= []).push(value);
  add("micromarkExtensions", { flow: math().flow, text: { [DOLLAR]: inlineFormula } });
  add("fromMarkdownExtensions", mathFromMarkdown());
  add("fromMarkdownExtensions", fromMarkdown);
}

// Текст, похожий на формулу, при записи экранируется; одиночные $ не трогаются.
const LOOKS_LIKE = /(?<![\\$])\$(?=[^\s$])(?:[^$]*?[^\s$\\])?\$(?!\d)|\$\$[^$]+\$\$/g;

/** Настройки записи поверх тех, что задал Milkdown. */
export function formulaStringify(previous) {
  const text = previous.handlers.text;
  const block = mathToMarkdown().handlers.math;
  return {
    ...previous,
    handlers: {
      ...previous.handlers,
      math: block,
      inlineMath(node, _parent, state) {
        const fence = node.double ? "$$" : "$";
        // Черта в ячейке таблицы разрезала бы строку.
        const value = state.stack.includes("tableCell")
          ? node.value.replace(/(?<!\\)\|/g, "\\|") : node.value;
        return fence + value + fence;
      },
      text: (node, parent, state, info) =>
        text(node, parent, state, info).replace(LOOKS_LIKE, (found) => found.replace(/\$/g, "\\$")),
    },
    unsafe: [...(previous.unsafe || []), { atBreak: true, character: "$", after: "\\$" }],
  };
}
