#!/usr/bin/env python3
"""События расширения ExportGPT и их параметры — снимок 04.12.2026. $0, только чтение GA4 540507186.

Вопрос автора (04.12): «мы ж не просто так собирали параметры — export_selected_used, export_failed… что они говорят?»
Окно 01.08–02.12 (личность исправна с августа — app-studio/analytics/REVISION.md §3; 03.12 неполный).

События и параметры (код — common.js, blockmode.js, helpers.js):
  export_completed{layout, format}        готовый файл или передача (format с 1.2.9, 18.11; layout с ~27.09)
  export_failed{reason, layout}           отказ; reason: fair_use · too_large · network · http_<n> · client (с 22.07)
  export_selected_used{mode, excluded, layout}  «Select to export»: без mode — выбранные блоки;
                                          mode=all — «все, кроме», excluded = сколько снято
  export_partial{found, read, mode, choice, layout}  прочитано заметно меньше чата (с 1.2.5, 13.11)
  wp_export_click                         клик Export на приветственной странице
Пишет raw/<имя>.json. Запуск: python3 -I snyat.py
"""
import json, os, sys, urllib.request, urllib.error

sys.path.insert(0, os.path.expanduser('~/PycharmProjects/app-studio/analytics'))
import pulse  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
os.makedirs(RAW, exist_ok=True)
PROP = '540507186'
TOK = pulse.ga4_token(os.path.expanduser('~/.garden-keys/ga4-service-account.json'))
A, B = '2026-08-01', '2026-12-02'


def report(name, dims, mets, start=A, end=B, filt=None):
    body = {'dateRanges': [{'startDate': start, 'endDate': end}], 'dimensions': [{'name': d} for d in dims],
            'metrics': [{'name': m} for m in mets], 'limit': 100000}
    if filt:
        body['dimensionFilter'] = filt
    req = urllib.request.Request(f'https://analyticsdata.googleapis.com/v1beta/properties/{PROP}:runReport',
                                 data=json.dumps(body).encode(),
                                 headers={'Authorization': f'Bearer {TOK}', 'Content-Type': 'application/json'})
    try:
        data = json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
    except urllib.error.HTTPError as e:
        data = {'error': e.code, 'text': e.read().decode()[:400]}
    data['_zapros'] = body
    json.dump(data, open(os.path.join(RAW, name + '.json'), 'w'), ensure_ascii=False, indent=1)
    if 'error' in data:
        print(f'## {name}: ОШИБКА {data["error"]} {data["text"][:300]}')
    else:
        print(f'## {name}: строк {len(data.get("rows", []))}')


def ev(*names):
    return {'filter': {'fieldName': 'eventName', 'inListFilter': {'values': list(names)}}}


EXT = ('export_completed', 'export_failed', 'export_selected_used', 'export_partial', 'wp_export_click')
if __name__ == '__main__':
    report('mesyacy', ['yearMonth', 'eventName'], ['eventCount', 'totalUsers'], filt=ev(*EXT, 'first_visit'))
    report('nedeli', ['isoYearIsoWeek', 'eventName'], ['eventCount', 'totalUsers'], filt=ev(*EXT))
    report('vse-okno', ['eventName'], ['eventCount', 'totalUsers'], filt=ev(*EXT))
    report('failed-reason-mesyacy', ['yearMonth', 'customEvent:reason'], ['eventCount', 'totalUsers'],
           filt=ev('export_failed'))
    report('failed-reason-nedeli', ['isoYearIsoWeek', 'customEvent:reason'], ['eventCount', 'totalUsers'],
           filt=ev('export_failed'))
    report('layout-mesyacy', ['yearMonth', 'eventName', 'customEvent:layout'], ['eventCount', 'totalUsers'],
           filt=ev(*EXT))
    report('layout-nedeli', ['isoYearIsoWeek', 'eventName', 'customEvent:layout'], ['eventCount', 'totalUsers'],
           filt=ev('export_completed', 'export_failed'))
    report('selected-mode', ['yearMonth', 'customEvent:mode'], ['eventCount', 'totalUsers', 'customEvent:excluded'],
           filt=ev('export_selected_used'))
    report('selected-vse', ['customEvent:mode'], ['eventCount', 'totalUsers', 'customEvent:excluded'],
           filt=ev('export_selected_used'))
    report('format', ['customEvent:format'], ['eventCount', 'totalUsers'], start='2026-11-25',
           filt=ev('export_completed'))
    report('partial', ['customEvent:choice', 'customEvent:mode'],
           ['eventCount', 'totalUsers', 'customEvent:found', 'customEvent:read'], start='2026-11-13',
           filt=ev('export_partial'))
    report('welcome-po-mesyacam', ['yearMonth', 'eventName', 'pagePath'], ['eventCount', 'totalUsers'],
           filt=ev('first_visit', 'wp_export_click'))
    # человек = установка; кто столкнулся с отказом — экспортировал ли он хоть раз за окно
    report('lyudi-otkaz-i-uspeh', ['eventName'], ['totalUsers'], filt=ev('export_completed', 'export_failed'))
    # объединение отказавших и экспортировавших: пересечение = 1028 + 119 − объединение
    report('lyudi-obedinenie', [], ['totalUsers'], filt=ev('export_completed', 'export_failed'))
    report('lyudi-network', ['customEvent:reason'], ['totalUsers', 'eventCount'], filt=ev('export_failed'))
