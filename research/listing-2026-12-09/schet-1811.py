"""Счёт v10 по НАСТОЯЩИМ спискам 18.11 (../listing-2026-11-18/kluchi.csv), по полям отдельно. $0, без сети.
Канон 2.1: точный ключ названия 7–10 раз — в ПОЛНОМ описании (чек-лист «итогового полного описания», 2.1-meta-cws.md:91);
в кратком — 1 раз (:53); вхождения внутри длинных ключей считаются (:93). Ключ = точная фраза (так считал 18.11 schet.py).
Краткое берётся живое (пакет 1.3.2) — его и увидит магазин вместе с новым полным. Запуск: python3 -I schet-1811.py teksty/v10.md"""
import csv, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
LIVE_SHORT = 'Easily export ChatGPT conversation in one click: as a PDF or Word file, only the blocks you need, or straight to Claude.'
t = open(sys.argv[1], encoding='utf-8').read()
f = {k: v.strip() for k, v in re.findall(r'## (\w+)\n(.*?)(?=\n## |\Z)', t, re.S)}
def norm(s): return ' ' + ' '.join(re.findall(r"[a-z0-9]+(?:'[a-z]+)?", s.lower())) + ' '
pole = {'название': f['appName'], 'краткое (живое)': LIVE_SHORT, 'полное': f['storeDesc']}
rows = [r for r in csv.DictReader(open(os.path.join(HERE, '../listing-2026-11-18/kluchi.csv'))) if r['group'] in ('Main', 'Extra')]
print('ключ'.ljust(46), ' | '.join(pole), sep='')
for g in ('Main', 'Extra'):
    tot = [0, 0, 0]
    print(f'— {g}')
    for r in rows:
        if r['group'] != g: continue
        n = [norm(v).count(norm(r['key'])) for v in pole.values()]
        tot = [a + b for a, b in zip(tot, n)]
        print(f"  {r['key']:44}", '   '.join(f'{x:2}' for x in n))
    print(f"  {'= сумма':44}", '   '.join(f'{x:2}' for x in tot))

# Листинг целиком (название + краткое + полное — так его видит модерация и Text Checker): длины, ChatGPT, частоты слов.
from collections import Counter
W = re.findall(r"[a-z0-9]+(?:'[a-z]+)?", '\n'.join(pole.values()).lower())
SMALL = {'a', 'an', 'the', 'to', 'of', 'and', 'or', 'in', 'on', 'for', 'it', 'is', 'you', 'your', 'with', 'as', 'at', 'by',
         'from', 'that', 'this', 'be', 'are', 'its', 'so', 'if', 'how', 'can', 'do', 'not', 'no', 'there', 'each', 'them', 'their', 'they'}
print(f"\nполное {len(f['storeDesc'])} зн. (канон ~4500) · слов в листинге {len(W)}")
print('ChatGPT по полям:', ' · '.join(f'{k} {norm(v).count(" chatgpt ")}' for k, v in pole.items()),
      f'· всего {W.count("chatgpt")} (рамка ≤ 17)')
for z in ('how to', 'can you export'):
    if z in norm(f['storeDesc']): print('  ⚠ вопрос-запрос:', z)
print('частые значимые слова (доля в листинге; Text Checker — красное от ~3 %):')
for w, n in [x for x in Counter(W).most_common(40) if x[0] not in SMALL][:14]:
    print(f'  {w:13} {n:3}  {100 * n / len(W):4.2f} %' + ('  ⚠' if n / len(W) >= 0.03 else ''))
