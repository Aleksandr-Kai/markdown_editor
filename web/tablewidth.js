// Ширины колонок. В markdown-таблице записать их негде, поэтому они лежат
// в комментарии перед таблицей: <!-- colwidths: 300,0,120 --> (0 — авто).
// Другие программы такой комментарий не показывают.
const COMMENT = /^<!--\s*colwidths:\s*([\d,\s]+?)\s*-->$/;

/** Таблицы markdown-дерева по порядку, с комментарием перед каждой, если есть. */
function tables(tree) {
  const found = [];
  const walk = (node) => node.children?.forEach((child, i) => {
    if (child.type === "table") {
      const before = node.children[i - 1];
      const match = before?.type === "html" && COMMENT.exec(before.value.trim());
      found.push({
        table: child,
        comment: match ? before : null,
        widths: match ? match[1].split(",").map(Number) : null,
      });
    } else walk(child);
  });
  walk(tree);
  return found;
}

const lineStart = (text, offset) => text.lastIndexOf("\n", offset - 1) + 1;

/** Убирает комментарии из текста: возвращает его и ширины по номерам таблиц. */
export function takeWidths(text, parse) {
  if (!text.includes("colwidths:")) return { text, widths: [] };
  const found = tables(parse(text));
  const widths = found.map((t) => t.widths);
  for (const { comment } of found.reverse()) {
    if (!comment) continue;
    const from = lineStart(text, comment.position.start.offset);
    const end = text.indexOf("\n", comment.position.end.offset);
    // Вместе с пустыми строками после комментария: пишем мы его вплотную к таблице.
    text = text.slice(0, from) + text.slice(end + 1).replace(/^\n+/, "");
  }
  return { text, widths };
}

/** Ширины колонок таблицы документа или null, если все автоматические. */
function widthsOf(table) {
  const widths = [];
  table.firstChild.forEach((cell) => widths.push(cell.attrs.colwidth?.[0] || 0));
  return widths.some(Boolean) ? widths : null;
}

function tableNodes(doc) {
  const found = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "table") return true;
    found.push({ node, pos });
    return false;
  });
  return found;
}

/** Дописывает комментарии к сериализованному тексту документа. */
export function putWidths(text, doc, parse) {
  const widths = tableNodes(doc).map(({ node }) => widthsOf(node));
  if (!widths.some(Boolean)) return text;
  const found = tables(parse(text));
  for (let i = found.length - 1; i >= 0; i--) {
    if (!widths[i]) continue;
    const start = found[i].table.position.start.offset;
    const from = lineStart(text, start);
    const prefix = text.slice(from, start);
    if (!/^[ \t>]*$/.test(prefix)) continue; // таблица на одной строке с маркером списка
    text = `${text.slice(0, from)}${prefix}<!-- colwidths: ${widths[i].join(",")} -->\n`
      + text.slice(from);
  }
  return text;
}

/** Транзакция, задающая ширины загруженным таблицам. */
export function applyWidths(state, widths) {
  const tr = state.tr;
  tableNodes(state.doc).forEach(({ node, pos }, index) => {
    if (!widths[index]) return;
    node.forEach((row, rowOffset) => row.forEach((cell, cellOffset, column) => {
      const width = widths[index][column];
      if (width) tr.setNodeAttribute(pos + 2 + rowOffset + cellOffset, "colwidth", [width]);
    }));
  });
  return tr.setMeta("addToHistory", false);
}
