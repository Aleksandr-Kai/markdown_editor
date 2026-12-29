#!/usr/bin/env python3
"""Markdown Editor для Windows и macOS: то же веб-ядро в окне pywebview."""
import base64
import json
import sys
import threading
import webbrowser
from pathlib import Path

import webview

# В собранном exe общий модуль и dist лежат внутри пакета PyInstaller.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import common  # noqa: E402
import i18n  # noqa: E402
import pack  # noqa: E402
from i18n import tr  # noqa: E402


def file_types():
    return ("Markdown (*.md;*.mdz;*.markdown;*.mdown;*.mkd;*.txt)", tr("Все файлы (*.*)"))


def image_types():
    return (tr("Картинки (") + ";".join(f"*.{e}" for e in common.IMAGES) + ")",)


class Api:
    """Методы, доступные странице. Поля с «_» pywebview наружу не отдаёт."""

    def __init__(self, path=None):
        self._doc, self._pending = common.Document(), path
        self._window = None
        self._recent = common.Recent()
        self._preferences = common.Preferences()
        self._dirty, self._discard = False, False
        self._lock = threading.Lock()

    def message(self, text):
        message = json.loads(text)
        kind = message.get("type")
        if kind == "state":
            if message["dirty"] != self._dirty:
                self._dirty = message["dirty"]
                self._title()
        elif kind == "ready":
            self._window.evaluate_js(f"md.setTheme({json.dumps(self._preferences.theme)})")
            self._window.evaluate_js(
                f"md.setOptions({json.dumps(self._preferences.options())})")
            if self._pending:
                self._load(self._pending)
            self._title()
        elif kind == "open-recent":
            # Открывается только то, что действительно есть в списке.
            if message["path"] in self._recent.paths() and self._can_discard():
                self._load(message["path"])
        elif kind == "clear-recent":
            self._recent.clear()
        elif kind == "resize-columns":
            self._preferences.resize_columns = message["value"] is True
        elif kind == "line-numbers":
            self._preferences.line_numbers = message["value"] is True
        elif kind == "font-size" and isinstance(message["value"], int):
            self._preferences.font_size = message["value"]
        elif kind == "strict":
            self._preferences.strict = message["value"] is True
        elif kind == "reopen-last":
            self._preferences.reopen_last = message["value"] is True
        elif kind == "language":
            self._preferences.language = message["value"]
        elif kind == "theme" and message["value"] in ("light", "dark"):
            self._preferences.theme = message["value"]
        elif kind == "paste-image":
            if self._lock.acquire(blocking=False):
                try:
                    self._paste_image(base64.b64decode(message["data"]), message["kind"])
                finally:
                    self._lock.release()
        elif kind == "image-added":
            self._check_image(message["src"])
        elif kind in ("pick-image", "replace-image"):
            if self._lock.acquire(blocking=False):
                try:
                    self._pick_image("imagePicked" if kind == "pick-image"
                                     else "md.run.bind(md, 'replaceImage')")
                finally:
                    self._lock.release()
        elif kind == "file":
            # Пока открыт один диалог, повторные нажатия игнорируются.
            if self._lock.acquire(blocking=False):
                try:
                    {"new": self._new, "open": self._open, "save": self._save,
                     "recent": self._show_recent, "about": self._about,
                     "pack": self._pack, "help": self._help,
                     "export-html": self._export_html, "print": self._print,
                     "save-as": self._save_as}[message["action"]]()
                finally:
                    self._lock.release()
        elif kind == "open-link":
            link = common.classify_link(message["href"], self._doc.file)
            if link and link[0] == "web":
                webbrowser.open(link[1])
            elif link and not self._dirty and not (
                    self._doc.work and Path(link[1]).resolve().is_relative_to(
                        self._doc.work.resolve())):
                self._load(link[1])

    def _title(self):
        mark = "• " if self._dirty else ""
        self._window.set_title(f"{mark}{self._doc.name} — Markdown Editor")

    def _confirm(self, question):
        return self._window.create_confirmation_dialog("Markdown Editor", question)

    def _can_discard(self):
        return not self._dirty or self._confirm(
            tr("Изменения в «{}» не сохранены. Отбросить их?", self._doc.name))

    def _show(self, doc, text):
        self._doc, self._dirty = doc, False
        self._window.evaluate_js(
            f"md.load({json.dumps(text)}, {json.dumps(doc.base_url)}, "
            f"{json.dumps(doc.notes)})")
        self._title()
        if doc.notes_broken:
            self._confirm(tr("Заметки не загружены: {} — не файл заметок редактора, он останется как есть.", common.notes_path(doc.file)))

    def _load(self, path):
        try:
            doc, text = common.Document.open(path)
        except (OSError, UnicodeDecodeError) as e:
            self._confirm(tr("Не удалось открыть файл {}\n{}", path, e))
            return
        self._recent.add(doc.path)
        self._show(doc, text)

    def _new(self):
        if self._can_discard():
            self._show(common.Document(), "")

    def _dialog(self, kind, types=None, **options):
        folder = str(self._doc.path.parent) if self._doc.path else ""
        chosen = self._window.create_file_dialog(
            kind, directory=folder, file_types=types or file_types(), **options)
        if not chosen:
            return None
        return chosen if isinstance(chosen, str) else chosen[0]

    def _check_image(self, src):
        doc = self._doc
        image = doc.outside_image(src)
        if not image or not self._confirm(
                tr("{}\n\nСкопировать её в папку images рядом с документом?\n{}\n\nОтмена — оставить как есть.", tr(common.OUTSIDE_WARNING), image)):
            return
        try:
            copy = doc.copy_image(image)
        except OSError as e:
            self._confirm(tr("Не удалось скопировать картинку, ссылка осталась прежней.\n{}", e))
            return
        self._window.evaluate_js(
            f"md.run('retargetImage', {json.dumps({'from': src, 'to': copy})})")

    def _pick_image(self, receiver):
        # Без файла документа путь не от чего считать: сначала сохраняем.
        if not self._doc.path:
            self._save_as(tr("Без имени.mdz"))
        if self._doc.path:
            if path := self._dialog(webview.FileDialog.OPEN, IMAGE_TYPES):
                try:
                    src = self._doc.image_src(path)  # в .mdz файл копируется внутрь
                except OSError as e:
                    self._confirm(tr("Не удалось добавить картинку\n{}", e))
                    return
                self._window.evaluate_js(f"{receiver}({json.dumps(src)})")

    def _paste_image(self, data, kind):
        # Без файла документа картинку некуда положить: сначала сохраняем.
        if not self._doc.path:
            self._save_as(tr("Без имени.mdz"))
        if not self._doc.path:
            return
        try:
            src = self._doc.save_image(data, kind)
        except OSError as e:
            self._confirm(tr("Не удалось вставить картинку\n{}", e))
            return
        self._window.evaluate_js(f"md.run('image', {json.dumps({'src': src, 'alt': ''})})")

    def _about(self):
        lines = [tr("Версия {}", common.VERSION), tr(common.ABOUT),
                 tr("Автор: {}", common.AUTHOR), tr(common.LICENSE)]
        self._window.evaluate_js(
            f"showAbout({json.dumps(lines)}, {json.dumps(common.REPOSITORY)})")

    def _pack(self):
        # Пакуется файл с диска, поэтому несохранённое сначала записывается.
        if self._dirty and self._doc.path and not self._confirm(
                tr("Сохранить изменения в «{}»? В архив попадает сохранённый файл.", self._doc.name)):
            return
        if self._dirty or not self._doc.path:
            self._save()
        if self._dirty or not self._doc.path:
            return
        if common.is_mdz(self._doc.path):
            self._confirm(tr("Упаковывать не нужно: файл .mdz уже содержит все вложения."))
            return
        try:
            bundle = pack.Pack(self._doc.path)
            if not self._confirm(bundle.summary()):
                return
            if path := self._dialog(webview.FileDialog.SAVE, (tr("Архив zip (*.zip)"),),
                                    save_filename=self._doc.path.stem + ".zip"):
                bundle.write(path)
                self._confirm(tr("Архив создан:\n{}", path))
        except (OSError, UnicodeDecodeError) as e:
            self._confirm(tr("Не удалось запаковать\n{}", e))

    def _page(self, title):
        """Документ отдельной HTML-страницей с картинками внутри."""
        done, result = threading.Event(), []

        def got(value):
            result.append(value)
            done.set()

        self._window.evaluate_js(f"md.exportHtml({json.dumps(title)})", callback=got)
        if not done.wait(60) or not isinstance(result[0], str):
            self._confirm(tr("Не удалось подготовить документ."))
            return None
        return common.embed_images(result[0], self._doc.file)

    def _export_html(self):
        title = self._doc.path.stem if self._doc.path else tr("Без имени")
        html = self._page(title)
        if html and (path := self._dialog(webview.FileDialog.SAVE, ("HTML (*.html)",),
                                          save_filename=title + ".html")):
            try:
                common.replace_file(html.encode(), path)
            except OSError as e:
                self._confirm(tr("Не удалось сохранить файл\n{}", e))

    def _print(self):
        # PDF получается из того же окна печати.
        if html := self._page(self._doc.path.stem if self._doc.path else tr("Без имени")):
            self._window.evaluate_js(f"md.print({json.dumps(html)})")

    def _help(self):
        self._window.evaluate_js(f"showHelp({json.dumps(common.help_sections())})")

    def _show_recent(self):
        items = [[p, common.recent_label(p)] for p in self._recent.paths()]
        self._window.evaluate_js(f"showRecent({json.dumps(items)})")

    def _open(self):
        if self._can_discard():
            if path := self._dialog(webview.FileDialog.OPEN):
                self._load(path)

    def _save_as(self, name=None):
        name = name or (self._doc.path.name if self._doc.path else tr("Без имени.md"))
        if path := self._dialog(webview.FileDialog.SAVE, save_filename=name):
            self._write(path)

    def _save(self):
        if not self._doc.path:
            self._save_as()
        elif not self._doc.changed_on_disk() or self._confirm(
                tr("Файл изменён другой программой. Перезаписать его?")):
            self._write(self._doc.path)

    def _write(self, path):
        data = json.loads(self._window.evaluate_js("md.get()"))
        text, self._doc.notes = data["markdown"], data["notes"]
        try:
            folder = self._doc.offers_folder(text, path)
        except (OSError, UnicodeDecodeError):
            folder = False
        if folder:
            folder = self._confirm(
                tr("Кроме текста сохраняются: {}.\nРядом с документом лежат посторонние файлы. Создать папку «{}»? Документ переедет в неё вместе со связанными файлами.\nОтмена — оставить на месте.", self._doc.attached(text, path), Path(path).stem))
            self._doc.folder_declined = not folder
        if not folder and self._doc.offers_mdz(text, path):
            if self._confirm(tr("Кроме текста сохраняются: {}. Сохранить всё одним файлом .mdz?\nОтмена — оставить .md.", self._doc.attached(text, path))):
                self._save_as(Path(path).stem + common.MDZ)
                return
            self._doc.mdz_declined = True
        try:
            if common.is_mdz(path):
                bundle = self._doc.bundle(text)
                outside = bundle.missing or bundle.skipped or bundle.has_outside()
                if outside and not self._confirm(bundle.summary()):
                    return
            save = self._doc.save_to_folder if folder else self._doc.save
            shown = save(text, path)
        except (OSError, UnicodeDecodeError) as e:
            self._confirm(tr("Не удалось сохранить файл\n{}", e))
            return
        self._recent.add(self._doc.path)
        self._dirty = False
        # При переносе в .mdz пути картинок меняются: страница перечитывает текст.
        method = "md.load" if shown != text else "md.markSaved"
        self._window.evaluate_js(
            f"{method}({json.dumps(shown)}, {json.dumps(self._doc.base_url)}, "
            f"{json.dumps(self._doc.notes)})")
        self._title()

    def _closing(self):
        """False отменяет закрытие."""
        if not self._dirty or self._discard:
            return True

        # Этот обработчик занимает поток интерфейса, поэтому диалог из него
        # открыть нельзя: закрытие отменяется и спрашивается из другого потока.
        def ask():
            if self._can_discard():
                self._discard = True
                self._window.destroy()

        threading.Thread(target=ask, daemon=True).start()
        return False


def main():
    if not common.INDEX.exists():
        sys.exit(tr("Не собрано веб-ядро: выполните npm install && npm run build"))
    preferences = common.Preferences()
    i18n.use(preferences.language)
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if path is None and preferences.reopen_last:
        path = next(iter(common.Recent().paths()), None)
    api = Api(path)
    api._window = webview.create_window(
        "Markdown Editor", common.INDEX.as_uri(), js_api=api, width=1100, height=760,
        text_select=True)
    api._window.events.closing += api._closing
    webview.start()


if __name__ == "__main__":
    main()
