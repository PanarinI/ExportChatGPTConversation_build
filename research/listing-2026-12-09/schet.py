"""Счёт текста магазина по рамкам DECISIONS 09.12 и канону 2.1 (Main/Extra ~15–20). $0. Запуск: python3 -I schet.py teksty/v10.md
Ключ считается вхождением, если все его слова стоят в одной фразе по порядку в окне ≤ 6 слов (канон: ключи «вписываем
целыми словосочетаниями», частичные вхождения считаются). Фразы-вопросы из запросов — запрещены (отказ 24.11)."""
import re, sys
t = open(sys.argv[1], encoding='utf-8').read()
f = {k: v.strip() for k, v in re.findall(r'## (\w+)\n(.*?)(?=\n## |\Z)', t, re.S)}
vse = '\n'.join(f[k] for k in ('appName', 'shortDesc', 'storeDesc'))
low = vse.lower()
print(f"краткое: {len(f['shortDesc'])} зн. (≤ 132) · полное: {len(f['storeDesc'])} зн. (канон ~4500)")
kr = f['shortDesc']; kw = re.findall(r"[\w'.]+", kr.lower())
print('краткое: ключ названия', kr.lower().count(f['appName'].lower()), 'раз (канон 1) · первое слово —', kw[0],
      '(канон: не ключ названия) · повторы >2:', {w: kw.count(w) for w in set(kw) if kw.count(w) > 2 and len(w) > 3} or 'нет')
print('ChatGPT на листинг:', len(re.findall(r'chatgpt', low)), '(рамка ≤ 17) · GPT отдельно:', len(re.findall(r'\bgpt\b', low)))
for z in ('how to export', 'how to save', 'how to download', 'can you export', 'chatgpt to pdf extension'):
    if z in low: print('  ⚠ дословный запрос:', z)
slova = re.findall(r"[a-z.]+", low)
def raz(key):
    ks = key.split(); n = 0
    for i, w in enumerate(slova):
        if w.startswith(ks[0]):
            j, ok = i, True
            for k in ks[1:]:
                nxt = next((x for x in range(j + 1, min(j + 7, len(slova))) if slova[x].startswith(k)), None)
                if nxt is None: ok = False; break
                j = nxt
            n += ok
    return n
grp = {'Main': ['export chatgpt conversation', 'export chat', 'export conversation', 'chatgpt export', 'chatgpt exporter', 'export chatgpt claude'],
       'Extra': ['save chat', 'save conversation', 'download chat', 'chatgpt pdf', 'print conversation', 'print chatgpt', 'chatgpt word', 'google docs', 'chatgpt markdown', 'notion', 'pdf']}
for g, ks in grp.items():
    print(g, ' · '.join(f'{k}={raz(k)}' for k in ks))
top = {}
for w in slova:
    if len(w) > 3: top[w] = top.get(w, 0) + 1
print('частые слова:', ', '.join(f'{w} {n}' for w, n in sorted(top.items(), key=lambda x: -x[1])[:14]))
