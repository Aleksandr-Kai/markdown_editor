// Формулы в редакторе: показ через KaTeX, правка по щелчку.
import { t } from "./i18n.js";
import katex from "katex";
import { $remark, $nodeSchema, $view, $inputRule, $prose } from "@milkdown/kit/utils";
import { InputRule } from "@milkdown/kit/prose/inputrules";
import { keymap } from "@milkdown/kit/prose/keymap";
import { NodeSelection } from "@milkdown/kit/prose/state";
import { remarkFormulas } from "./mathsyntax.js";

const remark = $remark("formulas", () => remarkFormulas);

const inline = $nodeSchema("math_inline", () => ({
  group: "inline",
  inline: true,
  atom: true,
  attrs: { value: { default: "" }, double: { default: false } },
  parseDOM: [{
    tag: 'span[data-type="math-inline"]',
    getAttrs: (dom) => ({ value: dom.dataset.value, double: dom.dataset.double === "true" }),
  }],
  toDOM: (node) => ["span", {
    "data-type": "math-inline", "data-value": node.attrs.value, "data-double": node.attrs.double,
  }, node.attrs.value],
  parseMarkdown: {
    match: ({ type }) => type === "inlineMath",
    runner: (state, node, type) => state.addNode(type, { value: node.value, double: !!node.double }),
  },
  toMarkdown: {
    match: (node) => node.type.name === "math_inline",
    runner: (state, node) => {
      state.addNode("inlineMath", undefined, node.attrs.value, { double: node.attrs.double });
    },
  },
}));

const block = $nodeSchema("math_block", () => ({
  group: "block",
  atom: true,
  attrs: { value: { default: "" }, meta: { default: null } },
  parseDOM: [{
    tag: 'div[data-type="math-block"]',
    getAttrs: (dom) => ({ value: dom.dataset.value }),
  }],
  toDOM: (node) => ["div", { "data-type": "math-block", "data-value": node.attrs.value },
    node.attrs.value],
  parseMarkdown: {
    match: ({ type }) => type === "math",
    runner: (state, node, type) => state.addNode(type, { value: node.value, meta: node.meta ?? null }),
  },
  toMarkdown: {
    match: (node) => node.type.name === "math_block",
    runner: (state, node) => {
      state.addNode("math", undefined, node.attrs.value, { meta: node.attrs.meta });
    },
  },
}));

/** Открыть правку формулы, как только появится её вид. */
let openNext = false;
const openers = new WeakMap(); // DOM формулы → функция, открывающая правку

function formulaView(display) {
  return (node, view, getPos) => {
    const tag = display ? "div" : "span";
    const dom = document.createElement(tag);
    dom.className = display ? "math math-block" : "math";
    const shown = document.createElement("span");
    shown.className = "math-shown";
    const input = document.createElement("textarea");
    input.className = "math-input";
    input.spellcheck = false;
    input.hidden = true;
    input.setAttribute("aria-label", t("Формула в записи LaTeX"));
    dom.append(shown, input);
    let current = node;
    let before = node.attrs.value;

    function render() {
      const { value } = current.attrs;
      dom.dataset.value = value; // отсюда берёт формулу экспорт
      shown.classList.toggle("empty", !value.trim());
      if (!value.trim()) { shown.textContent = t("пустая формула"); return; }
      // Документ может быть чужим: trust выключен, размеры и раскрытие ограничены.
      katex.render(value.replace(/\\\|/g, "|"), shown, {
        displayMode: display || !!current.attrs.double,
        throwOnError: false, trust: false, strict: "ignore", maxSize: 50, maxExpand: 500,
      });
    }

    function resize() {
      const lines = input.value.split("\n");
      input.rows = lines.length;
      input.cols = Math.max(12, Math.min(60, Math.max(...lines.map((l) => l.length)) + 2));
    }

    function set(value) {
      const pos = getPos();
      if (pos != null && value !== current.attrs.value)
        view.dispatch(view.state.tr.setNodeAttribute(pos, "value", value));
    }

    function open() {
      if (!input.hidden) return;
      before = current.attrs.value;
      input.value = before;
      input.hidden = false;
      dom.classList.add("editing");
      resize();
      input.focus();
    }

    /** Закрывает поле; пустая формула удаляется. */
    function close(back) {
      if (input.hidden) return;
      input.hidden = true;
      dom.classList.remove("editing");
      const pos = getPos();
      if (pos == null) return;
      const { tr } = view.state;
      if (!current.attrs.value.trim()) view.dispatch(tr.delete(pos, pos + current.nodeSize));
      if (back) view.focus();
    }

    shown.addEventListener("click", open);
    input.addEventListener("input", () => { resize(); set(input.value); });
    input.addEventListener("blur", () => close(false));
    input.addEventListener("keydown", (event) => {
      const done = event.key === "Escape"
        || (event.key === "Enter" && (display ? event.ctrlKey || event.metaKey : !event.shiftKey));
      if (!done) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") set(before);
      close(true);
    });

    openers.set(dom, open);
    render();
    if (openNext) {
      openNext = false;
      setTimeout(open);
    }
    return {
      dom,
      update(next) {
        if (next.type !== current.type) return false;
        current = next;
        if (!input.hidden && input.value !== next.attrs.value) input.value = next.attrs.value;
        render();
        return true;
      },
      stopEvent: (event) => event.target === input,
      ignoreMutation: () => true,
    };
  };
}

const inlineView = $view(inline.node, () => formulaView(false));
const blockView = $view(block.node, () => formulaView(true));

/** Вставляет формулу; выделенный текст становится её содержимым. */
export function insertFormula(view, display) {
  const { state } = view;
  const { schema, selection } = state;
  const value = state.doc.textBetween(selection.from, selection.to, " ").trim();
  const type = schema.nodes[display ? "math_block" : "math_inline"];
  if (selection.$from.parent.type.spec.code) return false;
  openNext = !value;
  const tr = state.tr.replaceSelectionWith(type.create({ value }), false);
  view.dispatch(tr.scrollIntoView());
  return true;
}

// Набранное руками «$x^2$» и «$$ » в начале строки превращается в формулу.
const typedInline = $inputRule(() => new InputRule(
  /(?<![\\$\d])\$([^\s$](?:[^$]*[^\s$\\])?)\$$/,
  (state, match, start, end) => {
    const type = state.schema.nodes.math_inline;
    if (state.doc.resolve(start).parent.type.spec.code) return null;
    return state.tr.replaceWith(start, end, type.create({ value: match[1] }));
  },
));
const typedBlock = $inputRule(() => new InputRule(/^\$\$\s$/, (state, _match, start, end) => {
  const $start = state.doc.resolve(start);
  const type = state.schema.nodes.math_block;
  if ($start.parent.type.name !== "paragraph"
      || !$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), type)) return null;
  openNext = true;
  return state.tr.delete(start, end).replaceRangeWith(start, start, type.create());
}));

// Формула, выбранная стрелками, открывается клавишей Enter.
const enter = $prose(() => keymap({
  Enter: (state, _dispatch, view) => {
    const { selection } = state;
    if (!(selection instanceof NodeSelection) || !selection.node.type.name.startsWith("math_"))
      return false;
    openers.get(view.nodeDOM(selection.from))?.();
    return true;
  },
}));

export const formulas = [remark, inline, block, inlineView, blockView, typedInline, typedBlock,
  enter].flat();
