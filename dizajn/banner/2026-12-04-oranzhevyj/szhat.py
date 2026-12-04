#!/usr/bin/env python3
"""Пережать скриншот стора: канон 3.1:54 — PNG «не более 800 кб» при максимально возможном качестве.

Сначала без потерь: те же RGB заново упакованы (фильтр строки — лучший из пяти по сумме модулей, zlib 9) в 24-битный
PNG без альфы (магазин просит именно такой). Не влезло в 800 000 байт — самый мелкий шаг яркости, при котором влезает:
каждый канал округляется до кратного q (q = 2 — ошибка не больше 1 уровня из 255, глазом не видно). Файл заменяется,
только если вышел меньше. В конце — размеры и шаг; код выхода 1, если не влезло и при q = 8.
$0, без библиотек: PNG → BMP через sips (macOS). Запуск: python3 -I szhat.py файл.png [...]
"""
import os, struct, subprocess, sys, tempfile, zlib

LIMIT = 800_000


def rgb(png):
    tmp = os.path.join(tempfile.mkdtemp(), 'a.bmp')
    subprocess.run(['sips', '-s', 'format', 'bmp', png, '--out', tmp], check=True, capture_output=True)
    b = open(tmp, 'rb').read()
    off, = struct.unpack_from('<I', b, 10); w, h = struct.unpack_from('<ii', b, 18); bpp, = struct.unpack_from('<H', b, 28)
    st = bpp // 8; row = (w * st + 3) & ~3; H = abs(h)
    px = bytearray(w * H * 3)
    for y in range(H):
        o = off + ((H - 1 - y) if h > 0 else y) * row
        r = b[o:o + w * st]
        px[y*w*3:(y+1)*w*3:3] = r[2::st]; px[y*w*3+1:(y+1)*w*3:3] = r[1::st]; px[y*w*3+2:(y+1)*w*3:3] = r[0::st]
    return w, H, px


def paeth(a, b, c):
    p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    return a if pa <= pb and pa <= pc else (b if pb <= pc else c)


def filtered(w, h, px):
    n = w * 3; prev = bytes(n); raw = bytearray()
    cost = lambda f: sum(v if v < 128 else 256 - v for v in f)
    for y in range(h):
        line = bytes(px[y * n:(y + 1) * n]); left = b'\0\0\0' + line[:-3]; ul = b'\0\0\0' + prev[:-3]
        cands = [
            (0, line),
            (1, bytes((a - l) & 255 for a, l in zip(line, left))),
            (2, bytes((a - p) & 255 for a, p in zip(line, prev))),
            (3, bytes((a - ((l + p) >> 1)) & 255 for a, l, p in zip(line, left, prev))),
            (4, bytes((a - paeth(l, p, c)) & 255 for a, l, p, c in zip(line, left, prev, ul))),
        ]
        ft, f = min(cands, key=lambda t: cost(t[1]))
        raw.append(ft); raw += f; prev = line
    return bytes(raw)


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)


def encode(w, h, px):
    raw = filtered(w, h, px)
    best = None
    for strategy in (zlib.Z_DEFAULT_STRATEGY, zlib.Z_FILTERED):
        co = zlib.compressobj(9, zlib.DEFLATED, 15, 9, strategy)
        data = co.compress(raw) + co.flush()
        if best is None or len(data) < len(best):
            best = data
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) +
            chunk(b'IDAT', best) + chunk(b'IEND', b''))


def main(paths):
    bad = 0
    for p in paths:
        before = os.path.getsize(p)
        w, h, px = rgb(p)
        png, shag = encode(w, h, px), 1
        for q in (2, 3, 4, 6, 8):
            if len(png) <= LIMIT:
                break
            png, shag = encode(w, h, bytes(min(255, round(v / q) * q) for v in px)), q
        if len(png) < before:
            open(p, 'wb').write(png)
        after = os.path.getsize(p)
        ok = after <= LIMIT
        bad += not ok
        how = 'без потерь' if shag == 1 else f'шаг яркости {shag} (ошибка ≤ {shag // 2} из 255)'
        print(f'{os.path.basename(p)}: {before // 1024} → {after // 1024} КБ, {how} {"✓" if ok else "✗ больше 800 КБ"}')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
