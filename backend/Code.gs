/**
 * Kitchen Inventory & Prep: Google Apps Script backend.
 * Bound to a Google Sheet. Run setup() once, then deploy as a Web app.
 * See SETUP.md for the full steps.
 */

// ---- Settings ----------------------------------------------------------
// People log in with the email + PIN they already have in the Timesheet app.
// TIMESHEET_SHEET_ID: the long id in the Timesheet sheet's URL (docs.google.com/spreadsheets/d/<ID>/edit).
// The Timesheet sheet must be owned by (or shared with) the same Google account that owns this script.
var TIMESHEET_SHEET_ID = '';
var TIMESHEET_USERS_TAB = 'Users'; // columns: Name | Email | PIN | Active | Admin
var OWNER_EMAIL = '';              // used by setup(): this Timesheet user becomes the first manager
var TOKEN_DAYS = 30;
var MAX_FAILS = 5;                 // wrong PINs allowed per email and per device before a pause
var LOCKOUT_SECONDS = 600;

var SCHEMA = {
  // Who may use Kitchen. Login is checked against Timesheet; this tab only grants access, role and sections.
  Users: ['email', 'role', 'sections', 'active'],
  Sections: ['id', 'name', 'icon', 'color', 'order'],
  Items: ['id', 'section', 'category', 'name', 'unit', 'min', 'order', 'active'],
  PrepTemplates: ['id', 'section', 'name', 'unit', 'order', 'active'],
  Counts: ['date', 'section', 'itemId', 'itemName', 'unit', 'qty', 'status', 'user', 'time', 'note'],
  Prep: ['id', 'date', 'section', 'name', 'qty', 'unit', 'priority', 'note', 'status',
         'createdBy', 'createdAt', 'doneBy', 'doneAt']
};
var TEXT_COLS = { Counts: ['date'], Prep: ['date'] };

// ---- Entry points ------------------------------------------------------
function doGet() {
  return json_({ ok: true, app: 'kitchen-inventory' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var fn = ACTIONS[req.action];
    if (!fn) throw err_('Unknown action', 'BAD');
    var user = null;
    if (!PUBLIC_ACTIONS[req.action]) user = auth_(req.token);
    var out = fn(req, user);
    return json_({ ok: true, data: out });
  } catch (ex) {
    return json_({ ok: false, error: ex.message, code: ex.code || 'ERR' });
  }
}

var PUBLIC_ACTIONS = { login: 1 };

var ACTIONS = {
  login: login_,
  bootstrap: bootstrap_,
  getCount: getCount_,
  saveCount: withLock_(saveCount_),
  listPrep: listPrep_,
  addPrep: withLock_(addPrep_),
  setPrepStatus: withLock_(setPrepStatus_),
  deletePrep: withLock_(deletePrep_),
  dashboard: dashboard_,
  history: history_,
  saveItem: withLock_(saveItem_),
  saveTemplate: withLock_(saveTemplate_),
  listUsersAdmin: listUsersAdmin_,
  saveUser: withLock_(saveUser_)
};

// ---- Auth --------------------------------------------------------------
function secret_() {
  return PropertiesService.getScriptProperties().getProperty('SECRET');
}
function sign_(s) {
  var sig = Utilities.computeHmacSha256Signature(s, secret_());
  return Utilities.base64EncodeWebSafe(sig);
}
function makeToken_(userId) {
  var exp = Date.now() + TOKEN_DAYS * 86400000;
  var body = userId + '|' + exp;
  return Utilities.base64EncodeWebSafe(body) + '.' + sign_(body);
}
function auth_(token) {
  if (!token) throw err_('Please log in', 'AUTH');
  var parts = String(token).split('.');
  if (parts.length !== 2) throw err_('Please log in', 'AUTH');
  var body = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
  if (sign_(body) !== parts[1]) throw err_('Please log in', 'AUTH');
  var bits = body.split('|');
  if (Number(bits[1]) < Date.now()) throw err_('Session expired', 'AUTH');
  var email = bits[0];
  var access = accessRow_(email);
  var name = activeTimesheetNames_()[email]; // also blocks anyone switched off in Timesheet
  if (!access || name === undefined) throw err_('Please log in', 'AUTH');
  return publicUser_(access, name);
}
function publicUser_(a, name) {
  var secs = String(a.sections || '').split(',').map(trim_).filter(Boolean);
  return { id: a.email, email: a.email, name: name, role: a.role, sections: secs };
}
function accessRow_(email) {
  return readAll_('Users').filter(function (u) { return String(u.email).toLowerCase() === email && isTrue_(u.active); })[0];
}

// ---- Timesheet users (the single list of people) -----------------------
function timesheetUsers_() {
  if (!TIMESHEET_SHEET_ID) throw err_('TIMESHEET_SHEET_ID is not set in Code.gs', 'CONFIG');
  var sh = SpreadsheetApp.openById(TIMESHEET_SHEET_ID).getSheetByName(TIMESHEET_USERS_TAB);
  var rows = sh.getDataRange().getDisplayValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var email = String(rows[i][1]).trim().toLowerCase();
    if (!email) continue;
    out.push({
      name: String(rows[i][0]).trim(), email: email, pin: String(rows[i][2]).trim(),
      active: String(rows[i][3]).toUpperCase() !== 'FALSE'
    });
  }
  return out;
}
// email -> name for people who are active in Timesheet. Cached briefly so each request doesn't open another file.
function activeTimesheetNames_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('ts_names');
  if (hit) return JSON.parse(hit);
  var map = {};
  timesheetUsers_().forEach(function (u) { if (u.active) map[u.email] = u.name; });
  cache.put('ts_names', JSON.stringify(map), 120);
  return map;
}
function isManager_(user) { return user.role === 'manager'; }
function requireManager_(user) {
  if (!isManager_(user)) throw err_('Managers only', 'FORBIDDEN');
}
function canSection_(user, section) {
  return isManager_(user) || user.sections.indexOf('all') >= 0 || user.sections.indexOf(section) >= 0;
}

// Same rules as the Timesheet app: email + PIN, and the same lockout (per email and per device).
// A wrong email and a wrong PIN give the same message. Having a Timesheet login is not enough:
// the person must also be switched on in this app's Users tab.
function login_(req) {
  var email = String(req.email || '').trim().toLowerCase();
  var pin = String(req.pin || '').trim();
  var keys = [['fails_d_' + String(req.deviceId || 'none'), MAX_FAILS], ['fails_e_' + email, MAX_FAILS]];
  var cache = CacheService.getScriptCache();
  keys.forEach(function (k) {
    if (Number(cache.get(k[0]) || 0) >= k[1]) throw err_('Too many wrong attempts. Try again in a few minutes.', 'LOCKED');
  });
  var ts = timesheetUsers_().filter(function (u) { return u.active && u.pin && u.email === email && u.pin === pin; })[0];
  if (!email || !ts) {
    keys.forEach(function (k) { cache.put(k[0], String(Number(cache.get(k[0]) || 0) + 1), LOCKOUT_SECONDS); });
    throw err_('Incorrect email or PIN.', 'PIN');
  }
  keys.forEach(function (k) { cache.remove(k[0]); });
  var access = accessRow_(email);
  if (!access) throw err_('You do not have access to Kitchen. Ask the manager to add you.', 'NOACCESS');
  return { token: makeToken_(email), user: publicUser_(access, ts.name) };
}

// ---- Reference data ----------------------------------------------------
function bootstrap_(req, user) {
  return {
    user: user,
    sections: readAll_('Sections').sort(byOrder_),
    items: readAll_('Items').filter(function (i) { return isTrue_(i.active); }).sort(byOrder_),
    templates: readAll_('PrepTemplates').filter(function (i) { return isTrue_(i.active); }).sort(byOrder_)
  };
}

// ---- Stock counts (one per section per day) ---------------------------
function getCount_(req, user) {
  var rows = readTail_('Counts', 4000);
  var today = rows.filter(function (r) { return r.date === req.date && r.section === req.section; });
  var prevDate = '';
  rows.forEach(function (r) {
    if (r.section === req.section && r.date < req.date && r.date > prevDate) prevDate = r.date;
  });
  var prev = rows.filter(function (r) { return r.section === req.section && r.date === prevDate; });
  var pick = function (r) { return { itemId: r.itemId, qty: r.qty, status: r.status, note: r.note }; };
  return {
    submitted: today.length ? { by: today[0].user, time: today[0].time } : null,
    rows: today.map(pick),
    prevDate: prevDate,
    prev: prev.map(pick)
  };
}

function saveCount_(req, user) {
  if (!canSection_(user, req.section)) throw err_('Not your section', 'FORBIDDEN');
  var sh = sheet_('Counts');
  deleteWhere_(sh, function (r) { return r.date === req.date && r.section === req.section; }, 4000);
  var items = {};
  readAll_('Items').forEach(function (i) { items[i.id] = i; });
  var now = new Date().toISOString();
  var out = [];
  (req.rows || []).forEach(function (r) {
    var it = items[r.itemId];
    if (!it) return;
    var qty = (r.qty === null || r.qty === '' || r.qty === undefined) ? '' : Number(r.qty);
    var note = String(r.note || '').trim().slice(0, 200);
    if (qty === '' && !note) return; // not counted
    out.push([req.date, req.section, it.id, it.name, it.unit, qty, deriveStatus_(qty, it.min), user.name, now, note]);
  });
  if (out.length) sh.getRange(sh.getLastRow() + 1, 1, out.length, out[0].length).setValues(out);
  return { saved: out.length, time: now };
}
function deriveStatus_(qty, min) {
  if (qty === '' || qty === null) return 'ok';
  if (qty <= 0) return 'out';
  if (min !== '' && min !== null && Number(min) > 0 && qty < Number(min)) return 'low';
  return 'ok';
}

// ---- Prep --------------------------------------------------------------
function listPrep_(req) {
  var rows = readAll_('Prep').filter(function (p) {
    return p.date === req.date || (req.carry && p.date < req.date && p.status === 'open');
  });
  return rows.map(function (p) { p.carried = p.date < req.date; return p; });
}

function addPrep_(req, user) {
  var sh = sheet_('Prep');
  var now = new Date().toISOString();
  var out = [];
  (req.tasks || []).forEach(function (t) {
    if (!canSection_(user, t.section)) throw err_('Not your section', 'FORBIDDEN');
    if (readIds_('Prep')[t.id]) return; // idempotent retry
    out.push([t.id, t.date, t.section, t.name, t.qty === '' ? '' : Number(t.qty), t.unit || '',
      t.priority === 'urgent' ? 'urgent' : 'normal', t.note || '', 'open', user.name, now, '', '']);
  });
  if (out.length) sh.getRange(sh.getLastRow() + 1, 1, out.length, out[0].length).setValues(out);
  return { added: out.length };
}

function setPrepStatus_(req, user) {
  var sh = sheet_('Prep');
  var rowNum = findRow_(sh, 'id', req.id);
  if (!rowNum) throw err_('Task not found', 'NOTFOUND');
  var done = req.status === 'done';
  var h = SCHEMA.Prep;
  sh.getRange(rowNum, h.indexOf('status') + 1).setValue(done ? 'done' : 'open');
  sh.getRange(rowNum, h.indexOf('doneBy') + 1, 1, 2).setValues([[done ? user.name : '', done ? new Date().toISOString() : '']]);
  return { ok: true };
}

function deletePrep_(req) {
  var sh = sheet_('Prep');
  var rowNum = findRow_(sh, 'id', req.id);
  if (rowNum) sh.deleteRow(rowNum);
  return { ok: true };
}

// ---- Manager views -----------------------------------------------------
function dashboard_(req, user) {
  requireManager_(user);
  var sections = readAll_('Sections').sort(byOrder_);
  var counts = readTail_('Counts', 4000);
  var prep = readAll_('Prep').filter(function (p) {
    return p.date === req.date || (p.date < req.date && p.status === 'open');
  });
  var result = sections.map(function (s) {
    var today = counts.filter(function (c) { return c.section === s.id && c.date === req.date; });
    var latest = '';
    counts.forEach(function (c) { if (c.section === s.id && c.date > latest) latest = c.date; });
    var low = counts.filter(function (c) {
      return c.section === s.id && c.date === latest && (c.status === 'low' || c.status === 'out');
    }).map(function (c) { return { name: c.itemName, qty: c.qty, unit: c.unit, status: c.status }; });
    var tasks = prep.filter(function (p) { return p.section === s.id; });
    return {
      section: s.id, name: s.name, icon: s.icon, color: s.color,
      submitted: today.length > 0, by: today.length ? today[0].user : '',
      time: today.length ? today[0].time : '', countDate: latest, low: low,
      prepTotal: tasks.length, prepDone: tasks.filter(function (p) { return p.status === 'done'; }).length
    };
  });
  return result;
}

function history_(req, user) {
  requireManager_(user);
  return readAll_('Counts').filter(function (c) {
    return c.date === req.date && (!req.section || c.section === req.section);
  });
}

function saveItem_(req, user) {
  requireManager_(user);
  var sh = sheet_('Items');
  var it = req.item;
  var rowNum = it.id ? findRow_(sh, 'id', it.id) : 0;
  var h = SCHEMA.Items;
  var id = it.id || 'i' + Utilities.getUuid().slice(0, 8);
  var order = it.order === '' || it.order === undefined ? (sh.getLastRow() + 1) * 10 : Number(it.order);
  var row = [id, it.section, it.category || 'General', it.name, it.unit || 'pcs',
    it.min === '' || it.min === undefined ? '' : Number(it.min), order, it.active === false ? false : true];
  if (rowNum) sh.getRange(rowNum, 1, 1, h.length).setValues([row]);
  else sh.appendRow(row);
  return { id: id };
}

function saveTemplate_(req, user) {
  requireManager_(user);
  var sh = sheet_('PrepTemplates');
  var t = req.template;
  var rowNum = t.id ? findRow_(sh, 'id', t.id) : 0;
  var id = t.id || 't' + Utilities.getUuid().slice(0, 8);
  var row = [id, t.section, t.name, t.unit || '', (sh.getLastRow() + 1) * 10, t.active === false ? false : true];
  if (rowNum) sh.getRange(rowNum, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return { id: id };
}

// Everyone who is active in Timesheet, with whether (and how) they can use Kitchen.
function listUsersAdmin_(req, user) {
  requireManager_(user);
  var access = {};
  readAll_('Users').forEach(function (a) { access[String(a.email).toLowerCase()] = a; });
  var seen = {};
  var list = timesheetUsers_().filter(function (t) { return t.active; }).map(function (t) {
    seen[t.email] = true;
    var a = access[t.email];
    return { id: t.email, email: t.email, name: t.name, hasAccess: !!a && isTrue_(a.active),
             role: a ? a.role : 'chef', sections: a ? a.sections : '' };
  });
  // people who still have a Kitchen row but were removed or switched off in Timesheet
  Object.keys(access).forEach(function (email) {
    if (!seen[email]) list.push({ id: email, email: email, name: email, hasAccess: false, offTimesheet: true,
                                  role: access[email].role, sections: access[email].sections });
  });
  return list;
}

// Grant, change or remove a person's Kitchen access. Their PIN is never touched here: it lives in Timesheet.
function saveUser_(req, user) {
  requireManager_(user);
  var u = req.user;
  var email = String(u.email || '').trim().toLowerCase();
  var onTimesheet = timesheetUsers_().some(function (t) { return t.email === email && t.active; });
  if (!onTimesheet) throw err_('That person is not an active user in Timesheet. Add them there first.', 'BAD');
  var role = u.role === 'manager' ? 'manager' : 'chef';
  var on = u.hasAccess !== false;
  if (email === user.email && (!on || role !== 'manager')) throw err_("You can't remove your own manager access.", 'BAD');
  var sh = sheet_('Users');
  var rowNum = findRow_(sh, 'email', email);
  var row = [email, role, u.sections || '', on];
  if (rowNum) sh.getRange(rowNum, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return { id: email };
}

// ---- Sheet helpers -----------------------------------------------------
function sheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}
function readAll_(name) {
  var sh = sheet_(name);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return rowsToObjects_(name, sh.getRange(2, 1, n, SCHEMA[name].length).getValues());
}
function readTail_(name, max) {
  var sh = sheet_(name);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var start = Math.max(2, last - max + 1);
  return rowsToObjects_(name, sh.getRange(start, 1, last - start + 1, SCHEMA[name].length).getValues());
}
function rowsToObjects_(name, values) {
  var h = SCHEMA[name];
  return values.map(function (v) {
    var o = {};
    h.forEach(function (k, i) {
      var x = v[i];
      if (x instanceof Date) x = (k === 'date') ? Utilities.formatDate(x, Session.getScriptTimeZone(), 'yyyy-MM-dd') : x.toISOString();
      o[k] = x;
    });
    return o;
  }).filter(function (o) { return o[h[0]] !== ''; });
}
function readIds_(name) {
  var map = {};
  readAll_(name).forEach(function (r) { map[r.id] = 1; });
  return map;
}
function findRow_(sh, col, value) {
  var h = SCHEMA[sh.getName()];
  var n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  var vals = sh.getRange(2, h.indexOf(col) + 1, n, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === String(value)) return i + 2;
  return 0;
}
// Deletes matching rows among the last `tail` rows. Contiguous runs are removed in one call.
function deleteWhere_(sh, pred, tail) {
  var name = sh.getName();
  var last = sh.getLastRow();
  if (last < 2) return;
  var start = Math.max(2, last - tail + 1);
  var values = sh.getRange(start, 1, last - start + 1, SCHEMA[name].length).getValues();
  var hits = [];
  for (var i = 0; i < values.length; i++) {
    if (values[i][0] === '') continue;
    var o = rowsToObjects_(name, [values[i]])[0];
    if (o && pred(o)) hits.push(start + i);
  }
  var runs = [];
  hits.forEach(function (r) {
    var l = runs[runs.length - 1];
    if (l && l[1] + 1 === r) l[1] = r; else runs.push([r, r]);
  });
  for (var k = runs.length - 1; k >= 0; k--) sh.deleteRows(runs[k][0], runs[k][1] - runs[k][0] + 1);
}

// ---- Misc helpers ------------------------------------------------------
function withLock_(fn) {
  return function (req, user) {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return fn(req, user); } finally { lock.releaseLock(); }
  };
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function err_(msg, code) { var e = new Error(msg); e.code = code; return e; }
function isTrue_(v) { return v === true || String(v).toLowerCase() === 'true'; }
function trim_(s) { return String(s).trim(); }
function byOrder_(a, b) { return Number(a.order) - Number(b.order); }

// ---- One-time setup ----------------------------------------------------
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, SCHEMA[name].length).setValues([SCHEMA[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
    (TEXT_COLS[name] || []).forEach(function (c) {
      sh.getRange(2, SCHEMA[name].indexOf(c) + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  });
  var def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);

  if (sheet_('Sections').getLastRow() < 2) seedData_();
  if (sheet_('Users').getLastRow() < 2) {
    var owner = String(OWNER_EMAIL).trim().toLowerCase();
    if (!owner) throw new Error('Set OWNER_EMAIL at the top of Code.gs (your Timesheet email), then run setup again.');
    sheet_('Users').appendRow([owner, 'manager', 'all', true]);
  }
  Logger.log('Setup done. Now deploy as a Web app (Deploy > New deployment).');
}

function seedData_() {
  var sections = [
    ['indo-chinese', 'Indo-Chinese', '🥡', '#e4572e', 10],
    ['dosa', 'Dosa', '🥞', '#f2a900', 20],
    ['curries', 'Curries', '🍛', '#c0392b', 30],
    ['tandoor', 'Tandoor', '🔥', '#d35400', 40],
    ['biryani', 'Biryani', '🍚', '#2e8b57', 50]
  ];
  sheet_('Sections').getRange(2, 1, sections.length, 5).setValues(sections);

  // [section, category, name, unit]. Minimum levels start blank; set them in Manage > Items.
  // Indo-Chinese, Tandoor, Curries and Dosa come from the chefs' real WhatsApp messages.
  // Biryani is a placeholder until real lists are supplied.
  var rows = [
    ['indo-chinese', 'Gravies', '65 gravy', 'bucket'], ['indo-chinese', 'Gravies', 'Chilli gravy', 'bucket'],
    ['indo-chinese', 'Gravies', 'Manchurian gravy', 'bucket'], ['indo-chinese', 'Gravies', 'Schezwan', 'bucket'],
    ['indo-chinese', 'Gravies', 'Veg masala', 'bucket'], ['indo-chinese', 'Gravies', 'Biryani gravy', 'bucket'],
    ['indo-chinese', 'Cooked', 'Noodles', 'bucket'], ['indo-chinese', 'Cooked', 'Plain rice', 'bucket'],
    ['indo-chinese', 'Cooked', 'Noodle cutting', 'bucket'], ['indo-chinese', 'Cooked', 'Sambar', 'bucket'],
    ['indo-chinese', 'Fried', 'Fry chicken', 'bucket'], ['indo-chinese', 'Fried', 'Fry gobi', 'bucket'],
    ['indo-chinese', 'Fried', 'Fry paneer', 'bucket'],
    ['indo-chinese', 'Biryani', 'Chicken biryani', 'serve'], ['indo-chinese', 'Biryani', 'Goat biryani', 'serve'],
    ['indo-chinese', 'Biryani', 'Biryani rice', 'tray'],

    ['tandoor', 'Chicken tikka', 'Chicken tikka: cooked', 'bucket'], ['tandoor', 'Chicken tikka', 'Chicken tikka: marinated', 'bucket'],
    ['tandoor', 'Whole tandoori', 'Whole tandoori: cooked', 'bucket'], ['tandoor', 'Whole tandoori', 'Whole tandoori: marinated', 'bucket'],
    ['tandoor', 'Murg malai', 'Murg malai: cooked', 'bucket'], ['tandoor', 'Murg malai', 'Murg malai: marinated', 'bucket'],
    ['tandoor', 'Red soya', 'Red soya: cooked', 'bucket'], ['tandoor', 'Red soya', 'Red soya: marinated', 'bucket'],
    ['tandoor', 'White soya', 'White soya: cooked', 'container'], ['tandoor', 'White soya', 'White soya: marinated', 'bucket'],
    ['tandoor', 'Paneer tikka', 'Paneer tikka: cooked', 'tray'], ['tandoor', 'Paneer tikka', 'Paneer tikka: marinated', 'tray'],
    ['tandoor', 'Seekh kebab', 'Seekh kebab: cooked', 'container'], ['tandoor', 'Seekh kebab', 'Seekh kebab: marinated', 'bucket'],
    ['tandoor', 'Bread', 'Naan ball', 'tray'], ['tandoor', 'Bread', 'Naan dough', 'bucket'],
    ['tandoor', 'Bread', 'Roti ball', 'tray'], ['tandoor', 'Bread', 'Roti dough', 'bucket'],
    ['tandoor', 'Marination', 'Plain marination', 'bucket'], ['tandoor', 'Marination', 'Tandoori marination', 'bucket'],

    ['curries', 'Gravies', 'Yellow gravy', 'bucket'], ['curries', 'Gravies', 'Onion masala', 'bucket'],
    ['curries', 'Gravies', 'Butter sauce', 'bucket'], ['curries', 'Gravies', 'Palak paste', 'container'],
    ['curries', 'Dals', 'Dal makhani', 'bucket'], ['curries', 'Dals', 'Yellow dal', 'container'],
    ['curries', 'Curries', 'Choley', 'bucket'], ['curries', 'Curries', 'Chicken curry', 'bucket'],
    ['curries', 'Curries', 'Pav bhaji', 'bucket'], ['curries', 'Curries', 'Lamb curry', 'bucket'],
    ['curries', 'Curries', 'Goat curry', 'bucket'], ['curries', 'Curries', 'Amritsari fish', 'bucket'],

    ['dosa', 'Batter', 'Dosa batter', 'bucket'], ['dosa', 'Batter', 'Idli batter', 'bucket'],
    ['dosa', 'Batter', 'Vada', 'bucket'],
    ['dosa', 'Chutneys & sauces', 'White chutney', 'bucket'], ['dosa', 'Chutneys & sauces', 'Ginger chutney', 'bucket'],
    ['dosa', 'Chutneys & sauces', 'Mint sauce', 'bottle'], ['dosa', 'Chutneys & sauces', 'Sweet yoghurt', 'bucket'],
    ['dosa', 'Chutneys & sauces', 'Tamarind sauce', 'bucket'], ['dosa', 'Chutneys & sauces', 'Pani puri water', 'jug'],
    ['dosa', 'Fillings', 'Aloo masala', 'bucket'], ['dosa', 'Fillings', 'Samosa masala', 'bucket'],
    ['dosa', 'Fillings', 'Aloo mixture', 'box'], ['dosa', 'Fillings', 'Lamb', 'bucket'],
    ['dosa', 'Fillings', 'Chicken', 'bucket'], ['dosa', 'Fillings', 'Paneer', 'bucket'],
    ['dosa', 'Vegetables', 'Chopped onion', 'container'], ['dosa', 'Vegetables', 'Beetroot', 'container'],
    ['dosa', 'Packed', 'Chips', 'packet'], ['dosa', 'Packed', 'Nuggets', 'packet'], ['dosa', 'Packed', 'Pav bread', 'packet'],
    ['biryani', 'Rice', 'Biryani rice', 'tray'], ['biryani', 'Marinated', 'Chicken (marinated)', 'bucket'],
    ['biryani', 'Marinated', 'Goat (marinated)', 'bucket'], ['biryani', 'Prepared', 'Fried onions', 'container'],
    ['biryani', 'Ready', 'Chicken biryani', 'serve'], ['biryani', 'Ready', 'Goat biryani', 'serve']
  ].map(function (r, i) {
    return ['i' + (1000 + i), r[0], r[1], r[2], r[3], '', (i + 1) * 10, true];
  });
  sheet_('Items').getRange(2, 1, rows.length, 8).setValues(rows);

  // [section, name, unit]
  var tpl = [
    ['indo-chinese', 'Chicken fry', 'bucket'], ['indo-chinese', 'Samosa masala', 'bucket'],
    ['indo-chinese', 'White rice', 'bucket'], ['indo-chinese', 'Noodles', 'bucket'],
    ['indo-chinese', 'Fry gobi', 'bucket'], ['indo-chinese', 'Fry paneer', 'bucket'],
    ['tandoor', 'Marinate chicken tikka', 'bucket'], ['tandoor', 'Marinate whole tandoori', 'bucket'],
    ['tandoor', 'Marinate murg malai', 'bucket'], ['tandoor', 'Marinate paneer tikka', 'tray'],
    ['tandoor', 'Marinate seekh kebab', 'bucket'], ['tandoor', 'Naan dough', 'bucket'],
    ['tandoor', 'Roti dough', 'bucket'], ['tandoor', 'Tandoori marination', 'bucket'],
    ['curries', 'Yellow gravy', 'bucket'], ['curries', 'Onion masala', 'bucket'], ['curries', 'Butter sauce', 'bucket'],
    ['curries', 'Dal makhani', 'bucket'], ['curries', 'Choley', 'bucket'], ['curries', 'Palak paste', 'container'],
    ['dosa', 'Dosa batter', 'bucket'], ['dosa', 'Idli batter', 'bucket'], ['dosa', 'Vada', 'bucket'],
    ['dosa', 'White chutney', 'bucket'], ['dosa', 'Ginger chutney', 'bucket'], ['dosa', 'Tamarind sauce', 'bucket'],
    ['dosa', 'Aloo masala', 'bucket'], ['dosa', 'Samosa masala', 'bucket'], ['dosa', 'Chopped onion', 'container'],
    ['dosa', 'Pani puri water', 'jug'],
    ['biryani', 'Marinate chicken', 'bucket'], ['biryani', 'Marinate goat', 'bucket'], ['biryani', 'Fry onions', 'container']
  ].map(function (r, i) { return ['t' + (1000 + i), r[0], r[1], r[2], (i + 1) * 10, true]; });
  sheet_('PrepTemplates').getRange(2, 1, tpl.length, 6).setValues(tpl);
}
