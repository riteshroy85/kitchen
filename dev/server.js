// Local test server: serves the app and fakes the Google backend in memory.
// Run:  node dev/server.js     Then open http://localhost:8090
// Data resets every time you restart it. Nothing touches Google.
const http = require('http'), fs = require('fs'), path = require('path');
const { load } = require('./gas-mock.js');

const ROOT = path.resolve(__dirname, '..');
const PORT = process.env.PORT || 8090;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const gas = load();
const log = console.log; console.log = () => {};   // hide setup() chatter
gas.api.setup(); console.log = log;

// Demo people so you can try different logins right away.
// The fake Timesheet has 4 people; Meena is deliberately NOT given Kitchen access.
const token = gas.call('login', { email: 'owner@example.com', pin: '123456', deviceId: 'dev' }).data.token;
[['ravi@example.com', 'dosa,curries'], ['suresh@example.com', 'indo-chinese,tandoor']].forEach(([email, sections]) =>
  gas.call('saveUser', { token, user: { email, role: 'chef', sections, hasAccess: true } }));

// Sample prep "planned yesterday evening" so Today's Prep has something to show.
{
  const biz = off => { const t = new Date(Date.now() - 4 * 3600e3 + off * 86400e3); return t.toLocaleDateString('en-CA'); };
  const yesterdayEvening = new Date(Date.now() - 86400e3); yesterdayEvening.setHours(21, 40, 0, 0);
  const at = yesterdayEvening.toISOString();
  [['pd1', 'tandoor', 'Marinate chicken tikka', 3, 'bucket', 'urgent', 'Weekend rush, extra spicy', 'Suresh'],
   ['pd2', 'tandoor', 'Naan dough', 1.5, 'bucket', 'normal', '', 'Suresh'],
   ['pd3', 'indo-chinese', 'Chicken fry', 2, 'bucket', 'normal', '', 'Suresh'],
   ['pd4', 'indo-chinese', 'Samosa masala', 1, 'bucket', 'normal', '', 'Suresh'],
   ['pd5', 'dosa', 'Dosa batter', 4.5, 'bucket', 'normal', 'Ferment tonight', 'Ravi'],
   ['pd6', 'curries', 'Yellow gravy', 2, 'bucket', 'normal', '', 'Ravi']]
    .forEach(([id, sec, name, qty, unit, pr, note, by]) =>
      gas.sheets.Prep.appendRow([id, biz(0), sec, name, qty, unit, pr, note, 'open', by, at, '', '']));
}

http.createServer((req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    let body = ''; req.on('data', d => body += d);
    return req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(gas.api.doPost({ postData: { contents: body } }).text);
    });
  }
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  if (p === '/config.js') {   // points the app at this server instead of Google
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
    return res.end("window.CONFIG = { API_URL: '/api', DAY_STARTS_AT: 4 };");
  }
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || p.startsWith('/backend') || p.startsWith('/dev') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
}).listen(PORT, () => {
  log(`\nKitchen app running:  http://localhost:${PORT}\n`);
  log('Logins (email / PIN, as in Timesheet):');
  log('  owner@example.com  123456  manager');
  log('  ravi@example.com   111111  Dosa, Curries');
  log('  suresh@example.com 222222  Indo-Chinese, Tandoor');
  log('  meena@example.com  333333  in Timesheet but NO Kitchen access (should be refused)');
  log('On your phone (same Wi-Fi): http://<this-PC-IP>:' + PORT + '   (find the IP with: ipconfig)\n');
});
