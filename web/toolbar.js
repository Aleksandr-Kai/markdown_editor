// Панель инструментов для Windows и macOS (в Linux её заменяют виджеты GTK).
import { t } from "./i18n.js";
import { onState, send } from "./editor.js";
import { icon } from "./icons.js";


const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const run = (name, arg) => window.md.run(name, arg);

export function buildToolbar() {
  const bar = document.getElementById("toolbar");
  const status = document.getElementById("status");
  const toggles = {};
  let last = {};

  const button = (label, title, action, className = "") =>
    el("button", {
      textContent: label, title, className,
      // Не отбираем фокус и выделение у редактора.
      onmousedown: (e) => e.preventDefault(),
      onclick: action,
    });
  const iconic = (name, title, action) => {
    const made = button("", title, action);
    made.append(icon(name));
    made.setAttribute("aria-label", title);
    return made;
  };
  const tool = (name, title, command = name, image = name) =>
    (toggles[name] = iconic(image, title, () => run(command)));
  const divider = () => el("span", { className: "divider" });
  const group = (...items) => el("span", { className: "group" }, ...items);

  const popover = el("div", { className: "popover", hidden: true });
  document.body.append(popover);
  function ask(anchor, fields, apply) {
    const inputs = fields.map(([name, label, value, type = "text"]) =>
      Object.assign(el("input", { type, name, value }), { placeholder: label, title: label }));
    const form = el("form", {
      onsubmit: (e) => {
        e.preventDefault();
        popover.hidden = true;
        apply(Object.fromEntries(inputs.map((i) =>
          [i.name, i.type === "number" ? Number(i.value) : i.value])));
      },
    }, ...fields.map((f, i) => el("label", {}, f[1], inputs[i])),
    el("button", { textContent: t("Вставить") }));
    popover.replaceChildren(form);
    if (inputs[0].name === "src") {
      inputs[0].parentElement.after(el("button", {
        type: "button", textContent: t("Выбрать файл…"),
        onclick: () => send({ type: "pick-image" }),
      }));
    }
    popover.hidden = false;
    const box = anchor.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.min(box.left, innerWidth - popover.offsetWidth - 8)}px`;
    inputs[0].focus();
  }
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) { popover.hidden = true; window.md.focus(); }
    const key = (e.ctrlKey || e.metaKey) && e.code;
    const file = { KeyP: "print", KeyN: "new", KeyO: !e.shiftKey && "open", KeyS: e.shiftKey ? "save-as" : "save" }[key];
    if (file) { e.preventDefault(); send({ type: "file", action: file }); }
    if (e.key === "F1") { e.preventDefault(); send({ type: "file", action: "help" }); }
  });
  addEventListener("mousedown", (e) => {
    if (!popover.contains(e.target)) popover.hidden = true;
  });

  const link = iconic("link", t("Ссылка (Ctrl+K)"), () => askLink());
  const askLink = () => ask(link,
    [["href", t("Адрес"), last.link ?? "https://"], ["text", t("Текст"), last.selection ?? ""]],
    (v) => run("link", v));
  const image = iconic("image", t("Картинка"), () => ask(image,
    [["src", t("Путь или адрес"), ""], ["alt", t("Описание"), ""]], (v) => run("image", v)));
  // Оболочка возвращает сюда путь к выбранному файлу.
  window.imagePicked = (src) => {
    if (popover.hidden || !popover.querySelector("[name=src]")) image.click();
    popover.querySelector("[name=src]").value = src;
  };
  // Действия с таблицей под курсором показываются в меню под кнопкой «Вставить».
  const tableActions = el("div", { className: "table-actions" },
    ...[[["rowBefore", t("+ строка выше")], ["rowAfter", t("+ строка ниже")]],
      [["colBefore", t("+ столбец слева")], ["colAfter", t("+ столбец справа")]],
      [["rowDelete", t("− строка")], ["colDelete", t("− столбец")]]].map((row) => el("div", {},
      ...row.map(([name, label]) => button(label, label, () => act(name))))),
    el("div", {}, ...[["left", t("по левому")], ["center", t("по центру")], ["right", t("по правому")]]
      .map(([value, label]) => button(label, t("Выравнивание столбца"), () => act("align", value)))),
    el("div", {}, button(t("Удалить таблицу"), t("Удалить таблицу"), () => act("tableDelete"))));
  const act = (name, arg) => { popover.hidden = true; run(name, arg); };
  const table = iconic("table", t("Таблица"), () => {
    ask(table, [["rows", t("Строк"), "3", "number"], ["cols", t("Столбцов"), "3", "number"]],
      (v) => run("table", { rows: clamp(v.rows, 2), cols: clamp(v.cols, 1) }));
    popover.querySelector("form button").disabled = !!last.table;
    for (const node of tableActions.querySelectorAll("button")) node.disabled = !last.table;
    popover.append(tableActions);
  });
  const marker = iconic("marker", t("Маркер (Ctrl+Shift+M — жёлтым)"), () => {
    const pick = (label, color) => button(label, label, () => {
      popover.hidden = true;
      run("highlight", color);
    });
    popover.replaceChildren(el("div", { className: "recent" },
      pick(t("Жёлтый"), "yellow"), pick(t("Зелёный"), "green"), pick(t("Голубой"), "blue"),
      pick(t("Розовый"), "pink"), pick(t("Убрать маркер"), null)));
    popover.hidden = false;
    const box = marker.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  });
  const alert = iconic("alert", t("Алерт: цветной блок GitHub"), () => {
    const pick = (label, kind) => {
      const item = button(label, label, () => {
        popover.hidden = true;
        run("alert", kind);
      }, "with-icon");
      item.prepend(icon(kind));
      return item;
    };
    popover.replaceChildren(el("div", { className: "recent" },
      pick(t("Заметка"), "note"), pick(t("Совет"), "tip"), pick(t("Важно"), "important"),
      pick(t("Внимание"), "warning"), pick(t("Осторожно"), "caution")));
    popover.hidden = false;
    const box = alert.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  });
  const clamp = (n, min) => Math.min(Math.max(Math.round(n) || min, min), 50);

  const block = el("select", {
    title: t("Стиль абзаца (Ctrl+0…6)"),
    onchange: () => run("heading", Number(block.value)),
  }, ...[t("Обычный текст"), 1, 2, 3, 4, 5, 6].map((v, i) =>
    el("option", { value: i, textContent: i ? t("Заголовок {}", v) : v })));

  const file = (action, title, image = action) =>
    iconic(image, title, () => send({ type: "file", action }));

  const recent = file("recent", t("Недавние файлы"));
  const about = file("about", t("О программе"), "note");
  window.showAbout = (lines, repository) => {
    const link = el("a", {
      href: repository, textContent: t("Репозиторий проекта"),
      // Страницу редактора не покидаем: ссылку открывает оболочка.
      onclick: (e) => { e.preventDefault(); send({ type: "open-link", href: repository }); },
    });
    popover.replaceChildren(el("div", { className: "about" },
      el("strong", { textContent: "Markdown Editor" }), ...lines.map((line) => el("span", { textContent: line })),
      ...(repository ? [link] : [])));
    popover.hidden = false;
    const box = about.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  };

  // Список присылает оболочка.
  window.showRecent = (items) => {
    const choose = (message) => { popover.hidden = true; send(message); };
    popover.replaceChildren(el("div", { className: "recent" },
      ...items.map(([path, label]) =>
        button(label, path, () => choose({ type: "open-recent", path }))),
      items.length ? button(t("Очистить список"), "", () => choose({ type: "clear-recent" }))
        : el("span", { textContent: t("Список пуст") })));
    popover.hidden = false;
    const box = recent.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.min(box.left, innerWidth - popover.offsetWidth - 8)}px`;
  };

  const help = file("help", t("Справка (F1)"));
  window.showHelp = (sections) => {
    popover.replaceChildren(el("div", { className: "help" },
      ...sections.flatMap(([title, rows]) => [el("strong", { textContent: title }),
        ...rows.flatMap(([keys, action]) =>
          [el("span", { textContent: keys }), el("span", { textContent: action })])])));
    popover.hidden = false;
    popover.style.top = `${help.getBoundingClientRect().bottom + 4}px`;
    popover.style.left = `${Math.max(8, (innerWidth - popover.offsetWidth) / 2)}px`;
  };

  const settings = iconic("settings", t("Настройки"), () => {
    const current = document.documentElement.dataset.theme
      ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const choice = (value, label) => button(label, t("{} тема", label), () => {
      window.md.setTheme(value);
      send({ type: "theme", value });
      popover.hidden = true;
    }, current === value ? "on" : "");
    const row = (image, title, ...controls) =>
      el("div", { className: "row" }, icon(image), el("span", { textContent: title }), ...controls);
    const option = (name, message, value) => {
      window.md.setOptions({ [name]: value });
      send({ type: message, value });
    };
    const toggle = (name, message) => el("input", {
      type: "checkbox", checked: window.md.options[name],
      onchange: (e) => option(name, message, e.target.checked),
    });
    const languageSelect = () => el("select", {
      onchange: (e) => option("languageChoice", "language", e.target.value),
    }, ...[["system", t("Как в системе")], ["ru", "Русский"], ["en", "English"]].map(
      ([value, textContent]) => el("option", {
        value, textContent, selected: value === window.md.options.languageChoice,
      })));
    const size = el("output", { textContent: t("{} пт", window.md.options.fontSize) });
    const resize = (step) => {
      const value = Math.min(28, Math.max(8, window.md.options.fontSize + step));
      option("fontSize", "font-size", value);
      size.textContent = t("{} пт", value);
    };
    popover.replaceChildren(el("div", { className: "settings-card" },
      el("strong", { textContent: t("Внешний вид") }),
      row("language", t("Язык"), languageSelect()),
      el("small", { textContent: t("Вступит в силу после перезапуска программы") }),
      row("theme", t("Тема"), choice("light", t("Светлая")), choice("dark", t("Тёмная"))),
      row("font", t("Размер шрифта"), iconic("minus", t("Меньше"), () => resize(-1)), size,
        iconic("plus", t("Больше"), () => resize(1))),
      el("strong", { textContent: t("Запуск") }),
      row("recent", t("Открывать последний файл при запуске"), toggle("reopenLast", "reopen-last")),
      el("strong", { textContent: t("Редактор") }),
      row("strict", t("Только стандартный markdown"), toggle("strict", "strict")),
      el("small", { textContent: t("Расширения показываются как текст; маркер и комментарии выключены") }),
      row("numbers", t("Номера строк в разметке"), toggle("lineNumbers", "line-numbers")),
      row("columns", t("Менять ширину колонок мышью"), toggle("resizeColumns", "resize-columns"))));
    popover.hidden = false;
    const box = settings.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  });

  // Одна кнопка в строке состояния: text → md → text|md → text.
  const counters = el("span");
  const views = el("span", { className: "views" });
  const viewButtons = {};
  const setView = (name) => {
    window.md.setView(name);
    for (const [mode, made] of Object.entries(viewButtons))
      made.classList.toggle("on", mode === window.md.getView());
  };
  for (const [mode, image, title] of [["rich", "view-text", t("Документ")],
    ["split", "view-split", t("Оба рядом (Ctrl+\\)")], ["source", "view-md", t("Разметка (Ctrl+/)")]]) {
    const made = button("", title, () => setView(mode), mode === "rich" ? "on" : "");
    made.append(icon(image));
    made.setAttribute("aria-label", title);
    views.append((viewButtons[mode] = made));
  }
  status.append(counters, views);
  addEventListener("keydown", (e) => {
    const name = (e.ctrlKey || e.metaKey) && { Slash: "source", Backslash: "split" }[e.code];
    if (name) { e.preventDefault(); setView(window.md.getView() === name ? "rich" : name); }
  });

  // Слева стандартный markdown, дальше общепринятые расширения, в конце своё.
  bar.append(
    group(file("new", t("Новый (Ctrl+N)")), file("open", t("Открыть (Ctrl+O)")), recent,
      file("save", t("Сохранить (Ctrl+S)"))),
    group(file("pack", t("Документ и связанные файлы в один zip")),
      file("export-html", t("Экспорт в HTML"), "export"),
      file("print", t("Печать и сохранение в PDF (Ctrl+P)"))),
    group(iconic("undo", t("Отменить (Ctrl+Z)"), () => run("undo")),
      iconic("redo", t("Повторить (Ctrl+Shift+Z)"), () => run("redo"))),
    group(iconic("search", t("Поиск и замена (Ctrl+F, Ctrl+H)"), () => window.md.find(true)),
      iconic("outline", t("Оглавление (Ctrl+Shift+O)"), () => window.md.toggleOutline())),
    divider(),
    group(block),
    group(tool("bold", t("Жирный (Ctrl+B)")), tool("italic", t("Курсив (Ctrl+I)")),
      tool("code", t("Код в строке (Ctrl+E)")),
      iconic("clear", t("Убрать форматирование"), () => run("clear"))),
    group(tool("bullet", t("Маркированный список")), tool("ordered", t("Нумерованный список")),
      iconic("outdent", t("Уменьшить вложенность (Shift+Tab)"), () => run("outdent")),
      iconic("indent", t("Увеличить вложенность (Tab)"), () => run("indent"))),
    group(tool("quote", t("Цитата")), tool("codeblock", t("Блок кода"))),
    group(link, image, iconic("hr", t("Горизонтальная черта"), () => run("hr"))),
    divider(),
    group(tool("strike", t("Зачёркнутый")), tool("task", t("Список задач")), table),
    group(iconic("math", t("Формула в строке (Ctrl+Alt+F)"), () => run("math")),
      iconic("math-block", t("Формула отдельным блоком"), () => run("mathBlock")),
      iconic("diagram", t("Диаграмма Mermaid"), () => run("diagram")),
      alert),
    divider(),
    group(marker, iconic("comment", t("Комментарий к выделенному (Ctrl+Alt+M)"),
      () => run("comment"))),
    group(settings, help, about),
  );

  // От второй черты до настроек — расширения и свои функции.
  const items = [...bar.children];
  const second = items.filter((node) => node.classList.contains("divider"))[1];
  for (const node of items.slice(items.indexOf(second), -1)) node.classList.add("extra");

  bar.hidden = status.hidden = false;
  onState((state, request) => {
    if (request === "link") return askLink();
    last = state;
    for (const name of ["bold", "italic", "strike", "code", "quote"])
      toggles[name].classList.toggle("on", state[name]);
    for (const name of ["bullet", "ordered", "task"])
      toggles[name].classList.toggle("on", state.list === name);
    toggles.codeblock.classList.toggle("on", state.block === "code");
    block.value = state.block.startsWith("h") ? state.block[1] : 0;
    // В разметке не действуют только кнопки оформления: от первой черты до настроек.
    const items = [...bar.children];
    const first = items.findIndex((node) => node.classList.contains("divider"));
    for (const node of items.slice(first, -1)) node.inert = !state.tools;
    const attached = [state.images && t("картинки — {}", state.images), state.notes && t("заметки")]
      .filter(Boolean).join(", ");
    counters.textContent = t("Слов: {}   |   Знаков: {}", state.words, state.chars)
      + (attached ? t("   |   Связанные файлы: {}", attached) : "")
      + (state.dirty ? t("   |   Есть несохранённые изменения") : "");
  });
}
