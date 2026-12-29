// Ширины колонок. В markdown-таблице записать их негде, поэтому они лежат в файле
// заметок: {header, index, widths}, 0 в widths — авто. Таблица узнаётся по строке
// заголовков. Комментарий <!-- colwidths: … --> из прежней версии читается и
// переносится туда же.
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

const headerOf = (table) => {
  const cells = [];
  table.firstChild.forEach((cell) => cells.push(cell.textContent));
  return cells.join(" | ");
};

/** Записи о ширинах для файла заметок. */
export function widthEntries(doc) {
  return tableNodes(doc).flatMap(({ node }, index) => {
    const widths = widthsOf(node);
    return widths ? [{ header: headerOf(node), index, widths }] : [];
  });
}

/** Раскладывает записи по таблицам документа: ширины по номерам таблиц. */
export function matchWidths(doc, entries) {
  const headers = tableNodes(doc).map(({ node }) => headerOf(node));
  const widths = [];
  const rest = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!Array.isArray(entry?.widths)) continue;
    // Сначала по заголовкам, ближайшая по номеру.
    const same = headers.map((h, i) => i)
      .filter((i) => headers[i] === entry.header && !widths[i])
      .sort((a, b) => Math.abs(a - entry.index) - Math.abs(b - entry.index));
    if (same.length) widths[same[0]] = entry.widths.map(Number);
    else rest.push(entry);
  }
  // Заголовок переименовали: остаётся место таблицы и число колонок.
  for (const entry of rest) {
    const columns = headers[entry.index]?.split(" | ").length;
    if (!widths[entry.index] && columns === entry.widths.length)
      widths[entry.index] = entry.widths.map(Number);
  }
  return widths;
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
