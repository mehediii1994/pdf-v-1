// Change this number with every update
const VERSION = '1.3.0';
const $ = id => document.getElementById(id);
document.querySelectorAll('.ver').forEach(e => e.textContent = 'v' + VERSION);
const el = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text || ''; if (cls) e.className = cls; return e; };
const toast = m => { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t.timer); t.timer = setTimeout(() => t.style.display = 'none', 4000); };
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// Storage: "books" holds details, "files" holds the PDF blobs
let db;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
const save = b => req(store('books', 'readwrite').put(b)).catch(() => toast('Could not save. Storage may be full.'));
const allBooks = () => req(store('books').getAll());

let prefs = { theme: 'system', size: 17, lang: 'auto', rate: '1', vol: 1, vbn: '', ven: '', auto: true, scroll: true, paper: '#f6f1e1', title: 'পড়ি · Porhi', accent: '#8fd3e8' };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('porhi') || '{}')); } catch {}

let doc, book, page = 1, zoom = 1, rotation = 0, segs = [], cur = 0, playing = false, token = 0, renderId = 0, task, favOnly = false;

// Navigation
const tabs = [['home','🏠','Home'],['library','📚','Library'],['audio','🎧','Audio'],['marks','📝','Notes'],['settings','⚙️','Settings']];
for (const [id, icon, name] of tabs) {
  const b = el('button'); b.dataset.go = id; b.append(el('span', icon), el('span', name));
  b.onclick = () => show(id); document.querySelector('nav').append(b);
}
function show(id) {
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === id));
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.go === id));
  if (['home','library','marks'].includes(id)) refresh();
}

// Library
async function importFiles(files) {
  for (const f of files) {
    try {
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') throw 0;
      const d = await pdfjsLib.getDocument({ data: await f.arrayBuffer(), isEvalSupported: false }).promise;
      const p = await d.getPage(1), v = p.getViewport({ scale: 160 / p.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
      await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
      const b = { id: Date.now() + '-' + Math.random().toString(36).slice(2), name: f.name.replace(/\.pdf$/i, ''), size: f.size, pages: d.numPages, page: 1, seg: 0, added: Date.now(), opened: 0, fav: false, marks: [], cover: c.toDataURL('image/jpeg', .7) };
      d.destroy();
      await req(store('files', 'readwrite').put(f, b.id));
      await save(b); toast('Added ' + b.name);
    } catch { toast(f.name + ' could not be imported. It may be damaged, locked, or not a PDF.'); }
  }
  refresh();
}
function card(b) {
  const c = el('div', '', 'card book'), img = el('img'), info = el('div'), row = el('div', '', 'row');
  img.src = b.cover; img.alt = '';
  const act = (label, fn) => { const x = el('button', label); x.onclick = fn; row.append(x); };
  act('Read', () => openBook(b.id));
  act(b.fav ? '★' : '☆', async () => { b.fav = !b.fav; await save(b); refresh(); });
  act('Rename', async () => { const n = prompt('New title', b.name); if (n?.trim()) { b.name = n.trim(); await save(b); refresh(); } });
  act('Delete', async () => {
    if (!confirm('Delete ' + b.name + '?')) return;
    if (book?.id === b.id) { stop(); doc.destroy(); doc = book = null; segs = []; $('text').textContent = $('line').textContent = ''; $('cv').width = 0; $('cover').src = ''; $('noteList').textContent = ''; $('rtitle').textContent = $('atitle').textContent = 'No book open'; }
    await req(store('books', 'readwrite').delete(b.id)); await req(store('files', 'readwrite').delete(b.id)); refresh();
  });
  info.append(el('b', b.name), el('small', `${(b.size / 1048576).toFixed(1)} MB, page ${b.page} of ${b.pages}`));
  const pr = el('progress'); pr.max = b.pages; pr.value = b.page; info.append(pr, row); c.append(img, info); return c;
}
async function refresh() {
  const books = await allBooks(), sort = $('sort').value, q = $('q').value.toLowerCase();
  const fill = (id, items, empty) => $(id).replaceChildren(...(items.length ? items : [el('p', empty)]));
  fill('recent', [...books].sort((a, b) => b.opened - a.opened).slice(0, 3).map(card), 'Import a PDF to start reading.');
  fill('list', books.filter(b => b.name.toLowerCase().includes(q) && (!favOnly || b.fav))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : b[sort] - a[sort]).map(card), 'No books found.');
  fill('blist', books.flatMap(b => b.marks.map(n => {
    const c = el('div', '', 'card'), go = el('button', `${b.name}, page ${n}`), rm = el('button', 'Remove');
    go.onclick = () => openBook(b.id, n); rm.onclick = async () => { b.marks = b.marks.filter(m => m !== n); await save(b); refresh(); };
    c.append(go, rm); return c;
  })), 'Tap 🔖 while reading to save a page.');
  $('blist').append(...books.flatMap(b => (b.notes || []).map(n => noteCard(b, n))));
}

// Reader
async function openBook(id, at) {
  try {
    stop(); const b = await req(store('books').get(id)), file = await req(store('files').get(id));
    const d = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
    doc?.destroy(); doc = d; book = b; b.opened = Date.now(); cur = at ? 0 : b.seg;
    $('rtitle').textContent = $('atitle').textContent = b.name; $('cover').src = b.cover; $('total').textContent = '/ ' + b.pages;
    show('reader'); await loadPage(at || b.page, cur);
  } catch { toast('This book could not be opened.'); }
}
async function loadPage(n, seg = 0) {
  if (!doc) return;
  const id = ++renderId; page = Math.min(Math.max(1, n | 0), doc.numPages);
  const p = await doc.getPage(page), content = await p.getTextContent();
  if (id !== renderId) return;
  const raw = (book.ocr?.[page] || content.items.map(i => i.str + (i.hasEOL ? ' ' : '')).join('')).replace(/\s+/g, ' ').trim();
  // Split at sentence ends (including the Bengali danda), then cap length for speech engines
  segs = (raw.match(/[^.!?।]+[.!?।]*/g) || []).flatMap(s => s.match(/.{1,180}(\s|$)|.{1,180}/g) || []).map(s => s.trim()).filter(Boolean);
  cur = Math.min(seg, Math.max(0, segs.length - 1));
  $('text').replaceChildren(...segs.map((s, i) => { const x = el('span', s + ' '); x.onclick = () => { cur = i; play(); }; return x; }));
  if (!segs.length) $('text').textContent = 'No selectable text on this page. It is probably a scan. Tap “Run OCR on this page”.';
  $('num').value = page; book.page = page; book.seg = cur; mark(); save(book); editing = null; $('note').value = ''; showNotes(); await draw();
}
async function draw() {
  if (!doc) return;
  task?.cancel(); const p = await doc.getPage(page), rot = (p.rotate + rotation) % 360;
  const fit = ($('page').clientWidth || innerWidth - 32) / p.getViewport({ scale: 1, rotation: rot }).width;
  const v = p.getViewport({ scale: fit * zoom, rotation: rot }), r = Math.min(devicePixelRatio, 2), c = $('cv');
  task?.cancel(); c.width = v.width * r; c.height = v.height * r; c.style.width = v.width + 'px';
  task = p.render({ canvasContext: c.getContext('2d'), viewport: v, transform: [r, 0, 0, r, 0, 0] });
  task.promise.catch(() => {});
}
function mark(scroll) {
  [...$('text').querySelectorAll('span')].forEach((s, i) => { s.className = i === cur ? 'now' : ''; if (i === cur && scroll && prefs.scroll) s.scrollIntoView({ block: 'nearest' }); });
  $('line').textContent = segs[cur] || 'No text to read on this page.';
  $('ainfo').textContent = book ? `Page ${page} of ${book.pages}. ${Math.max(0, segs.length - cur - 1)} sentences left on this page.` : '';
  $('bar').value = book ? (page - 1 + (segs.length ? cur / segs.length : 0)) / book.pages : 0;
}

// Speech
const synth = window.speechSynthesis;
function voices() {
  const all = synth?.getVoices() || [];
  for (const l of ['bn', 'en']) {
    const s = $('v' + l); s.replaceChildren(new Option('Device default', ''), ...all.filter(v => v.lang.toLowerCase().startsWith(l)).map(v => new Option(v.name + ' (' + v.lang + ')', v.voiceURI)));
    s.value = prefs['v' + l]; if (s.selectedIndex < 0) s.value = '';
  }
}
function say(text, done) {
  if (!synth) return toast('This browser cannot read aloud. Try Chrome.');
  const lang = prefs.lang === 'auto' ? (/[\u0980-\u09FF]/.test(text) ? 'bn' : 'en') : prefs.lang;
  const list = synth.getVoices(), match = list.filter(v => v.lang.toLowerCase().startsWith(lang));
  if (list.length && !match.length) { stop(); return toast(`No ${lang === 'bn' ? 'Bengali' : 'English'} voice on this device. Install one in your text-to-speech settings.`); }
  const u = new SpeechSynthesisUtterance(text), mine = ++token;
  u.voice = match.find(v => v.voiceURI === prefs['v' + lang]) || match[0] || null;
  u.lang = u.voice?.lang || (lang === 'bn' ? 'bn-BD' : 'en-US'); u.rate = +prefs.rate; u.volume = +prefs.vol;
  u.onend = () => { if (mine === token) done(); };
  u.onerror = e => { if (mine === token) { stop(); toast('Speech stopped: ' + e.error); } };
  synth.cancel(); synth.speak(u); window.utterance = u;
}
function setPlaying(v) { playing = v; $('play').textContent = v ? '⏸ Pause' : '▶ Play'; }
function play() {
  if (!segs.length) { setPlaying(false); return toast(doc ? 'No text to read on this page.' : 'Open a book first.'); }
  setPlaying(true); mark(true); book.seg = cur; save(book);
  say(segs[cur], async () => {
    if (cur < segs.length - 1) { cur++; play(); }
    else if (prefs.auto && page < doc.numPages) { const mine = token; await loadPage(page + 1); if (mine === token && playing) play(); }
    else setPlaying(false);
  });
}
// Pause cancels and replays the sentence, because native pause is unreliable on Android
function stop() { token++; synth?.cancel(); setPlaying(false); }
function step(d) { if (!segs.length) return; const was = playing; stop(); cur = Math.min(Math.max(0, cur + d), segs.length - 1); was ? play() : mark(true); }
async function turn(n) { const was = playing; stop(); await loadPage(n); if (was) play(); }

$('play').onclick = () => playing ? stop() : play();
$('stop').onclick = () => { stop(); cur = 0; mark(true); };
$('prevS').onclick = () => step(-1); $('nextS').onclick = () => step(1);
$('prevP').onclick = () => turn(page - 1); $('nextP').onclick = () => turn(page + 1); $('num').onchange = e => turn(+e.target.value);
// Swipe turns the page once the page box is already at its top or bottom edge
let touch;
$('page').addEventListener('touchstart', e => {
  const b = $('page');
  touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, top: b.scrollTop <= 2, end: b.scrollTop + b.clientHeight >= b.scrollHeight - 2 } : null;
}, { passive: true });
$('page').addEventListener('touchend', async e => {
  if (!touch || !doc) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  const d = dy < 0 && touch.end ? 1 : dy > 0 && touch.top ? -1 : 0;
  touch = null;
  if (!d || Math.abs(dy) < 60 || Math.abs(dy) < Math.abs(dx) * 1.5 || page + d < 1 || page + d > doc.numPages) return;
  await turn(page + d); $('page').scrollTop = 0; $('page').scrollIntoView({ block: 'nearest' });
}, { passive: true });
$('zin').onclick = () => { zoom = Math.min(3, zoom + .25); draw(); };
$('zout').onclick = () => { zoom = Math.max(.5, zoom - .25); draw(); };
$('rot').onclick = () => { rotation = (rotation + 90) % 360; draw(); };
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('reader').requestFullscreen?.();
$('mark').onclick = async () => { if (!book) return; if (!book.marks.includes(page)) book.marks.push(page); await save(book); toast('Bookmarked page ' + page); };
$('dl').onclick = async () => { if (!book) return; const a = el('a'); a.href = URL.createObjectURL(await req(store('files').get(book.id))); a.download = book.name + '.pdf'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
let selected = '';
document.onselectionchange = () => { const s = getSelection(); if ($('text').contains(s.anchorNode)) selected = s.toString().trim(); };
$('sel').onclick = () => {
  if (!selected) return toast('Select some text first.');
  stop(); const parts = selected.match(/.{1,180}(\s|$)|.{1,180}/gs);
  const next = i => i < parts.length && say(parts[i], () => next(i + 1)); next(0);
};
$('copy').onclick = () => navigator.clipboard.writeText(segs.join(' ')).then(() => toast('Copied'), () => toast('Could not copy.'));

// OCR: the library and language data are downloaded on first use
let ocrWorker, ocrBusy = false;
const loadScript = src => new Promise((ok, no) => { const s = el('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(); }; document.head.append(s); });
$('ocr').onclick = async () => {
  if (!doc) return toast('Open a book first.');
  if (ocrBusy) return toast('OCR is already running.');
  ocrBusy = true; stop();
  const id = book.id, n = page, d = doc, status = m => $('ostat').textContent = m;
  try {
    status('Preparing OCR. The first run needs internet and takes longer.');
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    ocrWorker ||= await Tesseract.createWorker(['ben', 'eng'], 1, { logger: m => { if (m.status === 'recognizing text') status(`Reading page: ${Math.round(m.progress * 100)}%`); } });
    const p = await d.getPage(n), base = p.getViewport({ scale: 1 });
    const v = p.getViewport({ scale: Math.min(3, 2000 / base.width), rotation: (p.rotate + rotation) % 360 });
    const c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    const { data } = await ocrWorker.recognize(c);
    const text = data.text.trim();
    if (!text) status('No text was found on page ' + n + '.');
    else {
      const b = await req(store('books').get(id));
      if (b) {
        b.ocr = { ...b.ocr, [n]: text }; await save(b);
        if (book?.id === id) { book.ocr = b.ocr; if (page === n) { stop(); await loadPage(n); } }
        status('OCR finished for page ' + n + '. Tap Play or a sentence to listen.');
      }
    }
  } catch { status(''); toast('OCR failed. Check your internet connection and try again.'); }
  ocrBusy = false;
};

// Notes: write, edit and delete
let editing = null;
function noteCard(b, n) {
  const c = el('div', '', 'card'), row = el('div', '', 'row');
  const act = (label, fn) => { const x = el('button', label); x.onclick = fn; row.append(x); };
  act('Edit', async () => { if (book?.id !== b.id || page !== n.page) await openBook(b.id, n.page); else show('reader'); editing = n.id; $('note').value = n.text; $('note').focus(); });
  act('Delete', async () => {
    if (!confirm('Delete this note?')) return;
    const t = book?.id === b.id ? book : b;
    t.notes = t.notes.filter(x => x.id !== n.id); await save(t);
    if (editing === n.id) { editing = null; $('note').value = ''; }
    showNotes(); refresh();
  });
  c.append(el('small', `${b.name}, page ${n.page}`), el('p', n.text), row); return c;
}
function showNotes() { $('noteList').replaceChildren(...(book?.notes || []).filter(n => n.page === page).map(n => noteCard(book, n))); }
$('saveNote').onclick = async () => {
  const text = $('note').value.trim();
  if (!book) return toast('Open a book first.');
  if (!text) return toast('Write something first.');
  const old = (book.notes || []).find(n => n.id === editing);
  if (old) old.text = text; else book.notes = [...(book.notes || []), { id: Date.now(), page, text }];
  await save(book); editing = null; $('note').value = ''; showNotes(); toast('Note saved');
};
const tick = () => $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
tick(); setInterval(tick, 1000);

$('file').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
ondragover = e => e.preventDefault();
ondrop = e => { e.preventDefault(); importFiles([...e.dataTransfer.files]); };
$('q').oninput = $('sort').onchange = refresh;
$('favOnly').onclick = () => { favOnly = !favOnly; $('favOnly').classList.toggle('p', favOnly); refresh(); };

// Settings
const dark = matchMedia('(prefers-color-scheme: dark)');
function apply() {
  document.documentElement.dataset.theme = prefs.theme === 'system' ? (dark.matches ? 'dark' : 'light') : prefs.theme;
  document.documentElement.style.setProperty('--paper', prefs.paper);
  const [r, g, b] = prefs.accent.match(/\w\w/g).map(x => parseInt(x, 16)), root = document.documentElement.style;
  root.setProperty('--brand', prefs.accent); root.setProperty('--on', r * .3 + g * .59 + b * .11 > 140 ? '#06292a' : '#ffffff');
  $('appName').textContent = document.title = prefs.title.trim() || 'Porhi';
  $('text').style.fontSize = prefs.size + 'px';
}
for (const k of ['theme','size','lang','rate','vol','vbn','ven','auto','scroll','paper','title','accent']) {
  const i = $(k), key = i.type === 'checkbox' ? 'checked' : 'value'; i[key] = prefs[k];
  i.onchange = () => { prefs[k] = i[key]; try { localStorage.setItem('porhi', JSON.stringify(prefs)); } catch {} apply(); if (playing) play(); };
}
dark.onchange = apply;
$('wipe').onclick = async () => { if (!confirm('Delete every book, bookmark and setting?')) return; stop(); await req(store('books', 'readwrite').clear()); await req(store('files', 'readwrite').clear()); try { localStorage.removeItem('porhi'); } catch {} location.reload(); };

(async () => {
  apply(); voices(); if (synth) synth.onvoiceschanged = voices;
  const h = new Date().getHours(); $('hello').textContent = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const open = indexedDB.open('porhi', 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('books', { keyPath: 'id' }); open.result.createObjectStore('files'); };
  try { db = await req(open); } catch { return toast('Storage is blocked. Turn off private browsing.'); }
  show('home');
  navigator.storage?.estimate().then(e => $('space').textContent = `Storage used: ${(e.usage / 1048576).toFixed(1)} MB`);
  navigator.serviceWorker?.register('service-worker.js?v=' + VERSION).catch(() => {});
})();
