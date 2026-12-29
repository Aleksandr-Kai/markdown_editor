// Поле разметки: своя история отмены и вырезание строки. Клавиши узнаются
// по e.code, поэтому работают и в русской раскладке.

export function sourceEditor(box, changed) {
  let undone = [];
  let redone = [];
  let lastType = "";
  let lastTime = 0;

  const snapshot = () => ({ value: box.value, start: box.selectionStart, end: box.selectionEnd });
  const push = () => {
    if (undone.at(-1)?.value !== box.value) undone.push(snapshot());
    if (undone.length > 500) undone.shift();
    redone = [];
  };
  const step = (from, to) => {
    const state = from.pop();
    if (!state) return;
    to.push(snapshot());
    box.value = state.value;
    box.setSelectionRange(state.start, state.end);
    lastType = "";
    changed();
  };
  const undo = () => step(undone, redone);
  const redo = () => step(redone, undone);

  /** Без выделения Ctrl+X забирает в буфер всю строку с курсором. */
  function cutLine() {
    const { value, selectionStart: at } = box;
    let from = value.lastIndexOf("\n", at - 1) + 1;
    let to = value.indexOf("\n", at);
    if (to >= 0) to += 1;
    else {
      to = value.length;
      if (from > 0) from -= 1; // последняя строка уходит вместе с переводом перед ней
    }
    if (from === to) return;
    push();
    lastType = "";
    box.setSelectionRange(from, to);
    if (!document.execCommand("cut")) {
      navigator.clipboard?.writeText(value.slice(from, to));
      box.setRangeText("", from, to, "end");
    }
    changed();
  }

  box.addEventListener("beforeinput", (e) => {
    if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
      e.preventDefault();
      return e.inputType === "historyUndo" ? undo() : redo();
    }
    if (e.inputType === "deleteByCut") return push();
    // Набор подряд отменяется словами, а не по букве.
    const same = e.inputType === lastType && Date.now() - lastTime < 1000
      && !/\s/.test(e.data ?? "") && box.selectionStart === box.selectionEnd;
    if (!same) push();
    lastType = e.inputType;
    lastTime = Date.now();
  });
  box.addEventListener("input", changed);
  box.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.code === "KeyZ") e.shiftKey ? redo() : undo();
    else if (e.code === "KeyY") redo();
    else if (e.code === "KeyX" && !e.shiftKey && box.selectionStart === box.selectionEnd) cutLine();
    else return;
    e.preventDefault();
  });

  return {
    undo,
    redo,
    /** Текст пришёл извне (открыт файл, правка в документе): история не о нём. */
    reset() { undone = []; redone = []; lastType = ""; },
  };
}
