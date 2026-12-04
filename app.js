'use strict';
(() => {
const CFG = window.CONFIG || {};

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d = null) { try { const v = localStorage.getItem('ki_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ki_' + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  del(k) { try { localStorage.removeItem('ki_' + k); } catch { /* ignore */ } }
};
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => { const d = new Date(); d.setHours(d.getHours() - (CFG.DAY_STARTS_AT || 0)); return ymd(d); };
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
const prettyDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); };
const longDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
const bizDay = iso => { const d = new Date(iso); d.setHours(d.getHours() - (CFG.DAY_STARTS_AT || 0)); return ymd(d); };
const relDay = s => s === today() ? 'today' : s === addDays(today(), -1) ? 'yesterday' : prettyDate(s);
const dateBar = (s, label) => `<div class="datebar"><span>📅</span><div><b>${longDate(s)}</b>${label ? `<small>${label}</small>` : ''}</div></div>`;
const timeOf = iso => iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random()).replace(/-/g, '').slice(0, 14);

// Quantities: stored as numbers, shown as 1¾, ½, 7½ ...
const FR = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
function fmtQty(q) {
  if (q === null || q === '' || q === undefined) return '–';
  q = Number(q);
  if (Math.abs(q * 4 - Math.round(q * 4)) > 0.01) return String(Math.round(q * 100) / 100);
  const w = Math.floor(q + 1e-9), f = Math.round((q - w) * 4) / 4;
  if (f >= 1) return String(w + 1);
  if (!w) return f ? FR[f] : '0';
  return w + (f ? FR[f] : '');
}
// Accepts "1.5", "3/4", "1 3/4", "1¾"
function parseQty(t) {
  t = String(t).trim().replace(/[¼½¾]/g, m => ' ' + { '¼': '1/4', '½': '1/2', '¾': '3/4' }[m] + ' ').trim();
  if (!t) return null;
  let tot = 0;
  for (const p of t.split(/\s+/)) {
    if (/^\d+\/\d+$/.test(p)) { const [a, b] = p.split('/').map(Number); if (!b) return NaN; tot += a / b; }
    else if (/^(\d+\.?\d*|\.\d+)$/.test(p)) tot += parseFloat(p);
    else return NaN;
  }
  return tot;
}
const WHOLE_UNITS = ['serve', 'pcs', 'packet', 'box', 'bottle'];
const stepFor = unit => WHOLE_UNITS.includes(unit) ? 1 : 0.5;
function derive(q, min) {
  if (q === null || q === undefined) return null;
  if (q <= 0) return 'out';
  if (min !== '' && min != null && Number(min) > 0 && q < Number(min)) return 'low';
  return 'ok';
}

// ---------- state ----------
const S = {
  token: store.get('token'), user: store.get('user'), boot: store.get('boot'),
  bootAt: 0, view: ''
};
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });

// ---------- network + offline queue ----------
async function rawApi(action, payload = {}) {
  if (!CFG.API_URL) throw Object.assign(new Error('App is not connected yet'), { code: 'SETUP' });
  let j;
  try {
    const res = await fetch(CFG.API_URL, { method: 'POST', body: JSON.stringify({ action, token: S.token, ...payload }) });
    j = await res.json();
  } catch {
    throw Object.assign(new Error('No connection'), { code: 'NET' });
  }
  if (!j.ok) {
    if (j.code === 'AUTH' && S.token) sessionExpired();
    throw Object.assign(new Error(j.error || 'Something went wrong'), { code: j.code });
  }
  return j.data;
}
const getQ = () => store.get('queue', []);
function enqueue(action, payload) {
  const q = getQ(); q.push({ action, payload }); store.set('queue', q);
  updateSync(); flush();
}
let flushing = false;
async function flush() {
  if (flushing || !S.token) return;
  flushing = true;
  try {
    while (getQ().length) {
      const it = getQ()[0];
      try { await rawApi(it.action, it.payload); }
      catch (e) { if (e.code === 'NET' || e.code === 'AUTH' || e.code === 'SETUP') break; toast(e.message, 'err'); }
      const q = getQ(); q.shift(); store.set('queue', q);
      updateSync();
    }
  } finally { flushing = false; updateSync(); }
}
function updateSync() {
  const el = $('#sync'); if (!el) return;
  const n = getQ().length;
  el.className = 'sync' + (n || !navigator.onLine ? ' warn' : '');
  el.textContent = n ? `⟳ ${n} waiting to sync` : (!navigator.onLine ? 'Offline' : '');
}
window.addEventListener('online', () => { updateSync(); flush(); });
window.addEventListener('offline', updateSync);
setInterval(flush, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { flush(); if (S.view === 'today') todayLoad(); } });

async function loadBoot(force) {
  if (!force && S.boot && Date.now() - S.bootAt < 600000) return;
  try { S.boot = await rawApi('bootstrap'); S.bootAt = Date.now(); store.set('boot', S.boot); S.user = S.boot.user; store.set('user', S.user); }
  catch (e) { if (!S.boot) throw e; }
}
function sessionExpired() {
  S.token = null; store.del('token'); toast('Please log in again', 'err');
  if (S.view !== 'login') nav('login');
}
function logout() { S.token = null; S.user = null; store.del('token'); store.del('user'); nav('login'); }

// ---------- ui primitives ----------
const app = $('#app');
let toastT;
function toast(msg, kind) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (kind === 'err' ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 2600);
}
function openSheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="sheet">${html}</div>`; s.hidden = false; }
function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; s.onclick = null; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
function confirmBox(msg, ok = 'OK') {
  return new Promise(res => {
    openSheet(`<h2>${esc(msg)}</h2><div class="row2" style="margin-top:18px"><button class="btn ghost" data-a="c-no">Cancel</button><button class="btn" data-a="c-yes">${esc(ok)}</button></div>`);
    A['c-no'] = () => { closeSheet(); res(false); };
    A['c-yes'] = () => { closeSheet(); res(true); };
  });
}
function top(title, back) {
  return `<header class="top">${back ? `<button class="icon" data-a="nav" data-to="${back}" aria-label="Back">‹</button>` : ''}<h1>${esc(title)}</h1><span id="sync" class="sync"></span></header>`;
}
function paint(html) { app.innerHTML = html; updateSync(); }
const spinner = (title, back) => paint(top(title, back) + '<div class="spin">Loading…</div>');

function openQty({ title, unit, value, onDone }) {
  let v = value ?? 0, touched = value != null;
  const draw = () => {
    const w = Math.floor(v + 1e-9), f = Math.round((v - w) * 4) / 4;
    $('#qin').value = touched ? fmtQty(v) : '';
    document.querySelectorAll('.qrow [data-f]').forEach(b => b.classList.toggle('on', Number(b.dataset.f) === f));
  };
  openSheet(`<h2>${esc(title)}</h2><p class="sub">How many ${esc(unit || '')}?</p>
    <input id="qin" class="qbig" type="text" inputmode="decimal" autocomplete="off" placeholder="0">
    <div class="qrow"><button data-q="-1">− 1</button><button data-q="1">+ 1</button><button data-q="-0.5">− ½</button><button data-q="0.5">+ ½</button></div>
    <div class="qrow"><button data-f="0">0</button><button data-f="0.25">¼</button><button data-f="0.5">½</button><button data-f="0.75">¾</button></div>
    <div class="row2"><button class="btn ghost" data-qa="clear">Clear</button><button class="btn" data-qa="done">Done</button></div>`);
  draw();
  const input = $('#qin');
  input.addEventListener('input', () => { const p = parseQty(input.value); if (p !== null && !Number.isNaN(p)) { v = p; document.querySelectorAll('.qrow [data-f]').forEach(b => b.classList.toggle('on', Number(b.dataset.f) === Math.round((v - Math.floor(v)) * 4) / 4)); } });
  $('#sheet').onclick = e => {
    if (e.target.id === 'sheet') return closeSheet();
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) { touched = true; v = Math.max(0, v + Number(b.dataset.q)); draw(); }
    else if (b.dataset.f !== undefined) { touched = true; v = Math.floor(v + 1e-9) + Number(b.dataset.f); draw(); }
    else if (b.dataset.qa === 'clear') { closeSheet(); onDone(null); }
    else if (b.dataset.qa === 'done') {
      const p = parseQty(input.value);
      if (Number.isNaN(p)) return toast('Enter a number like 2, 1/2 or 1 3/4', 'err');
      closeSheet(); onDone(p === null ? null : p);
    }
  };
}

// ---------- routing ----------
const R = {};
function nav(to) { if (location.hash === '#/' + to) route(); else location.hash = '#/' + to; }
async function route() {
  closeSheet();
  const [name, ...args] = (location.hash.replace(/^#\/?/, '') || 'home').split('/');
  if (!S.token && name !== 'login') return nav('login');
  S.view = name;
  window.scrollTo(0, 0);
  try {
    if (name !== 'login' && !S.boot) { spinner('Kitchen'); await loadBoot(true); }
    await (R[name] || R.home)(...args);
  } catch (e) {
    if (e.code === 'AUTH') return;
    paint(top('Kitchen') + `<div class="view"><div class="empty"><span class="em">📡</span>${esc(e.message)}<br><br><button class="btn" data-a="reload">Try again</button></div></div>`);
  }
}
window.addEventListener('hashchange', route);

const isMgr = () => S.user && S.user.role === 'manager';
function mySections() {
  const all = S.boot.sections;
  if (isMgr() || S.user.sections.includes('all')) return all;
  return all.filter(s => S.user.sections.includes(s.id));
}
const secOf = id => S.boot.sections.find(s => s.id === id) || { id, name: id, icon: '📦', color: '#888' };
const tint = c => `background:color-mix(in srgb, ${c} 18%, transparent)`;

// ---------- login (same email + PIN as the Timesheet app) ----------
const PIN_MIN = 6, PIN_MAX = 8;
let L = {};
R.login = async () => {
  if (!CFG.API_URL) return paint(`<div class="view" style="padding-top:60px"><div class="empty"><span class="em">🔧</span><b>Almost there</b><br>The app is not connected to its database yet.<br>Add the Apps Script URL in <b>config.js</b> (see SETUP.md).</div></div>`);
  L = { email: store.get('email', ''), pin: '', err: '', busy: false };
  paintLogin();
};
function deviceId() {
  let d = store.get('device', '');
  if (!d) { d = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('device', d); }
  return d;
}
const dotsHtml = () => Array.from({ length: Math.max(PIN_MIN, L.pin.length) }, (_, i) => `<i class="${i < L.pin.length ? 'f' : ''}"></i>`).join('');
function paintLogin() {
  paint(`<div class="view pinwrap" style="padding-top:calc(40px + env(safe-area-inset-top))">
    <img src="icons/icon-192.png" alt="" width="84" height="84" style="border-radius:22px">
    <div class="hello" style="margin-top:14px">Kitchen</div>
    <p class="lead">Log in with your Timesheet email and PIN</p>
    <label class="field" style="width:100%;max-width:320px"><input type="email" id="l-email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Email" value="${esc(L.email)}"></label>
    <div class="dots" id="dots">${dotsHtml()}</div>
    <p class="err" id="perr">${esc(L.err)}</p>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-a="pin" data-n="${n}">${n}</button>`).join('')}
      <button class="blank" data-a="pindel" aria-label="Delete">⌫</button><button data-a="pin" data-n="0">0</button><button class="go" data-a="dologin" id="go" ${L.pin.length >= PIN_MIN ? '' : 'disabled'}>Log in</button></div></div>`);
}
function pinPress(n) {
  if (L.busy || L.pin.length >= PIN_MAX) return;
  L.pin += n; L.err = ''; pinChanged();
}
function pinChanged() {
  $('#dots').innerHTML = dotsHtml(); $('#perr').textContent = ''; $('#go').disabled = L.pin.length < PIN_MIN;
}
async function doLogin() {
  if (L.busy) return;
  L.email = ($('#l-email').value || '').trim().toLowerCase();
  if (!L.email) { L.err = 'Enter your email'; $('#perr').textContent = L.err; return; }
  if (L.pin.length < PIN_MIN) return;
  L.busy = true; $('#go').disabled = true;
  try {
    const r = await rawApi('login', { email: L.email, pin: L.pin, deviceId: deviceId() });
    S.token = r.token; S.user = r.user; S.boot = null;
    store.set('token', S.token); store.set('user', S.user); store.set('email', L.email);
    L.busy = false; flush(); nav('home');
  } catch (e) {
    L.busy = false; L.pin = ''; L.err = e.code === 'NET' ? 'No connection. Check your internet.' : e.message;
    paintLogin(); $('#dots').classList.add('shake');
  }
}

// ---------- home ----------
R.home = async () => {
  loadBoot().then(() => { if (S.view === 'home') paintHome(); }).catch(() => {});
  if (S.boot) paintHome(); else { spinner('Kitchen'); await loadBoot(true); paintHome(); }
};
function openCount() {
  const c = store.get('prepcache_' + today(), []).filter(t => t.status !== 'done').length;
  return c;
}
function paintHome() {
  const h = new Date().getHours();
  const hi = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const open = openCount();
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  paint(`<header class="top"><h1></h1><span id="sync" class="sync"></span><button class="link" data-a="logout">Log out</button></header>
  <div class="view">
    <div class="hello">${hi}, ${esc(S.user.name.split(' ')[0])}</div>
    <p class="lead">${longDate(today())}</p>
    <div class="grid">
      <button class="tile hero wide" data-a="nav" data-to="today"><span class="em">📋</span><div><b>Today's Prep</b><small>See what needs doing now</small></div>${open ? `<span class="badge">${open}</span>` : ''}</button>
      <button class="tile" data-a="nav" data-to="count"><span class="em">📦</span><div><b>Count Stock</b><small>End-of-day inventory</small></div></button>
      <button class="tile" data-a="nav" data-to="plan"><span class="em">📝</span><div><b>Plan Prep</b><small>For tomorrow</small></div></button>
      ${isMgr() ? `
      <button class="tile" data-a="nav" data-to="dashboard"><span class="em">📊</span><div><b>Dashboard</b><small>Who counted, what's low</small></div></button>
      <button class="tile" data-a="nav" data-to="history"><span class="em">🗂️</span><div><b>History</b><small>Past counts</small></div></button>
      <button class="tile wide" data-a="nav" data-to="manage"><span class="em">⚙️</span><div><b>Manage</b><small>Items, prep list and team</small></div></button>` : ''}
    </div>
    ${standalone ? '' : `<button class="card tap" style="margin-top:18px" data-a="install"><span class="secdot" style="${tint('#e4572e')}">📲</span><span class="grow"><b>Install on your phone</b><small>Open it like a normal app</small></span></button>`}
  </div>`);
}
function installHelp() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; return; }
  openSheet(`<h2>Install on your phone</h2>
    <p class="sub">Takes 10 seconds. It then opens like any other app.</p>
    ${ios ? `<ol class="steps"><li>Open this page in <b>Safari</b></li><li>Tap the <b>Share</b> button (square with an arrow)</li><li>Scroll and tap <b>Add to Home Screen</b></li><li>Tap <b>Add</b></li></ol>`
      : `<ol class="steps"><li>Open this page in <b>Chrome</b></li><li>Tap the <b>⋮ menu</b> (top right)</li><li>Tap <b>Install app</b> (or <b>Add to Home screen</b>)</li><li>Tap <b>Install</b></li></ol>`}
    <button class="btn block" data-a="close">Got it</button>`);
}

// ---------- count stock ----------
let C = {};
R.count = async (secId) => {
  if (!secId) {
    const secs = mySections();
    return paint(top('Count Stock', 'home') + `<div class="view">${dateBar(today(), 'Stock count for today')}<p class="lead">Which section are you counting?</p>
      ${secs.map(s => {
        const d = store.get(`draft_${today()}_${s.id}`);
        const tag = d && d.sent ? '<span class="tag ok">Done ✓</span>' : d ? '<span class="tag low">In progress</span>' : '';
        return `<button class="card tap" data-a="nav" data-to="count/${s.id}"><span class="secdot" style="${tint(s.color)}">${s.icon}</span><span class="grow"><b>${esc(s.name)}</b><small>${S.boot.items.filter(i => i.section === s.id).length} items</small></span>${tag}</button>`;
      }).join('') || '<div class="empty">No sections assigned to you yet. Ask the manager.</div>'}</div>`);
  }
  const sec = secOf(secId);
  const date = today(), key = `draft_${date}_${secId}`;
  const items = S.boot.items.filter(i => i.section === secId);
  C = { sec, date, key, items, rows: {}, prev: {}, prevNote: {}, prevDate: '', submitted: null };
  items.forEach(i => { C.rows[i.id] = { qty: null, note: '' }; });
  const draft = store.get(key);
  if (draft) { Object.entries(draft.rows).forEach(([k, v]) => { if (C.rows[k]) C.rows[k] = { qty: v.qty, note: v.note || '' }; }); if (draft.sent) C.submitted = { by: S.user.name, time: draft.time }; }
  paintCount();
  try {
    const r = await rawApi('getCount', { date, section: secId });
    if (S.view !== 'count' || C.key !== key) return;
    C.prevDate = r.prevDate;
    r.prev.forEach(x => { if (x.qty !== '') C.prev[x.itemId] = Number(x.qty); if (x.note) C.prevNote[x.itemId] = x.note; });
    if (r.submitted) C.submitted = r.submitted;
    if (!store.get(key)) {
      r.rows.forEach(x => {
        const it = items.find(i => i.id === x.itemId); if (!it) return;
        const q = x.qty === '' ? null : Number(x.qty);
        C.rows[x.itemId] = { qty: q, note: x.note || '' };
      });
    }
    paintCount();
  } catch { /* offline: drafts still work */ }
};
const noteOf = r => String((r && r.note) || '').trim();
const counted = r => r && (r.qty !== null || noteOf(r) !== '');
function lastTime(it) {
  const q = C.prev[it.id], n = C.prevNote[it.id];
  if (q === undefined && !n) return '';
  return `<small>last time: ${[q !== undefined ? `${fmtQty(q)} ${esc(it.unit)}` : '', n ? esc(n) : ''].filter(Boolean).join(' · ')}</small>`;
}
function rowHtml(it) {
  const r = C.rows[it.id], hasPrev = C.prev[it.id] !== undefined || C.prevNote[it.id];
  return `<div class="irow" id="r-${it.id}"><div class="l1"><b>${esc(it.name)}</b>${lastTime(it)}</div>
    <div class="l2"><div class="stepper"><button data-a="dec" data-id="${it.id}" aria-label="Less">−</button>
      <button class="qty ${r.qty === null ? 'none' : ''}" data-a="qty" data-id="${it.id}">${r.qty === null ? 'tap' : fmtQty(r.qty)}</button>
      <button data-a="inc" data-id="${it.id}" aria-label="More">+</button></div>
      <span class="unit">${esc(it.unit)}</span>
      <input class="otext" data-in="cnote" data-id="${it.id}" maxlength="200" placeholder="or type…" value="${esc(r.note)}" aria-label="Other quantity for ${esc(it.name)}">
      ${r.qty === null && !noteOf(r) && hasPrev ? `<button class="same" data-a="same" data-id="${it.id}">Same as last</button>` : ''}</div></div>`;
}
function paintCount() {
  const n = C.items.filter(i => counted(C.rows[i.id])).length, total = C.items.length;
  let body = '', cat = null;
  C.items.forEach(i => { if (i.category !== cat) { cat = i.category; body += `<div class="cat">${esc(cat)}</div>`; } body += rowHtml(i); });
  paint(top(`${C.sec.icon} ${C.sec.name}`, 'count') + `<div class="view">
    ${dateBar(C.date, 'Stock count for today')}
    ${C.submitted ? `<div class="banner">✓ Submitted by ${esc(C.submitted.by)}${C.submitted.time ? ' at ' + timeOf(C.submitted.time) : ''}. You can still change it and submit again.</div>` : ''}
    <div class="progress"><i id="prog" style="width:${total ? n / total * 100 : 0}%"></i></div>
    ${body || '<div class="empty">No items in this section yet.</div>'}</div>
    <div class="bar"><div class="inner"><button class="btn block" id="submit" data-a="submit"><span>Submit count (<span id="cn">${n}</span> of ${total})</span></button></div></div>`);
}
function draftChanged() {
  store.set(C.key, { rows: C.rows, sent: false });
  const n = C.items.filter(i => counted(C.rows[i.id])).length;
  $('#cn').textContent = n; $('#prog').style.width = (C.items.length ? n / C.items.length * 100 : 0) + '%';
}
function countChanged(id) {
  const it = C.items.find(i => i.id === id), el = $('#r-' + id);
  if (el) el.outerHTML = rowHtml(it);
  draftChanged();
}
async function submitCount() {
  const rows = C.items.filter(i => counted(C.rows[i.id])).map(i => {
    const r = C.rows[i.id];
    return { itemId: i.id, qty: r.qty, note: noteOf(r), status: derive(r.qty, i.min) || 'ok' };
  });
  if (!rows.length) return toast('Count at least one item first', 'err');
  const missing = C.items.length - rows.length;
  if (missing && !(await confirmBox(`${missing} item${missing > 1 ? 's' : ''} not counted. Submit anyway?`, 'Submit'))) return;
  enqueue('saveCount', { date: C.date, section: C.sec.id, rows });
  store.set(C.key, { rows: C.rows, sent: true, time: new Date().toISOString() });
  toast(`${C.sec.name} count saved ✓`);
  nav('count');
}

// ---------- today's prep ----------
let T = { filter: 'all', tasks: [], date: '' };
R.today = async () => {
  T = { filter: T.filter || 'all', date: today(), tasks: store.get('prepcache_' + today(), []) };
  paintToday();
  await todayLoad();
};
async function todayLoad() {
  const date = today();
  try {
    await flush();
    if (getQ().length) return;
    const tasks = await rawApi('listPrep', { date, carry: true });
    store.set('prepcache_' + date, tasks);
    if (S.view === 'today') { T.tasks = tasks; T.date = date; paintToday(); }
  } catch { /* show cached */ }
}
function sortTasks(a, b) {
  const k = t => (t.status === 'done' ? 4 : 0) + (t.priority === 'urgent' ? 0 : 1) + (t.carried ? 0 : 0.5);
  return k(a) - k(b);
}
function taskHtml(t) {
  const done = t.status === 'done';
  const planned = t.createdAt ? `Planned ${relDay(bizDay(t.createdAt))}${timeOf(t.createdAt) ? ' at ' + timeOf(t.createdAt) : ''} by ${esc(t.createdBy)}` : `Planned by ${esc(t.createdBy)}`;
  const meta = done ? `✓ Done by ${esc(t.doneBy)} at ${timeOf(t.doneAt)}` : planned;
  const qty = t.qty !== '' && t.qty != null ? `${fmtQty(t.qty)} ${esc(t.unit)}` : '';
  return `<button class="task ${done ? 'done' : ''} ${t.priority === 'urgent' ? 'urgent' : ''}" data-a="toggle" data-id="${esc(t.id)}">
    <span class="box">${done ? '✓' : ''}</span><span style="flex:1;min-width:0"><span class="tname">${esc(t.name)}</span>${qty ? ` <b>· ${qty}</b>` : ''}
    ${(t.priority === 'urgent' || t.carried) && !done ? `<div class="tags">${t.priority === 'urgent' ? '<span class="tag urgent">Urgent</span>' : ''}${t.carried ? `<span class="tag low">Not done from ${prettyDate(t.date)}</span>` : ''}</div>` : ''}
    <div class="meta">${meta}</div>${t.note ? `<div class="note">${esc(t.note)}</div>` : ''}</span>
    <span class="donebtn ${done ? 'undo' : ''}">${done ? 'Undo' : 'Mark done'}</span></button>`;
}
function paintToday() {
  const mine = isMgr() ? null : mySections().map(s => s.id);
  const visible = T.tasks.filter(t => T.filter === 'all' || t.section === T.filter);
  const done = visible.filter(t => t.status === 'done').length, pct = visible.length ? Math.round(done / visible.length * 100) : 0;
  const groups = S.boot.sections.filter(s => visible.some(t => t.section === s.id));
  paint(top("Today's Prep", 'home') + `<div class="view">
    ${dateBar(T.date, 'Prep planned for today')}
    <div class="card summary"><div class="ring" style="--p:${pct}"><div>${done}/${visible.length}</div></div>
      <div><b>${visible.length - done ? `${visible.length - done} to do` : visible.length ? 'All done 🎉' : 'Nothing planned'}</b><small>from the plan made earlier</small></div>
      <button class="link" style="margin-left:auto" data-a="reload">↻</button></div>
    <div class="chips"><button class="chip ${T.filter === 'all' ? 'on' : ''}" data-a="filter" data-s="all">All</button>
      ${S.boot.sections.map(s => `<button class="chip ${T.filter === s.id ? 'on' : ''}" data-a="filter" data-s="${s.id}">${s.icon} ${esc(s.name)}${mine && mine.includes(s.id) ? ' ★' : ''}</button>`).join('')}</div>
    ${groups.map(s => {
      const ts = visible.filter(t => t.section === s.id).sort(sortTasks);
      return `<div class="shead"><span class="secdot" style="width:36px;height:36px;font-size:20px;border-radius:12px;${tint(s.color)}">${s.icon}</span>${esc(s.name)}<span class="n">${ts.filter(t => t.status === 'done').length}/${ts.length}</span></div>${ts.map(taskHtml).join('')}`;
    }).join('') || `<div class="empty"><span class="em">☀️</span>No prep was planned for today.<br><small>Chefs add it from <b>Plan Prep</b> the day before.</small></div>`}
  </div>`);
}
function toggleTask(id) {
  const t = T.tasks.find(x => x.id === id); if (!t) return;
  const done = t.status !== 'done';
  t.status = done ? 'done' : 'open'; t.doneBy = done ? S.user.name : ''; t.doneAt = done ? new Date().toISOString() : '';
  store.set('prepcache_' + T.date, T.tasks);
  enqueue('setPrepStatus', { id, status: t.status });
  paintToday();
}

// ---------- plan tomorrow's prep ----------
let P = {};
R.plan = async () => {
  const secs = mySections();
  P = { date: P.date && P.date > today() ? P.date : addDays(today(), 1), section: (secs.find(s => s.id === P.section) || secs[0] || {}).id, rows: [], existing: [] };
  paintPlan(); await planLoad();
};
async function planLoad() {
  if (!P.section) return;
  const key = `${P.date}|${P.section}`;
  try {
    const all = await rawApi('listPrep', { date: P.date });
    if (S.view === 'plan' && key === `${P.date}|${P.section}`) { P.existing = all.filter(t => t.section === P.section); paintPlan(); }
  } catch { /* offline */ }
}
function paintPlan() {
  const secs = mySections(), tomorrow = addDays(today(), 1);
  const sec = P.section ? secOf(P.section) : null;
  const tpls = sec ? S.boot.templates.filter(t => t.section === sec.id) : [];
  paint(top('Plan Prep', 'home') + `<div class="view">
    <div class="chips"><button class="chip ${P.date === tomorrow ? 'on' : ''}" data-a="pdate" data-d="${tomorrow}">Tomorrow</button>
      <button class="chip ${P.date === addDays(tomorrow, 1) ? 'on' : ''}" data-a="pdate" data-d="${addDays(tomorrow, 1)}">${prettyDate(addDays(tomorrow, 1)).split(',')[0]}</button>
      <label class="chip ${![tomorrow, addDays(tomorrow, 1)].includes(P.date) ? 'on' : ''}" style="display:flex;align-items:center;position:relative">📅 ${![tomorrow, addDays(tomorrow, 1)].includes(P.date) ? prettyDate(P.date) : 'Pick date'}<input type="date" id="pdate" min="${tomorrow}" value="${P.date}" style="opacity:0;position:absolute;inset:0;width:100%;height:100%"></label></div>
    ${dateBar(P.date, P.date === tomorrow ? 'Prep for tomorrow' : 'Prep for this day')}
    <div class="chips">${secs.map(s => `<button class="chip ${P.section === s.id ? 'on' : ''}" data-a="psec" data-s="${s.id}">${s.icon} ${esc(s.name)}</button>`).join('')}</div>
    ${P.existing.length ? `<div class="cat">Already planned</div>${P.existing.map(t => `<div class="prow"><div class="l1"><b>${esc(t.name)}${t.qty !== '' && t.qty != null ? ` · ${fmtQty(t.qty)} ${esc(t.unit)}` : ''}</b>${t.priority === 'urgent' ? '<span class="tag urgent">Urgent</span>' : ''}<button class="x" data-a="pdel" data-id="${esc(t.id)}" aria-label="Remove">✕</button></div>${t.note ? `<div class="meta" style="color:var(--muted)">${esc(t.note)}</div>` : ''}</div>`).join('')}` : ''}
    <div class="cat">Add prep</div>
    <div class="tpls">${tpls.map(t => `<button class="chip" data-a="padd" data-id="${t.id}">+ ${esc(t.name)}</button>`).join('')}<button class="chip" data-a="pother">+ Other…</button></div>
    ${P.rows.map(r => `<div class="prow" id="p-${r.id}"><div class="l1"><b>${esc(r.name)}</b><button class="x" data-a="prem" data-id="${r.id}" aria-label="Remove">✕</button></div>
      <div class="l2"><button class="pill" data-a="pqty" data-id="${r.id}">${r.qty === '' ? 'Qty' : fmtQty(r.qty)} ${esc(r.unit)}</button>
        <button class="pill ${r.priority === 'urgent' ? 'on' : ''}" data-a="purg" data-id="${r.id}">🔥 Urgent</button>
        <input class="inp" data-in="pnote" data-id="${r.id}" placeholder="Note (optional)" value="${esc(r.note)}"></div></div>`).join('')}
    ${P.section ? `<button class="link" data-a="pcopy">↺ Copy last week's ${esc(sec.name)} prep</button>` : ''}
  </div>
  <div class="bar"><div class="inner"><button class="btn block" data-a="psave" ${P.rows.length ? '' : 'disabled'}>Save prep${P.rows.length ? ` (${P.rows.length})` : ''}</button></div></div>`);
  const d = $('#pdate'); if (d) d.onchange = () => { if (d.value && d.value > today()) { P.date = d.value; P.existing = []; paintPlan(); planLoad(); } };
}
function addPlanRow(name, unit, extra = {}) {
  P.rows.push({ id: 'p' + uid(), name, unit: unit || '', qty: '', priority: 'normal', note: '', ...extra });
  paintPlan(); window.scrollTo(0, document.body.scrollHeight);
}
function savePlan() {
  const tasks = P.rows.map(r => ({ id: r.id, date: P.date, section: P.section, name: r.name, qty: r.qty, unit: r.unit, priority: r.priority, note: r.note }));
  enqueue('addPrep', { tasks });
  const now = new Date().toISOString();
  const key = 'prepcache_' + P.date, cached = store.get(key, []);
  tasks.forEach(t => cached.push({ ...t, status: 'open', createdBy: S.user.name, createdAt: now, doneBy: '', doneAt: '' }));
  store.set(key, cached);
  toast(`Prep saved for ${prettyDate(P.date)} ✓`);
  P.existing.push(...tasks.map(t => ({ ...t, status: 'open' }))); P.rows = []; paintPlan();
}

// ---------- manager: dashboard ----------
R.dashboard = async () => {
  spinner('Dashboard', 'home');
  const date = today(), data = await rawApi('dashboard', { date });
  const done = data.filter(d => d.submitted).length;
  const lows = data.flatMap(d => d.low.map(l => ({ ...l, sec: d })));
  paint(top('Dashboard', 'home') + `<div class="view">
    <div class="card summary"><div class="ring" style="--p:${Math.round(done / data.length * 100)}"><div>${done}/${data.length}</div></div>
      <div><b>${done === data.length ? 'All sections counted ✓' : `${data.length - done} section${data.length - done > 1 ? 's' : ''} not counted`}</b><small>${longDate(date)}</small></div></div>
    <div class="cat">Stock counts today</div>
    ${data.map(d => `<div class="card"><div class="summary"><span class="secdot" style="${tint(d.color)}">${d.icon}</span><div style="flex:1"><b>${esc(d.name)}</b>
      <small>${d.submitted ? `Counted by ${esc(d.by)} at ${timeOf(d.time)}` : 'Not counted yet'}</small></div>
      <span class="tag ${d.submitted ? 'ok' : 'low'}">${d.submitted ? 'Done' : 'Pending'}</span></div>
      <small style="color:var(--muted);display:block;margin-top:8px">Prep: ${d.prepDone}/${d.prepTotal} done</small></div>`).join('')}
    <div class="cat">Low or out of stock (latest counts)</div>
    ${lows.length ? lows.map(l => `<div class="card" style="display:flex;align-items:center;gap:10px;padding:10px 14px"><b style="flex:1">${esc(l.name)}<br><small style="color:var(--muted);font-weight:400">${esc(l.sec.name)}</small></b><span>${fmtQty(l.qty)} ${esc(l.unit)}</span><span class="tag ${l.status}">${l.status === 'out' ? 'Out' : 'Low'}</span></div>`).join('') : '<div class="empty">Nothing is low 👍</div>'}
  </div>`);
};

// ---------- manager: history ----------
let H = { date: '', rows: null, section: '' };
R.history = async () => { H = { date: H.date || addDays(today(), 0), rows: null, section: '' }; await historyLoad(); };
async function historyLoad() {
  paintHistory(true);
  try { H.rows = await rawApi('history', { date: H.date, section: H.section }); } catch (e) { toast(e.message, 'err'); H.rows = []; }
  paintHistory();
}
function paintHistory(loading) {
  const rows = H.rows || [];
  paint(top('History', 'home') + `<div class="view">
    <label class="field"><span>Date</span><input type="date" id="hdate" value="${H.date}" max="${today()}"></label>
    <div class="chips"><button class="chip ${H.section ? '' : 'on'}" data-a="hsec" data-s="">All</button>${S.boot.sections.map(s => `<button class="chip ${H.section === s.id ? 'on' : ''}" data-a="hsec" data-s="${s.id}">${s.icon} ${esc(s.name)}</button>`).join('')}</div>
    ${loading ? '<div class="spin">Loading…</div>' : S.boot.sections.filter(s => rows.some(r => r.section === s.id)).map(s => {
      const rs = rows.filter(r => r.section === s.id);
      return `<div class="shead">${s.icon} ${esc(s.name)}<span class="n">by ${esc(rs[0].user)} · ${timeOf(rs[0].time)}</span></div>
        ${rs.map(r => `<div class="card" style="display:flex;gap:10px;align-items:center;padding:10px 14px;margin-bottom:6px"><b style="flex:1;font-weight:600">${esc(r.itemName)}</b><span style="text-align:right">${r.qty === '' ? '' : fmtQty(r.qty) + ' ' + esc(r.unit)}${r.note ? `<br><small style="color:var(--muted)">${esc(r.note)}</small>` : ''}</span>${r.status === 'ok' ? '' : `<span class="tag ${r.status}">${r.status === 'out' ? 'Out' : 'Low'}</span>`}</div>`).join('')}`;
    }).join('') || '<div class="empty"><span class="em">🗂️</span>No counts recorded for this day.</div>'}</div>`);
  const d = $('#hdate'); if (d) d.onchange = () => { if (d.value) { H.date = d.value; historyLoad(); } };
}

// ---------- manager: manage items / prep list / team ----------
let M = { tab: 'items', section: '', users: [] };
R.manage = async () => { if (!M.section) M.section = S.boot.sections[0].id; await paintManage(); };
async function paintManage() {
  const tabs = [['items', 'Items'], ['prep', 'Prep list'], ['team', 'Team']];
  let body = '';
  if (M.tab === 'team') {
    if (!M.loaded) { try { M.users = await rawApi('listUsersAdmin'); M.loaded = true; } catch (e) { toast(e.message, 'err'); } }
    const sorted = [...M.users].sort((a, b) => (b.hasAccess - a.hasAccess) || a.name.localeCompare(b.name));
    body = `<p class="sub" style="margin:4px 2px 10px">Everyone here is a Timesheet user. Switch on the people who should use Kitchen. Their email and PIN are the same as in Timesheet.</p>`
      + sorted.map(u => `<button class="card tap" data-a="uedit" data-id="${esc(u.id)}"><span class="secdot" style="background:var(--soft)">${esc(u.name[0] || '?')}</span><span class="grow"><b>${esc(u.name)}</b><small>${u.offTimesheet ? 'Not active in Timesheet' : u.hasAccess ? (u.role === 'manager' ? 'Manager' : 'Chef') + ' · ' + esc(u.sections || 'no sections') : esc(u.email)}</small></span>${u.hasAccess ? '' : '<span class="tag">No access</span>'}</button>`).join('');
  } else {
    const list = (M.tab === 'items' ? S.boot.items : S.boot.templates).filter(i => i.section === M.section);
    body = `<div class="chips">${S.boot.sections.map(s => `<button class="chip ${M.section === s.id ? 'on' : ''}" data-a="msec" data-s="${s.id}">${s.icon} ${esc(s.name)}</button>`).join('')}</div>
      ${list.map(i => `<button class="card tap" data-a="iedit" data-id="${esc(i.id)}"><span class="grow"><b>${esc(i.name)}</b><small>${esc(i.unit || '')}${i.category ? ' · ' + esc(i.category) : ''}${i.min !== '' && i.min != null && M.tab === 'items' ? ' · min ' + fmtQty(i.min) : ''}</small></span><span class="link">Edit</span></button>`).join('') || '<div class="empty">Nothing here yet.</div>'}
      <button class="btn block" data-a="iedit" data-id="">+ Add ${M.tab === 'items' ? 'item' : 'prep item'}</button>`;
  }
  paint(top('Manage', 'home') + `<div class="view"><div class="chips">${tabs.map(([k, l]) => `<button class="chip ${M.tab === k ? 'on' : ''}" data-a="mtab" data-s="${k}">${l}</button>`).join('')}</div>${body}</div>`);
}
const UNITS = ['bucket', 'tray', 'container', 'serve', 'box', 'packet', 'bottle', 'jug', 'kg', 'L', 'pcs'];
function editItem(id) {
  const isItem = M.tab === 'items';
  const it = (isItem ? S.boot.items : S.boot.templates).find(i => i.id === id) || { section: M.section, name: '', unit: 'bucket', category: '', min: '' };
  openSheet(`<h2>${id ? 'Edit' : 'Add'} ${isItem ? 'item' : 'prep item'}</h2><p class="sub">${esc(secOf(it.section).name)}</p>
    <label class="field"><span>Name</span><input type="text" id="f-name" value="${esc(it.name)}"></label>
    <label class="field"><span>Unit</span><select id="f-unit">${[...new Set([...UNITS, it.unit])].map(u => `<option ${u === it.unit ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
    ${isItem ? `<label class="field"><span>Group (e.g. Gravies, Cooked)</span><input type="text" id="f-cat" value="${esc(it.category)}"></label>
    <label class="field"><span>Warn when below (optional)</span><input type="text" inputmode="decimal" id="f-min" value="${it.min === '' || it.min == null ? '' : fmtQty(it.min)}"></label>` : ''}
    <div class="row2">${id ? '<button class="btn danger" data-a="idel">Remove</button>' : ''}<button class="btn" data-a="isave" data-id="${esc(id)}">Save</button></div>`);
  $('#sheet').dataset.section = it.section;
}
async function saveItem(id, remove) {
  const isItem = M.tab === 'items';
  const cur = (isItem ? S.boot.items : S.boot.templates).find(i => i.id === id) || {};
  let f;
  if (remove) f = { name: cur.name, unit: cur.unit, category: cur.category, min: cur.min };
  else {
    const min = isItem ? parseQty($('#f-min').value) : null;
    if (Number.isNaN(min)) return toast('Warn level must be a number', 'err');
    f = { name: $('#f-name').value.trim(), unit: $('#f-unit').value, category: isItem ? $('#f-cat').value.trim() : '', min: min === null ? '' : min };
    if (!f.name) return toast('Enter a name', 'err');
  }
  const section = cur.section || $('#sheet').dataset.section;
  try {
    if (isItem) await rawApi('saveItem', { item: { id, section, name: f.name, unit: f.unit, category: f.category || 'General', min: f.min, order: cur.order ?? '', active: !remove } });
    else await rawApi('saveTemplate', { template: { id, section, name: f.name, unit: f.unit, active: !remove } });
    await loadBoot(true); closeSheet(); toast(remove ? 'Removed' : 'Saved ✓'); paintManage();
  } catch (e) { toast(e.message, 'err'); }
}
function editUser(id) {
  const u = M.users.find(x => x.id === id);
  if (!u) return;
  const have = String(u.sections || '').split(',').map(s => s.trim());
  openSheet(`<h2>${esc(u.name)}</h2><p class="sub">${esc(u.email)}</p>
    <label class="chk" style="margin:8px 0 14px"><input type="checkbox" id="u-act" ${u.hasAccess ? 'checked' : ''}> Can use Kitchen</label>
    <label class="field"><span>Role</span><select id="u-role"><option value="chef" ${u.role !== 'manager' ? 'selected' : ''}>Chef</option><option value="manager" ${u.role === 'manager' ? 'selected' : ''}>Manager (sees everything)</option></select></label>
    <div class="field"><span>Sections (for chefs)</span>${S.boot.sections.map(s => `<label class="chk"><input type="checkbox" class="u-sec" value="${s.id}" ${have.includes(s.id) || have.includes('all') ? 'checked' : ''}>${s.icon} ${esc(s.name)}</label>`).join('')}</div>
    <button class="btn block" style="margin-top:14px" data-a="usave" data-id="${esc(id)}">Save</button>`);
}
async function saveUser(id) {
  const hasAccess = $('#u-act').checked, role = $('#u-role').value;
  const sections = [...document.querySelectorAll('.u-sec:checked')].map(c => c.value).join(',');
  if (hasAccess && role !== 'manager' && !sections) return toast('Tick at least one section', 'err');
  try {
    await rawApi('saveUser', { user: { email: id, hasAccess, role, sections: role === 'manager' ? 'all' : sections } });
    M.loaded = false; closeSheet(); toast('Saved ✓'); paintManage();
  } catch (e) { toast(e.message, 'err'); }
}

// ---------- event delegation ----------
const A = {
  nav: el => nav(el.dataset.to), close: closeSheet, reload: () => route(), install: installHelp,
  logout: async () => { if (await confirmBox('Log out?', 'Log out')) logout(); },
  pin: el => pinPress(el.dataset.n),
  pindel: () => { if (L.pin && !L.busy) { L.pin = L.pin.slice(0, -1); pinChanged(); } },
  dologin: doLogin,
  // count
  inc: el => { const it = C.items.find(i => i.id === el.dataset.id), r = C.rows[it.id]; r.qty = (r.qty ?? 0) + stepFor(it.unit); countChanged(it.id); },
  dec: el => { const it = C.items.find(i => i.id === el.dataset.id), r = C.rows[it.id]; r.qty = Math.max(0, (r.qty ?? 0) - stepFor(it.unit)); countChanged(it.id); },
  qty: el => { const it = C.items.find(i => i.id === el.dataset.id); openQty({ title: it.name, unit: it.unit, value: C.rows[it.id].qty, onDone: v => { C.rows[it.id].qty = v; countChanged(it.id); } }); },
  same: el => { const it = C.items.find(i => i.id === el.dataset.id); C.rows[it.id].qty = C.prev[it.id] ?? null; C.rows[it.id].note = C.prevNote[it.id] || ''; countChanged(it.id); },
  submit: submitCount,
  // today
  filter: el => { T.filter = el.dataset.s; paintToday(); },
  toggle: el => toggleTask(el.dataset.id),
  // plan
  pdate: el => { P.date = el.dataset.d; P.existing = []; paintPlan(); planLoad(); },
  psec: el => { P.section = el.dataset.s; P.rows = []; P.existing = []; paintPlan(); planLoad(); },
  padd: el => { const t = S.boot.templates.find(x => x.id === el.dataset.id); addPlanRow(t.name, t.unit); },
  pother: () => {
    openSheet(`<h2>Other prep</h2><label class="field"><span>What needs to be prepped?</span><input type="text" id="o-name" placeholder="e.g. Cut mushrooms"></label>
      <button class="btn block" data-a="pother-ok">Add</button>`);
    setTimeout(() => $('#o-name') && $('#o-name').focus(), 50);
  },
  'pother-ok': () => { const n = $('#o-name').value.trim(); if (!n) return; closeSheet(); addPlanRow(n, 'bucket'); },
  prem: el => { P.rows = P.rows.filter(r => r.id !== el.dataset.id); paintPlan(); },
  purg: el => { const r = P.rows.find(x => x.id === el.dataset.id); r.priority = r.priority === 'urgent' ? 'normal' : 'urgent'; paintPlan(); },
  pqty: el => { const r = P.rows.find(x => x.id === el.dataset.id); openQty({ title: r.name, unit: r.unit, value: r.qty === '' ? null : r.qty, onDone: v => { r.qty = v === null ? '' : v; paintPlan(); } }); },
  psave: savePlan,
  pdel: async el => {
    if (!(await confirmBox('Remove this prep item?', 'Remove'))) return;
    const id = el.dataset.id; P.existing = P.existing.filter(t => t.id !== id);
    const key = 'prepcache_' + P.date; store.set(key, store.get(key, []).filter(t => t.id !== id));
    enqueue('deletePrep', { id }); paintPlan();
  },
  pcopy: async () => {
    try {
      const old = (await rawApi('listPrep', { date: addDays(P.date, -7) })).filter(t => t.section === P.section);
      if (!old.length) return toast('No prep was planned that day', 'err');
      old.forEach(t => P.rows.push({ id: 'p' + uid(), name: t.name, unit: t.unit, qty: t.qty, priority: t.priority, note: t.note }));
      paintPlan();
    } catch (e) { toast(e.message, 'err'); }
  },
  // manager
  hsec: el => { H.section = el.dataset.s; historyLoad(); },
  mtab: el => { M.tab = el.dataset.s; paintManage(); },
  msec: el => { M.section = el.dataset.s; paintManage(); },
  iedit: el => editItem(el.dataset.id),
  isave: el => saveItem(el.dataset.id, false),
  uedit: el => editUser(el.dataset.id),
  usave: el => saveUser(el.dataset.id)
};
A.idel = async () => {
  const id = $('[data-a="isave"]').dataset.id;
  if (await confirmBox('Remove this from the list?', 'Remove')) saveItem(id, true);
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]');
  if (el && A[el.dataset.a]) A[el.dataset.a](el, e);
});
document.addEventListener('input', e => {
  if (e.target.dataset.in === 'cnote') { const r = C.rows[e.target.dataset.id]; if (r) { r.note = e.target.value; draftChanged(); } return; }
  if (e.target.dataset.in === 'pnote') { const r = P.rows.find(x => x.id === e.target.dataset.id); if (r) r.note = e.target.value; }
});

// ---------- boot ----------
(function cleanup() {
  const cutoff = addDays(today(), -7);
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i), m = k && k.match(/^ki_(?:draft|prepcache)_(\d{4}-\d{2}-\d{2})/);
      if (m && m[1] < cutoff) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
})();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
flush();
})();
