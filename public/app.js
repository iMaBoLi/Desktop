const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const wsUrl = (p) => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + p;
const api = async (p, body) => {
  const r = await fetch(p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.statusText); return j;
};

// ---------- window manager ----------
let z = 10, n = 0; const wins = new Set();
function createWin(title, w, h, onClose) {
  const win = el('div', 'win'); const tb = el('div', 'tb'); const t = el('span', 't', esc(title));
  const bm = el('button', '', '–'), bx = el('button', '', '▢'), bc = el('button', 'x', '✕');
  tb.append(t, bm, bx, bc);
  const body = el('div', 'body'), rz = el('div', 'rz'), shield = el('div', 'shield');
  win.append(tb, body, rz, shield);
  const W = Math.min(w, innerWidth - 20), H = Math.min(h, innerHeight - 60);
  Object.assign(win.style, { width: W + 'px', height: H + 'px', left: 110 + (n % 8) * 28 + 'px', top: 20 + (n % 8) * 28 + 'px' }); n++;
  $('#wins').append(win);
  const task = el('div', 'task', esc(title)); $('#tasks').append(task);
  const api_ = {
    win, body, setTitle(s) { t.textContent = s; task.textContent = s; },
    focus() { win.style.zIndex = ++z; win.classList.remove('min'); wins.forEach((x) => x.task.classList.remove('on')); task.classList.add('on'); },
    close() { onClose && onClose(); win.remove(); task.remove(); wins.delete(api_); }, task, onResize: null,
  };
  wins.add(api_);
  win.addEventListener('pointerdown', () => api_.focus());
  task.onclick = () => (win.classList.contains('min') || !task.classList.contains('on') ? api_.focus() : (win.classList.add('min'), task.classList.remove('on')));
  bm.onclick = () => { win.classList.add('min'); task.classList.remove('on'); };
  bx.onclick = () => { win.classList.toggle('max'); api_.onResize && api_.onResize(); };
  bc.onclick = () => api_.close();
  tb.ondblclick = bx.onclick;
  const drag = (handle, fn) => handle.addEventListener('pointerdown', (e) => {
    if (e.target.tagName === 'BUTTON' || win.classList.contains('max')) return;
    e.preventDefault(); shield.style.display = 'block'; handle.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, r = win.getBoundingClientRect();
    const mv = (ev) => fn(ev.clientX - sx, ev.clientY - sy, r);
    const up = () => { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); shield.style.display = 'none'; api_.onResize && api_.onResize(); };
    handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up);
  });
  drag(tb, (dx, dy, r) => { win.style.left = r.left + dx + 'px'; win.style.top = Math.max(0, r.top + dy) + 'px'; });
  drag(rz, (dx, dy, r) => { win.style.width = Math.max(300, r.width + dx) + 'px'; win.style.height = Math.max(200, r.height + dy) + 'px'; api_.onResize && api_.onResize(); });
  api_.focus(); if (innerWidth < 700) win.classList.add('max');
  return api_;
}

// ---------- terminal ----------
function openTerm() {
  const w = createWin('Terminal', 760, 460);
  const box = el('div', 'term'); w.body.append(box);
  const term = new Terminal({ fontSize: 14, cursorBlink: true, fontFamily: 'ui-monospace,Menlo,Consolas,monospace', theme: { background: '#0c0c0c' } });
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(box);
  let ws, ro, dead = false;
  const connect = () => {
    fit.fit();
    ws = new WebSocket(wsUrl(`/ws/term?cols=${term.cols}&rows=${term.rows}`));
    ws.onmessage = (e) => term.write(e.data);
    ws.onclose = () => { if (!dead) term.write('\r\n[session closed - press Enter to restart]\r\n'); ws.closed = true; };
  };
  connect();
  term.onData((d) => { if (ws.closed) { if (d === '\r') { ws.closed = false; term.clear(); connect(); } return; } ws.readyState === 1 && ws.send(d); });
  const doFit = () => { try { fit.fit(); } catch {} if (ws.readyState === 1) ws.send('\x01' + JSON.stringify({ cols: term.cols, rows: term.rows })); };
  ro = new ResizeObserver(doFit); ro.observe(box); w.onResize = doFit;
  const c = w.close; w.close = () => { dead = true; ro.disconnect(); ws.close(); term.dispose(); c(); };
  w.win.querySelector('.x').onclick = w.close; term.focus();
  w.win.addEventListener('pointerdown', () => setTimeout(() => term.focus(), 0));
}

// ---------- browser ----------
function openBrowser(startUrl) {
  const w = createWin('Browser', 1000, 640);
  const tabsEl = el('div', 'btabs'), nav = el('div', 'nav'), view = el('div', 'view');
  const back = el('button', '', '◀'), fwd = el('button', '', '▶'), rel = el('button', '', '⟳'), nt = el('button', '', '+');
  const url = el('input'); url.placeholder = 'Search or enter address'; url.spellcheck = false;
  nav.append(back, fwd, rel, url); tabsEl.append(); w.body.append(tabsEl, nav, view);
  const canvas = el('canvas'); canvas.tabIndex = 0; view.append(canvas);
  const msg = el('div', 'msg', 'Starting browser…'); view.append(msg);
  const ctx = canvas.getContext('2d');
  const tabs = new Map(); let active = null;
  const ws = new WebSocket(wsUrl('/ws/browser'));
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const render = () => {
    tabsEl.innerHTML = '';
    tabs.forEach((t, id) => {
      const d = el('div', 'btab' + (id === active ? ' on' : ''), esc(t.title || t.url || 'New tab'));
      const x = el('b', '', '✕'); d.append(x);
      d.onclick = () => send({ t: 'switch', id }); x.onclick = (e) => { e.stopPropagation(); send({ t: 'close', id }); };
      tabsEl.append(d);
    });
    const nb = el('div', 'btab', '+'); nb.onclick = () => send({ t: 'new' }); tabsEl.append(nb);
    const a = tabs.get(active); if (a && document.activeElement !== url) url.value = a.url === 'about:blank' ? '' : a.url;
    w.setTitle('Browser' + (a && a.title ? ' - ' + a.title : ''));
  };
  const size = () => {
    const r = view.getBoundingClientRect(); if (r.width < 10) return;
    canvas.width = Math.round(r.width); canvas.height = Math.round(r.height);
    send({ t: 'size', w: canvas.width, h: canvas.height });
  };
  let st; const sizeDebounced = () => { clearTimeout(st); st = setTimeout(size, 150); };
  const ro = new ResizeObserver(sizeDebounced); ro.observe(view); w.onResize = sizeDebounced;
  let busy = false, pending = null;
  const img = new Image();
  img.onload = () => { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); busy = false; if (pending) { const p = pending; pending = null; draw(p); } };
  const draw = (data) => { if (busy) { pending = data; return; } busy = true; img.src = 'data:image/jpeg;base64,' + data; };
  ws.onopen = () => {};
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'ready') { size(); send({ t: 'new', url: startUrl }); msg.style.display = 'none'; }
    else if (m.t === 'error') { msg.style.display = 'grid'; msg.textContent = m.msg; }
    else if (m.t === 'frame') { if (m.id === active) draw(m.data); }
    else if (m.t === 'tab') { const o = tabs.get(m.id) || {}; tabs.set(m.id, { url: m.url, title: m.title || o.title || '' }); render(); }
    else if (m.t === 'active') { active = m.id; render(); canvas.focus(); }
    else if (m.t === 'closed') { tabs.delete(m.id); if (!tabs.size) { active = null; send({ t: 'new' }); } render(); }
  };
  ws.onclose = () => { msg.style.display = 'grid'; msg.textContent = 'Disconnected'; };
  back.onclick = () => send({ t: 'back' }); fwd.onclick = () => send({ t: 'fwd' }); rel.onclick = () => send({ t: 'reload' });
  url.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { send({ t: 'nav', url: url.value }); canvas.focus(); } };
  url.onfocus = () => url.select();
  // input forwarding
  const mod = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) }; };
  const BTN = ['left', 'middle', 'right'];
  let mvPending = null;
  canvas.addEventListener('pointermove', (e) => { if (mvPending) { mvPending = e; return; } mvPending = e; requestAnimationFrame(() => { const ev = mvPending; mvPending = null; send({ t: 'mouse', type: 'mouseMoved', ...pos(ev), buttons: ev.buttons, button: ev.buttons ? BTN[Math.log2(ev.buttons & -ev.buttons)] || 'left' : 'none', mod: mod(ev) }); }); });
  canvas.addEventListener('pointerdown', (e) => { canvas.focus(); canvas.setPointerCapture(e.pointerId); send({ t: 'mouse', type: 'mousePressed', ...pos(e), button: BTN[e.button] || 'left', buttons: e.buttons, clickCount: e.detail || 1, mod: mod(e) }); e.preventDefault(); });
  canvas.addEventListener('pointerup', (e) => send({ t: 'mouse', type: 'mouseReleased', ...pos(e), button: BTN[e.button] || 'left', buttons: e.buttons, clickCount: e.detail || 1, mod: mod(e) }));
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const k = e.deltaMode === 1 ? 40 : 1; send({ t: 'wheel', ...pos(e), dx: e.deltaX * k, dy: e.deltaY * k, mod: mod(e) }); }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const CMD = { a: 'selectAll', c: 'copy', x: 'cut' };
  canvas.addEventListener('keydown', async (e) => {
    const k = e.key.toLowerCase(), cm = e.ctrlKey || e.metaKey;
    if (cm && k === 'l') { e.preventDefault(); url.focus(); return; }
    if (cm && k === 'v') { e.preventDefault(); try { const text = await navigator.clipboard.readText(); send({ t: 'text', text }); } catch {} return; }
    e.preventDefault();
    send({ t: 'key', type: 'down', key: e.key, code: e.code, vk: e.keyCode, mod: mod(e), commands: cm && CMD[k] ? [CMD[k]] : undefined });
  });
  canvas.addEventListener('keyup', (e) => { e.preventDefault(); send({ t: 'key', type: 'up', key: e.key, code: e.code, vk: e.keyCode, mod: mod(e) }); });
  const c = w.close; w.close = () => { ro.disconnect(); ws.close(); c(); };
  w.win.querySelector('.x').onclick = w.close;
  return w;
}

// ---------- files ----------
const fmt = (b) => (b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB');
const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;
const parent = (p) => p.replace(/\/[^/]*\/?$/, '') || '/';
function openFiles(start) {
  const w = createWin('Files', 640, 440);
  const bar = el('div', 'fbar'), list = el('div', 'flist');
  const up = el('button', '', '↑'), home = el('button', '', '🏠'), path = el('input'), ref = el('button', '', '⟳');
  const nf = el('button', '', '+ Folder'), nfile = el('button', '', '+ File'), upl = el('button', '', '⬆ Upload');
  const fi = el('input'); fi.type = 'file'; fi.multiple = true; fi.style.display = 'none';
  bar.append(up, home, path, ref, nf, nfile, upl, fi); w.body.append(bar, list);
  let cur = '/', sel = null;
  async function go(p) {
    try {
      const r = await api('/api/list?path=' + encodeURIComponent(p)); cur = r.path; path.value = cur; sel = null; list.innerHTML = '';
      r.items.forEach((it) => {
        const row = el('div', 'row', `<span>${it.dir ? '📁' : '📄'}</span><span class=n>${esc(it.name)}</span><span class=s>${it.dir ? '' : fmt(it.size)}</span>`);
        const full = join(cur, it.name);
        row.onclick = () => { list.querySelectorAll('.sel').forEach((x) => x.classList.remove('sel')); row.classList.add('sel'); sel = { ...it, full }; };
        row.ondblclick = () => (it.dir ? go(full) : openEditor(full));
        row.oncontextmenu = (e) => { e.preventDefault(); row.click(); menu(e, it, full); };
        list.append(row);
      });
    } catch (e) { alert(e.message); path.value = cur; }
  }
  function menu(e, it, full) {
    document.querySelectorAll('.ctx').forEach((x) => x.remove());
    const m = el('div', 'ctx'); m.style.left = e.clientX + 'px'; m.style.top = e.clientY + 'px';
    const add = (l, f) => { const d = el('div', '', l); d.onclick = () => { m.remove(); f(); }; m.append(d); };
    add(it.dir ? 'Open' : 'Edit', () => (it.dir ? go(full) : openEditor(full)));
    if (!it.dir) add('Download', () => { location.href = '/api/download?path=' + encodeURIComponent(full); });
    add('Rename', async () => { const n2 = prompt('New name', it.name); if (n2) { await api('/api/rename', { from: full, to: join(cur, n2) }).catch((x) => alert(x.message)); go(cur); } });
    add('Delete', async () => { if (confirm('Delete ' + it.name + '?')) { await api('/api/delete', { path: full }).catch((x) => alert(x.message)); go(cur); } });
    document.body.append(m); setTimeout(() => addEventListener('pointerdown', () => m.remove(), { once: true }), 0);
  }
  up.onclick = () => go(parent(cur)); ref.onclick = () => go(cur);
  home.onclick = async () => go((await api('/api/home')).home);
  path.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') go(path.value); };
  nf.onclick = async () => { const n2 = prompt('Folder name'); if (n2) { await api('/api/mkdir', { path: join(cur, n2) }).catch((x) => alert(x.message)); go(cur); } };
  nfile.onclick = async () => { const n2 = prompt('File name'); if (n2) { await api('/api/write', { path: join(cur, n2), text: '' }).catch((x) => alert(x.message)); go(cur); openEditor(join(cur, n2)); } };
  upl.onclick = () => fi.click();
  fi.onchange = async () => { const fd = new FormData(); [...fi.files].forEach((f) => fd.append('files', f)); await fetch('/api/upload?path=' + encodeURIComponent(cur), { method: 'POST', body: fd }); fi.value = ''; go(cur); };
  list.ondragover = (e) => e.preventDefault();
  list.ondrop = async (e) => { e.preventDefault(); const fd = new FormData(); [...e.dataTransfer.files].forEach((f) => fd.append('files', f)); await fetch('/api/upload?path=' + encodeURIComponent(cur), { method: 'POST', body: fd }); go(cur); };
  api('/api/home').then((h) => go(start || h.home));
}
async function openEditor(p) {
  let text; try { text = (await api('/api/read?path=' + encodeURIComponent(p))).text; } catch (e) { alert(e.message); return; }
  const w = createWin('Edit: ' + p.split('/').pop(), 640, 440);
  const bar = el('div', 'fbar'), save = el('button', '', 'Save'), ta = el('textarea', 'editor'); ta.value = text; ta.spellcheck = false;
  bar.append(save, el('span', '', esc(p))); w.body.append(bar, ta);
  ta.onkeydown = (e) => { e.stopPropagation(); if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save.click(); } if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); } };
  save.onclick = async () => { try { await api('/api/write', { path: p, text: ta.value }); save.textContent = 'Saved ✓'; setTimeout(() => (save.textContent = 'Save'), 1200); } catch (e) { alert(e.message); } };
}

// ---------- shell ----------
const apps = { browser: () => openBrowser(), term: openTerm, files: () => openFiles() };
document.querySelectorAll('.icon').forEach((i) => (i.ondblclick = i.onclick = () => apps[i.dataset.app]()));
$('#start').onclick = () => { const wasAny = wins.size; apps.term(); void wasAny; };
setInterval(() => ($('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })), 1000);
if (innerWidth >= 700) { openBrowser(); }
