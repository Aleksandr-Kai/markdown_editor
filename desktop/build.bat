@echo off
chcp 65001 >nul
rem Собирает MarkdownEditor.exe. Нужны Python 3.10+ и готовая папка dist.
cd /d "%~dp0.."
python -m pip install -r desktop\requirements.txt pyinstaller || exit /b 1
python -m PyInstaller --distpath release --onefile --windowed --icon desktop\app.ico --name MarkdownEditor --paths . --add-data "dist;dist" desktop\markdown_editor_desktop.py || exit /b 1
echo Готово: release\MarkdownEditor.exe
