// Документ отдельной страницей для экспорта и печати: то, что видно в редакторе,
// без служебных элементов. Всегда в светлых цветах. Комментарии не попадают,
// выделение маркером остаётся.
import katex from "katex";
import { draw } from "./diagram.js";
import { language } from "./i18n.js";

const STYLE = `
:root { color-scheme: light; }
body { font: 11pt/1.6 system-ui, sans-serif; color: #24292f; background: #fff;
  max-width: 800px; margin: 0 auto; padding: 24px; overflow-wrap: break-word; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.2em 0 0.5em; break-after: avoid; }
h1, h2 { border-bottom: 1px solid #d8dbdf; padding-bottom: 0.2em; }
a { color: #1f55c8; }
img, svg { max-width: 100%; height: auto; }
pre { background: #f4f5f7; border-radius: 6px; padding: 12px 14px; white-space: pre-wrap; }
code { font-family: monospace; font-size: 0.95em; }
:not(pre) > code { background: #f4f5f7; border-radius: 4px; padding: 1px 4px; }
blockquote { margin: 0.6em 0; padding-left: 16px; border-left: 3px solid #c8ccd1; color: #57606a; }
table { border-collapse: collapse; margin: 0.8em 0; max-width: 100%; }
th, td { border: 1px solid #c8ccd1; padding: 4px 10px; vertical-align: top; }
th { background: #f4f5f7; }
th p, td p, li p { margin: 0; }
tr, img, pre, .diagram { break-inside: avoid; }
li[data-item-type="task"] { list-style: none; }
li[data-item-type="task"] > input { float: left; margin: 0.4em 0.5em 0 -1.5em; }
.math-block { display: block; text-align: center; margin: 0.8em 0; }
.diagram { text-align: center; margin: 0.8em 0; }
[data-type="html"] { color: #6e7781; font-family: monospace; font-size: 0.9em; }
.note-yellow { background: #fff3a3; } .note-green { background: #c6f0c2; }
.note-blue { background: #c2e2ff; } .note-pink { background: #ffd0e2; }
.hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
.hljs-keyword, .hljs-selector-tag, .hljs-doctag { color: #cf222e; }
.hljs-string, .hljs-regexp { color: #0a3069; }
.hljs-number, .hljs-literal, .hljs-attr, .hljs-attribute, .hljs-meta, .hljs-variable { color: #0550ae; }
.hljs-title, .hljs-section { color: #8250df; }
.hljs-type, .hljs-built_in { color: #953800; }
.hljs-name { color: #116329; }
blockquote.alert { border-left: 4px solid var(--alert); color: inherit; }
.alert-title { display: block; font-weight: 600; color: var(--alert); }
.alert-title svg { width: 1.1em; height: 1.1em; margin-right: 0.4em; vertical-align: -0.2em;
  fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.alert-note { --alert: #0969da; } .alert-tip { --alert: #1a7f37; }
.alert-important { --alert: #8250df; } .alert-warning { --alert: #9a6700; }
.alert-caution { --alert: #cf222e; }
@media print { body { max-width: none; padding: 0; } }
`;

const SERVICE = ".diagram, .img-replace, .img-icon, .math-input, .ProseMirror-widget, "
  + "br.ProseMirror-trailingBreak, img.ProseMirror-separator, pre[data-type='frontmatter']";

const escape = (text) => text.replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Содержимое документа без служебных элементов. */
export async function exportBody(view) {
  const body = view.dom.cloneNode(true);
  body.querySelectorAll(".alert-marker").forEach((e) => e.remove());
  // Заголовок алерта — часть документа, хотя и нарисован редактором.
  body.querySelectorAll(".alert-title").forEach((e) => e.classList.remove("ProseMirror-widget"));
  body.querySelectorAll(SERVICE).forEach((e) => e.remove());

  // Формулы в MathML браузер рисует сам: ни стилей, ни шрифтов KaTeX не нужно.
  for (const math of body.querySelectorAll(".math")) {
    const value = (math.dataset.value || "").replace(/\\\|/g, "|");
    math.innerHTML = katex.renderToString(value, {
      output: "mathml", displayMode: math.classList.contains("math-block"),
      throwOnError: false, trust: false, strict: "ignore", maxExpand: 500,
    });
  }
  for (const pre of body.querySelectorAll("pre.diagram-code")) {
    const figure = document.createElement("div");
    figure.className = "diagram";
    try {
      figure.innerHTML = await draw(pre.textContent, false);
      pre.replaceWith(figure);
    } catch { /* с ошибкой остаётся кодом */ }
  }
  for (const item of body.querySelectorAll('li[data-item-type="task"]')) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.disabled = true;
    if (item.dataset.checked === "true") box.setAttribute("checked", "");
    item.prepend(box);
  }
  // Адрес картинки — как в документе: оболочка сама встроит локальные файлы.
  for (const img of body.querySelectorAll("img[data-src]")) {
    img.setAttribute("src", img.dataset.src);
    img.removeAttribute("data-src");
  }
  body.querySelectorAll(".note-comment").forEach((e) => e.classList.remove("note", "note-comment"));
  body.querySelectorAll("[contenteditable], [draggable], [title='']").forEach((e) => {
    e.removeAttribute("contenteditable");
    e.removeAttribute("draggable");
  });
  return body.innerHTML;
}

export async function exportPage(view, title) {
  return `<!DOCTYPE html>\n<html lang="${language()}">\n<head>\n<meta charset="utf-8">\n`
    + `<meta name="viewport" content="width=device-width, initial-scale=1">\n`
    + `<title>${escape(title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n`
    + `${await exportBody(view)}\n</body>\n</html>\n`;
}
