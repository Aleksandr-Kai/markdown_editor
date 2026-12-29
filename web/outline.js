// Оглавление и переход по ссылкам на разделы («#название»).
import { t } from "./i18n.js";

function headings(doc) {
  const found = [];
  const used = new Map();
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return true;
    // Имя раздела строится так же, как на GitHub.
    const base = node.textContent.trim().toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = used.get(base) || 0;
    used.set(base, n + 1);
    found.push({ pos, level: node.attrs.level, text: node.textContent, slug: n ? `${base}-${n}` : base });
    return false;
  });
  return found;
}

const show = (view, pos) => view.nodeDOM(pos)?.scrollIntoView({ block: "start" });

/** false, если такого раздела нет. */
export function goToAnchor(view, href) {
  let name = href.slice(1);
  try { name = decodeURIComponent(name); } catch { /* не код символа */ }
  const found = headings(view.state.doc).find((h) => h.slug === name.toLowerCase());
  if (found) show(view, found.pos);
  return !!found;
}

/** Прокручивает разметку к заголовку с тем же номером среди строк «#». */
function showInSource(box, index) {
  let fenced = false;
  let seen = 0;
  const lines = box.value.split("\n");
  for (let line = 0, at = 0; line < lines.length; at += lines[line++].length + 1) {
    if (/^\s*(```|~~~)/.test(lines[line])) fenced = !fenced;
    if (fenced || !/^#{1,6}(\s|$)/.test(lines[line]) || seen++ !== index) continue;
    box.focus();
    box.setSelectionRange(at, at);
    box.scrollTop = line * parseFloat(getComputedStyle(box).lineHeight);
    return;
  }
}

export function outline({ view, source }) {
  const panel = document.getElementById("outline");
  let shown = "";

  function render() {
    if (panel.hidden) return;
    const list = headings(view().state.doc);
    const same = JSON.stringify(list.map((h) => [h.level, h.text]));
    if (same === shown) return;
    shown = same;
    panel.replaceChildren(...list.map((heading, index) => {
      const item = document.createElement("button");
      item.textContent = heading.text || "—";
      item.style.paddingLeft = `${8 + (heading.level - 1) * 12}px`;
      item.addEventListener("mousedown", (e) => e.preventDefault());
      item.addEventListener("click", () => {
        const box = source();
        if (box) showInSource(box, index);
        // Позиция берётся заново: текст выше мог измениться.
        else show(view(), headings(view().state.doc)[index]?.pos);
      });
      return item;
    }));
    if (!list.length) panel.textContent = t("Заголовков нет");
  }

  return {
    toggle() {
      panel.hidden = !panel.hidden;
      shown = "";
      render();
    },
    refresh: render,
  };
}
