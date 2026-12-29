// Просмотр картинок из HTML-тегов <img>: значок рядом с тегом, миниатюра при
// задержке мыши и простой просмотрщик по щелчку.
import { t } from "./i18n.js";
const IMG_TAG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" '
  + 'stroke-width="1.4"><rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.5"/>'
  + '<circle cx="5.6" cy="6.2" r="1.2"/><path d="M2.5 12l3.8-3.6 2.4 2.2 2-1.8 3 2.8"/></svg>';
const DELAY = 450;

let hint = null;
let timer = 0;

/** Режет HTML на текст и адреса картинок: значок встаёт сразу после своего тега. */
export function splitImages(html) {
  const parts = [];
  let end = 0;
  for (const match of html.matchAll(IMG_TAG)) {
    // Документ из DOMParser ничего не загружает и не выполняет.
    const img = new DOMParser().parseFromString(match[0], "text/html").querySelector("img");
    const src = img?.getAttribute("src");
    if (!src) continue;
    const next = match.index + match[0].length;
    parts.push({ text: html.slice(end, next), src, alt: img.getAttribute("alt") || "" });
    end = next;
  }
  parts.push({ text: html.slice(end) });
  return parts;
}

function picture(url, alt, box) {
  const img = document.createElement("img");
  img.alt = alt;
  img.onerror = () => box.replaceChildren(t("Картинка не найдена: {}", decodeURI(url)));
  img.src = url;
  box.append(img);
  return img;
}

export function hideHint() {
  clearTimeout(timer);
  hint?.remove();
  hint = null;
}

function showHint(anchor, url, alt) {
  hideHint();
  hint = document.createElement("div");
  hint.className = "img-hint";
  document.body.append(hint);
  const place = () => {
    if (!hint) return;
    const at = anchor.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = hint;
    hint.style.left = `${Math.max(8, Math.min(at.left, innerWidth - w - 8))}px`;
    // Под значком, а если не помещается — над ним.
    const below = at.bottom + 6;
    hint.style.top = `${below + h > innerHeight ? Math.max(8, at.top - h - 6) : below}px`;
  };
  picture(url, alt, hint).onload = place;
  place();
}

export function openViewer(url, alt) {
  hideHint();
  const back = document.activeElement;
  const viewer = document.createElement("div");
  viewer.className = "img-viewer";
  viewer.tabIndex = -1;
  const img = picture(url, alt, viewer);
  const close = document.createElement("button");
  close.className = "close";
  close.textContent = "✕";
  close.title = t("Закрыть (Esc)");
  viewer.append(close);
  const done = () => {
    removeEventListener("keydown", keys, true);
    viewer.remove();
    back?.focus();
  };
  const keys = (event) => {
    if (event.key === "Escape") done();
    // Пока открыт просмотрщик, клавиши не должны править документ.
    if (!event.ctrlKey && !event.metaKey) { event.preventDefault(); event.stopPropagation(); }
  };
  viewer.onclick = (event) => {
    if (event.target === img) viewer.classList.toggle("actual");
    else done();
  };
  addEventListener("keydown", keys, true);
  document.body.append(viewer);
  viewer.focus();
}

/** resolve вызывается в момент показа: папка документа могла измениться. */
export function imageIcon(src, alt, resolve) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "img-icon";
  button.contentEditable = "false";
  button.setAttribute("aria-label", t("Показать картинку {}", src));
  button.innerHTML = ICON;
  button.onmousedown = (event) => event.preventDefault();
  button.onmouseenter = () => {
    timer = setTimeout(() => showHint(button, resolve(src), alt), DELAY);
  };
  button.onmouseleave = hideHint;
  button.onclick = (event) => {
    event.preventDefault();
    openViewer(resolve(src), alt);
  };
  return button;
}

const REPLACE = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" '
  + 'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M2.5 6h10l-2.8-2.8M13.5 10h-10l2.8 2.8"/></svg>';

/** Кнопка в углу картинки: выбрать другой файл вместо этого. */
export function replaceButton(onclick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "img-replace";
  button.contentEditable = "false";
  button.title = t("Заменить картинку");
  button.setAttribute("aria-label", button.title);
  button.innerHTML = REPLACE;
  button.onmousedown = (event) => event.preventDefault();
  button.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    onclick();
  };
  return button;
}
