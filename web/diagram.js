// Диаграммы Mermaid: блок кода «mermaid» показывается рисунком. Документ не меняется:
// это по-прежнему блок кода, а код виден, пока курсор в нём.
import { t } from "./i18n.js";
import { strict } from "./strict.js";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

let loading = null;
let queue = Promise.resolve(); // mermaid не рисует две диаграммы сразу
let count = 0;
const drawn = new Map(); // тема и текст → SVG

/** Библиотека большая, поэтому загружается при первой диаграмме. */
function library() {
  return (loading ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "mermaid.js";
    script.onload = () => resolve(window.mermaid);
    script.onerror = () => reject(new Error(t("не загрузилась библиотека Mermaid")));
    document.head.append(script);
  }));
}

function darkTheme() {
  const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number);
  return 0.3 * r + 0.59 * g + 0.11 * b < 128;
}

export async function draw(source, dark) {
  const mermaid = await library();
  // Документ может быть чужим: strict запрещает скрипты и разметку в подписях.
  mermaid.initialize({
    startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true,
    theme: dark ? "dark" : "default",
  });
  return (await mermaid.render(`mermaid-${++count}`, source)).svg;
}

function figure(source, dark, previous, edit) {
  const dom = document.createElement("div");
  dom.className = "diagram";
  dom.contentEditable = "false";
  dom.title = t("Щелчок показывает код диаграммы");
  dom.addEventListener("mousedown", (event) => { event.preventDefault(); edit(); });
  const id = `${dark}\n${source}`;
  if (drawn.has(id)) {
    dom.innerHTML = drawn.get(id);
    return dom;
  }
  // Пока код набирается, остаётся прежний рисунок.
  if (previous) dom.innerHTML = previous;
  else dom.textContent = t("Диаграмма…");
  setTimeout(() => {
    if (!dom.isConnected) return; // набрали дальше, этот текст уже не нужен
    queue = queue.then(async () => {
      try {
        const svg = await draw(source, dark);
        if (drawn.size > 100) drawn.clear();
        drawn.set(id, svg);
        dom.innerHTML = svg;
      } catch (error) {
        dom.textContent = t("Диаграмма не построена: {}", error.message.split("\n").slice(0, 3).join(" "));
      }
    });
  }, 300);
  return dom;
}

export const diagrams = $prose(() => {
  const last = []; // прежний рисунок каждой диаграммы по порядку
  return new Plugin({
    props: {
      decorations(state) {
        const found = [];
        let index = 0;
        const dark = darkTheme();
        state.doc.descendants((node, pos) => {
          if (strict.on) return false;
          if (node.type.name !== "code_block") return true;
          if (node.attrs.language?.toLowerCase() !== "mermaid" || !node.textContent.trim())
            return false;
          const number = index++;
          const end = pos + node.nodeSize;
          const { from, to } = state.selection;
          const editing = from > pos && to < end;
          found.push(Decoration.node(pos, end,
            { class: editing ? "diagram-code" : "diagram-code folded" }));
          found.push(Decoration.widget(end, (view, getPos) => {
            const dom = figure(node.textContent, dark, last[number], () => {
              const at = getPos();
              if (at == null) return;
              view.dispatch(view.state.tr.setSelection(
                TextSelection.near(view.state.doc.resolve(at - 1), -1)).scrollIntoView());
              view.focus();
            });
            new MutationObserver(() => {
              if (dom.querySelector("svg")) last[number] = dom.innerHTML;
            }).observe(dom, { childList: true });
            return dom;
          }, { key: `diagram ${dark} ${node.textContent}`, side: -1, ignoreSelection: true }));
          return false;
        });
        return DecorationSet.create(state.doc, found);
      },
    },
  });
});
