"""Работа с файлами и ссылками, общая для всех оболочек."""
import atexit
import base64
import json
import os
import re
import shutil
import sys
import tempfile
import time
import zipfile
from html import unescape
from pathlib import Path
from urllib.parse import unquote, urlsplit

import i18n
import pack
from i18n import tr

INDEX = Path(__file__).resolve().parent / "dist" / "index.html"
VERSION = "0.2.0"
AUTHOR = "Aleksandr-Kai"
COPYRIGHT = f"© 2026 {AUTHOR}"
LICENSE = "Лицензия MIT"
# Адрес репозитория; пока его нет, в окне «О программе» нет и ссылки.
REPOSITORY = "https://github.com/Aleksandr-Kai/markdown_editor"
ABOUT = "Редактор markdown, в котором текст сразу виден отформатированным."
EXTENSIONS = ("md", "mdz", "markdown", "mdown", "mkd", "txt")
IMAGES = ("png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif")


MDZ = ".mdz"
MAIN = "index.md"  # главный документ внутри .mdz
UNPACK_LIMIT, UNPACK_FILES = 500 * 1024 * 1024, 2000


def is_mdz(path):
    return Path(path).suffix.lower() == MDZ


def work_folder():
    """Временная папка, которая удаляется при выходе."""
    folder = tempfile.mkdtemp(prefix="mdz-")
    atexit.register(shutil.rmtree, folder, ignore_errors=True)
    return Path(folder)


def unpack(archive, folder):
    """Распаковывает .mdz и возвращает путь к главному документу.

    Архив может прийти от кого угодно: пути наружу и непомерный размер отклоняются.
    """
    try:
        with zipfile.ZipFile(archive) as z:
            files = [i for i in z.infolist() if not i.is_dir()]
            if len(files) > UNPACK_FILES or sum(i.file_size for i in files) > UNPACK_LIMIT:
                raise OSError(tr("Архив слишком большой."))
            for info in files:
                parts = info.filename.split("/")
                if ("\\" in info.filename or ":" in parts[0]
                        or any(part in ("", ".", "..") for part in parts)):
                    raise OSError(tr("Недопустимый путь в архиве: {}", info.filename))
                target = folder.joinpath(*parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(info) as source, open(target, "wb") as f:
                    shutil.copyfileobj(source, f)
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as e:
        raise OSError(tr("Не удалось прочитать архив: {}", e)) from e
    if (folder / MAIN).is_file():
        return folder / MAIN
    documents = [p for p in folder.glob("*") if p.suffix.lower() == ".md"]
    if len(documents) != 1:
        raise OSError(tr("Это не .mdz: внутри нет {}.", MAIN))
    return documents[0]


class Document:
    """Открытый файл: путь и то, что нужно вернуть на место при записи.

    Документ .mdz распакован во временную папку work: редактор читает оттуда
    картинки, а при сохранении папка снова складывается в архив.
    """

    def __init__(self):
        self.path, self.crlf, self.bom, self.stamp = None, False, False, None
        self.work, self.main, self.extras = None, None, []
        self.known_images, self.mdz_declined, self.folder_declined = set(), False, False
        # Текст файла заметок. Непонятный файл не трогается (notes_broken).
        self.notes, self.notes_broken = "", False

    @property
    def name(self):
        return self.path.name if self.path else tr("Без имени")

    @property
    def file(self):
        """Markdown-файл, от папки которого считаются относительные пути."""
        return self.main if self.work else self.path

    @property
    def base_url(self):
        """Папка файла: от неё считаются относительные пути картинок."""
        return self.file.parent.as_uri() + "/" if self.file else ""

    @staticmethod
    def open(path):
        """Возвращает документ и его текст. Отсутствующий файл считается новым."""
        doc = Document()
        doc.path = Path(path).absolute()
        source = doc.path
        if is_mdz(doc.path):
            doc.work = work_folder()
            doc.main = doc.work / MAIN
            if doc.path.exists():
                doc.main = unpack(doc.path, doc.work)
                doc.stamp = doc.path.stat().st_mtime_ns
            source = doc.main
        try:
            data = source.read_bytes()
        except FileNotFoundError:
            return doc, ""
        notes = notes_path(source)
        if notes.is_file():
            content = read_notes(notes)
            doc.notes, doc.notes_broken = content or "", content is None
        doc.bom = data.startswith(b"\xef\xbb\xbf")
        text = data.decode("utf-8-sig")
        doc.crlf = "\r\n" in text
        text = text.replace("\r\n", "\n")
        if doc.work:
            # То, на что документ не ссылался уже при открытии, сохраняется как есть.
            used = pack.Pack(doc.main, inside_only=True).names
            own = None if doc.notes_broken else notes_path(doc.main)
            doc.extras = [p for p in doc.work.rglob("*")
                          if p.is_file() and p not in used and p != own]
        else:
            doc.stamp = doc.path.stat().st_mtime_ns
        doc.known_images = doc.images(text)
        return doc, text

    def images(self, text):
        return pack.local_images(text, self.file.parent) if self.file else set()

    def offers_mdz(self, text, path):
        """Пора ли предложить .mdz: у обычного документа есть заметки или появилась
        новая картинка. Старые картинки не повод: иначе спрашивали бы у каждого README."""
        return (not is_mdz(path) and not self.work and not self.mdz_declined
                and (bool(self.notes) or bool(self.images(text) - self.known_images)))

    def attached(self, text, path):
        """Что хранится отдельно от текста, словами для предупреждения."""
        path = Path(path).absolute()
        found = []
        if pack.local_images(text, (self.file or path).parent):
            found.append(tr("картинки"))
        if self.notes:
            found.append(tr("комментарии и оформление в файле «{}»", notes_path(path).name))
        return tr(" и ").join(found)

    def offers_folder(self, text, path):
        """Пора ли предложить свою папку: у документа есть связанные файлы, а рядом
        с ним лежат посторонние."""
        path = Path(path).absolute()
        if (is_mdz(path) or self.work or self.folder_declined
                or path.parent.name == path.stem):
            return False
        source = self.file or path
        if not self.attached(text, path):
            return False
        linked = pack.Pack(source, data=self._encode(text)).names
        related = {os.path.abspath(p) for p in
                   [path, source, notes_path(path), notes_path(source), *linked]}
        parents = {str(parent) for p in related for parent in Path(p).parents}
        try:
            with os.scandir(path.parent) as entries:
                # Скрытые файлы не в счёт; подпапка своя, если в ней есть связанное.
                return any(not e.name.startswith(".") and e.path not in
                           (parents if e.is_dir() else related) for e in entries)
        except OSError:
            return False

    def save_to_folder(self, text, path):
        """Переносит документ в папку с его именем и копирует туда картинки.

        Картинки не перемещаются: на них могут ссылаться другие документы.
        Остальные ссылки продолжают вести на прежние файлы.
        """
        path = Path(path).absolute()
        source = self.file or path
        folder = path.parent / path.stem
        target = folder / path.name
        if target.exists():
            raise OSError(tr("Такой файл уже есть: {}", target))
        moving = self.path is not None and path == self.path
        folder.mkdir(exist_ok=True)
        copies = {}
        for start, end, kind in reversed(pack.references(text)):
            raw = text[start:end]
            parsed = pack.parse_target(raw, kind)
            if not parsed:
                continue
            linked = Path(os.path.normpath(source.parent / parsed[0]))
            if not linked.exists():
                continue
            if linked in (source, path):
                new = target
            elif linked.is_file() and linked.suffix.lower().lstrip(".") in IMAGES:
                if linked not in copies:
                    copies[linked] = self._copy_keeping_place(linked, source.parent, folder)
                new = copies[linked]
            else:
                new = linked
            wanted = Path(os.path.relpath(new, folder)).as_posix()
            if os.path.isabs(parsed[0]) or os.path.normpath(parsed[0]) != os.path.normpath(wanted):
                text = text[:start] + pack.format_target(wanted, parsed[1], raw, kind) + text[end:]
        old = self.path
        self._check_notes(target)
        self._write(self._encode(text), target)
        self._save_notes(target)
        if moving:
            old.unlink(missing_ok=True)  # только после успешной записи нового
            if not self.notes_broken:
                notes_path(old).unlink(missing_ok=True)
        self.known_images = self.images(text)
        return text

    @staticmethod
    def _copy_keeping_place(image, base, folder):
        """Своя картинка сохраняет относительный путь, чужая идёт в images/."""
        relative = (image.relative_to(base) if image.is_relative_to(base)
                    else Path("images") / image.name)
        target, number = folder / relative, 2
        target.parent.mkdir(parents=True, exist_ok=True)
        while target.exists() and target.read_bytes() != image.read_bytes():
            target = folder / relative.with_name(f"{image.stem}-{number}{image.suffix}")
            number += 1
        if not target.exists():
            shutil.copyfile(image, target)
        return target

    def changed_on_disk(self):
        if self.stamp is None:
            return False
        try:
            return self.path.stat().st_mtime_ns != self.stamp
        except OSError:
            return False

    def _encode(self, text):
        if self.crlf:
            text = text.replace("\n", "\r\n")
        return (b"\xef\xbb\xbf" if self.bom else b"") + text.encode()

    def bundle(self, text):
        """Что попадёт в архив при записи в .mdz."""
        # Открытый .mdz берёт только своё: чужой архив не должен вытянуть из
        # системы файлы, которых пользователь не выбирал.
        source = self.file or work_folder() / MAIN
        return pack.Pack(source, data=self._encode(text), main_name=MAIN,
                         inside_only=bool(self.work), extras=self.extras,
                         add={MAIN + pack.NOTES: self.notes.encode()} if self.notes else None)

    def image_src(self, image):
        """Путь для выбранной картинки; в .mdz она копируется внутрь."""
        image = Path(image)
        if self.work and not image.resolve().is_relative_to(self.work.resolve()):
            return self.copy_image(image)
        return relative_src(image, self.file)

    def outside_image(self, src):
        """Файл, если ссылка на картинку ведёт выше папки документа, иначе None."""
        if self.work or not self.path or not src:
            return None
        target = pack.parse_target(src, "html")  # без разбора «\» из markdown
        if not target:
            return None
        image = Path(os.path.normpath(self.path.parent / target[0]))
        return None if image.is_relative_to(self.path.parent) else image

    def copy_image(self, image):
        """Копирует в images/ рядом с документом, не затирая другие файлы."""
        image = Path(image)
        folder = self.file.parent / "images"
        folder.mkdir(exist_ok=True)
        target, number = folder / image.name, 2
        while target.exists() and target.read_bytes() != image.read_bytes():
            target = folder / f"{image.stem}-{number}{image.suffix}"
            number += 1
        if not target.exists():
            shutil.copyfile(image, target)
        return relative_src(target, self.file)

    def save_image(self, data, kind):
        """Картинка из буфера обмена: файл в images/ рядом с документом.
        kind — расширение. Возвращает путь для записи в markdown."""
        kind = kind.lower()
        if kind not in IMAGES:
            raise OSError(tr("Такие картинки не поддерживаются: {}", kind))
        folder = self.file.parent / "images"
        folder.mkdir(exist_ok=True)
        stem = time.strftime("image-%Y%m%d-%H%M%S")
        target, number = folder / f"{stem}.{kind}", 2
        while True:
            try:
                with open(target, "xb") as f:  # чужой файл не затирается
                    f.write(data)
                return relative_src(target, self.file)
            except FileExistsError:
                target, number = folder / f"{stem}-{number}.{kind}", number + 1

    def save(self, text, path=None):
        """Пишет документ и возвращает текст, каким он стал: при переносе в .mdz
        пути картинок из других папок меняются."""
        path = Path(path).absolute() if path else self.path
        if is_mdz(path):
            if self.notes and self.notes_broken:
                raise OSError(tr("В архиве есть непонятный файл заметок, заменить его нельзя."))
            self.bundle(text).write(path)
            if self.work:
                self.path, self.stamp = path, path.stat().st_mtime_ns
            else:  # дальше работаем уже с содержимым архива
                new, text = Document.open(path)
                self.__dict__.update(new.__dict__)
        else:
            self._check_notes(path)
            if self.work:
                self._export(text, path)
                self.work, self.main, self.extras = None, None, []
            elif self.path != path:
                self.notes_broken = False  # чужой непонятный файл остался у старого
            self._write(self._encode(text), path)
            self._save_notes(path)
        self.known_images = self.images(text)
        return text

    def _export(self, text, path):
        """.mdz → .md: файлы из архива кладутся рядом, чужие не перезаписываются."""
        bundle = self.bundle(text)
        copies = [(source, path.parent / name) for source, name in bundle.names.items()
                  if source != bundle.document]
        for source, target in copies:
            if target.exists() and target.read_bytes() != source.read_bytes():
                raise OSError(tr("Рядом уже есть другой файл: {}", target))
        for source, target in copies:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)

    def _check_notes(self, document):
        """До записи чего-либо: непонятный файл заметок не затирается."""
        notes = notes_path(document)
        if self.notes and notes.exists() and read_notes(notes) is None:
            raise OSError(tr("Это не файл заметок редактора, заменить его нельзя: {}", notes))

    def _save_notes(self, document):
        notes = notes_path(document)
        if self.notes:
            replace_file(self.notes.encode(), notes)
        elif document == self.path and notes.exists() and read_notes(notes) is not None:
            notes.unlink()  # все заметки удалены

    def _write(self, data, path):
        """Через временный файл: при сбое старое содержимое остаётся."""
        replace_file(data, path)
        self.path, self.stamp = path, Path(path).stat().st_mtime_ns


def embed_images(html, doc_path=None):
    """Локальные картинки — внутрь страницы, чтобы она открывалась где угодно.
    Берутся только файлы картинок; прочие адреса остаются как есть."""
    def embed(match):
        src = unescape(match[2])
        parts = urlsplit(src)
        if parts.scheme not in ("", "file") or parts.netloc or not parts.path:
            return match[0]
        path = Path(unquote(parts.path))
        if not path.is_absolute():
            if not doc_path:
                return match[0]
            path = Path(doc_path).parent / path
        kind = path.suffix.lower().lstrip(".")
        if kind not in IMAGES:
            return match[0]
        try:
            data = path.read_bytes()
        except OSError:
            return match[0]
        mime = {"svg": "svg+xml", "jpg": "jpeg"}.get(kind, kind)
        return f'{match[1]}data:image/{mime};base64,{base64.b64encode(data).decode()}"'

    return re.sub(r'(<img\b[^>]*?\ssrc=")([^"]*)"', embed, html)


def notes_path(document):
    document = Path(document)
    return document.with_name(document.name + pack.NOTES)


def read_notes(path):
    """Содержимое файла заметок или None, если это что-то другое."""
    try:
        text = Path(path).read_text(encoding="utf-8")
        return text if isinstance(json.loads(text)["items"], list) else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def replace_file(data, path):
    target = Path(os.path.realpath(path))  # ссылку не заменяем файлом
    try:
        mode = target.stat().st_mode & 0o7777
    except FileNotFoundError:
        umask = os.umask(0)
        os.umask(umask)
        mode = 0o666 & ~umask
    fd, temp = tempfile.mkstemp(dir=target.parent, prefix=f".{target.name}.")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.chmod(temp, mode)
        os.replace(temp, target)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


# Справка, общая для всех оболочек: (раздел, [(что набрать или нажать, действие)]).
HELP = (
    ("Файл", (
        ("Ctrl+N", "Новый документ"), ("Ctrl+O", "Открыть"), ("Ctrl+S", "Сохранить"),
        ("Ctrl+Shift+S", "Сохранить как"), ("Ctrl+P", "Печать"), ("Ctrl+W", "Закрыть окно"), ("F1", "Справка"),
    )),
    ("Вид", (
        ("Ctrl+/", "Разметка вместо документа"), ("Ctrl+\\", "Разметка рядом"),
        ("Ctrl+Shift+O", "Оглавление"),
    )),
    ("Правка", (
        ("Ctrl+Z", "Отменить"), ("Ctrl+Shift+Z, Ctrl+Y", "Повторить"),
        ("Ctrl+щелчок", "Открыть ссылку или перейти к разделу («#название»)"),
        ("Ctrl+V с картинкой в буфере", "Вставить картинку, файл ляжет в images/"),
        ("Ctrl+F, Ctrl+H", "Найти, найти и заменить"),
        ("Ctrl+X без выделения", "В разметке: вырезать строку"),
    )),
    ("Оформление", (
        ("Ctrl+B", "Жирный"), ("Ctrl+I", "Курсив"), ("Ctrl+Alt+X", "Зачёркнутый"),
        ("Ctrl+E", "Код в строке"), ("Ctrl+K", "Ссылка"),
        ("Ctrl+Shift+M", "Маркер"), ("Ctrl+Alt+M", "Комментарий"),
        ("Ctrl+Alt+F", "Формула"), ("Щелчок по формуле", "Править запись LaTeX"),
        ("Ctrl+1 … Ctrl+6", "Заголовок"), ("Ctrl+0", "Обычный текст"),
        ("Ctrl+Shift+B", "Цитата"), ("Ctrl+Alt+C", "Блок кода"),
        ("Ctrl+Alt+8", "Маркированный список"), ("Ctrl+Alt+7", "Нумерованный список"),
    )),
    ("Списки, таблицы, строки", (
        ("Tab, Shift+Tab", "Вложенность списка, соседняя ячейка таблицы"),
        ("Shift+Enter", "Перенос строки без нового абзаца"),
        ("Ctrl+Enter", "Выйти из блока кода или таблицы"),
    )),
    ("Набор разметки в начале строки", (
        ("# и пробел", "Заголовок (## — второго уровня и так далее)"),
        ("- и пробел", "Маркированный список"), ("1. и пробел", "Нумерованный список"),
        ("[ ] и пробел в пункте списка", "Задача с флажком"),
        ("> и пробел", "Цитата"), ("``` и пробел", "Блок кода"),
        ("---", "Горизонтальная черта"), ("```mermaid и пробел", "Диаграмма Mermaid"),
    )),
    ("Набор разметки в тексте", (
        ("**текст**", "Жирный"), ("*текст*", "Курсив"), ("~~текст~~", "Зачёркнутый"),
        ("`текст`", "Код"), ("$x^2$", "Формула в строке"),
        ("$$ и пробел в начале строки", "Формула блоком"),
    )),
)


def help_sections():
    """Справка на языке интерфейса."""
    return [(tr(title), [(tr(keys), tr(action)) for keys, action in rows]) for title, rows in HELP]


def config_dir():
    if sys.platform == "win32":
        root = os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming"
    elif sys.platform == "darwin":
        root = Path.home() / "Library" / "Application Support"
    else:
        root = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(root) / "markdown-editor"


class Recent:
    """Недавно открытые файлы, новые сверху. Отдельно от настроек окна:
    их пишут сразу, чтобы несколько окон не затирали списки друг друга."""

    LIMIT = 12

    def __init__(self, store=None):
        self.store = Path(store) if store else config_dir() / "recent.json"

    def _read(self):
        try:
            items = json.loads(self.store.read_text(encoding="utf-8"))
            return [p for p in items if isinstance(p, str)]
        except (OSError, ValueError, TypeError):
            return []

    def _write(self, items):
        try:
            self.store.parent.mkdir(parents=True, exist_ok=True)
            self.store.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass  # без списка редактор работает

    def paths(self):
        """Только существующие; временно недоступные из списка не выбрасываются."""
        return [p for p in self._read() if os.path.isfile(p)]

    def add(self, path):
        path = str(Path(path).absolute())
        if os.path.isfile(path):
            self._write([path] + [p for p in self._read() if p != path][:self.LIMIT - 1])

    def clear(self):
        self._write([])


class Preferences:
    """Настройки программы. theme: "light", "dark" или None — как в системе.
    resize_columns: менять ширину колонок мышью."""

    def __init__(self, store=None):
        self.store = Path(store) if store else config_dir() / "preferences.json"

    def _read(self):
        try:
            data = json.loads(self.store.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _put(self, name, value):
        data = {**self._read(), name: value}
        try:
            self.store.parent.mkdir(parents=True, exist_ok=True)
            self.store.write_text(json.dumps(data), encoding="utf-8")
        except OSError:
            pass

    @property
    def theme(self):
        value = self._read().get("theme")
        return value if value in ("light", "dark") else None

    @theme.setter
    def theme(self, value):
        self._put("theme", value)

    FONT_SIZES = range(8, 29)

    @property
    def font_size(self):
        value = self._read().get("font_size")
        return value if isinstance(value, int) and value in self.FONT_SIZES else 11

    @font_size.setter
    def font_size(self, value):
        self._put("font_size", min(max(int(value), self.FONT_SIZES[0]), self.FONT_SIZES[-1]))

    @property
    def line_numbers(self):
        return self._read().get("line_numbers") is True

    @line_numbers.setter
    def line_numbers(self, value):
        self._put("line_numbers", bool(value))

    @property
    def language(self):
        """Выбор пользователя: "system", "ru" или "en"."""
        value = self._read().get("language")
        return value if value in i18n.CHOICES else "system"

    @language.setter
    def language(self, value):
        if value in i18n.CHOICES:
            self._put("language", value)

    @property
    def strict(self):
        """Только стандартный markdown, без расширений и своих функций."""
        return self._read().get("strict") is True

    @strict.setter
    def strict(self, value):
        self._put("strict", bool(value))

    @property
    def reopen_last(self):
        return self._read().get("reopen_last") is True

    @reopen_last.setter
    def reopen_last(self, value):
        self._put("reopen_last", bool(value))

    def options(self):
        """То, что передаётся странице редактора."""
        return {"resizeColumns": self.resize_columns, "lineNumbers": self.line_numbers,
                "fontSize": self.font_size, "reopenLast": self.reopen_last,
                "strict": self.strict,
                # Язык меняется только при запуске: тот, что действует сейчас, и выбор.
                "language": i18n.LANG, "languageChoice": self.language}

    @property
    def resize_columns(self):
        return self._read().get("resize_columns") is True

    @resize_columns.setter
    def resize_columns(self, value):
        self._put("resize_columns", bool(value))


def theme_variants(name, dark):
    """Возможные имена светлой или тёмной пары темы GTK, лучшее первым."""
    is_dark = "-dark" in name.lower()
    if is_dark == dark:
        return [name]
    if not dark:
        return [name.replace("-Dark", "").replace("-dark", "")]
    variants = [f"{name}-Dark", f"{name}-dark"]
    for family in ("Mint-Y", "Mint-X"):  # у Mint «Dark» стоит перед цветом
        if name.startswith(family):
            variants.insert(0, family + "-Dark" + name[len(family):])
    return variants


def recent_label(path):
    """«имя — папка», домашняя папка сокращается до «~»."""
    path, home = Path(path), Path.home()
    folder = path.parent
    if folder == home or home in folder.parents:
        folder = Path("~") / folder.relative_to(home)
    return f"{path.name} — {folder}"


OUTSIDE_WARNING = ("Картинка лежит выше папки документа. Если передать или перенести "
                   "документ, ссылка перестанет работать.")


def relative_src(image, doc_path):
    """Путь к картинке для записи в markdown: от папки документа, с «/»."""
    try:
        src = Path(os.path.relpath(image, Path(doc_path).parent)).as_posix()
    except ValueError:  # Windows: другой диск, относительного пути нет
        return Path(image).as_uri()
    src = src.replace("%", "%25")  # иначе читается как начало кода символа
    # «a:b.png» без «./» выглядел бы как адрес со схемой.
    return "./" + src if ":" in src.split("/")[0] else src


def classify_link(href, doc_path=None):
    """('web', адрес), ('file', путь к markdown) или None, если открывать опасно.

    Документ может прийти откуда угодно, поэтому из локальных файлов по ссылке
    открываются только другие markdown-файлы.
    """
    parts = urlsplit(href)
    if parts.scheme in ("http", "https", "mailto"):
        return "web", href
    if parts.scheme not in ("", "file") or parts.netloc or not parts.path:
        return None
    path = Path(unquote(parts.path))
    if path.suffix.lower().lstrip(".") not in EXTENSIONS[:-1]:
        return None
    if not path.is_absolute():
        if not doc_path:
            return None
        path = Path(doc_path).parent / path
    return "file", str(path)
