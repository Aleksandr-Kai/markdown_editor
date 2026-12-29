// Слой под полем разметки: невидимая копия его текста. Перенесённая строка занимает
// в нём столько же места, поэтому номера встают напротив начала строк, а подсветка —
// точно под нужными словами.

export function sourceLayer(box, layer) {
  let numbers = false;
  let active = false; // нужна ли подсветка (двойной вид)
  let range = null; // [начало, конец] в тексте

  function refresh() {
    const pane = box.parentElement;
    pane.classList.toggle("numbered", numbers);
    layer.classList.toggle("numbers", numbers);
    layer.hidden = !numbers && !active;
    if (layer.hidden || pane.hidden) return;
    const lines = box.value.split("\n");
    while (layer.childElementCount > lines.length) layer.lastChild.remove();
    let at = 0;
    lines.forEach((text, i) => {
      const line = layer.children[i] || layer.appendChild(document.createElement("div"));
      const content = text || "\u200b"; // пустая строка тоже имеет высоту
      const from = range ? Math.max(range[0] - at, 0) : 0;
      const to = range ? Math.min(range[1] - at, text.length) : 0;
      at += text.length + 1;
      const wanted = from < to ? `${from} ${to} ${content}` : content;
      if (line.dataset.shown === wanted) return;
      line.dataset.shown = wanted;
      line.textContent = content;
      if (from < to) {
        const mark = document.createElement("mark");
        mark.textContent = text.slice(from, to);
        line.replaceChildren(text.slice(0, from), mark, text.slice(to));
      }
    });
    // Ширина без полосы прокрутки, иначе переносы разойдутся.
    layer.style.width = `${box.clientWidth}px`;
    layer.style.height = `${box.clientHeight}px`;
    layer.scrollTop = box.scrollTop;
  }

  /** Где на экране знак: ищется в копии текста, у самого поля это не спросить. */
  function place(offset) {
    if (layer.hidden) return null;
    const lines = box.value.slice(0, offset).split("\n");
    const line = layer.children[lines.length - 1];
    if (!line) return null;
    let column = lines.at(-1).length;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); column -= node.length) {
      if (column > node.length) continue;
      const at = document.createRange();
      at.setStart(node, column);
      return (at.getClientRects()[0] ?? line.getBoundingClientRect()).top;
    }
    return line.getBoundingClientRect().top;
  }

  box.addEventListener("input", refresh);
  box.addEventListener("scroll", () => { layer.scrollTop = box.scrollTop; });
  new ResizeObserver(refresh).observe(box);

  return {
    refresh,
    show(value) { numbers = value; refresh(); },
    /** Подсвечивает часть текста (только в двойном виде). */
    mark(next, enabled) {
      if (String(next) === String(range) && enabled === active) return;
      range = next;
      active = enabled;
      refresh();
    },
    /** Высота на экране знака с номером offset. */
    top: (offset) => place(offset),
    /** Прокручивает поле так, чтобы знак offset встал на высоту y экрана. */
    scrollTo(offset, y) {
      const at = place(offset);
      if (at === null) return;
      box.scrollTop += at - y;
      layer.scrollTop = box.scrollTop;
    },
  };
}
