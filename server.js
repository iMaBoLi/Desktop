const express = require('express');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const multer = require('multer');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');
const puppeteer = require('puppeteer-core');

const PORT = process.env.PORT || 8080;
const ROOT = process.env.FILES_ROOT || '/';
const HOME = process.env.DESK_HOME || os.homedir();
let PASSWORD = process.env.DESK_PASSWORD || process.env.VNC_PASSWORD;
if (!PASSWORD) {
  PASSWORD = crypto.randomBytes(9).toString('base64url');
  console.log('No password set. Generated password: ' + PASSWORD);
}
const SECRET = crypto.randomBytes(32);
const sign = () => crypto.createHmac('sha256', SECRET).update('ok').digest('hex');
const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOf = (req) => (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('desk='))?.slice(5) || '';
const authed = (req) => { const c = cookieOf(req); return !!c && eq(c, sign()); };

const app = express();
app.use(express.urlencoded({ extended: false }));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public/login.html')));
app.post('/login', (req, res) => {
  const p = String(req.body.password || '');
  const h = (s) => crypto.createHash('sha256').update(s).digest('hex');
  if (eq(h(p), h(PASSWORD))) {
    res.setHeader('Set-Cookie', `desk=${sign()}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`);
    return res.redirect('/');
  }
  res.redirect('/login?e=1');
});
app.use((req, res, next) => (authed(req) ? next() : res.redirect('/login')));
app.use('/xterm', express.static(path.join(__dirname, 'node_modules/@xterm/xterm')));
app.use('/xterm-fit', express.static(path.join(__dirname, 'node_modules/@xterm/addon-fit')));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- files ----------
const safe = (p) => {
  const abs = path.resolve(ROOT, '.' + path.resolve('/', String(p || '/')));
  return abs;
};
const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };
app.get('/api/home', (req, res) => res.json({ home: HOME }));
app.get('/api/list', wrap(async (req, res) => {
  const dir = safe(req.query.path);
  const names = await fs.promises.readdir(dir, { withFileTypes: true });
  const items = await Promise.all(names.map(async (d) => {
    let st = null; try { st = await fs.promises.stat(path.join(dir, d.name)); } catch {}
    return { name: d.name, dir: st ? st.isDirectory() : d.isDirectory(), size: st?.size || 0, mtime: st?.mtimeMs || 0 };
  }));
  items.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name));
  res.json({ path: dir, items });
}));
app.get('/api/download', wrap(async (req, res) => res.download(safe(req.query.path))));
app.get('/api/read', wrap(async (req, res) => {
  const f = safe(req.query.path);
  const st = await fs.promises.stat(f);
  if (st.size > 2e6) throw new Error('File too large to edit (>2MB)');
  res.json({ text: await fs.promises.readFile(f, 'utf8') });
}));
app.post('/api/write', express.json({ limit: '5mb' }), wrap(async (req, res) => {
  await fs.promises.writeFile(safe(req.body.path), req.body.text); res.json({ ok: 1 });
}));
app.post('/api/mkdir', express.json(), wrap(async (req, res) => {
  await fs.promises.mkdir(safe(req.body.path), { recursive: true }); res.json({ ok: 1 });
}));
app.post('/api/delete', express.json(), wrap(async (req, res) => {
  await fs.promises.rm(safe(req.body.path), { recursive: true, force: true }); res.json({ ok: 1 });
}));
app.post('/api/rename', express.json(), wrap(async (req, res) => {
  await fs.promises.rename(safe(req.body.from), safe(req.body.to)); res.json({ ok: 1 });
}));
const upload = multer({ dest: os.tmpdir() });
app.post('/api/upload', upload.array('files'), wrap(async (req, res) => {
  const dir = safe(req.query.path);
  for (const f of req.files) await fs.promises.copyFile(f.path, path.join(dir, path.basename(f.originalname))).finally(() => fs.promises.rm(f.path, { force: true }));
  res.json({ ok: 1 });
}));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (!authed(req)) { socket.destroy(); return; }
  const url = new URL(req.url, 'http://x');
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (url.pathname === '/ws/term') term(ws, url);
    else if (url.pathname === '/ws/browser') browser(ws);
    else ws.close();
  });
});

// ---------- terminal ----------
function term(ws, url) {
  const p = pty.spawn(process.env.SHELL || '/bin/bash', ['-l'], {
    name: 'xterm-256color', cols: +url.searchParams.get('cols') || 80, rows: +url.searchParams.get('rows') || 24,
    cwd: fs.existsSync(HOME) ? HOME : '/', env: { ...process.env, TERM: 'xterm-256color', PASSWORD: undefined, VNC_PASSWORD: undefined, DESK_PASSWORD: undefined },
  });
  p.onData((d) => ws.readyState === 1 && ws.send(d));
  p.onExit(() => ws.close());
  ws.on('message', (m) => {
    const s = m.toString();
    if (s[0] === '\x01') { try { const { cols, rows } = JSON.parse(s.slice(1)); p.resize(cols, rows); } catch {} } else p.write(s);
  });
  ws.on('close', () => { try { p.kill(); } catch {} });
}

// ---------- browser (real Chrome, streamed as JPEG frames) ----------
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(fs.existsSync);
let chrome = null;
async function getChrome() {
  if (chrome && chrome.connected) return chrome;
  chrome = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', defaultViewport: null,
    userDataDir: process.env.CHROME_DATA || path.join(os.tmpdir(), 'chrome-data'),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--password-store=basic', '--disable-features=Translate,MediaRouter', '--mute-audio', '--lang=en-US',
      '--disable-background-networking', '--disable-extensions', '--window-size=1280,800'],
  });
  return chrome;
}
const MOD = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

function browser(ws) {
  const tabs = new Map(); // id -> {page, cdp}
  let seq = 0, active = null, vw = 960, vh = 600;
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));

  async function addTab(page, url) {
    const id = ++seq;
    const cdp = await page.createCDPSession();
    const t = { id, page, cdp, busy: false };
    tabs.set(id, t);
    try {
      const ua = (await page.browser().userAgent()).replace('HeadlessChrome', 'Chrome');
      await page.setUserAgent(ua);
    } catch {}
    const info = () => send({ t: 'tab', id, url: page.url(), title: '' });
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) info(); });
    page.on('load', async () => send({ t: 'tab', id, url: page.url(), title: await page.title().catch(() => '') }));
    page.on('popup', async (p) => { if (!tabs.size || ![...tabs.values()].some((x) => x.page === p)) { const n = await addTab(p); switchTo(n); } });
    page.on('close', () => closeTab(id, true));
    cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
      if (active === id) send({ t: 'frame', id, data });
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await page.setViewport({ width: vw, height: vh }).catch(() => {});
    send({ t: 'tab', id, url: page.url(), title: '' });
    if (url) page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    return id;
  }
  async function switchTo(id) {
    const t = tabs.get(id); if (!t) return;
    if (active && tabs.has(active) && active !== id) tabs.get(active).cdp.send('Page.stopScreencast').catch(() => {});
    active = id;
    await t.page.bringToFront().catch(() => {});
    await t.page.setViewport({ width: vw, height: vh }).catch(() => {});
    await t.cdp.send('Page.stopScreencast').catch(() => {});
    await t.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 65, maxWidth: vw, maxHeight: vh, everyNthFrame: 1 }).catch(() => {});
    send({ t: 'active', id });
  }
  async function closeTab(id, already) {
    const t = tabs.get(id); if (!t) return;
    tabs.delete(id);
    send({ t: 'closed', id });
    if (!already) t.page.close().catch(() => {});
    if (active === id) { active = null; const next = [...tabs.keys()].pop(); if (next) switchTo(next); }
  }
  const norm = (u) => { u = String(u).trim(); if (!u) return 'about:blank'; if (/^[a-z]+:\/\//i.test(u) || u.startsWith('about:')) return u;
    if (/^[^\s]+\.[^\s]{2,}$/.test(u) || /^localhost(:\d+)?/.test(u)) return 'https://' + u;
    return 'https://www.google.com/search?q=' + encodeURIComponent(u); };

  ws.on('message', async (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    try {
      if (m.t === 'new') { const b = await getChrome(); const p = await b.newPage(); const id = await addTab(p, m.url ? norm(m.url) : 'https://www.google.com'); await switchTo(id); return; }
      if (m.t === 'switch') return switchTo(m.id);
      if (m.t === 'close') return closeTab(m.id);
      if (m.t === 'size') { vw = Math.max(200, m.w | 0); vh = Math.max(150, m.h | 0); if (active) switchTo(active); return; }
      const t = tabs.get(active); if (!t) return;
      const { page, cdp } = t;
      if (m.t === 'nav') page.goto(norm(m.url), { waitUntil: 'domcontentloaded' }).catch(() => {});
      else if (m.t === 'back') page.goBack().catch(() => {});
      else if (m.t === 'fwd') page.goForward().catch(() => {});
      else if (m.t === 'reload') page.reload().catch(() => {});
      else if (m.t === 'mouse') cdp.send('Input.dispatchMouseEvent', { type: m.type, x: m.x, y: m.y, button: m.button || 'none', buttons: m.buttons || 0, clickCount: m.clickCount || 0, modifiers: m.mod || 0 }).catch(() => {});
      else if (m.t === 'wheel') cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: m.x, y: m.y, deltaX: m.dx, deltaY: m.dy, modifiers: m.mod || 0 }).catch(() => {});
      else if (m.t === 'key') {
        const printable = m.key.length === 1 && !(m.mod & 3);
        cdp.send('Input.dispatchKeyEvent', {
          type: m.type === 'up' ? 'keyUp' : printable ? 'keyDown' : 'rawKeyDown', key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, nativeVirtualKeyCode: m.vk,
          modifiers: m.mod || 0, text: m.type !== 'up' && printable ? m.key : m.type !== 'up' && m.key === 'Enter' ? '\r' : undefined,
          commands: m.commands,
        }).catch(() => {});
      } else if (m.t === 'text') cdp.send('Input.insertText', { text: m.text }).catch(() => {});
    } catch (e) { send({ t: 'error', msg: e.message }); }
  });
  ws.on('close', () => { for (const t of tabs.values()) t.page.close().catch(() => {}); });
  getChrome().then(() => send({ t: 'ready' })).catch((e) => send({ t: 'error', msg: 'Chrome failed to start: ' + e.message }));
}

server.listen(PORT, '0.0.0.0', () => console.log('Lite desktop on :' + PORT + ' chrome=' + CHROME));
