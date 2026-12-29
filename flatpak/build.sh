#!/usr/bin/env bash
# Собирает Flatpak, ставит его текущему пользователю и делает файл для передачи.
# Нужны flatpak и один раз:
#   flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
#   flatpak install --user flathub org.flatpak.Builder
set -euo pipefail
cd "$(dirname "$0")/.."
id=io.github.aleksandr_kai.MarkdownEditor
flatpak run org.flatpak.Builder --user --install --force-clean --disable-rofiles-fuse \
    --install-deps-from=flathub --repo=build/flatpak-repo \
    build/flatpak "flatpak/$id.yml"
mkdir -p release
flatpak build-bundle --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    build/flatpak-repo release/MarkdownEditor.flatpak "$id"
echo "Готово: release/MarkdownEditor.flatpak; запуск: flatpak run $id"
