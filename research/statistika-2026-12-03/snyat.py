#!/usr/bin/env python3
"""Снимок 03.12.2026 — судьба установок ExportGPT. $0, только чтение. Разбор — analiz.py, выводы — README.md.

Два ресурса GA4:
  540507186 — события расширения (Measurement Protocol, личность = случайный client_id установки) + приветственная
              страница /ExportChatGPTConversation/ (gtag, она же лендинг). Сервис-аккаунт.
  541553193 — страница товара в магазине (page_view · first_visit · install). Только от имени автора: OAuth, токен exportgpt
              (app-studio/analytics/REVISION.md §1).

Людей поштучно Data API не отдаёт. Поэтому возвраты считаются вычитанием по сплошным отрезкам дат:
  кто был и в A, и в B (A и B — соседние отрезки) = люди(A) + люди(B) − люди(A и B одним отрезком).
Для этого снимается число уникальных экспортёров на каждом нужном отрезке (raw/otrezki.json).

Пишет сырьё в raw/<имя>.json. Запуск: python3 -I snyat.py
"""
import json, os, sys, urllib.request, urllib.error
from datetime import date, timedelta

sys.path.insert(0, os.path.expanduser('~/PycharmProjects/app-studio/analytics'))
import pulse  # noqa: E402  (токены: сервис-аккаунт и OAuth автора, ключи в ~/.garden-keys/)

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
os.makedirs(RAW, exist_ok=True)

EXT, LIST = '540507186', '541553193'
TOK = {EXT: pulse.ga4_token(os.path.expanduser('~/.garden-keys/ga4-service-account.json')),
       LIST: pulse.user_token('exportgpt')}
NACHALO = date(2026, 8, 1)   # личность client_id исправна с августа (REVISION.md §3, дыра 2)
KONEC = date(2026, 12, 2)    # последний полный день; 03.12 — неполный
SNYATO_PO = date(2026, 12, 3)


def call(prop, body):
    req = urllib.request.Request(f'https://analyticsdata.googleapis.com/v1beta/properties/{prop}:runReport',
                                 data=json.dumps(body).encode(),
                                 headers={'Authorization': f'Bearer {TOK[prop]}', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return {'error': e.code, 'text': e.read().decode()[:400]}


def report(name, prop, dims, metrics, start, end, filt=None):
    body = {'dateRanges': [{'startDate': str(start), 'endDate': str(end)}],
            'dimensions': [{'name': d} for d in dims], 'metrics': [{'name': m} for m in metrics], 'limit': 100000}
    if filt:
        body['dimensionFilter'] = filt
    data = call(prop, body)
    json.dump(data, open(os.path.join(RAW, name + '.json'), 'w'), ensure_ascii=False, indent=1)
    if 'error' in data:
        print(f'## {name}: ОШИБКА {data["error"]} {data["text"][:300]}')
        return []
    rows = [[v['value'] for v in r['dimensionValues']] + [v['value'] for v in r['metricValues']]
            for r in data.get('rows', [])]
    print(f'## {name} ({prop}, {start} → {end}) · {dims} · {metrics} · строк {len(rows)}')
    return rows


def ev(name):
    return {'filter': {'fieldName': 'eventName', 'stringFilter': {'value': name}}}


def ev_in(names):
    return {'filter': {'fieldName': 'eventName', 'inListFilter': {'values': names}}}


def otrezki(pary):
    """Уникальные экспортёры и экспорты на каждом отрезке [начало, конец] — по четыре отрезка за запрос."""
    out = {}
    pary = sorted(set(pary))
    for i in range(0, len(pary), 4):
        chunk = pary[i:i + 4]
        body = {'dateRanges': [{'startDate': str(a), 'endDate': str(b), 'name': f'{a}|{b}'} for a, b in chunk],
                'metrics': [{'name': 'totalUsers'}, {'name': 'eventCount'}], 'dimensionFilter': ev('export_completed'),
                'limit': 100}
        data = call(EXT, body)
        if 'error' in data:
            raise SystemExit(f'отрезки: ОШИБКА {data["error"]} {data["text"][:300]}')
        got = {r['dimensionValues'][0]['value']: [int(m['value']) for m in r['metricValues']] for r in data.get('rows', [])}
        for a, b in chunk:
            u, e = got.get(f'{a}|{b}', [0, 0])
            out[f'{a}|{b}'] = {'nachalo': str(a), 'konec': str(b), 'lyudi': u, 'eksporty': e}
    json.dump(out, open(os.path.join(RAW, 'otrezki.json'), 'w'), ensure_ascii=False, indent=1)
    print(f'## otrezki: {len(out)} отрезков')
    return out


def nedeli():
    """Недели понедельник–воскресенье от первого понедельника августа; последняя — по KONEC (может быть неполной)."""
    pn = NACHALO + timedelta(days=(7 - NACHALO.weekday()) % 7)
    out = []
    while pn <= KONEC:
        out.append((pn, min(pn + timedelta(days=6), KONEC)))
        pn += timedelta(days=7)
    return out


def mesyacy():
    out, m = [], NACHALO
    while m <= KONEC:
        nxt = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
        out.append((m, min(nxt - timedelta(days=1), KONEC)))
        m = nxt
    return out


if __name__ == '__main__':
    # 0. какие свои измерения и метрики заведены (format и excluded — с 24.11)
    meta = urllib.request.urlopen(urllib.request.Request(
        f'https://analyticsdata.googleapis.com/v1beta/properties/{EXT}/metadata',
        headers={'Authorization': f'Bearer {TOK[EXT]}'}), timeout=40)
    meta = json.loads(meta.read().decode())
    json.dump(meta, open(os.path.join(RAW, 'metadata.json'), 'w'), ensure_ascii=False, indent=1)
    print('измерения:', [d['apiName'] for d in meta.get('dimensions', []) if d['apiName'].startswith('customEvent:')])
    print('метрики:', [m['apiName'] for m in meta.get('metrics', []) if m['apiName'].startswith('customEvent:')])

    # 1. расширение и страницы: все события по дням (по SNYATO_PO, неполный день отбрасывает analiz.py)
    report('sobytiya-po-dnyam', EXT, ['date', 'eventName'], ['eventCount', 'totalUsers'], NACHALO, SNYATO_PO)
    # 2. страницы по адресам: приветственная (= установка на устройстве) и прощальная (= удаление)
    report('stranicy-po-dnyam', EXT, ['date', 'eventName', 'pagePath'], ['eventCount', 'totalUsers'], NACHALO, SNYATO_PO,
           ev_in(['first_visit', 'page_view', 'wp_export_click']))
    # 2б. откуда пришли первые визиты приветственной страницы: открытая расширением при установке — без источника
    #     «(direct)»; с chatgpt.com, google и т. п. — это заход на лендинг, не установка
    report('welcome-istochniki-po-dnyam', EXT, ['date', 'sessionSource'], ['eventCount', 'totalUsers'],
           date(2026, 9, 1), SNYATO_PO, ev('first_visit'))
    # 3. есть ли у событий расширения сессии и «новые люди» (Measurement Protocol без session_id — должно быть 0)
    report('proverka-sessij', EXT, ['eventName'], ['eventCount', 'totalUsers', 'activeUsers', 'newUsers'],
           date(2026, 11, 1), KONEC)
    # 4. уникальные экспортёры на отрезках: недели, нарастающий итог, пары соседних недель, неделя + 4 следующих, месяцы
    ned = nedeli()
    polnye = [w for w in ned if (w[1] - w[0]).days == 6]
    pary = []
    for i, (a, b) in enumerate(ned):
        pary += [(a, b), (NACHALO, b)]
        if i + 1 < len(ned):
            pary.append((a, ned[i + 1][1]))
    for i, (a, b) in enumerate(polnye):
        if i + 4 < len(polnye):
            pary += [(polnye[i + 1][0], polnye[i + 4][1]), (a, polnye[i + 4][1])]
    mes = mesyacy()
    for i, (a, b) in enumerate(mes):
        pary += [(a, b), (NACHALO, b)]
        if i + 1 < len(mes):
            pary += [(a, mes[i + 1][1]), (mes[i + 1][0], mes[-1][1]), (a, mes[-1][1])]
    pary.append((NACHALO, KONEC))
    otrezki(pary)
    # 5. форматы — измерение format заведено 24.11 (раньше «(not set)»)
    report('formaty', EXT, ['customEvent:format'], ['eventCount', 'totalUsers'], date(2026, 11, 24), KONEC,
           ev('export_completed'))
    report('formaty-po-dnyam', EXT, ['date', 'customEvent:format'], ['eventCount', 'totalUsers'], date(2026, 11, 24),
           KONEC, ev('export_completed'))
    # 6. страница товара в магазине: просмотры, первые визиты, установки по дням; источники и языки до и после 25.11.
    #    ВНИМАНИЕ: в ресурс витрины пишет и приветственная страница (на ней тег G-MDYV1P489P рядом с G-LVYMZZ18SD,
    #    exportgpt-pages/index.html) — витрина = только hostName chromewebstore.google.com.
    report('vitrina-po-dnyam', LIST, ['date', 'hostName', 'eventName'], ['eventCount', 'totalUsers'], NACHALO, SNYATO_PO)
    stor = {'filter': {'fieldName': 'hostName', 'stringFilter': {'value': 'chromewebstore.google.com'}}}
    report('vitrina-istochniki-po-dnyam', LIST, ['date', 'sessionSource', 'eventName'], ['eventCount', 'totalUsers'],
           date(2026, 9, 1), SNYATO_PO, {'andGroup': {'expressions': [ev_in(['page_view', 'first_visit', 'install']), stor]}})
    for chto, dims in (('istochniki', ['sessionSource', 'eventName']), ('yazyki', ['language', 'eventName'])):
        for kogda, a, b in (('do', date(2026, 11, 11), date(2026, 11, 24)), ('posle', date(2026, 11, 26), KONEC)):
            report(f'vitrina-{chto}-{kogda}', LIST, dims, ['eventCount', 'totalUsers'], a, b,
                   {'andGroup': {'expressions': [ev_in(['page_view', 'first_visit', 'install']), stor]}})
