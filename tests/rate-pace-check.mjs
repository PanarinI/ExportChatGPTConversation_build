// rate-pace-check.mjs — the pace of the "Rate us" ask (1.3.3): after an ask — not again that day, then every
// other export; after three asks with no answer — once a week; only a star ends it for good.
// Real clicks on the live stand (blockmode-live-stand.html) in Chrome for Testing, no window. "A day later" and
// "a week later" are set by moving gptpdf_rate_at. Run from the repo root: node tests/rate-pace-check.mjs
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const base = path.join(os.homedir(), '.cache', 'chrome-for-testing');
const bin = (fs.existsSync(base) ? fs.readdirSync(base).sort().reverse() : []).map(v => path.join(base, v, 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).find(b => fs.existsSync(b));
if (!bin) { console.log('no Chrome for Testing in ' + base); process.exit(1); }
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const PORT = srv.address().port;
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'rate-pace-'));
const ch = spawn(bin, ['--headless=new', '--no-first-run', '--use-mock-keychain', '--remote-debugging-pipe', '--user-data-dir=' + prof, '--window-size=1400,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
process.on('exit', () => { try { ch.kill(); } catch (e) {} try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} });
let seq = 0, buf = ''; const pend = {}, errs = [];
ch.stdio[4].on('data', d => { buf += d; let i; while ((i = buf.indexOf('\0')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; } else if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.text + ' ' + ((m.params.exceptionDetails.exception || {}).description || '').split('\n')[0]); } });
const send = (method, params = {}, sessionId) => new Promise(r => { const id = ++seq; pend[id] = r; ch.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0'); });
await wait(800);
const t = (await send('Target.createTarget', { url: 'about:blank' })).result.targetId, S = (await send('Target.attachToTarget', { targetId: t, flatten: true })).result.sessionId;
await send('Page.enable', {}, S); await send('Runtime.enable', {}, S);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__op=[];window.open=u=>{window.__op.push(String(u));return null};HTMLAnchorElement.prototype.click=(f=>function(){if(this.download)return;return f.call(this)})(HTMLAnchorElement.prototype.click);` }, S);
const ev = async e => { const r = (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, S)).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
const H = 3600e3, J = JSON.stringify; let n = 0, bad = 0;
const ok = (name, v, d) => { n++; if (!v) bad++; console.log((v ? '✓ ' : '✗ ') + name + (d !== undefined ? '  ' + J(d) : '')); };
const open = async rec => { await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/tests/blockmode-live-stand.html?layout=classic` }, S); for (let i = 0; i < 60; i++) { await wait(200); if (await ev(`!!document.querySelector('.gptpdf-block:not(.gptpdf-hidden) #gptpdf-convert-main')`)) break; } await wait(300); await ev(`Object.assign(memory.local, ${J(rec || {})}); 1`); };
const ago = h => Date.now() - h * H;
const st = () => ev(`Object.fromEntries(Object.entries(memory.local).filter(([k])=>/rate|export_count/.test(k)).map(([k,v])=>[k.replace('gptpdf_',''),v]))`);
const face = () => ev(`getComputedStyle(document.getElementById('gptpdf-rateus-face')).display!=='none'`);
const drop = () => ev(`getComputedStyle(document.getElementById('gptpdf-rateus-dropdown')).display!=='none'`);
const exp = async (how = 'saveBlob') => { await ev(how === 'saveBlob' ? `gptpdfChatGPT.saveBlob(URL.createObjectURL(new Blob(['x'])),'x.pdf','pdf');1` : `gptpdfChatGPT.handOff('claude');1`); await wait(250); };
const click = async sel => { const p = await ev(`(()=>{const b=document.querySelector(${J(sel)}).getBoundingClientRect();return b.width?[b.x+b.width/2,b.y+b.height/2]:null})()`); if (!p) return false; for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 }, S); await wait(300); return true; };
const refuse = async () => { await click('#gptpdf-convert-main'); const d = await drop(); await click('#gptpdf-rateus-later'); return d && !(await drop()) && !(await face()); };

console.log('— a new person');
await open(); await exp(); ok('1st export: no ask', !(await face()), await st());
await exp(); ok('2nd: the button says Rate us', await face(), await st());
ok('click opens the stars, Not now brings Export back', await refuse());
for (const k of [3, 4, 5]) { await exp(k === 4 ? 'handOff' : 'saveBlob'); ok(`same day, export ${k}${k === 4 ? ' (to Claude)' : ''}: no ask`, !(await face()), await st()); }
console.log('— the next day');
await open({ gptpdf_export_count: 5, gptpdf_rate_asks: 1, gptpdf_rate_since: 0, gptpdf_rate_at: ago(22) });
await exp(); ok('1st export: no ask (every other)', !(await face()), await st()); await exp(); ok('2nd: ask', await face(), await st());
await click('#gptpdf-convert-main'); await click('#page-top'); ok('a click outside: Export is back', !(await face()) && !(await drop()));
await exp(); await exp(); ok('later that day: no ask', !(await face()), await st());
console.log('— asked last evening, refused today');
await open({ gptpdf_export_count: 5, gptpdf_rate_asks: 1, gptpdf_rate_since: 2, gptpdf_rate_at: ago(30) }); await exp(); ok('ask', await face());
await ev(`memory.local.gptpdf_rate_at=${ago(19)};1`); await refuse(); await exp(); await exp(); ok('not again today', !(await face()), await st());
console.log('— three refusals');
await open({ gptpdf_export_count: 9, gptpdf_rate_asks: 3, gptpdf_rate_since: 5, gptpdf_rate_at: ago(48) }); await exp(); ok('2 days: no ask', !(await face()), await st());
await open({ gptpdf_export_count: 9, gptpdf_rate_asks: 3, gptpdf_rate_since: 5, gptpdf_rate_at: ago(168) }); await exp(); ok('a week: ask', await face(), await st());
await open({ gptpdf_export_count: 70, gptpdf_rate_asks: 12, gptpdf_rate_since: 1, gptpdf_rate_at: ago(200) }); await exp(); ok('twelve refusals, one more week: ask', await face(), await st());
console.log('— a record from a build before 1.3.3');
await open({ gptpdf_export_count: 8 }); await exp(); ok('1st export: no ask (already asked before)', !(await face()), await st()); await exp(); ok('2nd: ask', await face(), await st());
await open({ gptpdf_export_count: 1 }); await exp(); ok('one export before the update: ask at the 2nd', await face(), await st());
console.log('— a star');
await click('#gptpdf-convert-main'); await click('#gptpdf-dropdown-stars .gptpdf-star[data-n="5"]'); ok('a page opened, Export is back', (await ev('window.__op')).length === 1 && !(await face()), await ev('window.__op'));
await ev(`Object.assign(memory.local,{gptpdf_rate_since:9,gptpdf_rate_at:${ago(900)}});1`); await exp(); await exp(); ok('a month later: never', !(await face()), await st());
await open({ pcr_rated: true, gptpdf_export_count: 5 }); await exp(); await exp(); ok('rated before the rename: never', !(await face()));
ok('no page errors', errs.length === 0, errs);
console.log(bad ? `\n✗ failed: ${bad} of ${n}` : `\n✓ all ${n} checks`); process.exit(bad ? 1 : 0);
