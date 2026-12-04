#!/bin/bash
# Слайд 1 с четвёртой фишкой «Also to Word» в обоих полях (идея автора 04.12: «где-нибудь указал бы … и Word тоже»).
# slajd-1-b.html / slajd-1-oranzh.html — копии слайда 1 из ../2026-11-25-svetloe/ и ../2026-12-04-oranzhevyj/ (оригиналы
# не тронуты — память «не перезатирать») → PNG 1280×800 → szhat.py (≤ 800 КБ, канон 3.1:54) → кадр на белой странице
# → dizajn/kadry/2026-12-04-word/sravnenie.png. Chrome for Testing, не /Applications Chrome (память, 18.11).
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../kadry/2026-12-04-word"
cft="$HOME/.cache/chrome-for-testing/158.0.8127.36/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
[ -x "$cft" ] || { echo "нет Chrome for Testing: $cft"; exit 1; }
mkdir -p "$out"
shot() {  # shot <страница> <ширина> <высота> <png>
  prof="$(mktemp -d)"
  "$cft" --headless=new --disable-gpu --allow-file-access-from-files --hide-scrollbars --no-first-run \
    --user-data-dir="$prof" --force-device-scale-factor=1 --window-size="$2,$3" --virtual-time-budget=800 \
    --screenshot="$4" "file://$here/$1" >/dev/null 2>&1
  rm -rf "$prof"
}
for v in b oranzh; do shot "slajd-1-$v.html" 1280 800 "$here/slajd-1-$v.png"; done
python3 -I "$here/../2026-12-04-oranzhevyj/szhat.py" "$here/slajd-1-b.png" "$here/slajd-1-oranzh.png"
shot sravnenie.html 2000 710 "$out/sravnenie.png"
ls -la "$here" "$out"
