// Панель инструментов для Windows и macOS (в Linux её заменяют виджеты GTK).
import { onState, send } from "./editor.js";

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
  const tool = (name, label, title, className) =>
    (toggles[name] = button(label, title, () => run(name), className));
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
    el("button", { textContent: "Вставить" }));
    popover.replaceChildren(form);
    if (inputs[0].name === "src") {
      inputs[0].parentElement.after(el("button", {
        type: "button", textContent: "Выбрать файл…",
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
    const file = { KeyN: "new", KeyO: "open", KeyS: e.shiftKey ? "save-as" : "save" }[key];
    if (file) { e.preventDefault(); send({ type: "file", action: file }); }
    if (e.key === "F1") { e.preventDefault(); send({ type: "file", action: "help" }); }
  });
  addEventListener("mousedown", (e) => {
    if (!popover.contains(e.target)) popover.hidden = true;
  });

  const link = button("Ссылка", "Ссылка (Ctrl+K)", () => askLink());
  const askLink = () => ask(link,
    [["href", "Адрес", last.link ?? "https://"], ["text", "Текст", last.selection ?? ""]],
    (v) => run("link", v));
  const image = button("Картинка", "Картинка", () => ask(image,
    [["src", "Путь или адрес", ""], ["alt", "Описание", ""]], (v) => run("image", v)));
  // Оболочка возвращает сюда путь к выбранному файлу.
  window.imagePicked = (src) => {
    if (popover.hidden || !popover.querySelector("[name=src]")) image.click();
    popover.querySelector("[name=src]").value = src;
  };
  // Действия с таблицей под курсором показываются в меню под кнопкой «Вставить».
  const tableActions = el("div", { className: "table-actions" },
    ...[[["rowBefore", "+ строка выше"], ["rowAfter", "+ строка ниже"]],
      [["colBefore", "+ столбец слева"], ["colAfter", "+ столбец справа"]],
      [["rowDelete", "− строка"], ["colDelete", "− столбец"]]].map((row) => el("div", {},
      ...row.map(([name, label]) => button(label, label, () => act(name))))),
    el("div", {}, ...[["left", "по левому"], ["center", "по центру"], ["right", "по правому"]]
      .map(([value, label]) => button(label, "Выравнивание столбца", () => act("align", value)))),
    el("div", {}, button("Удалить таблицу", "Удалить таблицу", () => act("tableDelete"))));
  const act = (name, arg) => { popover.hidden = true; run(name, arg); };
  const table = button("Таблица", "Таблица", () => {
    ask(table, [["rows", "Строк", "3", "number"], ["cols", "Столбцов", "3", "number"]],
      (v) => run("table", { rows: clamp(v.rows, 2), cols: clamp(v.cols, 1) }));
    popover.querySelector("form button").disabled = !!last.table;
    for (const node of tableActions.querySelectorAll("button")) node.disabled = !last.table;
    popover.append(tableActions);
  });
  const marker = button("Маркер", "Выделить маркером (Ctrl+Shift+M — жёлтым)", () => {
    const pick = (label, color) => button(label, label, () => {
      popover.hidden = true;
      run("highlight", color);
    });
    popover.replaceChildren(el("div", { className: "recent" },
      pick("Жёлтый", "yellow"), pick("Зелёный", "green"), pick("Голубой", "blue"),
      pick("Розовый", "pink"), pick("Убрать маркер", null)));
    popover.hidden = false;
    const box = marker.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  });
  const clamp = (n, min) => Math.min(Math.max(Math.round(n) || min, min), 50);

  const block = el("select", {
    title: "Стиль абзаца (Ctrl+0…6)",
    onchange: () => run("heading", Number(block.value)),
  }, ...["Обычный текст", 1, 2, 3, 4, 5, 6].map((v, i) =>
    el("option", { value: i, textContent: i ? `Заголовок ${v}` : v })));

  const file = (label, action, title) =>
    button(label, title, () => send({ type: "file", action }));

  const recent = file("Недавние", "recent", "Недавние файлы");
  const about = file("О программе", "about", "О программе");
  window.showAbout = (lines, repository) => {
    const link = el("a", {
      href: repository, textContent: "Репозиторий проекта",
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
      items.length ? button("Очистить список", "", () => choose({ type: "clear-recent" }))
        : el("span", { textContent: "Список пуст" })));
    popover.hidden = false;
    const box = recent.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.min(box.left, innerWidth - popover.offsetWidth - 8)}px`;
  };

  const help = file("Справка", "help", "Справка (F1)");
  window.showHelp = (sections) => {
    popover.replaceChildren(el("div", { className: "help" },
      ...sections.flatMap(([title, rows]) => [el("strong", { textContent: title }),
        ...rows.flatMap(([keys, action]) =>
          [el("span", { textContent: keys }), el("span", { textContent: action })])])));
    popover.hidden = false;
    popover.style.top = `${help.getBoundingClientRect().bottom + 4}px`;
    popover.style.left = `${Math.max(8, (innerWidth - popover.offsetWidth) / 2)}px`;
  };

  const settings = button("Настройки", "Настройки", () => {
    const current = document.documentElement.dataset.theme
      ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const choice = (value, label) => button(label, `${label} тема`, () => {
      window.md.setTheme(value);
      send({ type: "theme", value });
      popover.hidden = true;
    }, current === value ? "on" : "");
    popover.replaceChildren(el("div", { className: "settings" },
      el("span", { textContent: "Тема" }), choice("light", "Светлая"), choice("dark", "Тёмная")),
    el("label", {}, "Менять ширину колонок мышью", el("input", {
      type: "checkbox", checked: window.md.options.resizeColumns,
      onchange: (e) => {
        window.md.setOptions({ resizeColumns: e.target.checked });
        send({ type: "resize-columns", value: e.target.checked });
      },
    })));
    popover.hidden = false;
    const box = settings.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8))}px`;
  });

  // Одна кнопка в строке состояния: text → md → text|md → text.
  const VIEWS = { rich: "text", source: "md", split: "text|md" };
  const counters = el("span");
  const viewButton = button("text", "Вид: текст, разметка (Ctrl+/) или оба (Ctrl+\\)",
    () => {
      const order = Object.keys(VIEWS);
      setView(order[(order.indexOf(window.md.getView()) + 1) % order.length]);
    });
  const setView = (name) => {
    window.md.setView(name);
    viewButton.textContent = VIEWS[window.md.getView()];
  };
  status.append(counters, viewButton);
  addEventListener("keydown", (e) => {
    const name = (e.ctrlKey || e.metaKey) && { Slash: "source", Backslash: "split" }[e.code];
    if (name) { e.preventDefault(); setView(window.md.getView() === name ? "rich" : name); }
  });

  bar.append(
    group(file("Новый", "new", "Новый (Ctrl+N)"), file("Открыть", "open", "Открыть (Ctrl+O)"), recent,
      file("Сохранить", "save", "Сохранить (Ctrl+S)"),
      file("Запаковать", "pack", "Документ и связанные файлы в один zip")),
    group(button("↶", "Отменить (Ctrl+Z)", () => run("undo")),
      button("↷", "Повторить (Ctrl+Shift+Z)", () => run("redo"))),
    group(block),
    group(tool("bold", "Ж", "Жирный (Ctrl+B)", "bold"), tool("italic", "К", "Курсив (Ctrl+I)", "italic"),
      tool("strike", "З", "Зачёркнутый", "strike"), tool("code", "</>", "Код (Ctrl+E)"),
      button("Tx", "Убрать форматирование", () => run("clear"))),
    group(tool("bullet", "• Список", "Маркированный список"), tool("ordered", "1. Список", "Нумерованный список"),
      tool("task", "☑ Задачи", "Список задач"),
      button("⇤", "Уменьшить вложенность (Shift+Tab)", () => run("outdent")),
      button("⇥", "Увеличить вложенность (Tab)", () => run("indent"))),
    group(tool("quote", "Цитата", "Цитата"), tool("codeblock", "Блок кода", "Блок кода"),
      link, image, table, button("—", "Горизонтальная черта", () => run("hr"))),
    group(marker, button("Комментарий", "Комментарий к выделенному (Ctrl+Alt+M)",
      () => run("comment"))),
    group(settings, help, about),
  );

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
    for (const node of [...bar.children].slice(1, -1)) node.inert = !state.tools;
    const attached = [state.images && `картинки — ${state.images}`, state.notes && "заметки"]
      .filter(Boolean).join(", ");
    counters.textContent = `Слов: ${state.words}   |   Знаков: ${state.chars}`
      + (attached ? `   |   Связанные файлы: ${attached}` : "")
      + (state.dirty ? "   |   Есть несохранённые изменения" : "");
  });
}
