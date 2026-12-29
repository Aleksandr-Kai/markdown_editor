#!/usr/bin/env python3
"""Markdown Editor: редактирование markdown сразу в отформатированном виде (GTK 4).

Интерфейс рисует GTK (в стиле android-log-reader), текст — веб-ядро в WebKitGTK.
Всё идёт через GTK, поэтому под Wayland приложение работает нативно.
"""
import json
import os
import sys
from pathlib import Path

import gi

gi.require_version("Gdk", "4.0")
gi.require_version("Graphene", "1.0")
gi.require_version("Gsk", "4.0")
gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gdk, Gio, GLib, Graphene, Gsk, Gtk, Pango, WebKit  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import common  # noqa: E402
import pack  # noqa: E402

# Совпадает с именем .desktop-файла: по нему Wayland находит значок приложения.
# Во Flatpak имя задаёт сама упаковка (FLATPAK_ID).
APP_ID = os.environ.get("FLATPAK_ID", "local.MarkdownEditor")
SETTINGS = Path(GLib.get_user_config_dir()) / "markdown-editor" / "settings.json"

# Фон области текста, пока страница не нарисовалась; остальные цвета в web/style.css.
BACKGROUND = {"dark": "#1b1d21", "light": "#ffffff"}
THEME_DIRS = (Path.home() / ".themes", Path(GLib.get_user_data_dir()) / "themes",
              Path("/usr/share/themes"))

CSS = """
.status { padding: 4px 10px; }
.tools button:checked { background: alpha(currentColor, 0.18); }
"""

def apply_theme(choice):
    """choice: "light", "dark" или None — вернуть системную тему."""
    settings = Gtk.Settings.get_default()
    names = ["gtk-theme-name", "gtk-application-prefer-dark-theme"]
    if settings.find_property("gtk-interface-color-scheme"):  # GTK 4.20+
        names.append("gtk-interface-color-scheme")
    for name in names:
        settings.reset_property(name)
    if not choice:
        return
    dark = choice == "dark"
    theme = next((n for n in common.theme_variants(settings.props.gtk_theme_name, dark)
                  if any((d / n / "gtk-4.0").is_dir() for d in THEME_DIRS)), "Default")
    settings.props.gtk_theme_name = theme
    settings.props.gtk_application_prefer_dark_theme = dark
    if "gtk-interface-color-scheme" in names:
        settings.props.gtk_interface_color_scheme = (
            Gtk.InterfaceColorScheme.DARK if dark else Gtk.InterfaceColorScheme.LIGHT)


BLOCKS = ["Обычный текст"] + [f"Заголовок {n}" for n in range(1, 7)]


class WrapLayout(Gtk.LayoutManager):
    """Группы кнопок идут слева направо и переносятся; промежутки постоянны.
    Gtk.FlowBox не подходит: он выравнивает группы по колонкам, и они «ездят»."""

    COLUMN, ROW = 6, 4

    @staticmethod
    def children(widget):
        child = widget.get_first_child()
        while child:
            if child.should_layout():
                yield child
            child = child.get_next_sibling()

    def place(self, widget, width):
        """[(ребёнок, x, y, ширина, высота)] и общая высота."""
        rows, row, x = [], [], 0
        for child in self.children(widget):
            w = child.measure(Gtk.Orientation.HORIZONTAL, -1)[1]
            h = child.measure(Gtk.Orientation.VERTICAL, -1)[1]
            if row and x + w > width:
                rows.append(row)
                row, x = [], 0
            row.append((child, x, w, h))
            x += w + self.COLUMN
        if row:
            rows.append(row)
        placed, y = [], 0
        for row in rows:
            height = max(item[3] for item in row)
            placed += [(child, x, y, w, height) for child, x, w, _h in row]
            y += height + self.ROW
        return placed, max(y - self.ROW, 0)

    def do_get_request_mode(self, _widget):
        return Gtk.SizeRequestMode.HEIGHT_FOR_WIDTH

    def do_measure(self, widget, orientation, for_size):
        widths = [c.measure(Gtk.Orientation.HORIZONTAL, -1)[1] for c in self.children(widget)]
        total = sum(widths) + self.COLUMN * max(len(widths) - 1, 0)
        if orientation == Gtk.Orientation.HORIZONTAL:
            return max(widths, default=0), total, -1, -1
        height = self.place(widget, total if for_size < 0 else for_size)[1]
        return height, height, -1, -1

    def do_allocate(self, widget, width, _height, _baseline):
        for child, x, y, w, h in self.place(widget, width)[0]:
            child.allocate(w, h, -1, Gsk.Transform().translate(Graphene.Point().init(x, y)))


class Window(Gtk.ApplicationWindow):
    def __init__(self, app, path=None):
        super().__init__(application=app)
        try:
            self.settings = json.loads(SETTINGS.read_text())
        except (OSError, ValueError):
            self.settings = {}
        self.set_default_size(self.settings.get("width", 1100),
                              self.settings.get("height", 760))
        if self.settings.get("maximized"):
            self.maximize()

        self.doc, self.pending = common.Document(), path
        self.recent = common.Recent()
        self.ready, self.dirty, self.updating, self.closing = False, False, False, False
        self.state = {}
        self.toggles = {}

        self.build_actions()
        self.build_ui()
        self.apply_palette()
        self.connect("map", lambda *_: self.apply_palette())
        self.theme_handler = Gtk.Settings.get_default().connect(
            "notify::gtk-theme-name", lambda *_: GLib.idle_add(self.apply_palette))
        self.connect("close-request", self.on_close)
        self.update_title()

    # ------------------------------------------------------------ интерфейс

    def build_actions(self):
        for name, callback in (
            ("new", self.new_file), ("open", self.open_dialog), ("save", self.save),
            ("save-as", self.save_as), ("close", self.close), ("about", self.about),
            ("settings", self.show_settings), ("pack", self.pack_document),
            ("help", self.show_help),
            ("view-source", lambda: self.toggle_view("source")),
            ("view-split", lambda: self.toggle_view("split")),
        ):
            action = Gio.SimpleAction.new(name, None)
            action.connect("activate", lambda _a, _p, cb=callback: cb())
            self.add_action(action)
        for name, callback, kind in (
            ("open-recent", self.open_recent, GLib.VariantType.new("s")),
            ("clear-recent", lambda *_: self.recent.clear(), None),
        ):
            action = Gio.SimpleAction.new(name, kind)
            action.connect("activate", callback)
            self.add_action(action)

    def open_recent(self, _action, value):
        path = value.get_string()
        self.confirm_discard(lambda: self.load(path))

    def fill_recent(self, button):
        """Список собирается при каждом открытии: его меняют и другие окна."""
        menu, files, rest = Gio.Menu(), Gio.Menu(), Gio.Menu()
        for path in self.recent.paths():
            # «_» в меню GTK означает горячую клавишу, поэтому удваивается.
            item = Gio.MenuItem.new(common.recent_label(path).replace("_", "__"), None)
            item.set_action_and_target_value("win.open-recent", GLib.Variant("s", path))
            files.append_item(item)
        if files.get_n_items():
            rest.append("Очистить список", "win.clear-recent")
        else:
            files.append("Список пуст", "win.none")
        menu.append_section(None, files)
        menu.append_section(None, rest)
        button.set_menu_model(menu)

    def button(self, tip, icon=None, label=None, command=None, arg=None, toggle=None):
        cls = Gtk.ToggleButton if toggle else Gtk.Button
        button = cls(tooltip_text=tip, focus_on_click=False)
        if icon:
            button.set_icon_name(icon + "-symbolic")
        else:
            button.set_label(label)
        if command:
            button.connect("clicked", lambda *_: self.run(command, arg))
        if toggle:
            self.toggles[toggle] = button
        return button

    @staticmethod
    def linked(*widgets):
        box = Gtk.Box(css_classes=["linked"])
        for widget in widgets:
            box.append(widget)
        return box

    def build_ui(self):
        header = Gtk.HeaderBar()
        self.set_titlebar(header)
        for icon, tip, action in (
            ("document-new", "Новый (Ctrl+N)", "new"),
            ("document-open", "Открыть (Ctrl+O)", "open"),
            ("md-save", "Сохранить (Ctrl+S)", "save"),
        ):
            button = self.button(tip, icon)
            button.set_action_name("win." + action)
            header.pack_start(button)
        recent = Gtk.MenuButton(icon_name="document-open-recent-symbolic",
                                tooltip_text="Недавние файлы", focus_on_click=False)
        recent.set_create_popup_func(self.fill_recent)
        header.pack_start(recent)
        self.history_buttons = [
            self.button("Отменить (Ctrl+Z)", "edit-undo", command="undo"),
            self.button("Повторить (Ctrl+Shift+Z)", "edit-redo", command="redo")]
        for button in self.history_buttons:
            header.pack_start(button)
        menu = Gio.Menu()
        menu.append("Запаковать в архив…", "win.pack")
        menu.append("Настройки", "win.settings")
        menu.append("Справка", "win.help")
        menu.append("О программе", "win.about")
        header.pack_end(Gtk.MenuButton(icon_name="open-menu-symbolic", menu_model=menu,
                                       tooltip_text="Меню"))
        bar = self.tool_bar = Gtk.Box(css_classes=["tools"], margin_top=6, margin_bottom=6,
                      margin_start=8, margin_end=8)
        bar.set_layout_manager(WrapLayout())
        self.block = Gtk.DropDown.new_from_strings(BLOCKS)
        self.block.set_tooltip_text("Стиль абзаца (Ctrl+0…6)")
        self.block.connect("notify::selected", self.on_block)

        self.link_button = self.popover_button(
            "Ссылка (Ctrl+K)", "insert-link",
            [("href", "Адрес", "https://"), ("text", "Текст", "")], "link",
            lambda: (self.state.get("link") or "https://", self.state.get("selection", "")))
        groups = [
            [self.block],
            [self.button("Жирный (Ctrl+B)", "format-text-bold", command="bold",
                         toggle="bold"),
             self.button("Курсив (Ctrl+I)", "format-text-italic", command="italic",
                         toggle="italic"),
             self.button("Зачёркнутый", "format-text-strikethrough", command="strike",
                         toggle="strike"),
             self.button("Код в строке (Ctrl+E)", label="</>", command="code",
                         toggle="code"),
             self.button("Убрать форматирование", "edit-clear-all", command="clear")],
            [self.button("Маркированный список", "view-list-bullet", command="bullet",
                         toggle="bullet"),
             self.button("Нумерованный список", "view-list-ordered", command="ordered",
                         toggle="ordered"),
             self.button("Список задач", "checkbox-checked", command="task",
                         toggle="task"),
             self.button("Уменьшить вложенность (Shift+Tab)", "format-indent-less",
                         command="outdent"),
             self.button("Увеличить вложенность (Tab)", "format-indent-more",
                         command="indent")],
            [self.button("Цитата", label="Цитата", command="quote", toggle="quote"),
             self.button("Блок кода", label="Блок кода", command="codeblock",
                         toggle="codeblock")],
            [self.link_button,
             self.popover_button("Картинка", "insert-image",
                                 [("src", "Путь или адрес", ""), ("alt", "Описание", "")],
                                 "image", browse=self.pick_image),
             self.popover_button("Вставить таблицу", None,
                                 [("rows", "Строк", (3, 2)), ("cols", "Столбцов", (3, 1))],
                                 "table", label="Таблица"),
             self.button("Горизонтальная черта", label="—", command="hr")],
            [self.marker_button(),
             self.button("Комментарий к выделенному (Ctrl+Alt+M)", label="Комментарий",
                         command="comment")],
        ]
        for widgets in groups:
            bar.append(self.linked(*widgets))

        content = WebKit.UserContentManager()
        content.register_script_message_handler("host", None)
        content.connect("script-message-received::host", self.on_message)
        self.web = WebKit.WebView(user_content_manager=content, vexpand=True)
        self.web.connect("decide-policy", self.on_policy)
        self.web.load_uri(common.INDEX.as_uri())

        self.status = Gtk.Label(xalign=0, css_classes=["status"],
                                ellipsize=Pango.EllipsizeMode.END)
        self.status.set_hexpand(True)
        self.view_mode = "rich"
        self.view_button = Gtk.Button(
            label="text", focus_on_click=False, width_request=80,
            tooltip_text="Вид: текст, разметка (Ctrl+/) или оба (Ctrl+\\)")
        self.view_button.connect("clicked", lambda *_: self.next_view())
        status_row = Gtk.Box(margin_end=6, margin_top=2, margin_bottom=2)
        status_row.append(self.status)
        status_row.append(self.view_button)
        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        for widget in (bar, Gtk.Separator(), self.web, status_row):
            root.append(widget)
        self.set_child(root)

    def popover_button(self, tip, icon, fields, command, defaults=None, label=None,
                       browse=None):
        """Кнопка с маленькой формой. Число задаётся как (по умолчанию, минимум)."""
        button = Gtk.MenuButton(tooltip_text=tip, focus_on_click=False)
        if icon:
            button.set_icon_name(icon + "-symbolic")
        else:
            button.set_label(label)
        grid = Gtk.Grid(column_spacing=10, row_spacing=6)
        inputs = {}
        for line, (name, title, value) in enumerate(fields):
            if isinstance(value, tuple):
                widget = Gtk.SpinButton.new_with_range(value[1], 50, 1)
                widget.set_value(value[0])
                widget.set_activates_default(True)
            else:
                widget = Gtk.Entry(text=value, width_chars=34, activates_default=True)
            grid.attach(Gtk.Label(label=title, xalign=0), 0, line, 1, 1)
            grid.attach(widget, 1, line, 1, 1)
            inputs[name] = widget
            if browse and line == 0:
                choose = Gtk.Button(icon_name="document-open-symbolic",
                                    tooltip_text="Выбрать файл…")
                choose.connect("clicked", lambda *_, b=button, w=widget: browse(b, w))
                grid.attach(choose, 2, line, 1, 1)
        ok = Gtk.Button(label="Вставить")
        grid.attach(ok, 1, len(fields), 1, 1)
        if command == "table":
            self.table_insert = ok
            self.table_actions = self.build_table_actions(button)
            grid.attach(self.table_actions, 0, len(fields) + 1, 2, 1)
        popover = Gtk.Popover(child=grid)
        popover.set_default_widget(ok)
        button.set_popover(popover)

        def opened(*_):
            if defaults:
                for widget, value in zip(inputs.values(), defaults()):
                    widget.set_text(value)

        def apply(*_):
            values = {}
            for name, widget in inputs.items():
                if isinstance(widget, Gtk.SpinButton):
                    widget.update()
                    values[name] = widget.get_value_as_int()
                else:
                    values[name] = widget.get_text().strip()
            popover.popdown()
            self.run(command, values)
            if browse:  # в следующий раз форма пустая
                for widget in inputs.values():
                    widget.set_text("")

        popover.connect("map", opened)
        ok.connect("clicked", apply)
        return button

    def marker_button(self):
        button = Gtk.MenuButton(label="Маркер", focus_on_click=False,
                                tooltip_text="Выделить маркером (Ctrl+Shift+M — жёлтым)")
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        for text, color in (("Жёлтый", "yellow"), ("Зелёный", "green"), ("Голубой", "blue"),
                            ("Розовый", "pink"), ("Убрать маркер", None)):
            item = Gtk.Button(label=text)
            item.connect("clicked", lambda *_, c=color:
                         (button.popdown(), self.run("highlight", c)))
            box.append(item)
        button.set_popover(Gtk.Popover(child=box))
        return button

    def build_table_actions(self, menu):
        """Действия с таблицей под курсором; после выбора меню закрывается."""
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6, sensitive=False)

        def action(text, command, arg=None, icon=None):
            button = Gtk.Button(tooltip_text=text, hexpand=True)
            if icon:
                button.set_icon_name(icon + "-symbolic")
            else:
                button.set_label(text)
            button.connect("clicked", lambda *_: (menu.popdown(), self.run(command, arg)))
            return button

        box.append(Gtk.Separator(margin_top=4))
        for items in (
            [("+ строка выше", "rowBefore"), ("+ строка ниже", "rowAfter")],
            [("+ столбец слева", "colBefore"), ("+ столбец справа", "colAfter")],
            [("− строка", "rowDelete"), ("− столбец", "colDelete")],
        ):
            row = self.linked(*(action(text, command) for text, command in items))
            row.set_homogeneous(True)
            box.append(row)
        align = self.linked(*(
            action(tip, "align", side, "format-justify-" + side)
            for side, tip in (("left", "Столбец по левому краю"),
                              ("center", "Столбец по центру"),
                              ("right", "Столбец по правому краю"))))
        box.append(align)
        box.append(action("Удалить таблицу", "tableDelete"))
        return box

    def pick_image(self, button, entry):
        """Выбор картинки; в поле попадает путь относительно документа."""
        button.popdown()

        def picked(src):
            if src:
                entry.set_text(src)
            button.popup()

        self.choose_image(picked)

    def check_image(self, src):
        doc = self.doc
        image = doc.outside_image(src)
        if not image:
            return

        def answered(choice):
            if choice != 1 or doc is not self.doc:
                return
            try:
                copy = doc.copy_image(image)
            except OSError as e:
                self.show_error("Не удалось скопировать картинку",
                                f"{e}\nСсылка осталась прежней.")
                return
            self.run("retargetImage", {"from": src, "to": copy})

        self.ask("Ссылка на картинку вызовет проблемы",
                 f"{common.OUTSIDE_WARNING}\n\nСкопировать её в папку images рядом "
                 f"с документом?\n{image}",
                 ["Оставить как есть", "Скопировать"], 1, answered)

    def replace_image(self):
        def picked(src):
            if src:
                self.run("replaceImage", src)

        self.choose_image(picked)

    def choose_image(self, then):
        """then(путь относительно документа или None, если выбор отменён)."""
        def chosen(d, result):
            try:
                path = d.open_finish(result).get_path()
            except GLib.Error:
                path = None
            src = None
            if path:
                try:
                    src = self.doc.image_src(path)  # в .mdz файл копируется внутрь
                except OSError as e:
                    self.show_error("Не удалось добавить картинку", str(e))
            then(src)

        def choose():
            images = Gtk.FileFilter(name="Картинки")
            for extension in common.IMAGES:
                images.add_suffix(extension)
            filters = Gio.ListStore.new(Gtk.FileFilter)
            filters.append(images)
            dialog = Gtk.FileDialog(
                title="Выбрать картинку", filters=filters, default_filter=images,
                initial_folder=Gio.File.new_for_path(str(self.doc.path.parent)))
            dialog.open(self, None, chosen)

        # Без файла документа путь не от чего считать: сначала сохраняем.
        if self.doc.path:
            choose()
        else:
            self.save_as(choose, "Без имени.mdz")

    def apply_palette(self):
        """Палитра следует за темой: светлый текст окна значит тёмная тема."""
        c = self.get_color()
        dark = 0.3 * c.red + 0.59 * c.green + 0.11 * c.blue > 0.5
        theme = "dark" if dark else "light"
        color = Gdk.RGBA()
        color.parse(BACKGROUND[theme])
        self.web.set_background_color(color)
        if self.ready:
            self.js(f"md.setTheme({json.dumps(theme)})")
        return False

    def set_theme(self, choice):
        self.get_application().preferences.theme = choice
        apply_theme(choice)
        for window in self.get_application().get_windows():
            if isinstance(window, Window):
                GLib.idle_add(window.apply_palette)

    def show_help(self):
        grid = Gtk.Grid(column_spacing=24, row_spacing=6, margin_top=12, margin_bottom=16,
                        margin_start=20, margin_end=20)
        line = 0
        for title, rows in common.HELP:
            grid.attach(Gtk.Label(label=title, xalign=0, margin_top=10,
                                  css_classes=["heading"]), 0, line, 2, 1)
            line += 1
            for keys, action in rows:
                grid.attach(Gtk.Label(label=keys, xalign=0, yalign=0,
                                      css_classes=["dim-label"]), 0, line, 1, 1)
                grid.attach(Gtk.Label(label=action, xalign=0, wrap=True, hexpand=True),
                            1, line, 1, 1)
                line += 1
        scroller = Gtk.ScrolledWindow(child=grid, hscrollbar_policy=Gtk.PolicyType.NEVER)
        self.tool_window("Справка", scroller, default_width=600, default_height=640)

    def tool_window(self, title, child, **options):
        """Вспомогательное окно, закрывается по Esc."""
        dialog = Gtk.Window(title=title, transient_for=self, modal=True, child=child,
                            destroy_with_parent=True, **options)
        keys = Gtk.ShortcutController()
        keys.add_shortcut(Gtk.Shortcut.new(
            Gtk.ShortcutTrigger.parse_string("Escape"),
            Gtk.NamedAction.new("window.close")))
        dialog.add_controller(keys)
        dialog.present()

    VIEWS = {"rich": "text", "source": "md", "split": "text|md"}

    def next_view(self):
        order = list(self.VIEWS)
        self.set_view(order[(order.index(self.view_mode) + 1) % len(order)])

    def toggle_view(self, mode):
        self.set_view("rich" if self.view_mode == mode else mode)

    def set_view(self, mode):
        if not self.ready:
            return
        self.view_mode = mode
        self.view_button.set_label(self.VIEWS[mode])
        self.js(f"md.setView({json.dumps(mode)})")
        self.web.grab_focus()

    def set_resize_columns(self, value):
        self.get_application().preferences.resize_columns = value
        for window in self.get_application().get_windows():
            if isinstance(window, Window) and window.ready:
                window.apply_options()

    def apply_options(self):
        value = self.get_application().preferences.resize_columns
        self.js(f"md.setOptions({json.dumps({'resizeColumns': value})})")

    def show_settings(self):
        c = self.get_color()
        dark = 0.3 * c.red + 0.59 * c.green + 0.11 * c.blue > 0.5
        light_button = Gtk.ToggleButton(label="Светлая", active=not dark)
        dark_button = Gtk.ToggleButton(label="Тёмная", active=dark, group=light_button)
        for button, choice in ((light_button, "light"), (dark_button, "dark")):
            button.connect("toggled", lambda b, value=choice:
                           self.set_theme(value) if b.get_active() else None)
        row = Gtk.Box(spacing=24, margin_top=20, margin_bottom=20, margin_start=20,
                      margin_end=20)
        row.append(Gtk.Label(label="Тема", xalign=0, hexpand=True))
        row.append(self.linked(light_button, dark_button))
        switch = Gtk.Switch(active=self.get_application().preferences.resize_columns,
                            valign=Gtk.Align.CENTER)
        switch.connect("notify::active", lambda s, _p: self.set_resize_columns(s.get_active()))
        columns = Gtk.Box(spacing=24, margin_start=20, margin_end=20, margin_bottom=20)
        label = Gtk.Label(xalign=0, hexpand=True, wrap=True,
                          label="Менять ширину колонок мышью\n"
                                "<small>Ширины хранятся в файле заметок, не в .md</small>",
                          use_markup=True)
        columns.append(label)
        columns.append(switch)
        page = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        page.append(row)
        page.append(columns)
        self.tool_window("Настройки", page, resizable=False, default_width=420)

    # ------------------------------------------------------------ связь с ядром

    def js(self, script, on_result=None):
        def done(web, result):
            try:
                value = web.evaluate_javascript_finish(result)
            except GLib.Error as e:
                self.show_error("Ошибка редактора", e.message)
                return
            if on_result:
                on_result(value.to_string())

        self.web.evaluate_javascript(script, -1, None, None, None, done)

    def run(self, command, arg=None):
        if self.ready:
            self.js(f"md.run({json.dumps(command)}, {json.dumps(arg)})")
            self.web.grab_focus()

    def get_document(self, then):
        """then(markdown, изменён ли)."""
        def got(text):
            data = json.loads(text)
            self.doc.notes = data["notes"]
            then(data["markdown"], data["dirty"])

        self.js("md.get()", got)

    def on_message(self, _manager, value):
        message = json.loads(value.to_string())
        kind = message.get("type")
        if kind == "ready":
            self.ready = True
            self.apply_palette()
            self.apply_options()
            if self.pending:
                self.load(self.pending)
                self.pending = None
            self.web.grab_focus()
        elif kind == "state":
            self.show_state(message)
        elif kind == "ask-link":
            self.link_button.popup()
        elif kind == "image-added":
            self.check_image(message["src"])
        elif kind == "replace-image":
            self.replace_image()
        elif kind == "open-link":
            self.open_link(message["href"])

    def on_policy(self, _web, decision, kind):
        """Страница редактора не должна никуда уходить."""
        if kind == WebKit.PolicyDecisionType.RESPONSE:
            return False
        uri = decision.get_navigation_action().get_request().get_uri()
        if uri == common.INDEX.as_uri():
            return False
        decision.ignore()
        return True

    def show_state(self, state):
        self.state = state
        self.tool_bar.set_sensitive(state["tools"])
        for name in ("bold", "italic", "strike", "code", "quote"):
            self.toggles[name].set_active(state[name])
        for name in ("bullet", "ordered", "task"):
            self.toggles[name].set_active(state["list"] == name)
        self.toggles["codeblock"].set_active(state["block"] == "code")
        self.updating = True
        block = state["block"]
        self.block.set_selected(int(block[1]) if block.startswith("h") else 0)
        self.updating = False
        self.table_actions.set_sensitive(state["table"])
        self.table_insert.set_sensitive(not state["table"])  # таблицу в таблицу нельзя
        self.dirty = state["dirty"]
        self.update_title()
        parts = [f"Слов: {state['words']}", f"Знаков: {state['chars']}"]
        if state["link"]:
            parts.append(f"Ctrl+щелчок откроет {state['link']}")
        if self.doc.path:
            parts.append(str(self.doc.path))
        attached = [f"картинки — {state['images']}"] if state["images"] else []
        attached += ["заметки"] if state["notes"] else []
        if attached:  # перед путём: длинный путь обрезается с конца
            title = "Внутри .mdz" if common.is_mdz(self.doc.path) else "Связанные файлы"
            parts.insert(2, f"{title}: {', '.join(attached)}")
        self.status.set_text("   |   ".join(parts))

    def on_block(self, *_):
        if not self.updating:
            self.run("heading", self.block.get_selected())

    def update_title(self):
        self.set_title(("• " if self.dirty else "") + f"{self.doc.name} — Markdown Editor")

    # ------------------------------------------------------------ файлы

    def load(self, path):
        try:
            doc, text = common.Document.open(path)
        except (OSError, UnicodeDecodeError) as e:
            self.show_error("Не удалось открыть файл", f"{path}\n{e}")
            return
        self.recent.add(doc.path)
        self.show_document(doc, text)

    def show_document(self, doc, text):
        self.doc, self.dirty = doc, False
        self.js(f"md.load({json.dumps(text)}, {json.dumps(doc.base_url)}, "
                f"{json.dumps(doc.notes)})")
        self.update_title()
        if doc.notes_broken:
            self.show_error("Заметки не загружены",
                            f"{common.notes_path(doc.file)}\nЭто не файл заметок редактора, "
                            "он останется как есть.")
        self.web.grab_focus()

    def confirm_discard(self, then):
        """Вызывает then, когда текущий текст можно заменить или закрыть."""
        def checked(_markdown, dirty):
            if not dirty:
                then()
                return
            self.ask(f"Сохранить изменения в «{self.doc.name}»?",
                     "Без сохранения они будут потеряны.",
                     ["Отмена", "Не сохранять", "Сохранить"], 2,
                     lambda i: then() if i == 1 else self.save(then) if i == 2 else None)

        if self.ready:
            self.get_document(checked)
        else:
            then()

    def ask(self, message, detail, buttons, default, answered):
        dialog = Gtk.AlertDialog(message=message, detail=detail, buttons=buttons,
                                 cancel_button=0, default_button=default)

        def done(d, result):
            try:
                answered(d.choose_finish(result))
            except GLib.Error:
                pass

        dialog.choose(self, None, done)

    def new_file(self):
        self.confirm_discard(lambda: self.show_document(common.Document(), ""))

    def file_dialog(self, title):
        filters = Gio.ListStore.new(Gtk.FileFilter)
        markdown = Gtk.FileFilter(name="Markdown")
        for extension in common.EXTENSIONS:
            markdown.add_suffix(extension)
        every = Gtk.FileFilter(name="Все файлы")
        every.add_pattern("*")
        filters.append(markdown)
        filters.append(every)
        dialog = Gtk.FileDialog(title=title, filters=filters, default_filter=markdown)
        if self.doc.path:
            dialog.set_initial_folder(Gio.File.new_for_path(str(self.doc.path.parent)))
        return dialog

    def open_dialog(self):
        def chosen(d, result):
            try:
                path = d.open_finish(result).get_path()
            except GLib.Error:
                return
            if path:
                self.load(path)

        self.confirm_discard(
            lambda: self.file_dialog("Открыть").open(self, None, chosen))

    def save(self, then=None):
        if not self.doc.path:
            self.save_as(then)
        elif self.doc.changed_on_disk():
            self.ask("Файл изменён другой программой",
                     "Записать поверх него текст из редактора?",
                     ["Отмена", "Перезаписать"], 0,
                     lambda i: self.write(self.doc.path, then) if i == 1 else None)
        else:
            self.write(self.doc.path, then)

    def save_as(self, then=None, name=None):
        def chosen(d, result):
            try:
                path = d.save_finish(result).get_path()
            except GLib.Error:
                return
            if path:
                self.write(Path(path), then)

        dialog = self.file_dialog("Сохранить как")
        dialog.set_initial_name(
            name or (self.doc.path.name if self.doc.path else "Без имени.md"))
        dialog.save(self, None, chosen)

    def write(self, path, then=None):
        if not self.ready:
            return

        def got(markdown, _dirty):
            try:
                folder = self.doc.offers_folder(markdown, path)
            except (OSError, UnicodeDecodeError):
                folder = False
            mdz = self.doc.offers_mdz(markdown, path)
            if not folder and not mdz:
                self.prepare(markdown, path, then)
                return
            name = Path(path).stem
            buttons = ["Отмена", "Оставить как есть"]
            details = []
            if folder:
                buttons.append("Отдельная папка")
                details.append(f"Рядом лежат посторонние файлы. Можно создать папку «{name}»: "
                               "документ переедет в неё вместе со связанными файлами.")
            if mdz:
                buttons.append("Сохранить в .mdz")
                details.append("Формат .mdz хранит всё это в одном файле.")

            def answered(choice):
                if choice == 0:
                    return
                if buttons[choice] == "Отдельная папка":
                    self.commit(markdown, path, then, folder=True)
                elif buttons[choice] == "Сохранить в .mdz":
                    self.save_as(then, name + common.MDZ)
                else:
                    self.doc.folder_declined |= folder
                    self.doc.mdz_declined |= mdz
                    self.prepare(markdown, path, then)

            details.insert(0, "Кроме текста сохраняются: "
                              f"{self.doc.attached(markdown, path)}.")
            self.ask("У документа есть связанные файлы", "\n\n".join(details),
                     buttons, len(buttons) - 1, answered)

        self.get_document(got)

    def prepare(self, markdown, path, then):
        """Перед переносом в .mdz показывает, что берётся из других папок."""
        if common.is_mdz(path):
            try:
                bundle = self.doc.bundle(markdown)
            except (OSError, UnicodeDecodeError) as e:
                self.show_error("Не удалось сохранить файл", str(e))
                return
            if bundle.missing or bundle.skipped or bundle.has_outside():
                self.ask("Сохранить в .mdz?", bundle.summary(),
                         ["Отмена", "Сохранить"], 1,
                         lambda i: self.commit(markdown, path, then) if i == 1 else None)
                return
        self.commit(markdown, path, then)

    def commit(self, markdown, path, then, folder=False):
        try:
            save = self.doc.save_to_folder if folder else self.doc.save
            text = save(markdown, path)
        except (OSError, UnicodeDecodeError) as e:
            self.show_error("Не удалось сохранить файл", str(e))
            return
        self.recent.add(self.doc.path)
        self.dirty = False
        base = json.dumps(self.doc.base_url)
        if text != markdown:  # пути картинок изменились при переносе в .mdz
            self.js(f"md.load({json.dumps(text)}, {base}, {json.dumps(self.doc.notes)})")
        else:
            self.js(f"md.markSaved({json.dumps(text)}, {base}, {json.dumps(self.doc.notes)})")
        self.update_title()
        if then:
            then()

    def pack_document(self):
        """Пакуется файл с диска, поэтому несохранённое сначала записывается."""
        def checked(_markdown, dirty):
            if not self.doc.path:
                self.save(self.confirm_pack)
            elif dirty:
                self.ask(f"Сохранить изменения в «{self.doc.name}»?",
                         "В архив попадает сохранённый файл.",
                         ["Отмена", "Сохранить и запаковать"], 0,
                         lambda i: self.save(self.confirm_pack) if i == 1 else None)
            else:
                self.confirm_pack()

        if self.ready:
            self.get_document(checked)

    def confirm_pack(self):
        if common.is_mdz(self.doc.path):
            self.show_error("Упаковывать не нужно",
                            f"Файл .mdz уже содержит все вложения.\n{self.doc.path}")
            return
        try:
            bundle = pack.Pack(self.doc.path)
        except (OSError, UnicodeDecodeError) as e:
            self.show_error("Не удалось запаковать", str(e))
            return
        self.ask(f"Запаковать «{self.doc.name}»?", bundle.summary(),
                 ["Отмена", "Запаковать"], 1,
                 lambda i: self.save_archive(bundle) if i == 1 else None)

    def save_archive(self, bundle):
        def chosen(d, result):
            try:
                path = d.save_finish(result).get_path()
            except GLib.Error:
                return
            if not path:
                return
            try:
                bundle.write(path)
            except OSError as e:
                self.show_error("Не удалось запаковать", str(e))
                return
            self.show_error("Архив создан", path)

        archives = Gtk.FileFilter(name="Архив zip")
        archives.add_suffix("zip")
        filters = Gio.ListStore.new(Gtk.FileFilter)
        filters.append(archives)
        dialog = Gtk.FileDialog(
            title="Сохранить архив", filters=filters, default_filter=archives,
            initial_folder=Gio.File.new_for_path(str(self.doc.path.parent)),
            initial_name=self.doc.path.stem + ".zip")
        dialog.save(self, None, chosen)

    def open_link(self, href):
        link = common.classify_link(href, self.doc.file)
        if link and link[0] == "file" and self.doc.work \
                and Path(link[1]).resolve().is_relative_to(self.doc.work.resolve()):
            self.show_error("Файл внутри архива",
                            "Документы внутри .mdz по ссылке не открываются.")
        elif not link:
            self.show_error("Ссылка не открыта",
                            f"Открываются только веб-адреса и markdown-файлы.\n{href}")
        elif link[0] == "web":
            Gtk.UriLauncher(uri=link[1]).launch(self, None, None)
        else:
            Window(self.get_application(), link[1]).present()

    def about(self):
        dialog = Gtk.AboutDialog(
            transient_for=self, modal=True, program_name="Markdown Editor",
            logo_icon_name=APP_ID, comments=common.ABOUT,
            version=common.VERSION, authors=[common.AUTHOR], copyright=common.COPYRIGHT,
            license_type=Gtk.License.MIT_X11)
        if common.REPOSITORY:
            dialog.set_website(common.REPOSITORY)
            dialog.set_website_label("Репозиторий проекта")
        dialog.present()

    def show_error(self, message, detail):
        Gtk.AlertDialog(message=message, detail=detail).show(self)

    def on_close(self, *_):
        if not self.closing:
            def finish():
                self.closing = True
                self.close()

            self.confirm_discard(finish)
            return True
        Gtk.Settings.get_default().disconnect(self.theme_handler)
        width, height = self.get_default_size()
        try:
            SETTINGS.parent.mkdir(parents=True, exist_ok=True)
            SETTINGS.write_text(json.dumps({
                "width": width, "height": height, "maximized": self.is_maximized()}))
        except OSError:
            pass
        return False


class App(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.HANDLES_OPEN)

    def do_startup(self):
        Gtk.Application.do_startup(self)
        # Свои значки: в темах значок «сохранить» — стрелка «скачать» или дискета.
        Gtk.IconTheme.get_for_display(Gdk.Display.get_default()).add_search_path(
            str(Path(__file__).resolve().parent / "icons"))
        Gtk.Window.set_default_icon_name(APP_ID)
        self.preferences = common.Preferences()
        apply_theme(self.preferences.theme)
        css = Gtk.CssProvider()
        css.load_from_string(CSS)
        Gtk.StyleContext.add_provider_for_display(
            Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        for action, accel in (("new", "<Control>n"), ("open", "<Control>o"),
                              ("save", "<Control>s"), ("save-as", "<Control><Shift>s"),
                              ("close", "<Control>w"), ("help", "F1"),
                            ("view-source", "<Control>slash"),
                            ("view-split", "<Control>backslash")):
            self.set_accels_for_action("win." + action, [accel])

    def do_activate(self):
        Window(self).present()

    def do_open(self, files, _count, _hint):
        for file in files:
            if file.get_path():
                Window(self, file.get_path()).present()


if __name__ == "__main__":
    if not common.INDEX.exists():
        sys.exit("Не собрано веб-ядро: выполните npm install && npm run build")
    GLib.set_application_name("Markdown Editor")
    GLib.set_prgname(APP_ID)
    sys.exit(App().run(sys.argv))
