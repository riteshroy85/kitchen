// Runs backend/Code.gs in Node against an in-memory fake of the Google Sheets APIs.
const fs = require('fs'), vm = require('vm'), crypto = require('crypto');

function makeSheet(name) {
  const sh = {
    name, rows: [], frozen: 0,
    getName: () => name,
    getLastRow: () => { let n = sh.rows.length; while (n > 0 && sh.rows[n - 1].every(v => v === '' || v === undefined)) n--; return n; },
    getMaxRows: () => Math.max(sh.rows.length, 1000),
    setFrozenRows: n => { sh.frozen = n; },
    appendRow: arr => { sh.rows[sh.getLastRow()] = arr.slice(); },
    deleteRow: r => { sh.rows.splice(r - 1, 1); },
    deleteRows: (r, n) => { sh.rows.splice(r - 1, n); },
    getDataRange: () => ({ getDisplayValues: () => sh.rows.slice(0, sh.getLastRow()).map(r => r.map(v => (v === undefined ? '' : String(v)))) }),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
        const v = (sh.rows[r - 1 + i] || [])[c - 1 + j]; return v === undefined ? '' : v; })),
      setValues: vals => vals.forEach((row, i) => row.forEach((v, j) => {
        const rr = r - 1 + i; sh.rows[rr] = sh.rows[rr] || []; sh.rows[rr][c - 1 + j] = v; })),
      setValue: v => { const rr = r - 1; sh.rows[rr] = sh.rows[rr] || []; sh.rows[rr][c - 1] = v; },
      setNumberFormat: () => ({}), setFontWeight() { return this; }
    })
  };
  const gr = sh.getRange;
  sh.getRange = (...a) => { const o = gr(...a); const sv = o.setValues; o.setValues = v => { sv(v); return o; }; return o; };
  return sh;
}

function load() {
  const sheets = {}, props = {}, cache = {};
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets),
    deleteSheet: () => {}
  };
  // Stand-in for the Timesheet spreadsheet: Users tab = Name | Email | PIN | Active | Admin
  const tsUsers = makeSheet('Users');
  tsUsers.appendRow(['Name', 'Email', 'PIN', 'Active', 'Admin']);
  [['Ritesh', 'owner@example.com', '123456', 'TRUE', 'TRUE'], ['Ravi', 'ravi@example.com', '111111', 'TRUE', 'FALSE'],
   ['Suresh', 'suresh@example.com', '222222', 'TRUE', 'FALSE'], ['Meena', 'meena@example.com', '333333', 'TRUE', 'FALSE']]
    .forEach(r => tsUsers.appendRow(r));
  const tsSs = { getSheetByName: n => (n === 'Users' ? tsUsers : null) };
  const sandbox = {
    console, Date, JSON, Math, Number, String, Object, Array, Error, Boolean, RegExp, Logger: { log: console.log },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => tsSs },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ text: t, setMimeType() { return this; }, getContent() { return t; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (a, s) => [...crypto.createHash('sha256').update(s).digest()],
      computeHmacSha256Signature: (s, k) => [...crypto.createHmac('sha256', k).update(s).digest()],
      base64Encode: b => Buffer.from(b).toString('base64'),
      base64EncodeWebSafe: b => (typeof b === 'string' ? Buffer.from(b) : Buffer.from(b)).toString('base64url'),
      base64DecodeWebSafe: s => [...Buffer.from(s, 'base64url')],
      newBlob: b => ({ getDataAsString: () => Buffer.from(b).toString() }),
      formatDate: (d) => d.toISOString().slice(0, 10)
    }
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'backend', 'Code.gs'), 'utf8')
    .replace(/var TIMESHEET_SHEET_ID = '[^']*';/, "var TIMESHEET_SHEET_ID = 'mock';")
    .replace(/var OWNER_EMAIL = '[^']*';/, "var OWNER_EMAIL = 'owner@example.com';");
  vm.runInContext(src + '\n;this.__exports = { setup, doPost, doGet, SCHEMA };', sandbox);
  const api = sandbox.__exports;
  const call = (action, payload = {}) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify({ action, ...payload }) } }).text);
  return { sheets, api, call, sandbox, tsUsers };
}
module.exports = { load };
