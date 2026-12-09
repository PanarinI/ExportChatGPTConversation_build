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
pole = {'название': f['appName'], 'краткое (живое)': LIVE_SHORT, 'полное v10': f['storeDesc']}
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
