'use strict';

// ---------- Utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const prettyUrl = (u) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, ''); } catch { return u; } };

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

const STATUS = {
  pendiente: 'Pendiente de llamar',
  llamado: 'Llamado',
  interesado: 'Interesado',
  no_interesado: 'No interesado',
  cliente: 'Cliente conseguido',
};
const SOCIAL_NAMES = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linkedin: 'LinkedIn', twitter: 'X / Twitter', youtube: 'YouTube', whatsapp: 'WhatsApp', linktree: 'Enlaces' };

const ICONS = {
  pin: '<svg viewBox="0 0 24 24"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>',
  web: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/></svg>',
  map: '<svg viewBox="0 0 24 24"><path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4z"/><path d="M8 2v16M16 6v16"/></svg>',
  social: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>',
};

// ---------- Estado ----------
const state = {
  results: [],
  clients: new Map(),
  sort: 'score',
  statusFilter: 'todos',
  settings: null,
  searching: null,
  currentCall: null,
};

try {
  const saved = JSON.parse(sessionStorage.getItem('lastResults') || 'null');
  if (saved?.results) { state.results = saved.results; state.lastSummary = saved.summary; }
} catch { /* */ }

// ---------- Navegación ----------
function route() {
  const view = (location.hash || '#buscador').slice(1);
  const valid = ['buscador', 'clientes', 'favoritos', 'config'].includes(view) ? view : 'buscador';
  $$('.view').forEach((v) => { v.hidden = v.id !== `view-${valid}`; });
  $$('.sidebar a').forEach((a) => a.classList.toggle('active', a.dataset.view === valid));
  document.body.classList.remove('menu-open');
  if (valid === 'clientes') renderClients();
  if (valid === 'favoritos') renderFavorites();
  if (valid === 'config') loadSettingsForm();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
$('#menuBtn').addEventListener('click', () => document.body.classList.toggle('menu-open'));
$('#scrim').addEventListener('click', () => document.body.classList.remove('menu-open'));

// ---------- Tarjeta de negocio ----------
function scoreClass(s) { return s >= 7 ? 'hi' : s >= 4 ? 'mid' : 'lo'; }

function contactRow(icon, html) { return `<dt>${ICONS[icon]}</dt><dd>${html}</dd>`; }
const NA = (txt = 'No disponible') => `<span class="na">${esc(txt)}</span>`;

function renderChecks(b) {
  const a = b.analysis || {};
  const items = [];
  const ok = (t) => items.push(`<li class="ok-t">✓ ${esc(t)}</li>`);
  const bad = (t) => items.push(`<li class="bad-t">✗ ${esc(t)}</li>`);
  const nv = (t) => items.push(`<li class="nv-t">? ${esc(t)}</li>`);
  if (!a.hasWebsite) bad('Sin web registrada en Google Maps');
  else if (a.socialOnly) bad(`La web enlazada es una red social (${SOCIAL_NAMES[a.socialOnly] || a.socialOnly})`);
  else if (!a.checked) bad(a.error || 'No se pudo revisar la web');
  else {
    a.https ? ok('Usa HTTPS (conexión segura)') : bad('No usa HTTPS');
    a.hasViewport ? ok('Preparada para móviles (viewport)') : bad('Sin etiqueta viewport: no adaptada a móviles');
    if (a.copyrightYear) (a.copyrightYear <= new Date().getFullYear() - 3 ? bad : ok)(`Año en el pie de página: ${a.copyrightYear}`);
    else nv('Año de la web: no encontrado');
    if (a.oldTech?.length) a.oldTech.forEach((t) => bad(`Tecnología antigua: ${t}`));
    if (a.generator) ok(`Creada con: ${a.generator}`);
    if (a.freeHost) bad('Dominio gratuito o de plataforma');
    if (b.evaluation?.bookingRelevant) {
      a.bookingDetected ? ok(`Reservas/citas detectadas${a.bookingProviders?.length ? ` (${a.bookingProviders.join(', ')})` : ''}`) : bad('No se ve sistema de reservas en la portada');
    }
    if (a.jsRendered) nv('Contenido generado con JavaScript: cantidad de texto no verificable');
    else if (a.wordCount != null) (a.wordCount < 150 ? bad : ok)(`${a.wordCount} palabras en la página principal`);
    if (a.loadMs != null) (a.loadMs > 5000 ? bad : ok)(`Tiempo de respuesta: ${(a.loadMs / 1000).toFixed(1)} s`);
    ok(`Páginas revisadas: ${(a.pagesChecked || []).map(prettyUrl).join(', ')}`);
  }
  (b.evaluation?.unverified || []).forEach(nv);
  return `<details class="checks"><summary>Ver comprobaciones realizadas</summary><ul>${items.join('')}</ul></details>`;
}

function aiBlock(b) {
  const ai = b.ai;
  if (!ai) return `<div class="ai-box"><div class="ai-label">Descripción IA</div><p class="ai-err">Sin descripción: añade la clave de Anthropic en Configuración para generarla.</p></div>`;
  if (ai.error) return `<div class="ai-box"><div class="ai-label">Descripción IA</div><p class="ai-err">${esc(ai.error)}</p></div>`;
  return `<div class="ai-box"><div class="ai-label">Descripción IA ${ai.datos_suficientes === false ? '<span class="warn">· pocos datos disponibles</span>' : ''}</div>
    <p>${esc(ai.descripcion)}</p><p><b>Por qué podría necesitar una web:</b> ${esc(ai.por_que_necesita_web)}</p></div>`;
}

function businessCard(b, { mode = 'result' } = {}) {
  const ev = b.evaluation || { tags: [], score: 1, explanation: '' };
  const saved = state.clients.get(b.id);
  const web = safeUrl(b.website);
  const maps = safeUrl(b.mapsUrl);
  const socials = Object.entries(b.socials || {}).map(([k, v]) => safeUrl(v) ? `<a href="${esc(safeUrl(v))}" target="_blank" rel="noopener">${esc(SOCIAL_NAMES[k] || k)}</a>` : '').join('');
  const emails = (b.emails || []).map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join(', ');
  const rating = b.rating ? `★ ${String(b.rating).replace('.', ',')} (${b.ratingCount})` : 'Sin valoraciones';
  const tags = ev.tags.length
    ? ev.tags.map((t) => `<span class="tag" title="${esc(t.detail)}">${esc(t.label)}</span>`).join('')
    : '<span class="tag none">Sin problemas claros detectados</span>';

  let clientExtra = '';
  if (mode === 'client' && saved) {
    clientExtra = `
      <div class="status-row">
        <select class="status-select st-${esc(saved.status)}" data-act="status" aria-label="Estado">
          ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${saved.status === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <span class="saved-note">Guardado el ${new Date(saved.createdAt).toLocaleDateString('es-ES')}</span>
      </div>
      <textarea class="notes" data-act="notes" placeholder="Tus notas sobre este negocio…">${esc(saved.notes)}</textarea>`;
  }

  return `
  <article class="card" data-id="${esc(b.id)}">
    <div class="card-head">
      <div class="titles">
        <h3>${esc(b.name)}</h3>
        <div class="meta">${b.type ? `<span class="type-pill">${esc(b.type)}</span>` : ''}<span>${esc(rating)}</span></div>
      </div>
      <div class="score ${scoreClass(ev.score)}" title="Puntuación de oportunidad"><b>${ev.score}</b><small>/10</small></div>
    </div>
    ${aiBlock(b)}
    <div class="tags">${tags}</div>
    <p class="score-why">${esc(ev.explanation)}</p>
    <dl class="contact">
      ${contactRow('pin', b.address ? esc(b.address) : NA())}
      ${contactRow('phone', b.phone ? `<a href="tel:${esc((b.internationalPhone || b.phone).replace(/\s/g, ''))}">${esc(b.phone)}</a>` : NA('Teléfono no disponible'))}
      ${contactRow('web', web ? `<a href="${esc(web)}" target="_blank" rel="noopener">${esc(prettyUrl(web))}</a>` : NA('No tiene página web'))}
      ${contactRow('mail', emails || NA(b.analysis?.checked ? 'Email no encontrado en su web' : 'Email no disponible'))}
      ${contactRow('map', maps ? `<a href="${esc(maps)}" target="_blank" rel="noopener">Ver en Google Maps</a>` : NA())}
      ${contactRow('social', socials ? `<div class="socials">${socials}</div>` : NA(b.analysis?.checked ? 'No se encontraron redes en su web' : 'No disponible'))}
    </dl>
    ${clientExtra}
    ${renderChecks(b)}
    <div class="card-actions">
      <button class="btn btn-call" data-act="call">PREPARAR LLAMADA</button>
      ${mode === 'result'
        ? `<button class="btn ${saved ? 'saved' : 'ghost'}" data-act="save">${saved ? '✓ Guardado' : 'Guardar'}</button>`
        : `<button class="btn ghost sm" data-act="delete">Eliminar</button>`}
      <span class="spacer"></span>
      <button class="icon-btn star ${saved?.favorite ? 'on' : ''}" data-act="fav" title="Favorito" aria-label="Marcar como favorito">★</button>
    </div>
  </article>`;
}

// ---------- Resultados ----------
function sortedResults() {
  const list = [...state.results];
  if (state.sort === 'score') list.sort((a, b) => (b.evaluation?.score || 0) - (a.evaluation?.score || 0));
  return list;
}

function renderResults() {
  const box = $('#results');
  $('#resultsToolbar').hidden = !state.results.length;
  box.innerHTML = state.results.length ? sortedResults().map((b) => businessCard(b)).join('') : '';
}

function persistResults() {
  try { sessionStorage.setItem('lastResults', JSON.stringify({ results: state.results, summary: state.lastSummary })); } catch { /* lleno */ }
}

function renderSummary(s) {
  const el = $('#summary');
  if (!s) { el.hidden = true; return; }
  el.hidden = false;
  const full = s.found >= s.requested;
  el.innerHTML = `
    <div><strong>${s.found}</strong> de ${s.requested} negocios solicitados encontrados${s.error ? '' : full ? ' ✓' : ''}
    <span class="muted small"> · ${s.candidates ?? '–'} negocios revisados · ${s.googleRequests ?? '–'} consultas a Google</span></div>
    ${s.error ? `<div class="alert err" style="margin:10px 0 0">${esc(s.error)}</div>` : ''}
    ${s.notes?.length ? `<ul>${s.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${s.warning ? `<ul><li>${esc(s.warning)}</li></ul>` : ''}`;
}

// Cantidad
let chosenCount = 20;
$('#countChips').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-n]');
  if (!btn) return;
  chosenCount = Number(btn.dataset.n);
  $('#countCustom').value = '';
  $$('#countChips button').forEach((b) => b.classList.toggle('on', b === btn));
});
$('#countCustom').addEventListener('input', (e) => {
  const n = Number(e.target.value);
  $$('#countChips button').forEach((b) => b.classList.remove('on'));
  if (n >= 1) chosenCount = Math.min(500, Math.round(n));
});

$('#sortSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-sort]');
  if (!b) return;
  state.sort = b.dataset.sort;
  $$('#sortSeg button').forEach((x) => x.classList.toggle('on', x === b));
  renderResults();
});

$('#searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.searching) return;
  const query = $('#q').value.trim();
  const loc = $('#loc').value.trim();
  const custom = Number($('#countCustom').value);
  const count = custom >= 1 ? Math.min(500, Math.round(custom)) : chosenCount;
  const filter = $('#filter').value;
  if (!query || !loc) return;

  state.results = [];
  state.lastSummary = null;
  renderResults();
  renderSummary(null);
  $('#progressCard').hidden = false;
  $('#progressMsg').textContent = 'Conectando con Google Places…';
  $('#progressBar').style.width = '2%';
  $('#searchBtn').disabled = true;

  const controller = new AbortController();
  state.searching = controller;
  const summary = { found: 0, requested: count };
  let pending = [];
  let flushTimer = null;
  const flush = () => {
    flushTimer = null;
    if (!pending.length) return;
    state.results.push(...pending);
    pending = [];
    renderResults();
  };

  try {
    const res = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, location: loc, count, filter }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Error ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'business') {
          pending.push(ev.data);
          if (!flushTimer) flushTimer = setTimeout(flush, 250);
        } else if (ev.type === 'progress') {
          $('#progressMsg').textContent = ev.message;
          $('#progressBar').style.width = `${Math.max(3, Math.round((ev.found / ev.requested) * 100))}%`;
        } else if (ev.type === 'warning') {
          summary.warning = ev.message;
        } else if (ev.type === 'done' || ev.type === 'error') {
          Object.assign(summary, ev);
          if (ev.type === 'error') summary.error = ev.message;
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      summary.notes = ['Búsqueda detenida por ti.'];
    } else {
      summary.error = err.message;
    }
  } finally {
    clearTimeout(flushTimer);
    flush();
    summary.found = state.results.length;
    state.lastSummary = summary;
    state.searching = null;
    $('#progressCard').hidden = true;
    $('#searchBtn').disabled = false;
    renderSummary(summary);
    persistResults();
  }
});
$('#stopBtn').addEventListener('click', () => state.searching?.abort());

$('#saveAllBtn').addEventListener('click', async () => {
  let n = 0;
  for (const b of state.results) {
    if (state.clients.has(b.id)) continue;
    const item = await api('/api/clients', { method: 'POST', body: { business: b } });
    state.clients.set(b.id, item);
    n++;
  }
  updateCounts();
  renderResults();
  toast(n ? `${n} negocios guardados en Mis clientes` : 'Ya estaban todos guardados');
});

// ---------- Acciones de tarjeta ----------
function findBusiness(id) {
  return state.results.find((b) => b.id === id) || state.clients.get(id)?.business;
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.tagName === 'SELECT' || btn.tagName === 'TEXTAREA') return;
  const card = btn.closest('.card');
  const id = card?.dataset.id;
  if (!id) return;
  const b = findBusiness(id);
  const act = btn.dataset.act;
  try {
    if (act === 'save') {
      if (state.clients.has(id)) { location.hash = '#clientes'; return; }
      const item = await api('/api/clients', { method: 'POST', body: { business: b } });
      state.clients.set(id, item);
      updateCounts();
      rerenderAll();
      toast('Guardado en Mis clientes (Pendiente de llamar)');
    } else if (act === 'fav') {
      const cur = state.clients.get(id);
      let item;
      if (cur) item = await api(`/api/clients/${encodeURIComponent(id)}`, { method: 'PATCH', body: { favorite: !cur.favorite } });
      else item = await api('/api/clients', { method: 'POST', body: { business: b, favorite: true } });
      state.clients.set(id, item);
      updateCounts();
      rerenderAll();
      toast(item.favorite ? 'Añadido a Favoritos' : 'Quitado de Favoritos');
    } else if (act === 'delete') {
      if (!confirm(`¿Eliminar "${b.name}" de tus clientes? Se borrarán también tus notas.`)) return;
      await api(`/api/clients/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.clients.delete(id);
      updateCounts();
      rerenderAll();
      toast('Eliminado');
    } else if (act === 'call') {
      openCall(b);
    }
  } catch (err) {
    toast(err.message, 4000);
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-act="status"]');
  if (!el) return;
  const id = el.closest('.card').dataset.id;
  try {
    const item = await api(`/api/clients/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: el.value } });
    state.clients.set(id, item);
    el.className = `status-select st-${item.status}`;
    updateCounts();
    renderStatusTabs();
    toast(`Estado: ${STATUS[item.status]}`);
  } catch (err) { toast(err.message, 4000); }
});

const noteTimers = new Map();
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-act="notes"]');
  if (!el) return;
  const id = el.closest('.card').dataset.id;
  clearTimeout(noteTimers.get(id));
  noteTimers.set(id, setTimeout(async () => {
    try {
      const item = await api(`/api/clients/${encodeURIComponent(id)}`, { method: 'PATCH', body: { notes: el.value } });
      state.clients.set(id, item);
      saveBackup();
      const note = el.closest('.card').querySelector('.saved-note');
      if (note) note.textContent = 'Notas guardadas ✓';
    } catch (err) { toast(err.message, 4000); }
  }, 600));
});

function rerenderAll() {
  if (!$('#view-buscador').hidden) renderResults();
  if (!$('#view-clientes').hidden) renderClients();
  if (!$('#view-favoritos').hidden) renderFavorites();
}

// ---------- Preparar llamada ----------
const CALL_PARTS = [
  ['introduccion', 'Sobre el negocio', false],
  ['frase_inicio', 'Para empezar la llamada', true],
  ['como_ayuda', 'Cómo le ayudaría una web', false],
  ['propuesta', 'Propuesta adaptada', false],
  ['pregunta_interes', 'Pregunta para despertar interés', true],
  ['si_dice_que_no', 'Si no le interesa', true],
];

function renderCall(prep) {
  return CALL_PARTS.map(([k, label, say]) => `<div class="script-block ${say ? 'say' : ''}"><h4>${label}</h4><p>${esc(prep[k])}</p></div>`).join('')
    + `<p class="muted small">Generado con IA a partir de los datos reales del negocio. Revísalo y adáptalo a tu forma de hablar.</p>`;
}

async function openCall(b, { force = false } = {}) {
  state.currentCall = b;
  $('#callTitle').textContent = b.name;
  $('#callModal').hidden = false;
  const existing = state.clients.get(b.id)?.callPrep;
  if (existing && !force) { $('#callBody').innerHTML = renderCall(existing); return; }
  $('#callBody').innerHTML = '<div class="loading-box"><span class="spinner"></span> Preparando la llamada con IA…</div>';
  $('#regenBtn').disabled = true;
  $('#copyBtn').disabled = true;
  try {
    const { callPrep } = await api('/api/call-prep', { method: 'POST', body: { business: b } });
    const c = state.clients.get(b.id);
    if (c) { c.callPrep = callPrep; saveBackup(); }
    if (state.currentCall?.id === b.id) { $('#callBody').innerHTML = renderCall(callPrep); state.currentCall.prep = callPrep; }
  } catch (err) {
    $('#callBody').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
  } finally {
    $('#regenBtn').disabled = false;
    $('#copyBtn').disabled = false;
  }
}
function closeCall() { $('#callModal').hidden = true; state.currentCall = null; }
$('#callModal').addEventListener('click', (e) => { if (e.target.id === 'callModal' || e.target.closest('[data-close]')) closeCall(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#callModal').hidden) closeCall(); });
$('#regenBtn').addEventListener('click', () => state.currentCall && openCall(state.currentCall, { force: true }));
$('#copyBtn').addEventListener('click', async () => {
  const b = state.currentCall;
  const prep = b?.prep || state.clients.get(b?.id)?.callPrep;
  if (!prep) return;
  const text = `${b.name}\n\n` + CALL_PARTS.map(([k, label]) => `${label.toUpperCase()}\n${prep[k]}`).join('\n\n');
  try { await navigator.clipboard.writeText(text); toast('Guion copiado'); } catch { toast('No se pudo copiar'); }
});

// ---------- Mis clientes / Favoritos ----------
// Copia de seguridad en este navegador: si el servidor se reinicia y pierde los datos
// (pasa en hostings gratuitos), los clientes se vuelven a subir solos.
const BACKUP_KEY = 'captaclientes_backup_v1';
let clientsLoaded = false;
function saveBackup() {
  if (!clientsLoaded) return; // no borrar la copia si el servidor no respondió
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify([...state.clients.values()])); } catch { /* sin espacio */ }
}
async function loadClients() {
  try {
    const list = await api('/api/clients');
    state.clients = new Map(list.map((c) => [c.id, c]));
    clientsLoaded = true;
    let backup = [];
    try { backup = JSON.parse(localStorage.getItem(BACKUP_KEY) || '[]'); } catch { /* */ }
    let restored = 0;
    for (const c of Array.isArray(backup) ? backup : []) {
      if (!c?.business?.id || state.clients.has(c.id)) continue;
      const item = await api('/api/clients', { method: 'POST', body: { business: c.business, status: c.status, notes: c.notes, favorite: c.favorite, callPrep: c.callPrep } });
      state.clients.set(item.id, item);
      restored++;
    }
    if (restored) toast(`${restored} clientes recuperados de la copia de este navegador`);
  } catch { /* */ }
  updateCounts();
}

function updateCounts() {
  saveBackup();
  const all = [...state.clients.values()];
  $('#countClientes').textContent = all.length || '';
  $('#countFavoritos').textContent = all.filter((c) => c.favorite).length || '';
}

function renderStatusTabs() {
  const all = [...state.clients.values()];
  const counts = { todos: all.length };
  Object.keys(STATUS).forEach((k) => { counts[k] = all.filter((c) => c.status === k).length; });
  const tabs = [['todos', 'Todos'], ...Object.entries(STATUS)];
  $('#statusTabs').innerHTML = tabs.map(([k, v]) => `<button data-st="${k}" class="${state.statusFilter === k ? 'on' : ''}">${v}<span class="n">${counts[k]}</span></button>`).join('');
}
$('#statusTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-st]');
  if (!b) return;
  state.statusFilter = b.dataset.st;
  renderClients();
});
$('#clientSearch').addEventListener('input', () => renderClients());

function renderClients() {
  renderStatusTabs();
  const q = $('#clientSearch').value.trim().toLowerCase();
  const list = [...state.clients.values()]
    .filter((c) => state.statusFilter === 'todos' || c.status === state.statusFilter)
    .filter((c) => !q || `${c.business.name} ${c.business.address} ${c.business.type} ${c.notes}`.toLowerCase().includes(q))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  $('#clientsList').innerHTML = list.length
    ? list.map((c) => businessCard(c.business, { mode: 'client' })).join('')
    : `<div class="empty">${state.clients.size ? 'No hay clientes con este filtro.' : 'Aún no has guardado ningún negocio. Usa el <a href="#buscador">Buscador</a> y pulsa "Guardar".'}</div>`;
}

function renderFavorites() {
  const list = [...state.clients.values()].filter((c) => c.favorite);
  $('#favList').innerHTML = list.length
    ? list.map((c) => businessCard(c.business, { mode: 'client' })).join('')
    : '<div class="empty">No tienes favoritos. Pulsa la estrella ★ en cualquier negocio para añadirlo.</div>';
}

$('#exportBtn').addEventListener('click', () => {
  const rows = [['Nombre', 'Tipo', 'Estado', 'Favorito', 'Puntuación', 'Teléfono', 'Email', 'Web', 'Dirección', 'Google Maps', 'Oportunidades', 'Notas']];
  for (const c of state.clients.values()) {
    const b = c.business;
    rows.push([b.name, b.type, STATUS[c.status], c.favorite ? 'Sí' : 'No', b.evaluation?.score ?? '', b.phone, (b.emails || []).join(' '), b.website, b.address, b.mapsUrl,
      (b.evaluation?.tags || []).map((t) => t.label).join(' | '), c.notes]);
  }
  const csv = '﻿' + rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `mis-clientes-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------- Configuración ----------
function badge(el, ok) { el.textContent = ok ? 'Configurada' : 'Sin configurar'; el.className = `badge ${ok ? 'ok' : 'no'}`; }

async function loadSettings() {
  try {
    state.settings = await api('/api/settings');
  } catch { return; }
  const s = state.settings;
  $('#setupAlert').hidden = s.googleConfigured;
  $('#configDot').hidden = s.googleConfigured && s.anthropicConfigured;
}

async function loadSettingsForm() {
  await loadSettings();
  const s = state.settings;
  if (!s) return;
  badge($('#gStatus'), s.googleConfigured);
  badge($('#aStatus'), s.anthropicConfigured);
  $('#gKey').value = '';
  $('#aKey').value = '';
  $('#gKey').placeholder = s.googleConfigured ? `Guardada (${s.googleKeyHint}). Escribe otra para cambiarla` : 'Pega aquí tu clave de Google';
  $('#aKey').placeholder = s.anthropicConfigured ? `Guardada (${s.anthropicKeyHint}). Escribe otra para cambiarla` : 'Pega aquí tu clave de Anthropic';
  $('#maxReq').value = s.maxGoogleRequests;
  $('#model').value = s.model;
  $('#userName').value = s.userName;
  $('#userService').value = s.userService;
}

$('#configForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/settings', {
      method: 'POST',
      body: {
        googleApiKey: $('#gKey').value,
        anthropicApiKey: $('#aKey').value,
        maxGoogleRequests: $('#maxReq').value,
        model: $('#model').value,
        userName: $('#userName').value,
        userService: $('#userService').value,
      },
    });
    await loadSettingsForm();
    toast('Configuración guardada');
  } catch (err) { toast(err.message, 4000); }
});

$$('[data-clear]').forEach((b) => b.addEventListener('click', async () => {
  const which = b.dataset.clear;
  if (!confirm(`¿Borrar la clave de ${which === 'google' ? 'Google' : 'Anthropic'}?`)) return;
  await api('/api/settings', { method: 'POST', body: which === 'google' ? { clearGoogle: true } : { clearAnthropic: true } });
  await loadSettingsForm();
  toast('Clave borrada');
}));

$('#testBtn').addEventListener('click', async () => {
  const out = $('#testResult');
  out.innerHTML = '<div class="loading-box"><span class="spinner"></span> Probando conexiones…</div>';
  try {
    const r = await api('/api/settings/test', { method: 'POST' });
    out.innerHTML = [['Google Places', r.google], ['Anthropic', r.anthropic]]
      .map(([n, x]) => `<div class="alert ${x.ok ? 'ok' : 'err'}"><b>${n}:</b> ${esc(x.message)}</div>`).join('');
  } catch (err) {
    out.innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
  }
});

// ---------- Inicio ----------
(async function init() {
  await Promise.all([loadSettings(), loadClients()]);
  route();
  renderResults();
  renderSummary(state.lastSummary);
})();
