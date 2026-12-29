// Перенос картинки мышью. Системное перетаскивание не годится: WebKitGTK
// оставляет на экране его значок, когда картинка уезжает со старого места.
import { NodeSelection, Selection } from "@milkdown/kit/prose/state";

/** Куда встанет картинка: позиция в строке текста под курсором или null. */
function target(view, event) {
  const box = view.dom.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right
      || event.clientY < box.top || event.clientY > box.bottom) return null;
  const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!hit) return null;
  const $pos = view.state.doc.resolve(hit.pos);
  return $pos.parent.inlineContent ? hit.pos : Selection.near($pos).from;
}

function move(view, from, to) {
  const node = view.state.doc.nodeAt(from);
  if (!node || to === from || to === from + node.nodeSize) return;
  const tr = view.state.tr.delete(from, from + node.nodeSize);
  const at = tr.mapping.map(to);
  const $at = tr.doc.resolve(at);
  // Например, в блоке кода картинке не место.
  if (!$at.parent.canReplaceWith($at.index(), $at.index(), node.type)) return;
  tr.insert(at, node);
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)).scrollIntoView());
}

/** Щелчок выделяет картинку, перетаскивание переносит. */
export function startDrag(view, getPos, event) {
  if (event.button !== 0) return;
  event.preventDefault(); // без системного перетаскивания и выделения
  view.focus();
  let marker = null;
  let to = null;

  const moved = (e) => {
    if (!marker && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 5) return;
    marker ??= document.body.appendChild(
      Object.assign(document.createElement("div"), { className: "drop-marker" }));
    document.body.classList.add("dragging-image");
    to = target(view, e);
    marker.hidden = to == null;
    if (to == null) return;
    const at = view.coordsAtPos(to);
    Object.assign(marker.style,
      { left: `${at.left - 1}px`, top: `${at.top}px`, height: `${at.bottom - at.top}px` });
  };
  const stop = () => {
    removeEventListener("mousemove", moved);
    removeEventListener("mouseup", done);
    removeEventListener("keydown", cancel, true);
    removeEventListener("blur", stop);
    marker?.remove();
    document.body.classList.remove("dragging-image");
  };
  const done = (e) => {
    moved(e);
    const dragged = !!marker;
    stop();
    const from = getPos();
    if (from == null) return;
    if (!dragged) view.dispatch(
      view.state.tr.setSelection(NodeSelection.create(view.state.doc, from)));
    else if (to != null) move(view, from, to);
  };
  const cancel = (e) => { if (e.key === "Escape") { e.preventDefault(); stop(); } };

  addEventListener("mousemove", moved);
  addEventListener("mouseup", done);
  addEventListener("keydown", cancel, true);
  addEventListener("blur", stop);
}
