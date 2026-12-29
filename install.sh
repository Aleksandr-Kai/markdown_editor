#!/usr/bin/env bash
# Добавляет Markdown Editor в меню приложений текущего пользователя
# и связывает его с файлами .md.
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$apps"
# Имя файла совпадает с ID приложения: так Wayland сопоставляет окно и значок.
cat > "$apps/local.MarkdownEditor.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Markdown Editor
Comment=Редактор markdown с форматированием на лету
Exec="$dir/run.sh" %F
Icon=$dir/linux/icons/hicolor/scalable/apps/local.MarkdownEditor.svg
Terminal=false
Categories=Office;WordProcessor;
MimeType=text/markdown;text/x-markdown;application/x-mdz;
StartupWMClass=local.MarkdownEditor
DESKTOP
# Собственный тип .mdz: zip с документом и картинками.
mime="${XDG_DATA_HOME:-$HOME/.local/share}/mime"
mkdir -p "$mime/packages"
cat > "$mime/packages/markdown-editor.xml" <<'MIME'
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-mdz">
    <comment>Markdown document with attachments</comment>
    <comment xml:lang="ru">Документ Markdown с вложениями</comment>
    <sub-class-of type="application/zip"/>
    <glob pattern="*.mdz"/>
  </mime-type>
</mime-info>
MIME
if command -v update-mime-database >/dev/null; then
    update-mime-database "$mime"
fi

# Редактор по умолчанию для markdown. Второй тип встречается в старых системах.
if command -v update-desktop-database >/dev/null; then
    update-desktop-database "$apps"
fi
for type in text/markdown text/x-markdown application/x-mdz; do
    xdg-mime default local.MarkdownEditor.desktop "$type"
done

# Команда для терминала: mdedit файл.md. Чужой файл с тем же именем не трогаем.
bin="$HOME/.local/bin"
mkdir -p "$bin"
if [[ ! -e "$bin/mdedit" || -L "$bin/mdedit" ]]; then
    ln -sfn "$dir/run.sh" "$bin/mdedit"
    case ":$PATH:" in
        *":$bin:"*) echo "Команда: mdedit файл.md" ;;
        *) echo "Команда mdedit лежит в $bin — добавьте эту папку в PATH." ;;
    esac
else
    echo "Команда mdedit не создана: $bin/mdedit уже занят другим файлом." >&2
fi

echo "Готово: ярлык добавлен в меню, файлы .md и .mdz открываются в Markdown Editor."
