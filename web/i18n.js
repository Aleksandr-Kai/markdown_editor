// Язык интерфейса: тексты в коде русские, словарь общий с оболочками.
import EN from "./en.json";

let words = null; // null — русский

export function t(text, ...args) {
  const found = words?.[text] ?? text;
  let i = 0;
  return args.length ? found.replace(/\{\}/g, () => args[i++]) : found;
}

export const language = () => (words ? "en" : "ru");

/** Переводит уже построенную часть интерфейса. Документ сюда не передаётся. */
export function setLanguage(name, roots) {
  words = name === "en" ? EN : null;
  document.documentElement.lang = language();
  if (!words) return;
  const swap = (value) => words[value] ?? value;
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const text = node.textContent.trim();
      if (words[text]) node.textContent = node.textContent.replace(text, words[text]);
    }
    for (const element of [root, ...root.querySelectorAll("*")])
      for (const name of ["title", "placeholder", "aria-label"])
        if (element.hasAttribute(name))
          element.setAttribute(name, swap(element.getAttribute(name)));
  }
}
