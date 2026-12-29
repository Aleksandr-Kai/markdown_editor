import "@milkdown/kit/prose/view/style/prosemirror.css";
import "@milkdown/kit/prose/tables/style/tables.css";
import "katex/dist/katex.min.css";
import "./style.css";
import { start } from "./editor.js";
import { buildToolbar } from "./toolbar.js";

// У GTK-оболочки инструменты свои, остальным нужна панель внутри страницы.
if (!window.webkit?.messageHandlers?.host) buildToolbar();
start(document.getElementById("editor"));
