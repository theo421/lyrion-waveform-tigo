// Runs waveform-material.js in a fake Material page (fake DOM and canvas): every display combination, the menus, the
// DR badges, the signal chain dialog. Usage: node tools/dev/material-sim.js src/Waveform/HTML/EN/plugins/Waveform/material/waveform-material.js
// Runs waveform-material.js in a fake Material page and draws every combination; any error fails.
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(process.argv[2], 'utf8');
let warns = [], ops = {}, store = {};
function ctx2d() {
  return new Proxy({}, { get: (t, k) => k in t ? t[k] : (typeof k === 'string' ? (...a) => { ops[k] = (ops[k] || 0) + 1;
    if (a.some(x => typeof x === 'number' && !isFinite(x))) throw new Error('non-finite arg to ' + k + ': ' + a); } : undefined),
    set: (t, k, v) => { if (k === 'fillStyle' && /NaN|undefined/.test(String(v))) throw new Error('bad fillStyle ' + v); t[k] = v; return true; } });
}
const allText = (e) => e ? (e.children && e.children.length ? e.children.map(allText).join(' ') : (e.textContent || '')) : '';
function el(cls) {
  const e = { className: cls || '', children: [], style: { setProperty() {} }, title: '', textContent: '', parent: null,
    classList: { set: new Set((cls || '').split(' ').filter(Boolean)), contains(c) { return this.set.has(c); }, toggle(c, on) { on ? this.set.add(c) : this.set.delete(c); } },
    appendChild(c) { this.children = this.children.filter(x => x !== c); this.children.push(c); c.parent = this; return c; },
    get lastChild() { return this.children[this.children.length - 1]; },
    get firstChild() { return this.children[0] || null; },
    get parentNode() { return this.parent; },
    get childNodes() { return this.children; },
    insertBefore(c, ref) { this.children = this.children.filter(x => x !== c); const i = ref ? this.children.indexOf(ref) : -1; i < 0 ? this.children.push(c) : this.children.splice(i, 0, c); c.parent = this; return c; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); },
    removeChild(c) { this.children = this.children.filter(x => x !== c); c.parent = null; return c; },
    addEventListener(t, f) { this['on' + t] = f; },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) { const out = [], c = sel.replace(/^canvas/, ''); const walk = (n) => { for (const k of n.children || []) {
        if (c[0] === '#' ? k.id === c.slice(1) : (' ' + k.className + ' ').includes(' ' + c.slice(1) + ' ')) out.push(k); walk(k); } }; walk(this); return out; },
    closest(sel) { const c = sel.slice(1); let n = this; while (n) { if ((n.className || '').split(' ').includes(c)) return n; n = n.parent; } return null; },
    getBoundingClientRect() { return { left: 100, top: 300, width: 600, height: 40, bottom: 340 }; },
    clientWidth: 600, clientHeight: 40, width: 0, height: 0, getContext: () => ctx2d() };
  return e;
}
const pbar = el('pbar'), value = el('value'); pbar.appendChild(value);
const tech = el('np-tech'); tech.textContent = 'FLAC 44.1kHz';
const body = el(''); body.style = { setProperty() {} };
const head = el('');
const document = { documentElement: { getAttribute: (a) => a === 'lang' ? sandbox.__lang : null },
  body, head,
  createElement: (t) => { const e = el(''); e.tag = t; return e; },
  querySelectorAll: (s) => s === '.pbar' ? [pbar] : s.includes('.np-tech') ? [tech]
    : /^\.wf-[qbg]dr$/.test(s) ? [browseRoot, ...gridEls, ...listEls, ...rows].flatMap(r => r.querySelectorAll(s)) : [],
  querySelector: (s) => s === '.pbar' ? pbar : null,
  addEventListener(t, f) { document['on' + t] = f; },
};
let opts = { chain: 1, display: 'wave', color: 'theme', layers: 'rms', scale: 'lin', height: 'normal', hoverdb: 1, livedb: 1 };
const N = 400, rms = [], peak = [];
for (let i = 0; i < N; i++) { const r = i < 10 ? 0 : Math.round(300 + 250 * Math.sin(i / 20)); rms.push(r); peak.push(Math.min(1000, r * 3)); }
const asked = [];
const rmsL = rms.map(v => Math.round(v * 1.2)), rmsR = rms.map(v => Math.round(v * 0.8)), corrA = rms.map((v, i) => 500 + (i % 500));
const lmsCommand = (p, cmd) => { asked.push([p, cmd]);
  if (cmd[0] === 'wavestereo') {
    if (sandbox.__stereo === 'missing') return Promise.reject(new Error('unknown command'));
    if (sandbox.__stereo === 'not_ready') return Promise.resolve({ data: { result: { error: 'not_ready' } } });
    return Promise.resolve({ data: { result: { stereo: 1, points: N, rms, peak, peak_l: peak, peak_r: peak.map(v => Math.round(v * 0.7)), rms_l: rmsL, rms_r: rmsR, corr: corrA,
      dr: 11.6, dr_peak: -0.3, album_dr: 12, loud: -11.8, album_loud: -10.2, album_crest: [7.5, 12.5] } } });
  }
  return Promise.resolve({ data: { result:
  cmd[0] === 'status' ? { playlist_loop: [{ url: 'file:///m/b.flac', title: 'Het volgende nummer' }] } :
  cmd[1] === 'chain' ? { chain: JSON.parse(require('fs').readFileSync(process.env.CHAIN_JSON || require('path').join(__dirname, 'chain-fixture.json'), 'utf8')) } :
  cmd[1] === 'drs' ? { drs: { '11': 12.4, '12': 5.2 }, album_drs: { '7': 11, '9': 6 } } :
  cmd[1] === 'display' ? opts : cmd[1] === 'get' ? { points: N, rms, peak, dr: 11.6, dr_peak: -0.3, album_dr: 12, loud: -11.8, album_loud: -10.2, album_crest: [7.5, 12.5] } : {} } }); };
const status = { isplaying: 1, repeat: 0, current: { url: 'file:///m/a.flac', pospc: 37.5, duration: 240 }, playlist: { current: 2, count: 5, timestamp: 1 } };
const np = { $options: { name: 'lms-now-playing' }, playerStatus: status, $children: [], $store: { state: { player: { id: 'aa:bb' } } } };
const rows = [0, 1, 2].map(() => { const r = el('row'); const t = el('pq-time'); t.textContent = '3:45'; r.appendChild(t); return r; });
const scroller = { pool: [ { item: { isLocal: true, key: '11.0' }, nr: { used: true } }, { item: { isLocal: true, key: '12.1' }, nr: { used: true } },
  { item: { isLocal: false, key: '-5.2' }, nr: { used: true } } ], $refs: { wrapper: { children: rows } }, $children: [] };
const queue = { $options: { name: 'lms-queue' }, $children: [scroller] };
// browse: a grid of albums (RecycleScroller of rows), a list of tracks (RecycleScroller), and a short list (#item<index>)
const gridRows = [ { id: 'r0', items: [ { id: 'album_id:7' }, { id: 'album_id:8@idx1' }, undefined ] }, { id: 'r1', items: [ { id: 'album_id:9' } ] } ];
const gridEls = gridRows.map(r => { const row = el('row'); r.items.forEach(() => { const w = el(''); w.appendChild(el('image-grid-item')); row.appendChild(w); }); return row; });
const gridScroller = { pool: gridRows.map(r => ({ item: r, nr: { used: true } })), $refs: { wrapper: { children: gridEls } }, $children: [] };
const listItems = [ { id: 'track_id:11' }, { id: 'track_id:-4' }, { id: 'track_id:12@idx2' } ];
const listEls = listItems.map((it, i) => { const row = el('v-list__tile'); const t = el('browse-time'); t.textContent = '4:0' + i; row.appendChild(el('v-list__tile__title')); row.appendChild(t); return row; });
const listScroller = { pool: listItems.map(it => ({ item: it, nr: { used: true } })), $refs: { wrapper: { children: listEls } }, $children: [] };
const browseRoot = el('lms-list');
const browse = { $options: { name: 'lms-browse' }, $children: [gridScroller, listScroller], items: [], $el: browseRoot };
const sandbox = { window: null, document, navigator: { language: 'en-US' }, __lang: 'nl', __stereo: 'ok', app: { $children: [np, queue, browse] }, lmsCommand,
  getComputedStyle: () => ({ backgroundColor: 'rgb(33, 150, 243)' }), console: { warn: (...a) => warns.push(a.join(' ')), log: console.log },
  setTimeout: (f) => 0, clearTimeout() {}, setInterval: (f) => { sandbox.__tick = f; return 0; }, Promise, Math, Date, JSON, Array, Object, Number, String, isNaN, isFinite, RegExp };
sandbox.window = { localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } }, devicePixelRatio: 2, innerWidth: 1200 };
sandbox.window.waveformMaterialInstalled = false;
vm.createContext(sandbox);
// "window" globals the script reads directly
Object.defineProperty(sandbox, 'localStorage', { get: () => sandbox.window.localStorage });
vm.runInContext(src, sandbox);
const flush = () => new Promise(r => setImmediate(r));
(async () => {
  await flush(); await flush();
  const shapes = ['wave', 'bottom', 'contour', 'stereo', 'strip', 'bar'];
  let combos = 0, ticks = 0, t0 = Date.now();
  const now = Date.now;
  const dynsets = [['fixed', 0, 'level'], ['track', 3, 'crest'], ['album', 6, 'level'], ['album', 1, 'crest']];
  for (const color of ['theme', 'loudness', 'heat', 'dynamics']) for (const layers of ['rms', 'peakrms']) for (const scale of ['lin', 'db']) for (const height of ['normal', 'compact']) for (const [dynscale, dynsmooth, barheight] of dynsets) {
    Object.assign(opts, { color, layers, scale, height, dynscale, dynsmooth, barheight });
    for (const s of shapes) {
      combos++;
      store['waveform-display'] = s;
      Date.now = () => t0 + 120000 * (++ticks);       // past the minute: the settings are asked again
      sandbox.__tick(); await flush(); sandbox.__tick(); await flush();
      const on = pbar.classList.contains('wf-on');
      if ((s === 'bar') === on) throw new Error(`wf-on wrong for ${s}: ${on}`);
    }
  }
  // the strips of 0.6.10.2/3 still stored in a browser
  for (const old of ['loudness', 'dynamics', 'compact']) {
    store['waveform-display'] = old; Date.now = () => t0 + 120000 * (++ticks);
    sandbox.__tick(); await flush();
    if (!pbar.classList.contains('wf-on')) throw new Error('legacy ' + old);
  }
  Date.now = now;
  // the DR click goes to the next form
  store['waveform-display'] = 'contour';
  const dr = tech.children.find(c => c.className === 'wf-dr');
  if (!dr) throw new Error('no DR element');
  dr.onclick({ preventDefault() {}, stopPropagation() {}, currentTarget: dr });
  const menuRoot = () => body.children.find(c => (c.className || '').includes('wf-menu-root'));
  if (!menuRoot()) throw new Error('no menu');
  const no = { preventDefault() {}, stopPropagation() {} };
  const rowsOf = () => menuRoot().querySelectorAll('.wf-menu-opts');
  const opt = (row, re) => rowsOf()[row].children.find(c => re.test(c.textContent));
  console.log('menu:', menuRoot().querySelectorAll('.item-info-header').map(h => h.textContent).join(' | '), '||',
    rowsOf().map(r => r.children.map(c => c.textContent + (c.className.includes('wf-menu-on') ? '*' : '')).join(' ')).join(' | '),
    '|| knoppen:', menuRoot().querySelectorAll('.v-btn').map(b => b.children[0].textContent).join(', '));
  opt(1, /^(warmte|heat)$/).onclick(no);
  if (store['waveform-color'] !== 'heat') throw new Error('color: ' + store['waveform-color']);
  if (!menuRoot()) throw new Error('menu closed after a choice');
  if (!opt(1, /^(warmte|heat)$/).className.includes('wf-menu-on')) throw new Error('choice not shown');
  opt(0, /^skyline$/).onclick(no);
  if (store['waveform-display'] !== 'bottom') throw new Error('form: ' + store['waveform-display']);
  menuRoot().querySelectorAll('.v-btn')[0].onclick(no);
  if ('waveform-display' in store || 'waveform-color' in store) throw new Error('reset');
  console.log('menu: form, color and reset work, it stays open');
  opt(2, /^(dynamiek|dynamics)$/).onclick(no);
  if (store['waveform-barheight'] !== 'crest') throw new Error('height: ' + store['waveform-barheight']);
  const mr = menuRoot(), mdlg = mr.querySelectorAll('.v-dialog')[0];
  mr.onmousedown({ target: mdlg, ...no }); mr.onclick({ target: mdlg, ...no });
  if (!menuRoot()) throw new Error('menu closed by a click inside');
  mr.onmousedown({ target: mr.children[0], ...no }); mr.onclick({ target: mr.children[0], ...no });
  if (menuRoot()) throw new Error('menu not closed by a click beside it');
  dr.onclick({ preventDefault() {}, stopPropagation() {}, currentTarget: dr });
  menuRoot().querySelectorAll('.v-btn')[1].onclick(no);
  if (menuRoot()) throw new Error('menu not closed by its Close button');
  console.log('menu: Sluiten werkt');
  delete store['waveform-barheight'];
  console.log('menu: height works');
  store['waveform-display'] = 'wave';
  // dB under the mouse, and the live level
  document.onmousemove({ target: pbar, clientX: 400 });
  const tip = body.children.find(c => c.className === 'wf-tip');
  const lvl = tech.children.find(c => c.className === 'wf-lvl');
  for (let k = 0; k < 6; k++) { Date.now = () => t0 + 1e9 + 5000 * k; sandbox.__tick(); await flush(); }
  Date.now = now;
  const qdr = rows.map(r => { const t = r.children[0], e = t.children.find(c => c.className === 'wf-qdr'); return e ? e.textContent + ' ' + e.style.color : '-'; });
  console.log('queue DR:', qdr.join(' | '));
  const txt = (n, cls) => { const b = n.querySelector('.' + cls); return b ? b.textContent + ' ' + b.style.color : '-'; };
  console.log('raster (overzicht):', gridEls.map(r => r.querySelectorAll('.wf-gdr').length + r.querySelectorAll('.wf-bdr').length).join(','), '(verwacht 0,0)');
  console.log('lijst nummers:', listEls.map(r => txt(r.querySelector('.browse-time'), 'wf-bdr')).join(' | '));
  const tick3 = async (base) => { for (let k = 0; k < 3; k++) { Date.now = () => t0 + base + 5000 * k; sandbox.__tick(); await flush(); } };
  const header = el('subtoolbar-title'); browseRoot.appendChild(header);
  // an overview list of albums (no RecycleScroller): no DR
  browse.$children = []; browse.current = { id: 'artist_id:3' }; browse.headerTitle = 'Jaco Pastorius';
  browse.items = [ { id: 'album_id:7', title: 'Word Of Mouth' }, { id: 'album_id:9', title: 'Invitation' } ];
  let short = browse.items.map((it, i) => { const row = el('lms-list-item'); row.id = 'item' + i; row.appendChild(el('v-list__tile__title')); browseRoot.appendChild(row); return row; });
  await tick3(2e9);
  console.log('albumlijst (overzicht):', short.map(r => r.querySelectorAll('.wf-bdr').length).join(','), '| kop:', txt(header, 'wf-bdr'), '(verwacht 0,0 en -)');
  short.forEach(r => r.remove());
  // the page of an album: the header and the tracks
  browse.current = { id: 'album_id:7@idx3' }; browse.headerTitle = 'Word Of Mouth [2003 Remastered]';
  browse.items = [ { id: 'track_id:11', title: 'Crisis' }, { id: 'track_id:12', title: 'Three Views' } ];
  short = browse.items.map((it, i) => { const row = el('lms-list-item'); row.id = 'item' + i; row.appendChild(el('v-list__tile__title'));
    const t = el('browse-time'); row.appendChild(t); browseRoot.appendChild(row); return row; });
  await tick3(2.1e9);
  console.log('albumpagina: kop', txt(header, 'wf-bdr'), '| nummers', short.map(r => txt(r.querySelector('.browse-time'), 'wf-bdr')).join(' , '), '| titels', short.map(r => r.querySelectorAll('.v-list__tile__title .wf-bdr').length + r.querySelector('.v-list__tile__title').querySelectorAll('.wf-bdr').length).join(','));
  short.forEach(r => r.remove());
  // its "More info" page: lines album_id:7.<n>; only "Album: ..." gets the DR; the title with and without the year
  for (const hdr of ['Word Of Mouth [2003 Remastered] (1981)', 'Word Of Mouth [2003 Remastered]']) {
    browse.current = { id: 'album_id:7' }; browse.headerTitle = hdr;
    browse.items = [ 'In favorieten opslaan', 'Album Mix maken', 'Albumartiest: Jaco Pastorius', 'Album: Word Of Mouth [2003 Remastered]', 'Jaar: 1981' ]
      .map((t, i) => ({ id: 'album_id:7.' + i, title: t }));
    short = browse.items.map((it, i) => { const row = el('lms-list-item'); row.id = 'item' + i; row.appendChild(el('v-list__tile__title')); browseRoot.appendChild(row); return row; });
    await tick3(2.2e9 + (hdr.includes('1981') ? 0 : 5e7));
    console.log('meer info (' + (hdr.includes('1981') ? 'titel met jaar' : 'titel zonder jaar') + '):', short.map((r, i) => browse.items[i].title.split(':')[0] + '=' + txt(r.querySelector('.v-list__tile__title'), 'wf-bdr').split(' ')[0]).join(' | '), '| kop', txt(header, 'wf-bdr'));
    short.forEach(r => r.remove());
  }
  short = [];
  // switched off: everything goes
  opts.browsedr = 0; opts.queuedr = 0; Date.now = () => t0 + 3e9; sandbox.__tick(); await flush(); await flush();
  Date.now = () => t0 + 3e9 + 5000; sandbox.__tick(); await flush();
  console.log('uitgezet:', header.querySelectorAll('.wf-bdr').length, rows.map(r => r.querySelectorAll('.wf-qdr').length).join(','));
  opts.browsedr = 1; opts.queuedr = 1;
  console.log('next track asked:', asked.some(a => a[1][0] === 'status'), '| wf-next:', !!tech.children.find(c => c.className === 'wf-next'));
  document.onmousemove({ target: pbar, clientX: 103 });
  document.onmousemove({ target: pbar, clientX: 400 }); console.log('tooltip midden:', allText(body.children.find(c => c.className === 'wf-tip')), '(verwacht dyn. 9,5 dB: piek 3x RMS)');
  document.onmousemove({ target: pbar, clientX: 103 });
  store['waveform-display'] = 'stereo'; sandbox.__tick(); await flush();
  document.onmousemove({ target: pbar, clientX: 400 }); console.log('tooltip stereo:', allText(body.children.find(c => c.className === 'wf-tip')));
  console.log('DR title stereo:', JSON.stringify(tech.children.find(c => c.className === 'wf-dr').title.split('\n')[2]));
  store['waveform-display'] = 'wave'; sandbox.__tick(); await flush();
  if (sandbox.__stereo === 'not_ready') {
    status.current.url = 'file:///m/vers.flac';                  // a track WaveformStereo has not measured yet
    const base = Date.now(); let k = 0;
    Date.now = () => base; sandbox.__tick(); await flush(); await flush(); sandbox.__tick(); await flush();
    console.log('vers nummer, nog niet gemeten:', JSON.stringify(tech.children.find(c => c.className === 'wf-dr').title.split('\n')[2]));
    sandbox.__stereo = 'ok';                                     // a few seconds later it is measured
    for (; k < 4; k++) { Date.now = () => base + 6000 * (k + 1); sandbox.__tick(); await flush(); await flush(); }
    Date.now = now; sandbox.__tick(); await flush();
    console.log('na het meten door WaveformStereo:', JSON.stringify(tech.children.find(c => c.className === 'wf-dr').title.split('\n')[2]));
  }
  // the signal chain: the mark after DR, and its overview
  Date.now = () => t0 + 4e9; sandbox.__tick(); await flush(); await flush(); sandbox.__tick(); await flush();
  const dot = tech.children.find(c => (c.className || '').startsWith('wf-chain'));
  console.log('keten-teken:', dot ? JSON.stringify(dot.textContent) + ' ' + dot.className + ' | ' + dot.title : 'GEEN');
  dot.onclick({ preventDefault() {}, stopPropagation() {}, currentTarget: dot });
  const root = body.children.find(c => (c.className || '').startsWith('wf-chain-root'));
  const content = root && root.querySelectorAll('.v-dialog__content')[0];
  const dlg = content && content.querySelectorAll('.v-dialog')[0];
  console.log('dialoog:', dlg ? 'v-dialog' : 'GEEN', '| kop:', dlg.querySelectorAll('.wf-chain-head')[0].textContent, '/', dlg.querySelectorAll('.wf-chain-first')[0].children[0].textContent,
    '| scheidingslijn:', dlg.querySelectorAll('.wf-chain-divider').length);
  dlg.querySelectorAll('.wf-step').forEach(st => {
    const main = st.children[1];
    console.log('  stap', st.className.replace('wf-step wf-st-', '['), ']', st.children[0].textContent.codePointAt(0).toString(16), main.children.map(x => x.className.includes('wf-alert') ? '⇒ ' + x.children[1].children.map(y => y.textContent).join(' | ') : x.textContent || x.children.map(y => y.textContent).join('')).join(' — ').slice(0, 140));
  });
  const btns = dlg.querySelectorAll('.v-btn').map(b => b.children[0].textContent);
  console.log('knoppen:', btns.join(', '));
  const overlay = root.children[0], ev = target => ({ target, preventDefault() {}, stopPropagation() {} });
  const isOpen = () => !!body.children.find(c => (c.className || '').startsWith('wf-chain-root'));
  root.onmousedown(ev(dlg)); root.onclick(ev(dlg));
  console.log('klik in dialoog: nog open', isOpen());
  root.onmousedown(ev(dlg)); root.onclick(ev(root));
  console.log('tekst selecteren, buiten loslaten: nog open', isOpen());
  console.log('laatste stap:', dlg.querySelectorAll('.wf-heard').map(h => h.children[1].children.map(x => x.textContent).join('')).join());
  root.onmousedown(ev(overlay)); root.onclick(ev(overlay));
  console.log('klik naast de dialoog: gesloten', !isOpen());
  dot.onclick({ preventDefault() {}, stopPropagation() {}, currentTarget: dot });
  const again = body.children.find(c => (c.className || '').startsWith('wf-chain-root'));
  again.querySelectorAll('.v-card__actions')[0].children[1].onclick({ stopPropagation() {} });
  console.log('Sluiten-knop: gesloten', !isOpen());
  console.log('tooltip at the start:', allText(body.children.find(c => c.className === 'wf-tip')));
  console.log('combinations:', combos, '| draw calls:', JSON.stringify(ops));
  console.log('tooltip:', tip && allText(tip), '| live:', lvl && lvl.textContent, '| DR:', tech.children.find(c => c.className === 'wf-dr').textContent);
  console.log('DR title:', JSON.stringify(tech.children.find(c => c.className === 'wf-dr').title));
  console.log('order in format line:', tech.children.map(c => c.className).join(', '));
  if (warns.length) { console.log('WARNINGS:\n' + warns.join('\n')); process.exit(1); }
  console.log('OK, no errors');
})().catch(e => { console.log('FAIL', e); process.exit(1); });
// afterwards: the body class follows the tooltip
setTimeout(() => {}, 0);
