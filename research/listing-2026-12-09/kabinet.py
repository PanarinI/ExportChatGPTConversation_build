"""Кабинет CWS (CSV автора 09.12): до и после текста 1.3.2 (в магазине с 25.11). $0, без сети.
Окна: «после» 26.11–07.12 (12 дней), «до» — те же дни недели: 2 недели 12–23.11 и 8 недель 29.09–23.11 (по 12 дней сдвигом
на 14·k). Шум — разброс 12-дневных окон в базе 29.09–23.11 (скользящие с шагом 7 дней). Румыния (24/день, фантом) — вон."""
import csv, datetime as dt, os, statistics as st
H = os.path.dirname(os.path.abspath(__file__))
def load(name, col=1, skip_ro=False):
    rows = list(csv.reader(open(os.path.join(H, 'raw', name))))[2:]
    hdr = list(csv.reader(open(os.path.join(H, 'raw', name))))[1]
    out = {}
    for r in rows:
        if not r: continue
        d = dt.datetime.strptime(r[0], '%m/%d/%y').date()
        if skip_ro:
            out[d] = sum(int(v) for h, v in zip(hdr[1:], r[1:]) if h != 'Romania')
        else:
            out[d] = int(r[col])
    return out
D = dt.date
after = [D(2026, 11, 26) + dt.timedelta(i) for i in range(12)]
def win(series, start):
    days = [start + dt.timedelta(i) for i in range(12)]
    return st.mean(series[d] for d in days) if all(d in series for d in days) else None
for name, s in (('Показы в магазине', load('impressions.csv')), ('Просмотры страницы', load('page-views.csv')),
                ('Установки без Румынии', load('installs-by-region.csv', skip_ro=True))):
    a = st.mean(s[d] for d in after)
    base = [w for k in range(1, 9) if (w := win(s, after[0] - dt.timedelta(7 * k))) is not None]
    two = win(s, D(2026, 11, 12))
    print(f'{name}: после {a:.0f}/день · 12–23.11 {two:.0f} · база (окон {len(base)}) {st.mean(base):.0f} '
          f'[мин {min(base):.0f}, макс {max(base):.0f}] · ниже всех окон базы: {a < min(base)}')
    if len(s) > 100:
        low = sorted(s.items(), key=lambda kv: kv[1])[:6]
        print('   шесть самых низких дней с 11.06:', ', '.join(f'{d:%d.%m} {v}' for d, v in low))
        # самые низкие 12-дневные окна за всё время
        ws = sorted((win(s, d0), d0) for d0 in s if win(s, d0) is not None)[:3]
        print('   самые низкие 12-дневные окна:', ', '.join(f'с {d0:%d.%m} {v:.0f}' for v, d0 in ws))
u = load('weekly-users.csv')
print('Пользователи за неделю: 08.11→24.11', u[D(2026,11,8)], '→', u[D(2026,11,24)], f'(+{(u[D(2026,11,24)]-u[D(2026,11,8)])/16:.1f}/день)',
      '· 24.11→07.12 →', u[D(2026,12,7)], f'(+{(u[D(2026,12,7)]-u[D(2026,11,24)])/13:.1f}/день)')
