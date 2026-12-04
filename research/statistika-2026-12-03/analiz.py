#!/usr/bin/env python3
"""Разбор снимка 03.12.2026 (raw/ ← snyat.py), без сети.

Пишет po-dnyam.csv · po-nedelyam.csv · po-mesyacam.csv · do-posle.csv · vitrina-istochniki.csv · formaty.csv
и печатает сводку. Запуск: python3 -I analiz.py

Как считаются возвраты (людей поштучно GA4 не отдаёт). Для соседних отрезков дат A и B:
  были и в A, и в B = люди(A) + люди(B) − люди(A+B одним отрезком).
  Новые за неделю W = люди(с 1.08 по конец W) − люди(с 1.08 по конец W−1): те, кого раньше в экспорте не было.
  Вернувшиеся за неделю W = люди(W) − новые(W): экспортировали и раньше (в любую неделю с 1.08).
«Человек» = установка: client_id случайный и живёт в хранилище расширения, переустановка — новый человек.
"""
import csv, json, math, os, statistics
from collections import defaultdict
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
NACHALO, KONEC = date(2026, 8, 1), date(2026, 12, 2)
STOR = 'chromewebstore.google.com'
WELCOME = '/ExportChatGPTConversation/'
DNI = 'пн вт ср чт пт сб вс'.split()


def rows(name):
    data = json.load(open(os.path.join(RAW, name + '.json')))
    return [[v['value'] for v in r['dimensionValues']] + [v['value'] for v in r['metricValues']]
            for r in data.get('rows', [])]


def dt(s):
    return date(int(s[:4]), int(s[4:6]), int(s[6:]))


def dni(a, b):
    while a <= b:
        yield a
        a += timedelta(days=1)


def pishi(name, table):
    with open(os.path.join(HERE, name), 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=list(table[0]))
        w.writeheader()
        w.writerows(table)


def r1(x):
    return None if x is None else round(x, 1)


# ── 1. по дням ───────────────────────────────────────────────────────────────────────────────────────────────────
den = defaultdict(lambda: defaultdict(int))
for ds, e, c, u in rows('sobytiya-po-dnyam'):
    k = dt(ds)
    if e == 'export_completed':
        den[k]['eksporty'] += int(c)
        den[k]['eksportery'] += int(u)
    elif e == 'export_failed':
        den[k]['otkazy'] += int(c)
    elif e == 'export_selected_used':
        den[k]['vybor_blokov'] += int(c)
for ds, e, path, c, u in rows('stranicy-po-dnyam'):
    if path == WELCOME and e == 'first_visit':
        den[dt(ds)]['welcome_pervye'] += int(u)
for ds, host, e, c, u in rows('vitrina-po-dnyam'):
    if host != STOR:
        continue
    k = dt(ds)
    if e == 'page_view':
        den[k]['vitrina_prosmotry'] += int(c)
        den[k]['vitrina_lyudi'] += int(u)
    elif e == 'first_visit':
        den[k]['vitrina_pervye'] += int(u)
    elif e == 'install':
        den[k]['ustanovki'] += int(c)

POLYA = ['ustanovki', 'vitrina_prosmotry', 'vitrina_lyudi', 'vitrina_pervye', 'welcome_pervye',
         'eksporty', 'eksportery', 'otkazy', 'vybor_blokov']
po_dnyam = []
for k in dni(NACHALO, KONEC):
    row = {'data': str(k), 'den': DNI[k.weekday()]}
    row.update({p: den[k][p] for p in POLYA})
    row['eksportov_na_cheloveka'] = r1(den[k]['eksporty'] / den[k]['eksportery']) if den[k]['eksportery'] else None
    po_dnyam.append(row)
pishi('po-dnyam.csv', po_dnyam)


def summa(pole, a, b):
    return sum(den[k][pole] for k in dni(a, b))


# ── 2. отрезки: люди на сплошных отрезках дат ──────────────────────────────────────────────────────────────────
O = json.load(open(os.path.join(RAW, 'otrezki.json')))


def L(a, b):
    return O[f'{a}|{b}']['lyudi']   # KeyError = отрезок не снят (snyat.py) — пусть падает громко


def oba(a1, b1, a2, b2):
    """Люди, бывшие и в [a1,b1], и в соседнем следующем [a2,b2]."""
    assert a2 == b1 + timedelta(days=1)
    return L(a1, b1) + L(a2, b2) - L(a1, b2)


pn = NACHALO + timedelta(days=(7 - NACHALO.weekday()) % 7)
ned = []
while pn <= KONEC:
    ned.append((pn, min(pn + timedelta(days=6), KONEC)))
    pn += timedelta(days=7)
polnye = [w for w in ned if (w[1] - w[0]).days == 6]

po_ned = []
for i, (a, b) in enumerate(ned):
    u = L(a, b)
    novye = L(NACHALO, b) - L(NACHALO, ned[i - 1][1]) if i else None
    row = {'nedelya': f'{a:%d.%m}–{b:%d.%m}', 'dnej': (b - a).days + 1,
           'ustanovki': summa('ustanovki', a, b), 'welcome_pervye': summa('welcome_pervye', a, b),
           'eksporty': summa('eksporty', a, b), 'lyudi': u,
           'novye': novye, 'vernuvshiesya': (u - novye) if novye is not None else None,
           'eksportov_na_cheloveka': r1(summa('eksporty', a, b) / u) if u else None,
           'cheloveko_dni': summa('eksportery', a, b)}
    row['dnej_na_cheloveka'] = r1(row['cheloveko_dni'] / u) if u else None
    if i + 1 < len(ned):
        s = oba(a, b, *ned[i + 1])
        row['i_v_sled_nedelyu'] = s
        row['i_v_sled_nedelyu_dolya'] = r1(100 * s / u)
        row['sled_nedelya_polnaya'] = (ned[i + 1][1] - ned[i + 1][0]).days == 6
    if (a, b) in polnye:
        j = polnye.index((a, b))
        if j + 4 < len(polnye):
            s = oba(a, b, polnye[j + 1][0], polnye[j + 4][1])
            row['v_4_sled_nedeli'] = s
            row['v_4_sled_nedeli_dolya'] = r1(100 * s / u)
    po_ned.append(row)
klyuchi = []
for r in po_ned:
    klyuchi += [k for k in r if k not in klyuchi]
po_ned = [{k: r.get(k) for k in klyuchi} for r in po_ned]
pishi('po-nedelyam.csv', po_ned)

# месяцы
mes, m = [], NACHALO
while m <= KONEC:
    nxt = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
    mes.append((m, min(nxt - timedelta(days=1), KONEC)))
    m = nxt
po_mes = []
for i, (a, b) in enumerate(mes):
    u = L(a, b)
    novye = L(NACHALO, b) - L(NACHALO, mes[i - 1][1]) if i else None
    row = {'mesyac': f'{a:%m.%Y}', 'dnej': (b - a).days + 1, 'ustanovki': summa('ustanovki', a, b),
           'welcome_pervye': summa('welcome_pervye', a, b), 'eksporty': summa('eksporty', a, b), 'lyudi': u,
           'novye': novye, 'vernuvshiesya': (u - novye) if novye is not None else None,
           'eksportov_na_cheloveka': r1(summa('eksporty', a, b) / u), 'cheloveko_dni': summa('eksportery', a, b)}
    row['dnej_na_cheloveka'] = r1(row['cheloveko_dni'] / u)
    if i + 1 < len(mes):
        s = oba(a, b, *mes[i + 1])
        row['i_v_sled_mesyac'] = s
        row['i_v_sled_mesyac_dolya'] = r1(100 * s / u)
        s = oba(a, b, mes[i + 1][0], KONEC)
        row['pozzhe_do_02_12'] = s
        row['pozzhe_do_02_12_dolya'] = r1(100 * s / u)
    po_mes.append(row)
klyuchi = []
for r in po_mes:
    klyuchi += [k for k in r if k not in klyuchi]
po_mes = [{k: r.get(k) for k in klyuchi} for r in po_mes]
pishi('po-mesyacam.csv', po_mes)

# ── 3. до и после 25.11 (новые тексты магазина, пакет 1.3.2) ─────────────────────────────────────────────────
OKNA = {'до (11–24.11)': (date(2026, 11, 11), date(2026, 11, 24)),
        'до, неделя 1.3.0 (18–24.11)': (date(2026, 11, 18), date(2026, 11, 24)),
        'после (26.11–02.12)': (date(2026, 11, 26), date(2026, 12, 2))}
BAZA = (date(2026, 9, 28), date(2026, 11, 24))   # 8 недель: отсюда разброс день ко дню
posle = OKNA['после (26.11–02.12)']
do_posle = []
for pole in ['vitrina_prosmotry', 'vitrina_lyudi', 'vitrina_pervye', 'ustanovki', 'welcome_pervye',
             'eksporty', 'eksportery']:
    sd = statistics.stdev([den[k][pole] for k in dni(*BAZA)])
    row = {'pole': pole}
    for name, (a, b) in OKNA.items():
        row[name] = r1(summa(pole, a, b) / ((b - a).days + 1))
    n_do = (OKNA['до (11–24.11)'][1] - OKNA['до (11–24.11)'][0]).days + 1
    n_po = (posle[1] - posle[0]).days + 1
    row['raznica'] = r1(row['после (26.11–02.12)'] - row['до (11–24.11)'])
    row['shum_2se'] = r1(2 * sd * math.sqrt(1 / n_do + 1 / n_po))
    row['razbros_den_sd'] = r1(sd)
    do_posle.append(row)
# конверсия страницы: установки / первые визиты (канон 4.5) и установки / люди с просмотром
for nazv, znam in (('konversiya_ust_na_pervye', 'vitrina_pervye'), ('konversiya_ust_na_lyudej', 'vitrina_lyudi')):
    row = {'pole': nazv}
    for name, (a, b) in OKNA.items():
        row[name] = r1(100 * summa('ustanovki', a, b) / summa(znam, a, b))
    p = summa('ustanovki', *BAZA) / summa(znam, *BAZA)
    n1, n2 = summa(znam, *OKNA['до (11–24.11)']), summa(znam, *posle)
    row['raznica'] = r1(row['после (26.11–02.12)'] - row['до (11–24.11)'])
    row['shum_2se'] = r1(200 * math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)))
    row['razbros_den_sd'] = None
    do_posle.append(row)
pishi('do-posle.csv', do_posle)

# источники и языки витрины: в день, до и после
ist = []
for chto in ('istochniki', 'yazyki'):
    agg = defaultdict(lambda: defaultdict(float))
    for kogda, dnej in (('do', 14), ('posle', 7)):
        for src, e, c, u in rows(f'vitrina-{chto}-{kogda}'):
            agg[(src, e)][kogda] += int(c) / dnej
    for (src, e), v in sorted(agg.items(), key=lambda kv: -(kv[1]['do'] + kv[1]['posle'])):
        ist.append({'razrez': chto, 'znachenie': src, 'sobytie': e, 'v_den_do': r1(v['do']), 'v_den_posle': r1(v['posle'])})
pishi('vitrina-istochniki.csv', ist)

# ── 4. форматы (измерение заведено 24.11) ─────────────────────────────────────────────────────────────────────
fmt = sorted(rows('formaty'), key=lambda r: -int(r[1]))
vsego = sum(int(r[1]) for r in fmt if r[0] != '(not set)')
formaty = [{'format': f, 'eksporty': int(c), 'lyudi': int(u),
            'dolya_eksportov': r1(100 * int(c) / vsego) if f != '(not set)' else None} for f, c, u in fmt]
pishi('formaty.csv', formaty)

# ── сводка ───────────────────────────────────────────────────────────────────────────────────────────────────
if __name__ == '__main__':
    def tab(t, cols):
        print(' | '.join(cols))
        for r in t:
            print(' | '.join('' if r.get(c) is None else str(r.get(c)) for c in cols))
    print('\n== ПО НЕДЕЛЯМ ==')
    tab(po_ned, ['nedelya', 'dnej', 'ustanovki', 'welcome_pervye', 'eksporty', 'lyudi', 'novye', 'vernuvshiesya',
                 'eksportov_na_cheloveka', 'dnej_na_cheloveka', 'i_v_sled_nedelyu_dolya', 'v_4_sled_nedeli_dolya'])
    print('\n== ПО МЕСЯЦАМ ==')
    tab(po_mes, ['mesyac', 'dnej', 'ustanovki', 'welcome_pervye', 'eksporty', 'lyudi', 'novye', 'vernuvshiesya',
                 'eksportov_na_cheloveka', 'dnej_na_cheloveka', 'i_v_sled_mesyac_dolya', 'pozzhe_do_02_12_dolya'])
    print('\nвсе экспортёры 01.08–02.12:', L(NACHALO, KONEC), '· экспортов', O[f'{NACHALO}|{KONEC}']['eksporty'],
          '· установок (витрина)', summa('ustanovki', NACHALO, KONEC), '· welcome', summa('welcome_pervye', NACHALO, KONEC))
    print('\n== ДО / ПОСЛЕ ==')
    tab(do_posle, list(do_posle[0]))
    print('\n== ФОРМАТЫ с 24.11 ==')
    tab(formaty, list(formaty[0]))
    print('\n== ПОСЛЕДНИЕ 14 ДНЕЙ ==')
    tab(po_dnyam[-14:], ['data', 'den', 'ustanovki', 'vitrina_prosmotry', 'welcome_pervye', 'eksporty', 'eksportery',
                         'eksportov_na_cheloveka'])
