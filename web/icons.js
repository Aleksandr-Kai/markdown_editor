// Значки из общего с GTK набора: линии в цвет текста.
import ICONS from "./icons.json";

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  const solid = ICONS[`${name}-fill`]; // у некоторых значков есть закрашенная часть
  if (solid) {
    const filled = document.createElementNS(ns, "path");
    filled.setAttribute("d", solid);
    filled.setAttribute("class", "solid");
    svg.append(filled);
  }
  return svg;
}
