"""Язык интерфейса. Тексты в коде русские; перевод берётся из общего с веб-ядром
словаря, где ключ — русская строка, а «{}» — место для подстановки."""
import json
import os
import subprocess
import sys
from pathlib import Path

DICTIONARY = Path(__file__).resolve().parent / "dist" / "en.json"
CHOICES = ("system", "ru", "en")
LANG = "ru"
_words = {}


def system_language():
    """"ru", если система русская, иначе "en"."""
    if sys.platform == "win32":
        import ctypes
        return "ru" if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF == 0x19 else "en"
    name = next((os.environ[key] for key in ("LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG")
                 if os.environ.get(key)), "")
    if not name and sys.platform == "darwin":  # у программ из Finder переменных нет
        try:
            name = subprocess.run(["defaults", "read", "-g", "AppleLocale"],
                                  capture_output=True, text=True).stdout
        except OSError:
            pass
    return "ru" if name.startswith("ru") else "en"


def use(choice):
    """Выбирает язык на время работы программы: "system", "ru" или "en"."""
    global LANG, _words
    LANG = choice if choice in ("ru", "en") else system_language()
    _words = json.loads(DICTIONARY.read_text(encoding="utf-8")) if LANG == "en" else {}


def tr(text, *args):
    text = _words.get(text, text)
    return text.format(*args) if args else text
