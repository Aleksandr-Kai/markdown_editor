// Алерты GitHub: цитата с меткой «[!NOTE]» в первой строке показывается цветным
// блоком. В файле это обычная цитата, меняется только вид.
import { t } from "./i18n.js";
import { strict } from "./strict.js";
import { icon } from "./icons.js";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { wrapIn } from "@milkdown/kit/prose/commands";

export const KINDS = {
  note: "Заметка", tip: "Совет", important: "Важно", warning: "Внимание", caution: "Осторожно",
};
const MARKER = /^\[!(note|tip|important|warning|caution)\]$/i;

/** Метка цитаты: вид, начало и конец скрываемого. pos — позиция цитаты. */
function markerOf(quote, pos) {
  const first = quote.firstChild;
  if (first?.type.name !== "paragraph") return null;
  const text = first.firstChild;
  const match = text?.isText && text.text.match(MARKER);
  if (!match) return null;
  const next = first.maybeChild(1);
  if (next && next.type.name !== "hardbreak") return null;
  const start = pos + 2;
  return {
    kind: match[1].toLowerCase(), start, end: start + text.nodeSize + (next ? 1 : 0),
    closed: !!next, paragraphEnd: pos + 1 + first.nodeSize,
  };
}

/** Метка скрыта, кроме той, что ещё набирается. */
const hidden = (marker, selection) =>
  marker.closed || selection.from < marker.start || selection.from >= marker.paragraphEnd;

function alerts(doc) {
  const found = [];
  if (strict.on) return found;
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockquote") return true;
    const marker = markerOf(node, pos);
    if (marker) found.push({ ...marker, pos, size: node.nodeSize });
    return true;
  });
  return found;
}

export const alertPlugin = $prose(() => new Plugin({
  props: {
    decorations(state) {
      const found = [];
      for (const alert of alerts(state.doc)) {
        if (!hidden(alert, state.selection)) continue;
        found.push(Decoration.node(alert.pos, alert.pos + alert.size,
          { class: `alert alert-${alert.kind}` }));
        found.push(Decoration.widget(alert.start, () => {
          const title = document.createElement("span");
          title.className = "alert-title";
          title.contentEditable = "false";
          title.append(icon(alert.kind), t(KINDS[alert.kind]));
          return title;
        }, { side: -1, key: `alert ${alert.kind}`, ignoreSelection: true }));
        found.push(Decoration.inline(alert.start, alert.end, { class: "alert-marker" }));
      }
      return DecorationSet.create(state.doc, found);
    },
    // Backspace в начале текста снимает метку: остаётся обычная цитата.
    handleKeyDown(view, event) {
      const { selection } = view.state;
      if (event.key !== "Backspace" || !selection.empty) return false;
      const alert = alerts(view.state.doc).find((a) => a.closed && a.end === selection.from);
      if (!alert) return false;
      view.dispatch(view.state.tr.delete(alert.start, alert.end));
      return true;
    },
  },
  // В скрытую метку курсор не заходит.
  appendTransaction(_transactions, before, state) {
    const { selection } = state;
    if (!selection.empty) return null;
    const alert = alerts(state.doc).find((a) => hidden(a, selection)
      && selection.from >= a.start && selection.from < a.end);
    if (!alert) return null;
    const back = before.selection.from === alert.end && alert.pos > 0;
    const to = back ? TextSelection.near(state.doc.resolve(alert.pos), -1)
      : TextSelection.near(state.doc.resolve(alert.end), 1);
    return state.tr.setSelection(to.from >= alert.start && to.from < alert.end
      ? TextSelection.create(state.doc, alert.end) : to);
  },
}));

/** Делает из места под курсором алерт вида kind или меняет вид имеющегося. */
export function setAlert(view, kind) {
  let { state } = view;
  if (!(kind in KINDS) || state.selection.$from.parent.type.spec.code) return;
  const quoteDepth = () => {
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--)
      if ($from.node(d).type.name === "blockquote") return d;
    return 0;
  };
  if (!quoteDepth()) {
    if (!wrapIn(state.schema.nodes.blockquote)(state, view.dispatch)) return;
    state = view.state;
  }
  const depth = quoteDepth();
  const pos = state.selection.$from.before(depth);
  const quote = state.selection.$from.node(depth);
  const marker = `[!${kind.toUpperCase()}]`;
  const old = markerOf(quote, pos);
  const { schema, tr } = state;
  if (old) {
    tr.replaceWith(old.start, old.start + quote.firstChild.firstChild.nodeSize, schema.text(marker));
    return view.dispatch(tr);
  }
  if (quote.firstChild.type.name !== "paragraph") return;
  const softbreak = schema.nodes.hardbreak.create({ isInline: true });
  const empty = !quote.firstChild.content.size;
  const sample = t("Текст");
  const content = [schema.text(marker), softbreak];
  if (empty) content.push(schema.text(sample));
  tr.insert(pos + 2, content);
  const at = pos + 2 + marker.length + 1;
  if (empty) tr.setSelection(TextSelection.create(tr.doc, at, at + sample.length));
  view.dispatch(tr.scrollIntoView());
}
