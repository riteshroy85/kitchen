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
const owner = gas.call('listUsers').data[0];
const token = gas.call('login', { userId: owner.id, pin: '1234' }).data.token;
[['Ravi', '1111', 'dosa,curries'], ['Suresh', '2222', 'indo-chinese,tandoor']].forEach(([name, pin, sections]) =>
  gas.call('saveUser', { token, user: { name, pin, role: 'chef', sections, active: true } }));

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
  log('Logins:  Owner 1234 (manager) | Ravi 1111 (Dosa, Curries) | Suresh 2222 (Indo-Chinese, Tandoor)');
  log('On your phone (same Wi-Fi): http://<this-PC-IP>:' + PORT + '   (find the IP with: ipconfig)\n');
});
