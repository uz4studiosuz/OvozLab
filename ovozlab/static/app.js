/* OvozLab — UI */
'use strict';

const GITHUB_URL = 'https://github.com/uz4studiosuz/OvozLab';
const MAX_CHARS = 5000;
// Teglar katalogi serverdan (/tags) keladi.
let TAGCAT = { categories: [], native: [] };
const TAGMAP = new Map();  // normallashgan nom -> {kind, label, tag}
const normTag = (s) => s.trim().toLowerCase().replace(/[ʻʼ`’]/g, "'").replace(/\s+/g, ' ');

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = 'icon sm') => `<svg class="${cls}"><use href="#${id}"/></svg>`;
const isDesktop = () => !!(window.pywebview && window.pywebview.api);

const MOOD_LABEL = { neutral: 'Oddiy', happy: 'Quvnoq', excited: 'Hayajonli', playful: "O'ynoqi", sad: "G'amgin",
  angry: 'Jahldor', serious: 'Jiddiy', calm: 'Xotirjam', tired: 'Charchagan', weak: 'Holsiz', whisper: 'Shivirlab', story: 'Hikoyachi' };
const MOOD_SUFFIX = { neutral: '', happy: 'quvnoq', excited: 'hayajonli', playful: "o'ynoqi", sad: "g'amgin", angry: 'jahldor',
  serious: 'jiddiy', calm: 'xotirjam', tired: 'charchagan', weak: 'holsiz', whisper: 'shivir', story: 'hikoya' };
const MOOD_PICK = ['neutral', 'happy', 'excited', 'sad', 'angry', 'serious', 'calm', 'story'];
const SRV = { on: false, me: null, cfg: null };  // server rejimi (sayt): Telegram hisob, tokenlar
const state = {
  mood: 'neutral',
  voices: [], voiceId: '', format: 'wav', quality: 32, history: [], health: null,
  playingId: null,
};

/* ---------------- utils ---------------- */
function fmtBytes(b) {
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(b >= 10 || i < 2 ? 0 : 1)} ${u[i]}`;
}
function fmtTime(s) { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function ago(ts) {
  const d = Date.now() / 1000 - ts;
  if (d < 60) return 'hozirgina';
  if (d < 3600) return `${Math.floor(d / 60)} daqiqa oldin`;
  if (d < 86400) return `${Math.floor(d / 3600)} soat oldin`;
  return new Date(ts * 1000).toLocaleDateString('uz-UZ', { day: 'numeric', month: 'short' });
}
function hue(str) { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function avatarStyle(name) {
  if (!name) return '';
  const h = hue(name);
  return `background: linear-gradient(135deg, hsl(${h} 70% 62%), hsl(${(h + 50) % 360} 72% 48%))`;
}
function toast(msg, err = false) {
  const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
  $('#toasts').append(t); setTimeout(() => t.remove(), err ? 6000 : 3200);
}
// Tarmoq bir lahza uzilsa (tunnel qayta ulanayotganda) — o'qish so'rovlarini qayta urinamiz.
// POST qayta yuborilmaydi: ish bajarilib bo'lgan bo'lsa token ikki marta yechilmasin.
const sleep = (ms) => new Promise(res => setTimeout(res, ms));
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
async function netFetch(path, opts = {}) {
  // Idempotency-Key bor POST ham xavfsiz: server bir xil kalitni qayta bajarmaydi
  const safe = !opts.method || /^(GET|HEAD)$/i.test(opts.method) || !!(opts.headers && opts.headers['Idempotency-Key']);
  const tries = safe ? 4 : 1;
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(path, opts);
      if (safe && i < tries && [502, 503, 504, 520, 521, 522, 523, 524, 530].includes(r.status)) { await sleep(600 * i); continue; }
      return r;
    } catch (e) {
      if (i >= tries) throw new Error(safe ? "Serverga ulanib bo'lmadi. Internetni tekshirib, sahifani yangilang."
                                          : "Aloqa uzilib qoldi. Birozdan so'ng qayta urinib ko'ring.");
      await sleep(600 * i);
    }
  }
}
async function api(path, opts = {}) {
  const r = await netFetch(path, opts);
  if (r.status === 401 && SRV.on && !path.startsWith('/auth/')) { showLogin(); }
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : (j.detail?.[0]?.msg || msg); } catch {}
    throw new Error(msg);
  }
  return r;
}
const json = (path, opts) => api(path, opts).then(r => r.json());
const post = (path, body) => json(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
function openLink(url) { if (isDesktop()) window.pywebview.api.open_url(url); else window.open(url, '_blank'); }
function closeMenus(except) { $$('.menu').forEach(m => { if (m !== except) m.hidden = true; }); }
document.addEventListener('click', (e) => { if (!e.target.closest('.dropdown')) closeMenus(); });

/* ---------------- navigation ---------------- */
const TITLES = { tts: 'Matndan nutq', stt: 'Nutqdan matn', voices: 'Ovozlar', settings: 'Sozlamalar', account: 'Hisob va API', admin: 'Admin panel' };
function go(view) {
  $$('.nav-item[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === view));
  $('#viewTitle').textContent = TITLES[view];
  if (view === 'voices') renderVoiceGrid();
  if (view === 'settings') renderSettings();
  if (view === 'stt') checkSttModel();
  if (view === 'account') renderAccount();
  if (view === 'admin') renderAdmin();
  navOpen(false);
}
function navOpen(on) { $('#app').classList.toggle('nav-open', on); }
$('#menuBtn').onclick = () => navOpen(!$('#app').classList.contains('nav-open'));
$('#scrim').onclick = () => navOpen(false);
$$('.nav-item[data-view]').forEach(b => b.onclick = () => go(b.dataset.view));
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-action="clone"]'); if (a) openClone({});
  const l = e.target.closest('[data-link]');
  if (l) openLink(l.dataset.link === 'github' ? GITHUB_URL : location.origin + '/docs');
});

/* ---------------- status ---------------- */
async function pollHealth() {
  let next = 4000;
  try {
    const h = state.health = await json('/health');
    const dot = $('#statusDot'), t1 = $('#statusT1'), t2 = $('#statusT2');
    dot.className = 'dot ' + (h.status === 'ready' ? 'ready' : h.status === 'error' ? 'error' : h.status === 'loading' ? 'loading' : '');
    const L = h.loading;
    if (!h.setup_complete) { t1.textContent = 'Sozlanmagan'; t2.textContent = 'O\'rnatish ustasi'; }
    else if (h.status === 'ready') { t1.textContent = 'Tayyor'; t2.textContent = h.device_name || h.device; }
    else if (h.status === 'loading') { t1.textContent = `Yuklanmoqda · ${L ? Math.round(L.percent) : 0}%`; t2.textContent = L?.stage || 'Bir daqiqa…'; next = 700; }
    else if (h.status === 'error') { t1.textContent = 'Xato'; t2.textContent = h.error || ''; }
    else { t1.textContent = 'Kutilmoqda'; t2.textContent = '\u00a0'; next = 1000; }
    $('#statusCard').title = h.error || '';
    renderReady(h);
  } catch { $('#statusT1').textContent = 'Aloqa yo\'q'; next = 2000; }
  setTimeout(pollHealth, next);
}
const isReady = () => state.health?.status === 'ready';
function renderReady(h) {
  const ban = $('#loadBanner'), ready = h.status === 'ready';
  ban.hidden = ready || !h.setup_complete;
  ban.classList.toggle('err', h.status === 'error');
  if (h.status === 'loading' || h.status === 'not_loaded') {
    const L = h.loading || { percent: 0, stage: 'Model yuklanmoqda', eta_s: null };
    $('#lbStage').textContent = (L.stage || 'Model yuklanmoqda') + '…';
    $('#lbEta').textContent = L.eta_s ? `~${Math.max(1, Math.round(L.eta_s))} soniya qoldi` : '';
    $('#lbBar').style.width = (L.percent || 2) + '%';
  } else if (h.status === 'error') {
    $('#lbStage').textContent = 'Model yuklanmadi'; $('#lbEta').textContent = 'Sozlamalar → Qayta sozlash';
    $('#lbBar').style.width = '0';
  }
  // model tayyor bo'lmaguncha asosiy tugmalar "kutish" holatida
  for (const id of ['genBtn', 'cSave', 'cAsr']) {
    const el = document.getElementById(id); if (!el) continue;
    el.classList.toggle('waiting', !ready); el.title = ready ? '' : 'Model yuklanmoqda — biroz kuting';
  }
  const gl = $('#genLabel'); if (gl && !$('#genBtn').disabled) gl.textContent = ready ? 'Ovoz yaratish' : 'Model yuklanmoqda…';
}

/* ---------------- editor ---------------- */
const ta = $('#text'), backdrop = $('#hlBackdrop');
function syncEditor() {
  const v = ta.value;
  backdrop.innerHTML = esc(v).replace(/\[([^\[\]\n]{1,40})\]/g, (m, name) => {
    const t = tagInfo(name.replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
    return `<mark class="${t ? 't-' + t.kind : 't-bad'}">${m}</mark>`;
  }) + '\n';
  ta.style.height = 'auto'; ta.style.height = Math.max(360, ta.scrollHeight) + 'px';
  const n = v.length;
  $('#count').textContent = `${n.toLocaleString('uz-UZ').replace(/,/g, ' ')} / 5 000 belgi`;
  $('#count').style.color = n > MAX_CHARS ? 'var(--danger)' : '';
  try { localStorage.setItem('ovozlab.text', v); } catch {}
}
ta.addEventListener('input', syncEditor);
try { const saved = localStorage.getItem('ovozlab.text'); if (saved) ta.value = saved; } catch {}

function tagInfo(name) {
  const n = normTag(name);
  if (TAGMAP.has(n)) return TAGMAP.get(n);
  for (const part of n.split(',')) if (TAGMAP.has(part.trim())) return TAGMAP.get(part.trim());
  return null;
}
async function loadTags() {
  try { TAGCAT = await json('/tags'); } catch { return; }
  TAGMAP.clear();
  for (const c of TAGCAT.categories) for (const t of c.tags) {
    const info = { kind: t.kind, label: t.label, tag: t.tag, mood: t.mood };
    for (const n of [t.tag.slice(1, -1), ...(t.aliases || [])]) TAGMAP.set(normTag(n), info);
  }
  for (const n of TAGCAT.native || []) if (!TAGMAP.has(n)) TAGMAP.set(n, { kind: 'sound', label: n, tag: `[${n}]` });
  renderTagMenu(); syncEditor();
}
const TAG_HINT = {
  emotion: "keyingi emotsiya tegigacha shu kayfiyatda",
  delivery: 'tezlik va balandlik',
  sound: "model o'zi chiqaradigan tovush",
  pause: "shu joyda jimlik",
};
let tagFromBracket = false;  // menyu matnda "[" yozilgani uchun ochilganmi
function renderTagMenu(q = '') {
  const m = $('#tagMenu'); q = normTag(q);
  if (!$('#tpSearch', m)) {
    m.innerHTML = `<div class="tp-head"><input class="input tp-search" id="tpSearch" placeholder="Teg qidirish…" autocomplete="off"></div>
      <div class="tp-body" id="tpBody"></div>
      <div class="tp-foot">${icon('i-mic', 'icon xs')}<span>Haqiqiy emotsiya — ovozni shu kayfiyatda yozib qo'yilsa.</span><button class="link" data-mood-clone>Yozish</button></div>`;
    $('#tpSearch', m).oninput = (e) => renderTagMenu(e.target.value);
    $('#tpSearch', m).onkeydown = (e) => {
      if (e.key === 'Escape') { closeTagMenu(); ta.focus(); }
      if (e.key === 'Enter') { e.preventDefault(); $('#tpBody [data-tag]', m)?.click(); }
    };
  }
  const cats = TAGCAT.categories.map(c => {
    const list = c.tags.filter(t => !q || normTag(t.label).includes(q) || t.tag.includes(q) || (t.aliases || []).some(a => a.includes(q)));
    return list.length ? `<div class="tp-cat"><div class="tp-title">${esc(c.label)}<span>${esc(TAG_HINT[c.id] || '')}</span></div>
      <div class="tp-chips">${list.map(t => `<button class="chip t-${t.kind}" data-tag="${esc(t.tag)}" title="${esc(t.label)}">${esc(t.tag)}</button>`).join('')}</div></div>` : '';
  }).join('');
  $('#tpBody', m).innerHTML = cats || `<div class="hint" style="padding:14px 4px">Hech narsa topilmadi</div>`;
}
function openTagMenu(fromBracket = false) {
  const m = $('#tagMenu'); closeMenus(m); tagFromBracket = fromBracket;
  m.hidden = false; renderTagMenu(); $('#tpSearch').value = ''; renderTagMenu();
  if (!fromBracket && matchMedia('(pointer:fine)').matches) $('#tpSearch').focus();
}
function closeTagMenu() { $('#tagMenu').hidden = true; tagFromBracket = false; }
function insertTag(tag) {
  let s = ta.selectionStart ?? ta.value.length;
  const en = ta.selectionEnd ?? s;
  if (tagFromBracket && ta.value[s - 1] === '[') s -= 1;  // yozilgan "[" o'rniga
  const before = ta.value.slice(0, s), after = ta.value.slice(en);
  const ins = (before && !/\s$/.test(before) ? ' ' : '') + tag + (after.startsWith(' ') ? '' : ' ');
  ta.value = before + ins + after;
  ta.focus(); ta.selectionStart = ta.selectionEnd = s + ins.length; syncEditor(); closeTagMenu();
}
$('#tagBtn').onclick = (e) => { e.stopPropagation(); $('#tagMenu').hidden ? openTagMenu() : closeTagMenu(); };
$('#tagMenu').onclick = (e) => {
  e.stopPropagation();
  if (e.target.closest('[data-mood-clone]')) {
    closeMenus(); const v = voiceById(state.voiceId);
    return openClone({ mode: 'record', mood: state.mood !== 'neutral' ? state.mood : 'happy', name: v ? voiceBase(v.name) : '' });
  }
  const b = e.target.closest('[data-tag]'); if (b) insertTag(b.dataset.tag);
};
ta.addEventListener('input', (e) => {
  if (e.data === '[') return openTagMenu(true);
  if (!tagFromBracket || $('#tagMenu').hidden) return;
  // "[" dan keyin yozilayotgan so'z bilan filtrlash
  const upto = ta.value.slice(0, ta.selectionStart), i = upto.lastIndexOf('[');
  const q = i >= 0 ? upto.slice(i + 1) : '';
  if (i < 0 || /[\]\n]/.test(q) || q.length > 24) closeTagMenu(); else renderTagMenu(q);
});
ta.addEventListener('keydown', (e) => {
  if (!tagFromBracket || $('#tagMenu').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeTagMenu(); }
  if (e.key === 'Enter' || e.key === 'Tab') {
    const first = $('#tpBody [data-tag]'); if (!first) return;
    e.preventDefault();
    const upto = ta.value.slice(0, ta.selectionStart), i = upto.lastIndexOf('[');
    if (i >= 0) ta.setRangeText('', i + 1, ta.selectionStart, 'end');  // yozilgan qidiruvni olib tashlaymiz
    insertTag(first.dataset.tag);
  }
});
$('#moodPick').innerHTML = MOOD_PICK.map(k => `<button class="mood${k === 'neutral' ? ' on' : ''}" data-mood="${k}">${MOOD_LABEL[k]}</button>`).join('');

/* ---------------- side panel controls ---------------- */
function seg(id, cb) {
  const el = $('#' + id);
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', el).forEach(x => x.classList.toggle('on', x === b)); cb && cb(b.dataset.v);
  };
  return () => $('button.on', el)?.dataset.v ?? '';
}
const QUALITY_HINT = { 16: 'Tezroq, sifat biroz past', 32: 'Muvozanatli', 48: 'Eng yaxshi sifat, sekinroq' };
seg('quality', v => { state.quality = +v; $('#qualityHint').textContent = QUALITY_HINT[v]; });
seg('format', v => state.format = v);
const getGender = seg('stGender');
const speed = $('#speed');
const syncSpeed = () => { const p = (speed.value - speed.min) / (speed.max - speed.min) * 100; speed.style.setProperty('--p', p + '%'); $('#speedVal').textContent = (+speed.value).toFixed(2) + '×'; };
speed.oninput = syncSpeed; syncSpeed();
$('#seedOn').onchange = () => $('#seed').hidden = !$('#seedOn').checked;

$$('.tabs button').forEach(b => b.onclick = () => {
  $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  $$('[data-pane]').forEach(p => p.hidden = p.dataset.pane !== b.dataset.tab);
  if (b.dataset.tab === 'history') loadHistory();
});

/* ---------------- voices ---------------- */
async function loadVoices() {
  state.voices = await json('/voices');
  if (state.voiceId && !state.voices.some(v => v.id === state.voiceId)) state.voiceId = '';
  renderVoicePick(); renderVoiceMenu();
  if ($('.view.active')?.dataset.view === 'voices') renderVoiceGrid();
}
function voiceById(id) { return state.voices.find(v => v.id === id); }
// Emotsiya to'plami tartibi (ovozlar sahifasidagi chiplar)
const EMO_ORDER = ['neutral', 'happy', 'excited', 'sad', 'angry', 'calm', 'whisper', 'tired', 'serious', 'story'];
/** Bir odamning kayfiyat profillari bitta guruh: {key, name, base, items, mine, public} */
function voiceGroups() {
  const map = new Map();
  for (const v of state.voices) {
    const key = `${v.owner ?? ''}|${v.group || v.id}`;
    if (!map.has(key)) map.set(key, { key, name: voiceBase(v.name), items: [], mine: v.mine !== false, public: !!v.public });
    const g = map.get(key); g.items.push(v); g.public = g.public || !!v.public;
  }
  for (const g of map.values()) {
    g.base = g.items.find(v => (v.mood || 'neutral') === 'neutral') || g.items[0];
    g.moods = new Set(g.items.map(v => v.mood || 'neutral'));
  }
  return [...map.values()].sort((a, b) => (b.public && !b.mine) - (a.public && !a.mine) || a.name.localeCompare(b.name));
}
const groupOf = (id) => voiceGroups().find(g => g.items.some(v => v.id === id));
function voiceBase(name) { return String(name || '').replace(/\s+[—–-]\s+[^—–-]+$/, ''); }
function moodSibling(voiceId, mood) {
  const v = voiceById(voiceId); if (!v) return null;
  if ((v.mood || 'neutral') === mood) return v;
  return state.voices.find(o => o.id !== v.id && o.group === v.group && (o.mood || 'neutral') === mood) || null;
}
function renderMoodNote() {
  $$('#moodPick .mood').forEach(b => b.classList.toggle('on', b.dataset.mood === state.mood));
  const note = $('#moodNote'), v = voiceById(state.voiceId), m = state.mood;
  if (m === 'neutral') { note.innerHTML = v && v.mood && v.mood !== 'neutral' ? `Yozuvdagi kayfiyat: <b>${esc(MOOD_LABEL[v.mood])}</b>` : ''; return; }
  const sib = v && moodSibling(v.id, m);
  if (sib) { note.innerHTML = `✓ Haqiqiy kayfiyat: <b>${esc(sib.name)}</b> yozuvidan olinadi`; return; }
  note.innerHTML = v
    ? `Taxminiy: tezlik va ohang o'zgartiriladi. Haqiqiy kayfiyat uchun <button data-rec-mood>${esc(voiceBase(v.name))} — ${MOOD_SUFFIX[m]}</button> yozuvini qo'shing.`
    : `Taxminiy: tezlik va ohang o'zgartiriladi. Eng yaxshi natija — kayfiyatli <button data-rec-mood>ovoz yozuvi</button>.`;
}
$('#moodPick').onclick = (e) => { const b = e.target.closest('[data-mood]'); if (!b) return; state.mood = b.dataset.mood; renderMoodNote(); };
$('#moodNote').onclick = (e) => {
  if (!e.target.closest('[data-rec-mood]')) return;
  const v = voiceById(state.voiceId);
  openClone({ mode: 'record', mood: state.mood, name: v ? voiceBase(v.name) : '' });
};
function renderVoicePick() {
  setTimeout(renderMoodNote);
  const v = voiceById(state.voiceId), name = v ? v.name : 'Avtomatik ovoz';
  for (const [a, n] of [['#chipAvatar', '#chipName'], ['#selAvatar', '#selName']]) {
    $(n).textContent = name;
    $(a).setAttribute('style', avatarStyle(v?.name));
    $(a).innerHTML = v ? '' : icon('i-sparkle', 'icon xs');
  }
  const auto = !v;
  $('#styleBox').classList.toggle('disabled', !auto);
  $('#styleBadge').textContent = auto ? 'Faol' : 'Klon ovozda o\'chiq';
  $('#styleBadge').className = 'badge' + (auto ? ' accent' : '');
}
function renderVoiceMenu() {
  const cur = groupOf(state.voiceId);
  const item = (id, name, sub, on) => `<button class="menu-item ${on ? 'on' : ''}" data-voice="${esc(id)}">
    <span class="avatar" style="${avatarStyle(id ? name : '')}">${id ? '' : icon('i-sparkle', 'icon xs')}</span>
    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}</span><span class="sub">${esc(sub)}</span></button>`;
  const gItem = (g) => item(g.base.id, g.name, g.moods.size > 1 ? `${g.moods.size} emotsiya` : `${g.base.duration_s}s`, cur && cur.key === g.key);
  const groups = voiceGroups(), studio = groups.filter(g => g.public && !g.mine), mine = groups.filter(g => g.mine);
  $('#voiceMenu').innerHTML = item('', 'Avtomatik ovoz', 'model tanlaydi', !state.voiceId) +
    (studio.length ? '<div class="menu-sep"></div><div class="menu-title">Studiya ovozlari</div>' + studio.map(gItem).join('') : '') +
    (mine.length ? '<div class="menu-sep"></div><div class="menu-title">Mening ovozlarim</div>' + mine.map(gItem).join('') : '') +
    `<div class="menu-sep"></div><button class="menu-item" data-action="clone">${icon('i-plus')}Yangi ovoz klonlash</button>`;
}
function toggleVoiceMenu(e) { e.stopPropagation(); const m = $('#voiceMenu'); closeMenus(m); m.hidden = !m.hidden; }
$('#voiceSelect').onclick = toggleVoiceMenu;
$('#voiceChip').onclick = (e) => { toggleVoiceMenu(e); $('#voiceMenu').scrollIntoView({ block: 'nearest' }); };
$('#voiceMenu').onclick = (e) => {
  const b = e.target.closest('[data-voice]'); if (!b) return;
  state.voiceId = b.dataset.voice; renderVoicePick(); renderVoiceMenu(); closeMenus();
};
function useVoice(id) { state.voiceId = id; renderVoicePick(); renderVoiceMenu(); go('tts'); }

function renderVoiceGrid() {
  const g = $('#voiceGrid'), groups = voiceGroups();
  if (!groups.length) {
    g.style.display = 'block';
    g.innerHTML = `<div class="card"><div class="empty"><div class="art">${icon('i-mic', 'icon')}</div><h3>Hali ovoz yo'q</h3>
      <p style="margin:0 0 16px">3–10 soniyalik yozuvdan istalgan ovozni klonlang.</p>
      <button class="btn primary" data-action="clone">${icon('i-plus')}Birinchi ovozni qo'shish</button></div></div>`;
    return;
  }
  g.style.display = '';
  const admin = !SRV.on || SRV.me?.role === 'admin';
  const card = (gr) => {
    const chips = EMO_ORDER.filter(m => gr.mine || gr.moods.has(m)).map(m => {
      const v = gr.items.find(x => (x.mood || 'neutral') === m);
      return v
        ? `<span class="emo on" data-play="${esc(v.id)}" title="Tinglash">${icon('i-play', 'icon xs')}${esc(MOOD_LABEL[m])}${gr.mine && gr.items.length > 1 ? `<button class="x" data-del-one="${esc(v.id)}" title="Bu emotsiyani o'chirish">${icon('i-x', 'icon xs')}</button>` : ''}</span>`
        : `<button class="emo add" data-rec="${esc(m)}" data-name="${esc(gr.name)}" title="Shu kayfiyatda yozib olish">${icon('i-plus', 'icon xs')}${esc(MOOD_LABEL[m])}</button>`;
    }).join('');
    const n = gr.moods.size;
    return `<div class="voice-card${gr.public ? ' studio' : ''}" data-gkey="${esc(gr.key)}">
      <div class="head"><span class="avatar lg" style="${avatarStyle(gr.name)}"></span>
        <div style="min-width:0"><div class="name">${esc(gr.name)}</div>
        <div class="sub">${n} ta emotsiya${gr.mine ? ` · ${ago(Math.max(...gr.items.map(v => v.created_at)))}` : ''}</div></div>
        ${gr.public ? `<span class="badge studio-b" style="margin-left:auto">${icon('i-sparkle', 'icon xs')}Studiya</span>` : ''}</div>
      <div class="emos">${chips}</div>
      ${gr.mine && n < 4 ? `<div class="hint" style="margin-top:-4px">Har emotsiyani 10–15 soniya yozing — teglar (<b>[jahldor]</b>, <b>[quvnoq]</b>…) shu yozuvdan haqiqiy chiqadi.</div>` : ''}
      <div class="foot">
        <button class="btn sm" data-use="${esc(gr.base.id)}">Ishlatish</button>
        ${gr.mine ? `<button class="icon-btn" data-rename-g="${esc(gr.key)}" title="Nomini o'zgartirish">${icon('i-pencil')}</button>
        ${admin && SRV.on ? `<label class="pub" title="Barcha foydalanuvchilarga studiya ovozi sifatida ko'rinadi"><span class="switch"><input type="checkbox" data-pub="${esc(gr.base.id)}" ${gr.public ? 'checked' : ''}><span></span></span>Hammaga ochiq</label>` : ''}
        <button class="icon-btn danger" data-del-g="${esc(gr.key)}" title="Butun ovozni o'chirish" style="margin-left:auto">${icon('i-trash')}</button>` : ''}
      </div></div>`;
  };
  const studio = groups.filter(x => x.public && !x.mine), mine = groups.filter(x => x.mine);
  g.innerHTML = (studio.length ? `<div class="grid-title">Studiya ovozlari<span>barcha emotsiyalari tayyor — teg bilan ishlating</span></div>` + studio.map(card).join('') : '')
    + (mine.length ? `<div class="grid-title">Mening ovozlarim</div>` + mine.map(card).join('') : '');
}
$('#voiceGrid').onclick = async (e) => {
  const t = (sel) => e.target.closest(sel);
  const gByKey = (k) => voiceGroups().find(x => x.key === k);
  if (t('[data-del-one]')) {
    e.stopPropagation();
    const v = voiceById(t('[data-del-one]').dataset.delOne);
    if (!confirm(`"${v?.name}" yozuvini o'chirasizmi?`)) return;
    await api(`/voices/${v.id}`, { method: 'DELETE' }); toast('O\'chirildi'); return loadVoices();
  }
  if (t('[data-use]')) return useVoice(t('[data-use]').dataset.use);
  if (t('[data-play]')) { const v = voiceById(t('[data-play]').dataset.play); return playUrl(`/voices/${v.id}/reference`, v.name, 'Namuna', null, v.ref_text); }
  if (t('[data-rec]')) { const b = t('[data-rec]'); return openClone({ mode: 'record', mood: b.dataset.rec, name: b.dataset.name }); }
  if (t('[data-rename-g]')) {
    const gr = gByKey(t('[data-rename-g]').dataset.renameG);
    const nn = prompt('Yangi nom:', gr.name); if (!nn || !nn.trim() || nn.trim() === gr.name) return;
    for (const v of gr.items) {
      const m = v.mood || 'neutral';
      await api(`/voices/${v.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nn.trim() + (m !== 'neutral' && MOOD_SUFFIX[m] ? ` — ${MOOD_SUFFIX[m]}` : '') }) });
    }
    toast('Nom o\'zgartirildi'); return loadVoices();
  }
  if (t('[data-del-g]')) {
    const gr = gByKey(t('[data-del-g]').dataset.delG);
    if (!confirm(`"${gr.name}" ovozini barcha ${gr.items.length} ta yozuvi bilan o'chirasizmi? Buni qaytarib bo'lmaydi.`)) return;
    for (const v of gr.items) await api(`/voices/${v.id}`, { method: 'DELETE' });
    toast('Ovoz o\'chirildi'); return loadVoices();
  }
};
$('#voiceGrid').onchange = async (e) => {
  const cb = e.target.closest('[data-pub]'); if (!cb) return;
  try {
    await api(`/voices/${cb.dataset.pub}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ public: cb.checked }) });
    toast(cb.checked ? 'Endi barcha foydalanuvchilar bu ovozni ishlata oladi' : 'Ovoz faqat sizga ko\'rinadi');
  } catch (err) { cb.checked = !cb.checked; toast(err.message, true); }
  loadVoices();
};

/* ---------------- player ---------------- */
const audio = new Audio();
let peaks = [];
async function computePeaks(url, n = 140) {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 24000);
    const data = (await ctx.decodeAudioData(buf)).getChannelData(0);
    const step = Math.floor(data.length / n) || 1, out = [];
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step && j < data.length; j++) m = Math.max(m, Math.abs(data[j])); out.push(m); }
    const mx = Math.max(...out, 0.01); return out.map(v => v / mx);
  } catch { return Array.from({ length: n }, () => .3 + Math.random() * .5); }
}
function drawWave() {
  const p = audio.duration ? audio.currentTime / audio.duration : 0;
  const w = $('#wave');
  if (w.children.length !== peaks.length) w.innerHTML = peaks.map(v => `<i style="height:${Math.max(8, v * 100)}%"></i>`).join('');
  [...w.children].forEach((el, i) => el.classList.toggle('on', i / peaks.length < p));
  $('#plTime').textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
}
async function playUrl(url, t1, t2, historyId = null, text = '') {
  state.playText = text;
  $('#player').hidden = false;
  $('#plT1').textContent = t1 || 'Audio'; $('#plT2').textContent = t2 || '';
  $('#plDownload').hidden = !historyId; $('#plDownload').dataset.id = historyId || '';
  state.playingId = historyId; markPlaying();
  peaks = await computePeaks(url); $('#wave').innerHTML = '';
  audio.src = url; audio.play(); drawWave();
}
audio.ontimeupdate = drawWave;
audio.onplay = audio.onpause = audio.onended = () => { $('#playBtn use').setAttribute('href', audio.paused ? '#i-play' : '#i-pause'); drawWave(); };
$('#playBtn').onclick = () => { if (stage.ctx) stage.ctx.resume(); audio.paused ? audio.play() : audio.pause(); };
$('#wave').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); if (audio.duration) audio.currentTime = (e.clientX - r.left) / r.width * audio.duration; };
$('#plDownload').onclick = () => saveHistory($('#plDownload').dataset.id);
async function saveHistory(id) {
  if (!id) return;
  if (isDesktop()) {
    try { const p = await window.pywebview.api.save_history(id, state.format); if (p) toast('Saqlandi: ' + p); }
    catch (e) { toast(String(e), true); }
  } else {
    const a = document.createElement('a'); a.href = `/history/${id}/audio?format=${state.format}`; a.download = `ovozlab-${id}.${state.format}`; a.click();
  }
}

/* ---------------- generate ---------------- */
async function generate() {
  const text = ta.value.trim();
  if (!text) { toast('Avval matn yozing', true); return; }
  if (text.length > MAX_CHARS) { toast('Matn 5 000 belgidan oshmasligi kerak', true); return; }
  if (!isReady()) { toast(state.health?.status === 'error' ? 'Model yuklanmadi — Sozlamalarni tekshiring' : 'Model hali yuklanmoqda — tayyor bo\'lishi bilan tugma faollashadi', true); return; }
  const btn = $('#genBtn'); btn.disabled = true; $('#genLabel').innerHTML = '<span class="spinner" style="border-top-color:var(--primary-text);border-color:color-mix(in srgb,var(--primary-text) 30%,transparent);border-top-color:var(--primary-text)"></span> Yaratilmoqda…';
  const body = { text, voice_id: state.voiceId || null, language: 'uz', format: 'wav', num_step: state.quality, mood: state.mood };
  if (+speed.value !== 1) body.speed = +speed.value;
  if ($('#seedOn').checked) body.seed = parseInt($('#seed').value, 10) || 0;
  if (!state.voiceId) {
    const st = [getGender(), $('#stAge').value, $('#stPitch').value, $('#stWhisper').checked ? 'whisper' : ''].filter(Boolean);
    if (st.length) body.instruct = st.join(', ');
  }
  const t0 = performance.now();
  try {
    const r = await api('/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newKey() }, body: JSON.stringify(body) });
    const id = r.headers.get('X-History-Id');
    const url = URL.createObjectURL(await r.blob());
    const dur = r.headers.get('X-Audio-Duration');
    const v = voiceById(state.voiceId);
    const used = voiceById(r.headers.get('X-Voice-Used')) || v;
    const ms = r.headers.get('X-Mood-Source'), ml = MOOD_LABEL[state.mood];
    tokensLeft(r);
    const segs = +(r.headers.get('X-Segments') || 0);
    const moodTxt = segs ? ` · ${segs} bo'lak${ms === 'profile' ? ', emotsiya yozuvdan' : ms === 'mixed' ? ', emotsiya qisman yozuvdan' : ms === 'approx' ? ', emotsiya taxminiy' : ''}`
      : ms === 'profile' ? ` · ${ml} (yozuvdan)` : ms === 'approx' ? ` · ${ml} (taxminiy)` : '';
    await playUrl(url, used ? used.name : 'Avtomatik ovoz', `${(+dur).toFixed(1)}s · ${((performance.now() - t0) / 1000).toFixed(1)}s da yaratildi${moodTxt}`, id, text);
    if (!$('[data-pane="history"]').hidden) loadHistory();
  } catch (e) { toast(e.message, true); }
  btn.disabled = false; $('#genLabel').textContent = 'Ovoz yaratish';
}
$('#genBtn').onclick = generate;
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'Enter' && $('.view.active')?.dataset.view === 'tts') { e.preventDefault(); generate(); } });

/* ---------------- history ---------------- */
async function loadHistory() {
  state.history = await json('/history');
  const list = $('#historyList');
  $('#histCount').textContent = state.history.length ? `${state.history.length} ta yozuv` : '';
  $('#histClear').hidden = !state.history.length;
  if (!state.history.length) {
    list.innerHTML = `<div class="empty"><div class="art">${icon('i-wave', 'icon')}</div><h3>Tarix bo'sh</h3>Yaratilgan audiolar shu yerda saqlanadi.</div>`;
    return;
  }
  list.innerHTML = state.history.map(h => `<div class="history-item" data-id="${h.id}">
    <span class="avatar" style="${avatarStyle(h.voice_id ? h.voice_name : '')};margin-top:2px">${h.voice_id ? '' : icon('i-sparkle', 'icon xs')}</span>
    <div class="body"><div class="txt">${esc(h.text)}</div><div class="sub">${esc(h.voice_name)} · ${h.duration_s}s · ${ago(h.created_at)}</div></div>
    <div class="acts"><button class="icon-btn" data-save="${h.id}" title="Saqlash">${icon('i-download')}</button>
    <button class="icon-btn danger" data-hdel="${h.id}" title="O'chirish">${icon('i-trash')}</button></div></div>`).join('');
  markPlaying();
}
function markPlaying() { $$('.history-item').forEach(el => el.classList.toggle('playing', el.dataset.id === state.playingId)); }
$('#historyList').onclick = async (e) => {
  const s = e.target.closest('[data-save]'), d = e.target.closest('[data-hdel]'), it = e.target.closest('.history-item');
  if (s) { e.stopPropagation(); return saveHistory(s.dataset.save); }
  if (d) { e.stopPropagation(); await api(`/history/${d.dataset.hdel}`, { method: 'DELETE' }); return loadHistory(); }
  if (it) {
    const h = state.history.find(x => x.id === it.dataset.id);
    playUrl(`/history/${h.id}/audio`, h.voice_name, `${h.duration_s}s · ${ago(h.created_at)}`, h.id, h.text);
  }
};
$('#histClear').onclick = async () => {
  if (!confirm('Butun tarixni o\'chirasizmi? Audio fayllar ham o\'chadi.')) return;
  await api('/history', { method: 'DELETE' }); loadHistory();
};

/* ---------------- clone modal ---------------- */
// Yozib olishda o'qish uchun matnlar — kayfiyat bo'yicha. Har biri ~10–14 soniyada o'qiladi.
const MOODS = {
  neutral: { label: 'Oddiy', suffix: '', how: 'Tabiiy, xotirjam ohangda o\'qing', scripts: [
    "Assalomu alaykum. Bugun ob-havo ancha iliq, shuning uchun ishdan keyin bog'da biroz sayr qilmoqchiman. Siz ham men bilan borasizmi?",
    "Toshkentdan Samarqandgacha poyezdda ikki soatcha yo'l bor. Yo'lda choy ichib, kitob o'qib, derazadan go'zal manzaralarni tomosha qilish mumkin.",
    "Har kuni ertalab yarim soat kitob o'qish odati fikrlashni kengaytiradi, so'z boyligini oshiradi va kunni yaxshi kayfiyat bilan boshlashga yordam beradi.",
  ] },
  happy: { label: 'Quvnoq', suffix: 'quvnoq', how: 'Tabassum bilan, quvnoq ohangda o\'qing', scripts: [
    "Voy, qanday ajoyib yangilik! Nihoyat imtihondan a'lo baho oldim! Bugun kechqurun hammamiz birga bayram qilamiz, albatta kelinglar!",
    "Bugun shunday yaxshi kayfiyatdaman! Quyosh charaqlab turibdi, do'stlarim bilan uchrashamiz, yana sevimli oshimni ham pishiramiz!",
  ] },
  serious: { label: 'Jiddiy', suffix: 'jiddiy', how: 'Aniq, ishonchli va rasmiy ohangda o\'qing', scripts: [
    "Hurmatli hamkasblar, bugungi yig'ilishda kompaniyamizning yillik natijalari va kelgusi rejalarimizni muhokama qilamiz. Iltimos, diqqat bilan tinglang.",
    "Xavfsizlik qoidalariga rioya qilish har birimizning burchimiz. Binoni tark etishda chiroqlarni o'chiring va eshiklarni qulflashni unutmang.",
  ] },
  sad: { label: "G'amgin", suffix: "g'amgin", how: 'Sekin, past va mungli ohangda o\'qing', scripts: [
    "Bilasizmi, ba'zan eski suratlarni ko'rib, o'tgan kunlarni sog'inib ketaman. Bolalikdagi o'sha beg'ubor kunlar endi hech qachon qaytmaydi.",
    "U ketganidan beri uy juda jimjit bo'lib qoldi. Har oqshom derazadan ko'chaga qarab, uning qaytishini kutaman.",
  ] },
  story: { label: 'Hikoyachi', suffix: 'hikoya', how: 'Ertak aytayotgandek, ifodali o\'qing', scripts: [
    "Qadim zamonlarda, tog'lar orasidagi kichik bir qishloqda, juda dono va mehribon bir chol yashagan ekan. Uning bog'ida sehrli olma daraxti o'sar ekan.",
    "Va shu payt eshik sekin ochildi... Xonaga kim kirganini ko'rib, hammamiz hayratdan qotib qoldik. Bu haqiqatan ham u edi!",
  ] },
  excited: { label: 'Hayajonli', suffix: 'hayajonli', how: "Juda xursand va hayajonda, baland ovozda o'qing", scripts: [
    "Ishonmayman! Biz g'alaba qildik! Final o'yinida oxirgi daqiqada gol urdik, butun stadion o'rnidan turib ketdi!",
    "Qarang, qarang! Osmonda kamalak paydo bo'ldi! Bunaqasini umrimda birinchi marta ko'ryapman, tezroq suratga oling!",
  ] },
  angry: { label: 'Jahldor', suffix: 'jahldor', how: "Jahl bilan, keskin va qattiq ovozda o'qing", scripts: [
    "Necha marta aytaman senga?! Bu ishni bugun tugatishing kerak edi! Endi hammasi sening aybing bilan kechikdi!",
    "Yetar! Boshqa bu gaplaringni eshitishni xohlamayman! Va'da berding, lekin yana hech narsa qilmading!",
  ] },
  calm: { label: 'Xotirjam', suffix: 'xotirjam', how: "Sekin, yumshoq va xotirjam ovozda o'qing", scripts: [
    "Ko'zlaringizni yuming va chuqur nafas oling. Hech qayerga shoshilmang. Hozir faqat siz va sokin tun bor.",
    "Hammasi joyida bo'ladi. Muammolar vaqtinchalik, ertalab hammasi boshqacha ko'rinadi. Shoshmasdan, bosqichma-bosqich hal qilamiz.",
  ] },
  tired: { label: 'Charchagan', suffix: 'charchagan', how: "Juda charchagan, uyqusiragan ohangda, sekin o'qing", scripts: [
    "Voy, bugun juda charchadim... Ertalabdan beri tinmay ishladim. Hozir faqat uxlashni xohlayman.",
    "Kechirasiz, ko'zlarim yumilib ketyapti... Ertaga gaplashsak bo'ladimi? Hozir hech narsaga kuchim qolmadi.",
  ] },
  whisper: { label: 'Shivirlab', suffix: 'shivir', how: "Ovoz chiqarmay, shivirlab o'qing", scripts: [
    "Jim, sekinroq gapir... Hamma uxlab yotibdi. Sovg'ani stol ustiga qo'yib, tezda chiqib ketamiz.",
    "Senga bir sir aytaman, lekin hech kimga aytma. Ertaga ustozning tug'ilgan kuni, biz unga kutilmagan bayram tayyorlayapmiz.",
  ] },
};
const REC_MAX_S = 20, REC_GOOD_MIN = 5, REC_GOOD_MAX = 15;

let cloneAudio = null, cloneName = '', cloneScript = '';
function openClone(opts = {}) {
  closeMenus(); cloneAudio = null; cloneScript = '';
  let mode = opts.mode || 'record', mood = opts.mood || 'neutral', scriptIdx = 0;
  const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.id = 'cloneModal';
  bg.innerHTML = `<div class="modal" role="dialog" aria-label="Ovoz klonlash" style="width:min(600px,100%)">
    <div class="modal-head"><h3>Ovoz klonlash</h3><button class="icon-btn" data-close>${icon('i-x')}</button></div>
    <div class="modal-body">
      <div class="mode-tabs"><button data-mode="record">${icon('i-mic')}Yozib olish</button><button data-mode="upload">${icon('i-upload')}Fayl yuklash</button></div>

      <div id="cRecord">
        <div class="moods" id="cMoods">${Object.entries(MOODS).map(([k, m]) => `<button class="mood" data-mood="${k}">${m.label}</button>`).join('')}</div>
        <div class="script" id="cScript">
          <div class="how"><span id="cHow"></span><button class="btn sm ghost" id="cShuffle" style="margin:-6px -8px -6px 0">${icon('i-shuffle', 'icon xs')}Boshqa matn</button></div>
          <div class="txt" id="cScriptTxt"></div>
        </div>
        <div class="rec-big"><button class="btn rec-btn" id="recBtn"><span class="rec-dot"></span><span id="recLbl">Yozishni boshlash</span></button>
          <div class="meter"><i id="meter"></i></div><span class="hint mono" id="recTime" style="width:38px;text-align:right">0:00</span></div>
        <div class="len-hint" id="lenHint">Matnni ovoz chiqarib o'qing. 5–15 soniya eng yaxshi natija beradi.</div>
      </div>

      <div id="cUpload" hidden>
        <label class="drop" id="drop"><input type="file" accept="audio/*" hidden id="cFile">
          ${icon('i-upload', 'icon')}<div class="t1">Audio faylni tanlang yoki shu yerga tashlang</div>
          <div class="t2">WAV, MP3, M4A, OGG · 5–15 soniya · bitta odam ovozi, shovqinsiz</div></label>
      </div>

      <div id="srcPicked" hidden style="margin-top:14px">
        <div class="file-pill"><span class="avatar">${icon('i-file', 'icon xs')}</span><span class="n" id="cFileName"></span>
          <button class="icon-btn" id="cPlay" title="Tinglash">${icon('i-play')}</button><button class="icon-btn" id="cReset" title="Qaytadan">${icon('i-x')}</button></div>
      </div>

      <div style="margin-top:18px" id="cTextWrap">
        <div class="label-row"><span class="label">Audioda aytilgan matn</span><span class="hint" id="cTextHint">ixtiyoriy</span></div>
        <textarea class="textarea" id="cText" rows="3" placeholder="Bo'sh qoldirsangiz, avtomatik aniqlanadi"></textarea>
        <div class="row-between" style="margin-top:8px"><span class="hint">Matn audio bilan so'zma-so'z mos bo'lsa, klon aniqroq chiqadi</span>
          <button class="btn sm" id="cAsr">${icon('i-sparkle', 'icon xs')}Avtomatik aniqlash</button></div>
      </div>
      <div style="margin-top:16px"><span class="label">Ovoz nomi</span><input class="input" id="cName" maxlength="80" placeholder="Masalan: Dilshod"></div>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Bekor qilish</button><button class="btn primary" id="cSave">Ovozni saqlash</button></div>
  </div>`;
  document.body.append(bg);
  const close = () => { stopRec(true); bg.remove(); };
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });

  const render = () => {
    $$('.mode-tabs button', bg).forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    $$('.mood', bg).forEach(b => b.classList.toggle('on', b.dataset.mood === mood));
    const m = MOODS[mood];
    $('#cHow').textContent = m.how;
    $('#cScriptTxt').textContent = m.scripts[scriptIdx % m.scripts.length];
    const picked = !!cloneAudio;
    $('#cRecord').hidden = mode !== 'record';
    $('#cTextWrap').hidden = mode === 'record' && !picked;
    $('#cUpload').hidden = mode !== 'upload' || picked;
    $('#srcPicked').hidden = !picked;
    if (mode === 'record') { $('.rec-big', bg).hidden = picked; $('#cScript').hidden = false; $('#cMoods').hidden = picked; $('#lenHint').hidden = picked; }
  };
  const suggestName = () => {
    const n = $('#cName'); const base = n.value.replace(/\s+—\s+\S+$/, '').trim();
    const sfx = MOODS[mood].suffix;
    if (!n.dataset.touched) n.value = base ? base + (sfx ? ` — ${sfx}` : '') : '';
    n.placeholder = 'Masalan: Dilshod' + (sfx ? ` — ${sfx}` : '');
  };
  $('#cName').oninput = () => { $('#cName').dataset.touched = $('#cName').value ? '1' : ''; };
  $$('.mode-tabs button', bg).forEach(b => b.onclick = () => { if (recorder) return; mode = b.dataset.mode; reset(); });
  $('#cMoods').onclick = (e) => { const b = e.target.closest('[data-mood]'); if (!b || recorder) return; mood = b.dataset.mood; scriptIdx = 0; suggestName(); render(); };
  $('#cShuffle').onclick = () => { if (recorder) return; scriptIdx++; render(); };

  const setAudio = (blob, name, script = '') => {
    cloneAudio = blob; cloneName = name; cloneScript = script;
    $('#cFileName').textContent = name;
    if (script) { $('#cText').value = script; $('#cTextHint').textContent = 'o\'qilgan matn — xato o\'qigan bo\'lsangiz tuzating'; }
    render();
  };
  const reset = () => {
    cloneAudio = null; cloneScript = ''; $('#cFile').value = '';
    if (mode === 'upload') { $('#cText').value = ''; }
    $('#cTextHint').textContent = 'ixtiyoriy'; render();
  };
  $('#cFile').onchange = () => { const f = $('#cFile').files[0]; if (f) setAudio(f, f.name); };
  const drop = $('#drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) setAudio(f, f.name); };
  $('#cReset').onclick = reset;
  $('#cPlay').onclick = () => new Audio(URL.createObjectURL(cloneAudio)).play();
  $('#recBtn').onclick = () => {
    if (recorder) return stopRec();
    const script = $('#cScriptTxt').textContent;
    $('#cScript').classList.add('recording');
    startRec({
      btn: $('#recBtn'), label: $('#recLbl'), meter: () => $('#meter'), time: $('#recTime'), maxS: REC_MAX_S,
      onTick: (s) => {
        const h = $('#lenHint');
        h.className = 'len-hint' + (s >= REC_GOOD_MIN ? ' good' : '');
        h.textContent = s < REC_GOOD_MIN ? 'Davom eting…' : s <= REC_GOOD_MAX ? 'Yaxshi uzunlik — matnni tugatgach to\'xtating' : `Maksimum ${REC_MAX_S} soniya`;
      },
      onDone: (blob, secs) => {
        $('#cScript').classList.remove('recording');
        if (secs < 3) { toast('Yozuv juda qisqa — kamida 5 soniya o\'qing', true); return; }
        setAudio(blob, `Mikrofon yozuvi · ${secs.toFixed(0)}s · ${MOODS[mood].label}`, script);
      },
    });
  };
  $('#cAsr').onclick = async () => {
    if (!cloneAudio) return toast('Avval audio tanlang yoki yozib oling', true);
    const b = $('#cAsr'); b.disabled = true; b.innerHTML = '<span class="spinner"></span>Aniqlanmoqda…';
    try {
      const fd = new FormData(); fd.append('audio', cloneAudio, 'audio.webm');
      const r = await json('/transcribe', { method: 'POST', body: fd });
      $('#cText').value = r.text; toast('Matn aniqlandi — tekshirib chiqing');
    } catch (e) { toast(e.message, true); }
    b.disabled = false; b.innerHTML = icon('i-sparkle', 'icon xs') + 'Avtomatik aniqlash';
  };
  $('#cSave').onclick = async () => {
    if (!cloneAudio) return toast(mode === 'record' ? 'Avval matnni o\'qib, yozib oling' : 'Avval audio fayl tanlang', true);
    if (!isReady()) return toast('Model hali yuklanmoqda — biroz kuting', true);
    const b = $('#cSave'); b.disabled = true;
    b.innerHTML = '<span class="spinner" style="border-color:color-mix(in srgb,var(--primary-text) 30%,transparent);border-top-color:var(--primary-text)"></span>' + ($('#cText').value.trim() ? 'Saqlanmoqda…' : 'Matn aniqlanmoqda…');
    try {
      const fd = new FormData();
      fd.append('audio', cloneAudio, 'reference.webm'); fd.append('ref_text', $('#cText').value.trim());
      const sfx = mode === 'record' ? MOODS[mood].suffix : '';
      fd.append('name', $('#cName').value.trim() || ('Mening ovozim' + (sfx ? ` — ${sfx}` : ''))); fd.append('language', 'uz');
      if (mode === 'record') fd.append('mood', mood);
      const v = await json('/clone', { method: 'POST', body: fd }); refreshMe();
      await loadVoices(); close(); useVoice(v.id);
      toast(`"${v.name}" saqlandi` + (v.ref_text_auto ? ' (matn avtomatik aniqlandi)' : ''));
    } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = 'Ovozni saqlash'; }
  };
  if (opts.name) { $('#cName').value = opts.name; }
  suggestName(); render();
}

/* ---------------- microphone recorder (clone + stt) ---------------- */
let recorder = null, recTimer = null, meterRaf = null;
async function startRec({ btn, label, meter, time, maxS, onTick, onDone }) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const chunks = []; recorder = new MediaRecorder(stream);
    const ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    const tick = () => { an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); const el = meter(); if (el) el.style.width = Math.min(100, m / 1.1) + '%'; meterRaf = requestAnimationFrame(tick); };
    tick();
    const t0 = Date.now(), oldLabel = label.textContent;
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop()); ctx.close(); cancelAnimationFrame(meterRaf); clearInterval(recTimer);
      btn.classList.remove('on'); label.textContent = oldLabel; const el = meter(); if (el) el.style.width = '0';
      const discard = recorder._discard; recorder = null;
      if (!discard) onDone(new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' }), (Date.now() - t0) / 1000);
    };
    recorder.start(250);
    btn.classList.add('on'); label.textContent = 'To\'xtatish';
    recTimer = setInterval(() => { const s = (Date.now() - t0) / 1000; time.textContent = fmtTime(s); onTick && onTick(s); if (maxS && s >= maxS) stopRec(); }, 200);
  } catch (e) { toast('Mikrofonga ruxsat berilmadi: ' + e.message, true); }
}
function stopRec(discard = false) { if (recorder) { recorder._discard = discard; recorder.stop(); } }

/* ---------------- rename voice ---------------- */
function renameVoice(id) {
  const v = voiceById(id); if (!v) return;
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" style="width:min(420px,100%)"><div class="modal-head"><h3>Nomini o'zgartirish</h3><button class="icon-btn" data-close>${icon('i-x')}</button></div>
    <div class="modal-body"><input class="input" id="rnName" maxlength="80" value="${esc(v.name)}"></div>
    <div class="modal-foot"><button class="btn" data-close>Bekor qilish</button><button class="btn primary" id="rnSave">Saqlash</button></div></div>`;
  document.body.append(bg);
  const inp = $('#rnName', bg); inp.focus(); inp.select();
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  const save = async () => {
    const name = inp.value.trim(); if (!name) return toast('Nom bo\'sh bo\'lmasligi kerak', true);
    try {
      await json(`/voices/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      close(); await loadVoices(); toast('Nom o\'zgartirildi');
    } catch (e) { toast(e.message, true); }
  };
  $('#rnSave', bg).onclick = save;
  inp.onkeydown = (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') close(); };
}

/* ---------------- speech to text ---------------- */
const stt = { result: null, name: '', poll: null };
async function checkSttModel() {
  if (SRV.on) { $('#sttNeedModel').hidden = true; $('#sttMain').hidden = false; return; }
  let s; try { s = await json('/api/system'); } catch { return; }
  const asr = s.models.find(m => m.id === 'asr');
  const need = !asr.present || !s.settings.asr_enabled;
  $('#sttNeedModel').hidden = !need; $('#sttMain').hidden = need;
  if (need) renderSttNeed(asr);
}
function renderSttNeed(asr, p) {
  const box = $('#sttNeedModel');
  const running = p && p.state === 'running';
  const step = p?.steps?.find(x => x.id === 'asr');
  box.innerHTML = `<div class="card"><div class="empty" style="padding:40px 24px">
    <div class="art">${icon('i-text', 'icon')}</div><h3>O'zbekcha Whisper modeli kerak</h3>
    <p style="margin:0 auto 16px;max-width:440px">Nutqni matnga o'girish uchun o'zbek tiliga moslashtirilgan Whisper modeli bir marta yuklab olinadi (${fmtBytes(asr.size)}). Keyin internetsiz ishlaydi.</p>
    ${running ? `<div style="max-width:360px;margin:0 auto"><div class="bar big"><i style="width:${step ? Math.min(100, step.bytes_done / step.bytes_total * 100) : 0}%"></i></div>
      <div class="hint" style="margin-top:8px">${fmtBytes(step?.bytes_done)} / ${fmtBytes(step?.bytes_total)} · ${esc(step?.where || '')}</div></div>`
      : p && p.state === 'error' ? `<p style="color:var(--danger)">${esc(p.error)}</p><button class="btn primary" id="sttGet">Qayta urinish</button>`
      : `<button class="btn primary" id="sttGet">${icon('i-download')}Yuklab olish</button>`}
  </div></div>`;
  const b = $('#sttGet');
  if (b) b.onclick = async () => {
    try { renderSttNeed(asr, await post('/api/setup/start', { only: ['asr'] })); } catch (e) { return toast(e.message, true); }
    clearInterval(stt.poll);
    stt.poll = setInterval(async () => {
      const pr = await json('/api/setup/progress');
      if (pr.state === 'running') renderSttNeed(asr, pr);
      else { clearInterval(stt.poll); if (pr.state === 'done') { toast('Model yuklandi'); checkSttModel(); } else renderSttNeed(asr, pr); }
    }, 1000);
  };
}
async function runStt(blob, name) {
  stt.name = name;
  $('#sttResult').hidden = false; $('#sttName').textContent = name; $('#sttMeta').textContent = '';
  $('#sttLoading').hidden = false; $('#sttText').value = ''; $('#sttSegs').innerHTML = '';
  $('#sttLoadingText').textContent = 'Matnga o\'girilmoqda… (birinchi marta Whisper modeli xotiraga yuklanadi)';
  try {
    const fd = new FormData(); fd.append('audio', blob, name);
    const r = stt.result = await json('/stt', { method: 'POST', body: fd });
    refreshMe();
    $('#sttText').value = r.text;
    $('#sttMeta').textContent = `${fmtTime(r.duration_s)} audio · ${r.elapsed_s}s da o'girildi · ${r.text.split(/\s+/).filter(Boolean).length} so'z`;
    $('#sttSegs').innerHTML = sttCues(r).map(s => `<div class="stt-seg"><span class="ts">${fmtTime(s.start)} – ${fmtTime(s.end)}</span><span>${(s.lines || [s.text]).map(esc).join('<br>')}</span></div>`).join('')
      || '<div class="empty">Nutq topilmadi</div>';
  } catch (e) { toast(e.message, true); $('#sttResult').hidden = true; }
  $('#sttLoading').hidden = true;
}
seg('sttMode', v => { $('#sttText').hidden = v !== 'text'; $('#sttSegs').hidden = v !== 'seg'; });
$('#sttFile').onchange = () => { const f = $('#sttFile').files[0]; if (f) runStt(f, f.name); $('#sttFile').value = ''; };
(() => {
  const d = $('#sttDrop');
  d.ondragover = (e) => { e.preventDefault(); d.classList.add('over'); };
  d.ondragleave = () => d.classList.remove('over');
  d.ondrop = (e) => { e.preventDefault(); d.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) runStt(f, f.name); };
})();
$('#sttRec').onclick = () => recorder ? stopRec() : startRec({
  btn: $('#sttRec'), label: $('#sttRecLbl'), meter: () => $('#sttMeter'), time: $('#sttRecTime'), maxS: 60 * 60,
  onDone: (blob, secs) => secs < 1.5 ? toast('Yozuv juda qisqa', true) : runStt(blob, `Mikrofon yozuvi · ${fmtTime(secs)}`),
});
const srtTime = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
function downloadText(text, filename) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })); a.download = filename; a.click();
}
const baseName = () => (stt.name || 'ovozlab').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|·]+/g, '').trim() || 'ovozlab';
$('#sttCopy').onclick = async () => { try { await navigator.clipboard.writeText($('#sttText').value); toast('Nusxalandi'); } catch { $('#sttText').select(); document.execCommand('copy'); toast('Nusxalandi'); } };
$('#sttTxt').onclick = () => downloadText($('#sttText').value, baseName() + '.txt');
function sttCues(r) { return r.cues && r.cues.length ? r.cues : r.segments; }
const cueText = (s) => (s.lines || [s.text]).join('\n');
$('#sttSrt').onclick = () => {
  if (!stt.result) return;
  downloadText(sttCues(stt.result).map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${cueText(s)}\n`).join('\n'), baseName() + '.srt');
};
$('#sttVtt').onclick = () => {
  if (!stt.result) return;
  const t = (x) => srtTime(x).replace(',', '.');
  downloadText('WEBVTT\n\n' + sttCues(stt.result).map(s => `${t(s.start)} --> ${t(s.end)}\n${cueText(s)}\n`).join('\n'), baseName() + '.vtt');
};
$('#sttToTts').onclick = () => { ta.value = $('#sttText').value.slice(0, MAX_CHARS); syncEditor(); go('tts'); };

/* ---------------- settings ---------------- */
async function renderSettings() {
  const body = $('#settingsBody');
  if (SRV.on) return renderServerSettings(body);
  let s;
  try { s = await json('/api/system'); } catch (e) { body.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }
  const BK = { xpu: 'Intel Arc (XPU)', cuda: 'NVIDIA (CUDA)', cpu: 'Protsessor (CPU)' };
  const openBtn = (t) => `<button class="btn sm" data-open="${t}">${icon('i-folder', 'icon xs')}Ochish</button>`;
  body.innerHTML = `
    <div class="card"><div class="card-head"><h3>Qurilma va model</h3><p>Nutq sintezi qayerda bajarilishi.</p></div>
      <div class="set-row"><div class="k"><div class="t1">Hisoblash qurilmasi</div><div class="t2">${esc(s.device_name || BK[s.backend] || '—')}</div></div><span class="badge">${esc(BK[s.installed_backend] || 'O\'rnatilmagan')}</span></div>
      <div class="set-row"><div class="k"><div class="t1">Modellar</div><div class="t2">${s.models.map(m => `${esc(m.label.split(' — ')[0])}: ${m.present ? 'yuklangan' : 'yo\'q'}`).join(' · ')}</div></div>
        <button class="btn sm" id="reSetup">${icon('i-refresh', 'icon xs')}Qayta sozlash</button></div>
    </div>
    <div class="card"><div class="card-head"><h3>Saqlash joylari</h3><p>Fayllaringiz kompyuterdan tashqariga chiqmaydi.</p></div>
      <div class="set-row"><div class="k"><div class="t1">Modellar papkasi <span class="hint" id="szModels"></span></div><div class="t2 mono">${esc(s.models_dir)}</div></div>${openBtn('models')}</div>
      <div class="set-row"><div class="k"><div class="t1">Ovozlar va tarix <span class="hint" id="szData"></span></div><div class="t2 mono">${esc(s.data_dir)}</div></div>${openBtn('data')}</div>
      <div class="set-row"><div class="k"><div class="t1">Ilova papkasi</div><div class="t2 mono">${esc(s.app_dir)}</div></div>${openBtn('app')}</div>
      <div class="set-row"><div class="k"><div class="t1">Bo'sh joy</div><div class="t2">${fmtBytes(s.free_bytes)} — modellar diskida</div></div></div>
    </div>
    <div class="card"><div class="card-head"><h3>Imkoniyatlar</h3></div>
      <label class="set-row" style="cursor:pointer"><div class="k"><div class="t1">Matnni avtomatik aniqlash</div><div class="t2">Klonlashda audiodagi gapni o'zbekcha Whisper yozib beradi (~3 GB model)</div></div>
        <span class="switch"><input type="checkbox" id="setAsr" ${s.settings.asr_enabled ? 'checked' : ''}><span></span></span></label>
      <div class="set-row"><div class="k"><div class="t1">Mavzu</div><div class="t2">Ilova ko'rinishi</div></div>
        <div class="seg" id="theme" style="width:240px"><button data-v="system">Tizim</button><button data-v="light">Yorug'</button><button data-v="dark">Qorong'i</button></div></div>
    </div>
    <div class="card"><div class="card-head"><h3>Dasturchilar uchun</h3></div>
      <div class="set-row"><div class="k"><div class="t1">Lokal API</div><div class="t2 mono">${esc(location.origin)}</div></div><button class="btn sm" data-link="api">${icon('i-external', 'icon xs')}Hujjatlar</button></div>
    </div>
    <div class="card"><div class="card-head"><h3>OvozLab haqida</h3></div>
      <div class="set-row"><div class="k"><div class="t1">Versiya ${esc(s.version)}</div><div class="t2">Ochiq kod, Apache-2.0 litsenziyasi · Python ${esc(s.python)}</div></div><button class="btn sm" data-link="github">${icon('i-github', 'icon xs')}GitHub</button></div>
      <div class="set-row"><div class="k"><div class="t2" style="word-break:normal">Nutq modeli: OmniVoice (k2-fsa, Xiaomi) · O'zbekcha Whisper: navai-uz · Shrift: Inter (OFL). Mualliflarga rahmat.</div></div></div>
    </div>`;
  $$('[data-open]', body).forEach(b => b.onclick = () => post(`/api/system/open/${b.dataset.open}`).catch(e => toast(e.message, true)));
  $('#reSetup').onclick = () => openSetup(true);
  $('#setAsr').onchange = (e) => post('/api/settings', { asr_enabled: e.target.checked }).then(() => toast('Saqlandi'));
  const th = savedTheme();
  $$('#theme button').forEach(b => b.classList.toggle('on', b.dataset.v === th));
  seg('theme', v => { applyTheme(v); try { localStorage.setItem('ovozlab.theme', v); } catch {} });
  json('/api/system/sizes').then(z => { $('#szModels').textContent = '· ' + fmtBytes(z.models_bytes); $('#szData').textContent = '· ' + fmtBytes(z.data_bytes); }).catch(() => {});
}
// Standart mavzu — yorug'. "Tizim" tanlansa, Windows mavzusiga ergashadi.
function savedTheme() { try { return localStorage.getItem('ovozlab.theme') || 'light'; } catch { return 'light'; } }
function applyTheme(v) { if (v && v !== 'system') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; }
applyTheme(savedTheme());

/* ================= SETUP WIZARD ================= */
const W = { step: 0, st: null, backend: null, modelsDir: '', asr: true, poll: null, rerun: false };

async function openSetup(rerun = false) {
  W.rerun = rerun; W.step = 0;
  $('#setup').hidden = false;
  W.st = await json('/api/setup/status');
  W.backend = W.st.selected_backend || W.st.installed_backend || W.st.recommended;
  W.modelsDir = W.st.models_dir; W.asr = W.st.asr_enabled;
  renderSetup();
}
function closeSetup() { $('#setup').hidden = true; clearInterval(W.poll); }

function wizardSteps() {
  $$('#steps li').forEach(li => { const s = +li.dataset.s; li.className = s === W.step ? 'on' : s < W.step ? 'done' : ''; li.querySelector('.n').innerHTML = s < W.step ? icon('i-check', 'icon xs') : s + 1; });
}
function foot(left, right) { $('#setupFoot').innerHTML = `<div>${left || ''}</div><div style="display:flex;gap:8px">${right || ''}</div>`; }
function totalPlan() {
  const items = [];
  const b = W.st.backends.find(x => x.id === W.backend);
  if (b) items.push({ label: 'PyTorch — ' + b.label, size: b.disk, where: W.st.app_dir, have: b.installed });
  for (const m of W.st.models) if (m.required || W.asr) items.push({ label: m.label, size: m.size, where: W.modelsDir, have: m.present && W.modelsDir === W.st.models_dir });
  return items;
}

function renderSetup() {
  wizardSteps();
  const c = $('#setupContent');
  if (W.step === 0 && W.st.selected_backend && !W.st.installed_backend && W.st.models.some(m => m.present)) {
    const b = W.st.backends.find(x => x.id === W.st.selected_backend);
    c.innerHTML = `<h2>PyTorch'ni qayta o'rnatish kerak</h2>
      <p class="lead">Dvigatel (PyTorch) topilmadi — odatda eski versiyadan yangilaganda shunday bo'ladi. Ovozlaringiz, tarix va modellar joyida, faqat dvigatel qayta yuklanadi.</p>
      <div class="summary"><div class="summary-row"><div class="t1">PyTorch — ${esc(b ? b.label : W.st.selected_backend)}</div>
        <div class="size">${b ? fmtBytes(b.disk) : ''}</div>
        <div class="where">${icon('i-drive', 'icon xs')}<span class="mono">${esc(W.st.app_dir)}</span></div></div></div>`;
    foot(`<button class="btn ghost" id="wFull">Boshqa qurilma tanlash</button>`, `<button class="btn primary lg" id="wRepair">Qayta o'rnatish</button>`);
    $('#wFull').onclick = () => { W.step = 1; renderSetup(); };
    $('#wRepair').onclick = () => { W.backend = W.st.selected_backend; W.step = 3; renderSetup(); };
    return;
  }
  if (W.step === 0) {
    const plan = totalPlan(), need = plan.filter(p => !p.have).reduce((a, p) => a + p.size, 0);
    c.innerHTML = `<h2>${W.rerun ? 'OvozLab sozlamalari' : 'OvozLab\'ga xush kelibsiz'}</h2>
      <p class="lead">O'zbek tilida matnni tabiiy nutqqa aylantiradigan va ovozlarni klonlaydigan ochiq kodli dastur. Hammasi kompyuteringizda ishlaydi.</p>
      <div class="feature-list">
        <div class="feature"><div class="ic">${icon('i-lock', 'icon')}</div><div><div class="t1">Internetsiz va maxfiy</div><div class="t2">Matn va ovozlaringiz hech qayerga yuborilmaydi. O'rnatilgach internet kerak emas.</div></div></div>
        <div class="feature"><div class="ic">${icon('i-mic', 'icon')}</div><div><div class="t1">3 soniyada ovoz klonlash</div><div class="t2">Qisqa yozuvdan istalgan ovozni nusxalab, u bilan gapirtiring.</div></div></div>
        <div class="feature"><div class="ic">${icon('i-heart', 'icon')}</div><div><div class="t1">To'liq ochiq kod</div><div class="t2">Bepul, Apache-2.0 litsenziyasi. Kodni ko'rish, o'zgartirish va ulashish mumkin.</div></div></div>
      </div>
      <div class="callout">${icon('i-info')}<div>Keyingi qadamlarda AI modellar va ular uchun dvigatel yuklab olinadi — taxminan <b>${fmtBytes(need || plan.reduce((a, p) => a + p.size, 0))}</b>. Bu bir marta bajariladi; nima va qayerga yuklanishini oldindan ko'rasiz.</div></div>`;
    foot(W.rerun ? `<button class="btn ghost" id="wCancel">Bekor qilish</button>` : '', `<button class="btn primary lg" id="wNext">Boshlash</button>`);
  }
  if (W.step === 1) {
    const g = W.st.gpus.length ? W.st.gpus.join(', ') : 'Videokarta aniqlanmadi';
    c.innerHTML = `<h2>Qurilmani tanlang</h2>
      <p class="lead">Nutq sintezi videokartada bir necha baravar tez ishlaydi. Kompyuteringizga mos variantni tanladik.</p>
      <div class="detected">${icon('i-cpu')}<div><span class="hint">Topilgan videokarta:</span> <b>${esc(g)}</b></div></div>
      <div class="opt-list">${W.st.backends.map(b => `<button class="opt ${W.backend === b.id ? 'on' : ''}" data-b="${b.id}">
        <span class="radio"></span><span class="body"><span class="t1">${esc(b.label)}
          ${b.id === W.st.recommended ? '<span class="badge accent">Tavsiya etiladi</span>' : ''}${b.installed ? '<span class="badge ok">O\'rnatilgan</span>' : ''}</span>
          <span class="t2">${esc(b.detail)}</span></span><span class="size">${b.installed ? '—' : fmtBytes(b.disk)}</span></button>`).join('')}</div>`;
    $$('.opt[data-b]', c).forEach(o => o.onclick = () => { W.backend = o.dataset.b; renderSetup(); });
    foot(`<button class="btn ghost" id="wBack">Orqaga</button>`, `<button class="btn primary lg" id="wNext">Davom etish</button>`);
  }
  if (W.step === 2) {
    const asrM = W.st.models.find(m => m.id === 'asr'), ttsM = W.st.models.find(m => m.id === 'tts');
    const need = totalPlan().filter(p => !p.have && p.where === W.modelsDir).reduce((a, p) => a + p.size, 0);
    const bad = W.st.free_bytes != null && W.st.free_bytes < need * 1.05;
    c.innerHTML = `<h2>Modellar qayerga saqlansin?</h2>
      <p class="lead">AI modellar katta hajmli. Bo'sh joyi ko'p diskni tanlang — masalan, <span class="mono">D:\\</span>.</p>
      ${W.st.existing_models_dir && W.st.existing_models_dir !== W.modelsDir ? `<div class="callout" style="margin-bottom:18px">${icon('i-info')}<div style="flex:1">Avval yuklangan modellar topildi:<br><span class="mono">${esc(W.st.existing_models_dir)}</span><br>
        <button class="btn sm" id="wUseExisting" style="margin-top:8px">Shundan foydalanish — qayta yuklamaslik</button></div></div>` : ''}
      <span class="label">Modellar papkasi</span>
      <div class="path-row"><input class="input" id="wDir" value="${esc(W.modelsDir)}" spellcheck="false"><button class="btn" id="wPick">${icon('i-folder')}O'zgartirish</button></div>
      <div class="space ${bad ? 'bad' : ''}"><span>Kerak: <b>${fmtBytes(need)}</b></span><span>Bo'sh joy: <b>${fmtBytes(W.st.free_bytes)}</b></span></div>
      <div class="section-title">Komponentlar</div>
      <div class="opt-list">
        <div class="opt on locked"><span class="check">${icon('i-check', 'icon xs')}</span><span class="body"><span class="t1">${esc(ttsM.label)} <span class="badge">Majburiy</span>${ttsM.present ? '<span class="badge ok">Yuklangan</span>' : ''}</span><span class="t2">${esc(ttsM.detail)}</span></span><span class="size">${fmtBytes(ttsM.size)}</span></div>
        <button class="opt ${W.asr ? 'on' : ''}" id="wAsr"><span class="check">${W.asr ? icon('i-check', 'icon xs') : ''}</span><span class="body"><span class="t1">${esc(asrM.label)} <span class="badge">Ixtiyoriy</span>${asrM.present ? '<span class="badge ok">Yuklangan</span>' : ''}</span><span class="t2">${esc(asrM.detail)}. Keyinroq Sozlamalardan yoqish mumkin.</span></span><span class="size">${fmtBytes(asrM.size)}</span></button>
      </div>`;
    const applyDir = async (dir) => {
      try { W.st = await post('/api/setup/config', { models_dir: dir }); W.modelsDir = W.st.models_dir; renderSetup(); }
      catch (e) { toast(e.message, true); }
    };
    $('#wDir').onchange = () => applyDir($('#wDir').value.trim());
    $('#wPick').onclick = async () => {
      if (isDesktop()) { const p = await window.pywebview.api.pick_folder(W.modelsDir); if (p) applyDir(p); }
      else { $('#wDir').focus(); $('#wDir').select(); toast('Yo\'lni qo\'lda kiriting va Enter bosing'); }
    };
    const ue = $('#wUseExisting'); if (ue) ue.onclick = () => applyDir(W.st.existing_models_dir);
    $('#wAsr').onclick = () => { W.asr = !W.asr; renderSetup(); };
    foot(`<button class="btn ghost" id="wBack">Orqaga</button>`, `<button class="btn primary lg" id="wNext" ${bad ? 'disabled' : ''}>Davom etish</button>`);
  }
  if (W.step === 3) renderInstall(null);
  if (W.step === 4) {
    const restart = W.st?.restart_required || W.progress?.restart_required;
    c.innerHTML = `<div class="done-art">${icon('i-check', 'icon')}</div><h2>OvozLab tayyor</h2>
      <p class="lead">${restart ? 'Yangi modellar papkasi kuchga kirishi uchun ilovani bir marta qayta ishga tushiring.' : 'Model fonda yuklanmoqda — bu bir necha soniya oladi. Holatni chap pastki burchakda ko\'rasiz.'}</p>
      <div class="feature-list">
        <div class="feature"><div class="ic">${icon('i-wave', 'icon')}</div><div><div class="t1">Matn yozing va "Ovoz yaratish" ni bosing</div><div class="t2">Yoki Ctrl + Enter. Natijalar "Tarix" bo'limida saqlanadi.</div></div></div>
        <div class="feature"><div class="ic">${icon('i-mic', 'icon')}</div><div><div class="t1">O'z ovozingizni klonlang</div><div class="t2">"Ovoz klonlash" — 3–10 soniyalik toza yozuv yetarli.</div></div></div>
      </div>`;
    foot('', restart && isDesktop() ? `<button class="btn primary lg" id="wRestart">Qayta ishga tushirish</button>` : `<button class="btn primary lg" id="wFinish">OvozLab'ni ochish</button>`);
  }
  bindFoot();
}

function bindFoot() {
  const n = $('#wNext'), b = $('#wBack'), cn = $('#wCancel'), f = $('#wFinish'), r = $('#wRestart');
  if (n) n.onclick = async () => {
    try {
      if (W.step === 1) W.st = await post('/api/setup/config', { backend: W.backend });
      if (W.step === 2) W.st = await post('/api/setup/config', { asr_enabled: W.asr, models_dir: $('#wDir').value.trim() });
    } catch (e) { return toast(e.message, true); }
    W.step++; renderSetup();
  };
  if (b) b.onclick = () => { W.step--; renderSetup(); };
  if (cn) cn.onclick = closeSetup;
  if (f) f.onclick = () => { closeSetup(); loadVoices(); };
  if (r) r.onclick = () => window.pywebview.api.restart();
}

function renderInstall(p) {
  const c = $('#setupContent');
  const running = p && p.state === 'running';
  const steps = p ? p.steps : totalPlan().map(x => ({ label: x.label, where: x.where, bytes_total: x.size, bytes_done: x.have ? x.size : 0, status: x.have ? 'skipped' : 'pending', detail: '' }));
  const total = steps.reduce((a, s) => a + (s.status === 'skipped' ? 0 : s.bytes_total), 0);
  const ST = {
    pending: '<span class="st wait">Kutilmoqda</span>', running: '<span class="st run"><span class="spinner"></span>Yuklanmoqda</span>',
    done: `<span class="st done">${icon('i-check', 'icon xs')}Tayyor</span>`, skipped: `<span class="st done">${icon('i-check', 'icon xs')}Mavjud</span>`,
    error: '<span class="st err">Xato</span>',
  };
  const title = !p ? 'O\'rnatishga tayyor' : p.state === 'running' ? 'O\'rnatilmoqda…' : p.state === 'error' ? 'Xatolik yuz berdi' : p.state === 'cancelled' ? 'To\'xtatildi' : 'O\'rnatildi';
  const lead = !p ? (total ? 'Quyidagilar yuklab olinadi. Internet tezligiga qarab 10–40 daqiqa davom etadi. Bu vaqtda kompyuterdan foydalanishingiz mumkin.'
      : 'Kerakli hamma narsa allaqachon kompyuteringizda bor — hech narsa yuklanmaydi.')
    : p.state === 'error' ? esc(p.error) : p.state === 'running' ? 'Oynani yopmang. Jarayon tugagach, OvozLab avtomatik davom etadi.' : '';
  c.innerHTML = `<h2>${title}</h2><p class="lead">${lead}</p>
    ${p ? `<div class="overall"><div class="row-between"><b>${p.percent.toFixed(0)}%</b><span class="hint">${fmtTime(p.elapsed_s)} o'tdi</span></div><div class="bar big"><i style="width:${p.percent}%"></i></div></div>` : ''}
    <div class="summary">${steps.map(s => `<div class="summary-row">
        <div class="t1">${esc(s.label)}</div><div>${p ? ST[s.status] : `<span class="size">${s.status === 'skipped' ? 'mavjud' : fmtBytes(s.bytes_total)}</span>`}</div>
        <div class="where">${icon('i-drive', 'icon xs')}<span class="mono" title="${esc(s.where)}">${esc(s.where)}</span></div>
        ${p && s.status === 'running' ? `<div class="bar"><i style="width:${Math.min(100, s.bytes_done / s.bytes_total * 100)}%"></i></div><div class="where"><span>${esc(s.detail || '')}</span></div>` : ''}
      </div>`).join('')}
      ${!p ? `<div class="summary-total"><span>Jami yuklanadi</span><span>${fmtBytes(total)}</span></div>` : ''}</div>
    ${p && p.log.length ? `<details class="log"><summary>Batafsil jurnal</summary><pre id="wLog">${esc(p.log.join('\n'))}</pre></details>` : ''}`;
  const logEl = $('#wLog'); if (logEl) logEl.scrollTop = logEl.scrollHeight;
  if (!p) foot(`<button class="btn ghost" id="wBack">Orqaga</button>`, `<button class="btn primary lg" id="wStart">${total ? 'O\'rnatishni boshlash' : 'Davom etish'}</button>`);
  else if (running) foot('', `<button class="btn" id="wStop">Bekor qilish</button>`);
  else if (p.state === 'error' || p.state === 'cancelled') foot(`<button class="btn ghost" id="wBack">Orqaga</button>`, `<button class="btn primary lg" id="wStart">Qayta urinish</button>`);
  bindFoot();
  const s = $('#wStart'), x = $('#wStop');
  if (s) s.onclick = startInstall;
  if (x) x.onclick = () => post('/api/setup/cancel');
}
async function startInstall() {
  try { const p = await post('/api/setup/start'); renderInstall(p); } catch (e) { return toast(e.message, true); }
  clearInterval(W.poll);
  W.poll = setInterval(async () => {
    try {
      const p = W.progress = await json('/api/setup/progress');
      const open = $('.log')?.open;
      renderInstall(p); if (open) $('.log').open = true;
      if (p.state !== 'running') {
        clearInterval(W.poll);
        if (p.state === 'done') { W.st = await json('/api/setup/status'); W.step = 4; renderSetup(); }
      }
    } catch {}
  }, 1000);
}

/* ---------------- boot ---------------- */
async function boot() {
  syncEditor(); renderVoicePick(); loadTags();
  let h = null;
  try { h = await json('/health'); } catch {}
  if (h && h.server_mode) return serverBoot();
  pollHealth();
  try {
    const st = await json('/api/setup/status');
    if (!st.setup_complete) await openSetup(false);
  } catch (e) { toast(e.message, true); }
  loadVoices().catch(() => {});
}
boot();

/* ================= STAGE: ovozga jonli javob beradigan shar ================= */
const stage = { open: false, ctx: null, an: null, data: null, level: 0, raf: 0, words: [], weights: [], idleT: 0, t0: performance.now() };
function ensureAnalyser() {
  if (stage.an) { stage.ctx.resume(); return; }
  try {
    const C = new (window.AudioContext || window.webkitAudioContext)();
    const src = C.createMediaElementSource(audio);
    const an = C.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.6;
    src.connect(an); an.connect(C.destination);
    stage.ctx = C; stage.an = an; stage.data = new Uint8Array(an.fftSize);
  } catch (e) { console.warn('Analyser', e); }
}
function setStageText(text) {
  const clean = String(text || '').replace(/\[[a-z-]+\]/g, ' ').replace(/\s+/g, ' ').trim();
  stage.words = clean ? clean.split(' ') : [];
  const lens = stage.words.map(w => w.length + 1), tot = lens.reduce((a, b) => a + b, 0) || 1;
  let acc = 0; stage.weights = lens.map(l => (acc += l) / tot);
  $('#stageText').innerHTML = stage.words.map(w => `<span>${esc(w)}</span> `).join('');
}
function openStage() {
  if (!audio.src) return toast('Avval ovoz yarating yoki tarixdan tanlang', true);
  stage.open = true; $('#stage').hidden = false;
  $('#stageVoice').textContent = $('#plT1').textContent;
  setStageText(state.playText);
  ensureAnalyser();
  try { document.documentElement.requestFullscreen?.(); } catch {}
  poke(); cancelAnimationFrame(stage.raf); stage.raf = requestAnimationFrame(stageLoop);
}
function closeStage() {
  stage.open = false; $('#stage').hidden = true; cancelAnimationFrame(stage.raf);
  if (document.fullscreenElement) document.exitFullscreen?.();
}
function poke() {
  $('#stage').classList.remove('idle'); clearTimeout(stage.idleT);
  stage.idleT = setTimeout(() => { if (!audio.paused) $('#stage').classList.add('idle'); }, 2200);
}
function stageLoop(now) {
  let lv = 0;
  if (stage.an && !audio.paused) {
    stage.an.getByteTimeDomainData(stage.data);
    let sum = 0; for (let i = 0; i < stage.data.length; i++) { const v = (stage.data[i] - 128) / 128; sum += v * v; }
    lv = Math.min(1, Math.sqrt(sum / stage.data.length) * 4.2);
  }
  stage.level += (lv - stage.level) * (lv > stage.level ? 0.35 : 0.08); // tez ko'tarilib, sekin tushadi
  const L = stage.level, t = (now - stage.t0) / 1000;
  const breathe = 0.012 * Math.sin(t * 1.4);
  const orb = $('#orb');
  orb.style.setProperty('--s', (1 + breathe + L * 0.14).toFixed(4));
  orb.style.setProperty('--glow', (0.15 + L * 0.85).toFixed(3));
  const sp = 0.35 + L * 2.2;
  stage.phase = (stage.phase || 0) + sp * 0.016;
  const ph = stage.phase, amp = 6 + L * 16;
  const blobs = orb.querySelectorAll('i');
  const cfg = [[1, 0], [0.8, 1.7], [0.6, 3.1], [1.3, 4.4], [0.9, 5.6]];
  blobs.forEach((b, i) => {
    const [f, o] = cfg[i];
    const x = Math.cos(ph * f + o) * amp, y = Math.sin(ph * f * 1.3 + o) * amp * 0.8;
    const sc = 1 + Math.sin(ph * f * 0.7 + o) * 0.08 + L * 0.18 * (i % 2 ? 1 : -0.6);
    b.style.transform = `translate(${x.toFixed(1)}%, ${y.toFixed(1)}%) scale(${sc.toFixed(3)}) rotate(${(ph * 20 * f).toFixed(1)}deg)`;
  });
  // so'zma-so'z yoritish (vaqt bo'yicha taxminiy)
  const p = audio.duration ? audio.currentTime / audio.duration : 0;
  const spans = $('#stageText').children;
  for (let i = 0; i < spans.length; i++) spans[i].classList.toggle('on', audio.ended || stage.weights[i] <= p + 0.02);
  $('#stageTime').textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
  $('#stagePlay use').setAttribute('href', audio.paused ? '#i-play' : '#i-pause');
  if (stage.open) stage.raf = requestAnimationFrame(stageLoop);
}
$('#plStage').onclick = openStage;
$('#stageClose').onclick = closeStage;
$('#stagePlay').onclick = () => { ensureAnalyser(); if (audio.ended) audio.currentTime = 0; audio.paused ? audio.play() : audio.pause(); };
$('#stage').addEventListener('mousemove', poke);
document.addEventListener('keydown', (e) => {
  if (!stage.open) return;
  if (e.key === 'Escape') closeStage();
  if (e.code === 'Space') { e.preventDefault(); $('#stagePlay').click(); poke(); }
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && stage.open) { /* foydalanuvchi F11/Esc bilan chiqdi */ } });

/* ================= SERVER REJIMI: Telegram hisob, tokenlar, API kalitlar, admin ================= */
function fmtN(n) { return Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
function roleBadge(r) { return r === 'admin' ? '<span class="badge admin">Admin</span>' : r === 'vip' ? '<span class="badge vip">VIP</span>' : '<span class="badge">Oddiy</span>'; }
function roleLabel(r) { return r === 'admin' ? 'Admin' : r === 'vip' ? 'VIP' : 'Oddiy'; }
function setAva(el, u) {
  if (!el || !u) return;
  if (u.photo_url) { el.style.cssText = `background-image:url("${encodeURI(u.photo_url)}")`; el.textContent = ''; }
  else { el.style.cssText = avatarStyle(u.name || String(u.id)); el.textContent = (String(u.name || '?').trim()[0] || '?').toUpperCase(); }
}
function usageRow(u) {
  const KIND = { tts: 'Matndan nutq', stt: 'Nutqdan matn', clone: 'Ovoz klonlash', grant: "To'ldirish" };
  const SRC = { web: 'Sayt', bot: 'Telegram bot', api: 'API', admin: 'Admin', system: 'Tizim', service: 'Xizmat' };
  return `<tr><td>${KIND[u.kind] || esc(u.kind)}<div class="sub">${esc(u.detail || '')}</div></td><td class="sub">${SRC[u.source] || esc(u.source || '')}</td>
    <td class="sub">${ago(u.ts)}</td><td class="num ${u.amount > 0 ? 'pos' : 'neg'}">${u.amount > 0 ? '+' : ''}${fmtN(u.amount)}</td></tr>`;
}

async function serverBoot() {
  SRV.on = true;
  document.body.classList.add('srv');
  $$('[data-srv]').forEach(e => { e.hidden = false; });
  $('#acctCard').onclick = () => go('account');
  const vp = $('[data-view="voices"] .page-head p'); if (vp) vp.textContent = 'Klonlangan ovozlaringiz. Sayt va Telegram botda bir xil.';
  try { SRV.cfg = await json('/auth/config'); } catch {}
  pollHealth();
  if (await refreshMe()) afterLogin(); else showLogin();
}
function afterLogin() {
  $('#login').hidden = true; $('#acctCard').hidden = false;
  loadVoices().catch(() => {});
}
async function refreshMe() {
  try { const r = await netFetch('/account/me'); if (!r.ok) return false; SRV.me = await r.json(); renderMe(); return true; }
  catch { return false; }
}
function tokensLeft(r) {
  const left = r.headers.get('X-Tokens-Left');
  if (!SRV.me || left == null) return;
  if (left !== 'unlimited') SRV.me.tokens = +left;
  SRV.me.used += +(r.headers.get('X-Tokens-Used') || 0);
  renderMe();
}
function renderMe() {
  const me = SRV.me; if (!me) return;
  $('#acctName').textContent = me.name;
  $('#acctBal').innerHTML = `<b>${me.unlimited ? '♾ Cheksiz' : fmtN(me.tokens) + ' token'}</b>${me.role !== 'user' ? ' · ' + roleLabel(me.role) : ''}`;
  $('#acctCard').classList.toggle('low', !me.unlimited && me.tokens < 200);
  setAva($('#acctAva'), me);
  $('#navAdmin').hidden = me.role !== 'admin';
}

/* ---------- kirish ---------- */
let loginPoll = null;
function showLogin() {
  if (!$('#login').hidden) return;
  $('#login').hidden = false; $('#acctCard').hidden = true;
  const c = SRV.cfg || {};
  $('#loginBotName').textContent = c.bot_username ? '@' + c.bot_username : 'Telegram bot';
  if (c.prices) $('#loginGift').innerHTML = `🎁 Yangi hisobga <b>${fmtN(c.prices.free_tokens)}</b> bepul token beriladi`;
  const w = $('#tgWidget'); w.innerHTML = '';
  // Telegram Login Widget faqat BotFather'da /setdomain qilingan domenda ishlaydi (IP yoki localhost'da emas).
  const host = location.hostname, isDomain = host.includes('.') && !/^[\d.]+$/.test(host);
  if (c.widget && c.bot_username && isDomain) {
    window.onTelegramAuth = async (user) => {
      try { SRV.me = await post('/auth/telegram', user); renderMe(); afterLogin(); toast('Xush kelibsiz, ' + SRV.me.name); }
      catch (e) { $('#loginHint').textContent = e.message; }
    };
    const sc = document.createElement('script');
    sc.async = true; sc.src = 'https://telegram.org/js/telegram-widget.js?22';
    sc.setAttribute('data-telegram-login', c.bot_username); sc.setAttribute('data-size', 'large');
    sc.setAttribute('data-radius', '10'); sc.setAttribute('data-onauth', 'onTelegramAuth(user)');
    sc.setAttribute('data-request-access', 'write');
    w.append(sc);
  }
  $('#loginBot').disabled = !c.bot_username;
  $('#loginBot').onclick = loginViaBot;
}
async function loginViaBot() {
  const hint = $('#loginHint');
  const win = window.open('', '_blank');  // popup bloklanmasligi uchun darhol ochamiz
  let c;
  try { c = await post('/auth/code'); } catch (e) { if (win) win.close(); hint.textContent = e.message; return; }
  if (win) win.location = c.url; else location.href = c.url;
  hint.innerHTML = `Telegram'da <b>“Ha, kirish”</b> tugmasini bosing… <a href="${esc(c.url)}" target="_blank" rel="noopener">havolani ochish</a>`;
  clearInterval(loginPoll);
  const t0 = Date.now();
  loginPoll = setInterval(async () => {
    if (Date.now() - t0 > c.ttl * 1000) { clearInterval(loginPoll); hint.textContent = 'Vaqt tugadi, qaytadan bosing'; return; }
    try {
      const r = await netFetch('/auth/code/' + c.code);
      const j = await r.json();
      if (!r.ok) { clearInterval(loginPoll); hint.textContent = j.detail || 'Xato'; return; }
      if (j.status === 'pending') return;
      clearInterval(loginPoll); hint.textContent = '';
      SRV.me = j; renderMe(); afterLogin(); toast('Xush kelibsiz, ' + j.name);
    } catch {}
  }, 1500);
}
async function logout() {
  try { await post('/auth/logout'); } catch {}
  location.reload();
}

/* ---------- hisob sahifasi ---------- */
const CURL_EXAMPLE = (origin) => [
  `curl -X POST ${origin}/tts`,
  `  -H "Authorization: Bearer olk_..."`,
  `  -H "Content-Type: application/json"`,
  `  -d '{"text": "Assalomu alaykum!", "format": "mp3"}' -o salom.mp3`,
].join(' \\\n');
async function renderAccount() {
  const body = $('#accountBody');
  await refreshMe();
  const me = SRV.me; if (!me) return;
  const p = me.prices, contact = `https://t.me/${encodeURIComponent(p.contact)}`;
  let keys = [], usage = [];
  try { [keys, usage] = await Promise.all([json('/account/keys'), json('/account/usage?limit=40')]); } catch (e) { toast(e.message, true); }
  body.innerHTML = `
  <div class="card"><div class="balance-hero">
    <span class="avatar lg" id="accAva"></span>
    <div class="grow">
      <div class="hint">${esc(me.name)}${me.username ? ' · @' + esc(me.username) : ''} · ID ${me.id} &nbsp;${roleBadge(me.role)}</div>
      <div class="num">${me.unlimited ? '♾' : fmtN(me.tokens)}<small>${me.unlimited ? 'cheksiz' : 'token'}</small></div>
      <div class="hint">Jami sarflangan: ${fmtN(me.used)} token</div>
    </div>
    <a class="btn primary" href="${contact}" target="_blank" rel="noopener">${icon('i-send')}Token olish — @${esc(p.contact)}</a>
  </div>
  <div class="set-row"><div class="k"><div class="t1">Narxlar</div><div class="t2" style="word-break:normal">Matndan nutq — ${p.tts_per_char} token / belgi · Nutqdan matn — ${p.stt_per_sec} token / soniya · Ovoz klonlash — ${p.clone} token</div></div></div>
  </div>

  <div class="card">
    <div class="card-head" style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding-bottom:14px">
      <div><h3>API kalitlar</h3><p>O'z saytingiz, botingiz yoki dasturingizdan ulanish uchun. Har bir so'rov shu hisob balansidan yechiladi.</p></div>
      <button class="btn sm primary" id="keyNew">${icon('i-plus', 'icon xs')}Yangi kalit</button>
    </div>
    <div id="keyFresh"></div>
    ${keys.length ? `<div class="tbl-wrap"><table class="tbl"><tr><th>Nomi</th><th>Kalit</th><th>Yaratilgan</th><th>Oxirgi so'rov</th><th></th></tr>
      ${keys.map(k => `<tr><td>${esc(k.name)}</td><td><code>${esc(k.hint)}</code></td><td class="sub">${ago(k.created_at)}</td>
        <td class="sub">${k.last_used ? ago(k.last_used) : '—'}</td>
        <td class="num"><button class="icon-btn danger" data-kdel="${k.id}" title="O'chirish">${icon('i-trash')}</button></td></tr>`).join('')}</table></div>`
      : `<div class="empty" style="padding:18px">Hali kalit yo'q</div>`}
    <div class="code" style="margin-top:14px">${esc(CURL_EXAMPLE(location.origin))}</div>
    <div class="set-row"><div class="k"><div class="t2" style="word-break:normal">Javobdagi <span class="mono">X-Tokens-Left</span> sarlavhasi — qolgan balans. Token tugasa 402 xatosi qaytadi.</div></div>
      <button class="btn sm" data-link="api">${icon('i-external', 'icon xs')}API hujjatlari</button></div>
  </div>

  <div class="card"><div class="card-head" style="padding-bottom:12px"><h3>So'nggi amallar</h3><p>Sayt, Telegram bot va API orqali.</p></div>
    ${usage.length ? `<div class="tbl-wrap"><table class="tbl">${usage.map(usageRow).join('')}</table></div>` : `<div class="empty" style="padding:18px">Hali amal yo'q</div>`}
  </div>

  <div class="card"><div class="set-row" style="border-top:0"><div class="k"><div class="t1">Chiqish</div><div class="t2">Shu brauzerda hisobdan chiqish</div></div>
    <button class="btn sm danger" id="logout">${icon('i-logout', 'icon xs')}Chiqish</button></div></div>`;
  setAva($('#accAva'), me);
  $('#keyNew').onclick = createKey;
  $('#logout').onclick = logout;
  $$('[data-kdel]', body).forEach(b => b.onclick = async () => {
    if (!confirm("Kalit o'chirilsinmi? Uni ishlatayotgan dasturlar to'xtaydi.")) return;
    try { await api('/account/keys/' + b.dataset.kdel, { method: 'DELETE' }); renderAccount(); } catch (e) { toast(e.message, true); }
  });
}
async function createKey() {
  const name = prompt('Kalit nomi (masalan: Mening saytim)', 'API kalit');
  if (name === null) return;
  try {
    const k = await post('/account/keys', { name: name.trim() || 'API kalit' });
    await renderAccount();
    $('#keyFresh').innerHTML = `<div class="key-new"><b>Kalitni hozir nusxalab oling</b> — u boshqa ko'rsatilmaydi:
      <code>${esc(k.key)}</code><button class="btn sm" id="keyCopy">${icon('i-copy', 'icon xs')}Nusxalash</button></div>`;
    $('#keyCopy').onclick = () => navigator.clipboard.writeText(k.key).then(() => toast('Nusxalandi'), () => toast("Qo'lda nusxalang", true));
  } catch (e) { toast(e.message, true); }
}
function renderServerSettings(body) {
  const h = state.health || {};
  body.innerHTML = `
    <div class="card"><div class="card-head"><h3>Ko'rinish</h3></div>
      <div class="set-row"><div class="k"><div class="t1">Mavzu</div><div class="t2">Sayt ko'rinishi</div></div>
        <div class="seg" id="theme" style="width:240px"><button data-v="system">Tizim</button><button data-v="light">Yorug'</button><button data-v="dark">Qorong'i</button></div></div></div>
    <div class="card"><div class="card-head"><h3>Server</h3></div>
      <div class="set-row"><div class="k"><div class="t1">Hisoblash qurilmasi</div><div class="t2">${esc(h.device_name || h.device || '—')}</div></div><span class="badge">v${esc(h.version || '')}</span></div>
      <div class="set-row"><div class="k"><div class="t1">Hisob va API kalitlar</div><div class="t2">Balans, kalitlar, sarflar tarixi</div></div><button class="btn sm" id="toAcct">Ochish</button></div></div>
    <div class="card"><div class="card-head"><h3>OvozLab haqida</h3></div>
      <div class="set-row"><div class="k"><div class="t2" style="word-break:normal">Ochiq kod, Apache-2.0. Nutq modeli: OmniVoice (k2-fsa) · O'zbekcha Whisper: navai-uz.</div></div><button class="btn sm" data-link="github">${icon('i-github', 'icon xs')}GitHub</button></div></div>`;
  const th = savedTheme();
  $$('#theme button').forEach(b => b.classList.toggle('on', b.dataset.v === th));
  seg('theme', v => { applyTheme(v); try { localStorage.setItem('ovozlab.theme', v); } catch {} });
  $('#toAcct').onclick = () => go('account');
}

/* ---------- admin panel ---------- */
const ADM = { q: '', t: null };
async function renderAdmin() {
  if (SRV.me?.role !== 'admin') return;
  $('#admQ').oninput = () => { clearTimeout(ADM.t); ADM.t = setTimeout(() => { ADM.q = $('#admQ').value.trim(); loadAdminUsers(); }, 250); };
  $('#admRefresh').onclick = renderAdmin;
  try {
    const s = await json('/admin/stats'), k = s.by_kind_24h || {};
    $('#admStats').innerHTML = [
      ['Foydalanuvchilar', fmtN(s.users), `+${s.new_24h} so'nggi 24 soatda`],
      ['24 soatda faol', fmtN(s.active_24h), ''],
      ["So'rovlar (24 soat)", fmtN(s.requests_24h), `TTS ${k.tts || 0} · STT ${k.stt || 0} · klon ${k.clone || 0}`],
      ['Sarflangan token (24 soat)', fmtN(s.spent_24h), ''],
      ['VIP va admin', fmtN(s.vip), s.blocked ? `${s.blocked} ta bloklangan` : ''],
    ].map(([a, b, c]) => `<div class="stat"><div class="k">${a}</div><div class="v">${b}</div>${c ? `<div class="hint">${c}</div>` : ''}</div>`).join('');
  } catch (e) { toast(e.message, true); }
  loadAdminUsers();
}
async function loadAdminUsers() {
  let users;
  try { users = await json('/admin/users?limit=300&q=' + encodeURIComponent(ADM.q)); } catch (e) { return toast(e.message, true); }
  $('#admCount').textContent = `${users.length} ta`;
  const empty = /^\d{5,}$/.test(ADM.q)
    ? `<tr><td colspan="5"><div class="empty" style="padding:18px">Bu ID hali ro'yxatdan o'tmagan. <button class="btn sm" id="admNew">${esc(ADM.q)} ga token berish</button></div></td></tr>`
    : `<tr><td colspan="5"><div class="empty" style="padding:18px">Topilmadi</div></td></tr>`;
  $('#admTable').innerHTML = `<tr><th>Foydalanuvchi</th><th>Tarif</th><th class="num">Balans</th><th class="num">Sarflangan</th><th>Oxirgi faollik</th></tr>` +
    (users.length ? users.map(u => `<tr class="clk" data-uid="${u.id}">
      <td><div class="who"><span class="avatar" data-ava="${u.id}"></span><div><div>${esc(u.name)}</div><div class="sub">${u.username ? '@' + esc(u.username) + ' · ' : ''}${u.id}${u.note ? ' · ' + esc(u.note) : ''}</div></div></div></td>
      <td>${roleBadge(u.role)}${u.blocked ? ' <span class="badge bad">Blok</span>' : ''}</td>
      <td class="num">${u.unlimited ? '♾' : fmtN(u.tokens)}</td><td class="num">${fmtN(u.used)}</td>
      <td class="sub">${u.last_seen ? ago(u.last_seen) : '—'}</td></tr>`).join('') : empty);
  $$('[data-ava]').forEach(el => setAva(el, users.find(u => String(u.id) === el.dataset.ava)));
  $$('#admTable tr.clk').forEach(tr => tr.onclick = () => openAdminUser(+tr.dataset.uid));
  const nb = $('#admNew');
  if (nb) nb.onclick = async () => {
    try { await json('/admin/users/' + ADM.q, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' }); openAdminUser(+ADM.q); loadAdminUsers(); }
    catch (e) { toast(e.message, true); }
  };
}
async function openAdminUser(id) {
  let u;
  try { u = await json('/admin/users/' + id); } catch (e) { return toast(e.message, true); }
  $$('.modal-bg.adm').forEach(m => m.remove());
  const bg = document.createElement('div'); bg.className = 'modal-bg adm';
  const close = () => bg.remove();
  bg.innerHTML = `<div class="modal" style="width:min(680px,100%)">
    <div class="modal-head"><div style="display:flex;gap:12px;align-items:center;min-width:0"><span class="avatar lg" id="auAva" style="background-size:cover;color:#fff;font-weight:600"></span>
      <div style="min-width:0"><h3 style="margin:0">${esc(u.name)} ${roleBadge(u.role)}${u.blocked ? ' <span class="badge bad">Blok</span>' : ''}</h3>
      <div class="hint">${u.username ? `<a href="https://t.me/${encodeURIComponent(u.username)}" target="_blank" rel="noopener">@${esc(u.username)}</a> · ` : ''}ID ${u.id} · ${u.voices} ta ovoz · ${u.keys.length} ta API kalit · ${ago(u.created_at)} qo'shilgan</div></div></div>
      <button class="icon-btn" id="auX">${icon('i-x')}</button></div>
    <div class="stat-grid" style="padding:12px 20px 0;grid-template-columns:repeat(2,1fr)">
      <div class="stat"><div class="k">Balans</div><div class="v">${u.unlimited ? '♾ <small>cheksiz</small>' : fmtN(u.tokens) + ' <small>token</small>'}</div></div>
      <div class="stat"><div class="k">Jami sarflangan</div><div class="v">${fmtN(u.used)} <small>token</small></div></div></div>
    <div class="adm-form">
      <label>Token qo'shish (manfiy — ayirish)<div style="display:flex;gap:6px"><input class="input" id="auAdd" type="number" placeholder="masalan 5000"><button class="btn primary" id="auAddBtn">Qo'shish</button></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">${[1000, 5000, 20000, 100000].map(n => `<button class="btn sm" data-quick="${n}">+${fmtN(n)}</button>`).join('')}</div></label>
      <label>Balansni aniq o'rnatish<div style="display:flex;gap:6px"><input class="input" id="auSet" type="number" min="0" value="${u.tokens}"><button class="btn" id="auSetBtn">Saqlash</button></div></label>
      <label>Tarif<select class="select" id="auRole"><option value="user">Oddiy (token bilan)</option><option value="vip">VIP — cheksiz</option><option value="admin">Admin — cheksiz + panel</option></select></label>
      <label>Holat<button class="btn ${u.blocked ? '' : 'danger'}" id="auBlock">${u.blocked ? 'Blokdan chiqarish' : 'Bloklash'}</button></label>
      <label style="grid-column:1/-1">Izoh (faqat adminlarga ko'rinadi)<div style="display:flex;gap:6px"><input class="input" id="auNote" maxlength="200" value="${esc(u.note || '')}" placeholder="masalan: 50 000 so'm to'ladi, 24.11"><button class="btn" id="auNoteBtn">Saqlash</button></div></label>
    </div>
    <div class="card-head" style="padding-top:0"><h3>Amallar tarixi</h3></div>
    <div class="tbl-wrap" style="max-height:300px;overflow:auto;margin:8px 0 12px">${u.usage.length ? `<table class="tbl">${u.usage.map(usageRow).join('')}</table>` : `<div class="empty" style="padding:18px">Bo'sh</div>`}</div>
  </div>`;
  document.body.append(bg);
  setAva($('#auAva', bg), u);
  $('#auRole', bg).value = u.role;
  bg.onclick = (e) => { if (e.target === bg) close(); };
  $('#auX', bg).onclick = close;
  const patch = async (b, msg) => {
    try {
      await json('/admin/users/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
      toast(msg || 'Saqlandi'); openAdminUser(id); loadAdminUsers();
      if (id === SRV.me.id) refreshMe();
    } catch (e) { toast(e.message, true); }
  };
  const add = (n) => { n = parseInt(n, 10); if (n) patch({ add: n }, `${n > 0 ? '+' : ''}${fmtN(n)} token`); };
  $('#auAddBtn', bg).onclick = () => add($('#auAdd', bg).value);
  $('#auAdd', bg).onkeydown = (e) => { if (e.key === 'Enter') add(e.target.value); };
  $$('[data-quick]', bg).forEach(b => b.onclick = () => add(b.dataset.quick));
  $('#auSetBtn', bg).onclick = () => { const v = parseInt($('#auSet', bg).value, 10); if (v >= 0) patch({ tokens: v }, "Balans o'rnatildi"); };
  $('#auRole', bg).onchange = (e) => patch({ role: e.target.value }, 'Tarif: ' + roleLabel(e.target.value));
  $('#auBlock', bg).onclick = () => { if (u.blocked || confirm(`${u.name} bloklansinmi? Sayt, bot va API kalitlari ishlamay qoladi.`)) patch({ blocked: !u.blocked }, u.blocked ? 'Blokdan chiqarildi' : 'Bloklandi'); };
  $('#auNoteBtn', bg).onclick = () => patch({ note: $('#auNote', bg).value }, 'Izoh saqlandi');
}
