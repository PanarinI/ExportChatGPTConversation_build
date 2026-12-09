"""GA4 до и после текста 1.3.2 (в магазине с 25.11). $0, только чтение; помощники — из ../statistika-2026-12-03/snyat.py
(тот же доступ). Сырьё — raw/ga4-*.json. Окна как в kabinet.py: «после» 26.11–07.12, база — 8 окон по 12 дней сдвигом 7·k.
Установка на устройстве = первый визит приветственной страницы с источником «(direct)» (её открывает расширение).
Витрина = только hostName chromewebstore.google.com (в тот же ресурс пишет приветственная страница)."""
import json, os, statistics as st, sys
from collections import defaultdict
from datetime import date, timedelta, datetime
H = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(H, '..', 'statistika-2026-12-03'))
import snyat  # noqa: E402
snyat.RAW = os.path.join(H, 'raw')
A, B = date(2026, 9, 1), date(2026, 12, 8)
stor = {'filter': {'fieldName': 'hostName', 'stringFilter': {'value': 'chromewebstore.google.com'}}}
welc = snyat.report('ga4-welcome', snyat.EXT, ['date', 'sessionSource'], ['eventCount'], A, B, snyat.ev('first_visit'))
eksp = snyat.report('ga4-eksporty', snyat.EXT, ['date'], ['eventCount', 'totalUsers'], A, B, snyat.ev('export_completed'))
vitr = snyat.report('ga4-vitrina', snyat.LIST, ['date', 'sessionSource', 'eventName'], ['eventCount'], A, B,
                    {'andGroup': {'expressions': [snyat.ev_in(['page_view', 'install']), stor]}})
S = defaultdict(lambda: defaultdict(float))
d_ = lambda s: datetime.strptime(s, '%Y%m%d').date()
for d, src, n in welc:
    if src == '(direct)': S['Установки на устройстве (welcome)'][d_(d)] += int(n)
for d, n, u in eksp:
    S['Экспортёры в день'][d_(d)] += int(u); S['Экспорты в день'][d_(d)] += int(n)
grp = lambda s: ('Поиск магазина' if s.startswith('ext_') else 'Google' if 'google' in s else 'Яндекс' if 'yandex' in s
                 else 'chatgpt.com' if 'chatgpt' in s else 'Прямые' if s == '(direct)' else 'Прочие')
for d, src, e, n in vitr:
    if e == 'page_view':
        S['Витрина: просмотры'][d_(d)] += int(n); S[f'  просмотры · {grp(src)}'][d_(d)] += int(n)
    else:
        S['Витрина: установки (install)'][d_(d)] += int(n)
after0 = date(2026, 11, 26)
def win(s, start): return st.mean(s.get(start + timedelta(i), 0) for i in range(12))
print(f'\n{"":38} после 26.11–07.12 | база 8 окон: среднее [мин–макс] | 12–23.11')
for k in sorted(S, key=lambda x: (x.startswith('  '), x)) if False else list(S):
    s = S[k]; a = win(s, after0); base = [win(s, after0 - timedelta(7 * j)) for j in range(1, 9)]
    flag = '↓ ниже всех' if a < min(base) else '↑ выше всех' if a > max(base) else 'в разбросе'
    print(f'{k:38} {a:6.1f} | {st.mean(base):6.1f} [{min(base):.1f}–{max(base):.1f}] {flag} | {win(s, date(2026,11,12)):.1f}')
s = S['Установки на устройстве (welcome)']
print('\nwelcome по неделям (пн–вс):', ', '.join(f'{date(2026,9,7)+timedelta(7*j):%d.%m} {sum(s.get(date(2026,9,7)+timedelta(7*j+i),0) for i in range(7)):.0f}' for j in range(13)))
print('после 07.12: 08.12 =', s.get(date(2026,12,8), 0))
