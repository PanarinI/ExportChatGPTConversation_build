#!/bin/bash
# Оранжевый вариант трёх скриншотов стора — для сравнения с Б (вопрос автора 04.12; канон 3.1:49 — контрастный фон).
# perekras.py (поле слайдов 1 и 3) → slajd-N.html → slajd-N.png (1280×800) → szhat.py (без потерь, ≤ 800 КБ, канон 3.1:54)
# + кадр «Б · оранжевый» на белой странице, как в магазине → dizajn/kadry/2026-12-04-oranzhevyj/sravnenie.png.
# Chrome for Testing, не /Applications Chrome (память, 18.11).
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../kadry/2026-12-04-oranzhevyj"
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
python3 -I "$here/perekras.py" 1 >/dev/null
python3 -I "$here/perekras.py" 3 >/dev/null
for n in 1 2 3; do shot "slajd-$n.html" 1280 800 "$here/slajd-$n.png"; done
python3 -I "$here/szhat.py" "$here"/slajd-[123].png
shot sravnenie.html 2000 980 "$out/sravnenie.png"
ls -la "$out"
