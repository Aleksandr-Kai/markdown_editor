"""«Запаковать»: документ и связанные с ним локальные файлы в один zip.

Пути внутри папки документа сохраняются. Файлы из других мест кладутся в «files/»,
а ссылки на них исправляются в копии внутри архива; оригиналы не меняются.
"""
import html
import os
import re
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlsplit
from urllib.request import url2pathname

from i18n import tr

MARKDOWN = (".md", ".markdown", ".mdown", ".mkd")
OUTSIDE = "files"

FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}\1[`~]*[ \t\r]*$|\Z)", re.M | re.S)
CODE = re.compile(r"(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n).)+?(?<!`)\1(?!`)", re.S)
COMMENT = re.compile(r"<!--.*?-->", re.S)
INLINE = re.compile(r"\]\([ \t]*\n?[ \t]*(<[^<>\n]*>|(?:\\.|[^()\s]|\((?:\\.|[^()\s])*\))+)")
DEFINITION = re.compile(r"^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(<[^<>\n]*>|\S+)", re.M)
TAG = re.compile(r"<(?:img|a|source|video|audio)\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*>", re.I)
ATTRIBUTE = re.compile(r"\s(?:src|href|poster)\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>\"']+)", re.I)


def references(text):
    """[(начало, конец, "md" или "html")] для каждого адреса; код не в счёт."""
    masked = text
    for pattern in (FENCE, COMMENT, CODE):
        masked = pattern.sub(lambda m: "\0" * len(m.group()), masked)
    found = [(*m.span(1), "md") for p in (INLINE, DEFINITION) for m in p.finditer(masked)]
    for tag in TAG.finditer(masked):
        found += [(tag.start() + m.start(1), tag.start() + m.end(1), "html")
                  for m in ATTRIBUTE.finditer(tag.group())]
    return sorted(found)


def parse_target(raw, kind):
    """(путь, хвост «?…#…») для локального адреса, иначе None."""
    if kind == "html":
        value = html.unescape(raw[1:-1] if raw[0] in "\"'" else raw)
    else:
        value = raw[1:-1] if raw.startswith("<") else raw
        value = re.sub(r"\\([!-/:-@\[-`{-~])", r"\1", value)
    tail = re.search(r"[?#].*$", value)
    tail = tail.group() if tail else ""
    value = value[:len(value) - len(tail)]
    parts = urlsplit(value)
    if parts.scheme == "file":
        return url2pathname(parts.path), tail
    if len(parts.scheme) > 1 or value.startswith("//") or not value:  # веб, mailto, якорь
        return None
    return unquote(value), tail


def format_target(path, tail, raw, kind):
    path = path.replace("%", "%25").replace("#", "%23").replace("?", "%3F")
    value = path + tail
    if kind == "html":
        quote = raw[0] if raw[0] in "\"'" else '"'
        return quote + html.escape(value, quote=True) + quote
    return f"<{value}>" if raw.startswith("<") or re.search(r"[\s()]", value) else value


IMAGE = re.compile(r"!\[(?:\\.|[^\]\\])*\]\([ \t]*\n?[ \t]*(<[^<>\n]*>|(?:\\.|[^()\s]|\((?:\\.|[^()\s])*\))+)")
IMG_TAG = re.compile(r"<img\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*>", re.I)


def local_images(text, folder):
    """Локальные файлы картинок, на которые ссылается текст."""
    for pattern in (FENCE, COMMENT, CODE):
        text = pattern.sub(lambda m: "\0" * len(m.group()), text)
    raw = [(m.group(1), "md") for m in IMAGE.finditer(text)]
    raw += [(a.group(1), "html") for tag in IMG_TAG.finditer(text)
            for a in ATTRIBUTE.finditer(tag.group())]
    targets = (parse_target(value, kind) for value, kind in raw)
    return {os.path.normpath(os.path.join(folder, t[0])) for t in targets
            if t and os.path.isfile(os.path.join(folder, t[0]))}


def inside(path, folder):
    return Path(path).is_relative_to(folder)


NOTES = ".notes.json"  # маркер и комментарии к документу


class Pack:
    """Что попадёт в архив. Создание только читает файлы."""

    def __init__(self, document, data=None, main_name=None, inside_only=False,
                 extras=(), add=None):
        """add — {имя в архиве: содержимое} сверх найденных файлов. data заменяет содержимое документа на диске. main_name — его имя в архиве.
        inside_only: не брать ничего вне папки документа."""
        document = Path(os.path.abspath(document))
        self.document, self.root = document, document.parent
        self.missing, self.skipped, self.add = [], [], dict(add or {})
        self._texts = {}  # markdown-файл: (текст, [(начало, конец, вид, цель, хвост)])
        files, queue = [document], [document]
        while queue:
            source = queue.pop(0)
            try:
                content = data if source == document and data is not None else None
                text = (source.read_bytes() if content is None else content).decode("utf-8")
            except UnicodeDecodeError:
                if source == document:
                    raise
                continue  # не текст: кладётся как есть
            links = []
            for start, end, kind in references(text):
                parsed = parse_target(text[start:end], kind)
                if not parsed:
                    continue
                target = Path(os.path.normpath(source.parent / parsed[0]))
                if not target.is_file():
                    if not target.is_dir() and str(target) not in self.missing:
                        self.missing.append(str(target))
                    continue
                if self._secret(target) or (inside_only and self._outside(target)):
                    if str(target) not in self.skipped:
                        self.skipped.append(str(target))
                    continue
                links.append((start, end, kind, target, parsed[1]))
                if target not in files:
                    files.append(target)
                    if target.suffix.lower() in MARKDOWN:
                        queue.append(target)
            self._texts[source] = (text, links)
        files += [Path(p) for p in extras if Path(p) not in files and Path(p).is_file()]
        # Заметки лежат рядом с документом и ссылок на них в тексте нет.
        if main_name is None:
            for source in list(self._texts):
                notes = source.with_name(source.name + NOTES)
                if notes.is_file() and not self._outside(notes) and notes not in files:
                    files.append(notes)
        self._name(files, main_name)

    def _outside(self, path):
        """Лежит ли файл на самом деле вне папки документа (с учётом ссылок)."""
        return not inside(os.path.realpath(path), os.path.realpath(self.root))

    def _secret(self, path):
        """Скрытые файлы из чужих папок (ключи, настройки) не берутся никогда:
        документ мог прийти от кого угодно, а архив отправляют дальше."""
        real = Path(os.path.realpath(path))
        return self._outside(path) and any(part.startswith(".") for part in real.parts)

    def _name(self, files, main_name):
        """Имена в архиве: сначала свои файлы, затем чужие без совпадений."""
        self.names, used = {}, set()
        if main_name:
            self.names[self.document] = main_name
            used.add(main_name.lower())
        for path in files:
            if path not in self.names and inside(path, self.root):
                name = path.relative_to(self.root).as_posix()
                if name.lower() not in used:
                    self.names[path] = name
                    used.add(name.lower())
        for path in files:
            if path in self.names:
                continue
            name, number = f"{OUTSIDE}/{path.name}", 2
            while name.lower() in used:
                name = f"{OUTSIDE}/{path.stem}-{number}{path.suffix}"
                number += 1
            self.names[path] = name
            used.add(name.lower())

    def content(self, path):
        """Новое содержимое markdown-файла с поправленными путями."""
        text, links = self._texts[path]
        folder = os.path.dirname(self.names[path]) or "."
        for start, end, kind, target, tail in reversed(links):
            wanted = Path(os.path.relpath(self.names[target], folder)).as_posix()
            raw = text[start:end]
            current = parse_target(raw, kind)[0]
            if os.path.isabs(current) or os.path.normpath(current) != os.path.normpath(wanted):
                text = text[:start] + format_target(wanted, tail, raw, kind) + text[end:]
        return text.encode()

    def has_outside(self):
        return any(self._outside(p) for p in self.names if p != self.document)

    def summary(self, limit=15):
        """Список для подтверждения: пользователь видит, что именно отдаёт."""
        others = [p for p in self.names if p != self.document]
        lines = [tr("Связанных файлов: {}", len(others)) if others else
                 tr("Связанных файлов нет, в архиве будет только документ.")]
        # Файлы из чужих папок первыми: их важнее всего увидеть.
        others.sort(key=lambda p: not self._outside(p))
        lines += [tr("• {}  (из другой папки)", p) if self._outside(p) else
                  f"• {self.names[p]}" for p in others[:limit]]
        if len(others) > limit:
            lines.append(tr("…и ещё {}", len(others) - limit))
        for title, paths in ((tr("Не найдены"), self.missing),
                             (tr("Пропущены скрытые файлы"), self.skipped)):
            if paths:
                lines += ["", f"{title}:"] + [f"• {p}" for p in paths[:5]]
                if len(paths) > 5:
                    lines.append(tr("…и ещё {}", len(paths) - 5))
        return "\n".join(lines)

    def write(self, archive):
        archive = Path(os.path.realpath(archive))  # ссылку не заменяем файлом
        if any(os.path.realpath(archive) == os.path.realpath(p) for p in self.names):
            raise OSError(tr("Архив нельзя записать поверх файла, который в него входит."))
        fd, temp = tempfile.mkstemp(dir=archive.parent, suffix=".zip.tmp")
        os.close(fd)
        try:
            with zipfile.ZipFile(temp, "w", zipfile.ZIP_DEFLATED,
                                 strict_timestamps=False) as z:
                for path, name in self.names.items():
                    if path in self._texts:
                        z.writestr(name, self.content(path))
                    else:
                        z.write(path, name)
                for name, content in self.add.items():
                    z.writestr(name, content)
            try:
                mode = archive.stat().st_mode & 0o7777
            except FileNotFoundError:
                umask = os.umask(0)
                os.umask(umask)
                mode = 0o666 & ~umask
            os.chmod(temp, mode)
            os.replace(temp, archive)
        except BaseException:
            Path(temp).unlink(missing_ok=True)
            raise
