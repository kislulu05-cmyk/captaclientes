import express from 'express';
import { setGlobalDispatcher, EnvHttpProxyAgent } from 'undici';
import { PUBLIC_DIR } from './paths.js';
import { getConfig, publicConfig, saveConfig } from './config.js';
import { createPlacesClient, normalizePlace, PlacesError } from './places.js';
import { analyzeWebsite, evaluateOpportunity, matchesFilter } from './analyzer.js';
import { describeBusiness, prepareCall, testAnthropic, AIError } from './ai.js';
import { listClients, upsertClient, updateClient, deleteClient, getClient } from './store.js';

// Si el equipo usa un proxy (variables HTTPS_PROXY/HTTP_PROXY), respetarlo.
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

// Si la app se abre a internet, exigir contraseña.
if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !process.env.APP_PASSWORD) {
  console.error('Para publicar la app en internet tienes que poner una contraseña en APP_PASSWORD.');
  process.exit(1);
}

// Comprobación de salud para el hosting (no muestra datos).
app.get('/api/health', (req, res) => res.json({ ok: true }));

// Protección con contraseña (obligatoria si se publica en un servidor).
if (process.env.APP_PASSWORD) {
  app.use((req, res, next) => {
    const [, b64] = (req.headers.authorization || '').split(' ');
    const [, pass] = Buffer.from(b64 || '', 'base64').toString().split(':');
    if (pass === process.env.APP_PASSWORD) return next();
    res.set('WWW-Authenticate', 'Basic realm="CaptaClientes"').status(401).send('Acceso restringido');
  });
}

app.use(express.static(PUBLIC_DIR));

// ---------- Configuración ----------
app.get('/api/settings', (req, res) => res.json(publicConfig()));
app.post('/api/settings', (req, res) => res.json(saveConfig(req.body || {})));

app.post('/api/settings/test', async (req, res) => {
  const cfg = getConfig();
  const out = {};
  if (cfg.googleApiKey) {
    try {
      const places = createPlacesClient(cfg.googleApiKey, { maxRequests: 1 });
      const r = await places.geocode('Madrid, España');
      out.google = { ok: Boolean(r), message: r ? 'Conexión correcta con Google Places API (New).' : 'Google respondió, pero sin resultados.' };
    } catch (e) {
      out.google = { ok: false, message: e.message };
    }
  } else out.google = { ok: false, message: 'No hay clave de Google configurada.' };
  if (cfg.anthropicApiKey) out.anthropic = await testAnthropic(cfg.anthropicApiKey, cfg.model);
  else out.anthropic = { ok: false, message: 'No hay clave de Anthropic configurada.' };
  res.json(out);
});

// ---------- Búsqueda (respuesta en streaming NDJSON) ----------
const FILTERS = ['cualquiera', 'sin_web', 'web_antigua', 'poco_profesional', 'mejorable'];

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

app.post('/api/search', async (req, res) => {
  const query = String(req.body?.query || '').trim().slice(0, 100);
  const location = String(req.body?.location || '').trim().slice(0, 150);
  const count = Math.max(1, Math.min(500, Math.round(Number(req.body?.count) || 20)));
  const filter = FILTERS.includes(req.body?.filter) ? req.body.filter : 'cualquiera';
  if (!query || !location) return res.status(400).json({ error: 'Indica el tipo de negocio y la ubicación.' });

  const cfg = getConfig();
  if (!cfg.googleApiKey) return res.status(400).json({ error: 'Falta la clave de Google Places. Añádela en Configuración.' });

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  let closed = false;
  res.on('close', () => { closed = true; });
  const send = (obj) => { if (!closed) res.write(`${JSON.stringify(obj)}\n`); };

  const aiEnabled = Boolean(cfg.anthropicApiKey);
  if (!aiEnabled) send({ type: 'warning', message: 'No hay clave de IA configurada: se mostrarán los datos y el análisis, pero sin descripciones generadas por IA.' });

  const places = createPlacesClient(cfg.googleApiKey, { maxRequests: cfg.maxGoogleRequests });
  const seen = new Set();
  let candidates = 0;
  let accepted = 0;
  let discardedByFilter = 0;
  let closedBusinesses = 0;
  let aiErrors = 0;
  let fatalAiError = null;

  async function processOne(raw) {
    if (closed || accepted >= count) return;
    const business = normalizePlace(raw);
    if (business.businessStatus === 'CLOSED_PERMANENTLY') { closedBusinesses++; return; }
    // Atajo: con el filtro "sin web" no hace falta descargar webs propias.
    if (filter === 'sin_web' && business.website && !/instagram|facebook|fb\.com|tiktok|linktr\.ee|wa\.me|whatsapp/i.test(business.website)) {
      discardedByFilter++;
      return;
    }
    const analysis = await analyzeWebsite(business);
    const evaluation = evaluateOpportunity(business, analysis, query);
    if (!matchesFilter(evaluation, filter)) { discardedByFilter++; return; }
    if (accepted >= count || closed) return;
    accepted++;
    let ai = null;
    if (aiEnabled && !fatalAiError) {
      try {
        ai = await describeBusiness({ apiKey: cfg.anthropicApiKey, model: cfg.model, business, analysis, evaluation });
      } catch (e) {
        aiErrors++;
        ai = { error: e instanceof AIError ? e.message : 'No se pudo generar la descripción.' };
        if (/no es válida|no existe|permiso/.test(ai.error)) fatalAiError = ai.error;
      }
    } else if (fatalAiError) {
      ai = { error: fatalAiError };
    }
    send({
      type: 'business',
      data: {
        ...business,
        email: analysis.emails[0] || '',
        emails: analysis.emails,
        socials: analysis.socials,
        analysis,
        evaluation,
        ai,
        foundAt: new Date().toISOString(),
        searchQuery: query,
      },
    });
    send({ type: 'progress', found: accepted, requested: count, message: `${accepted} de ${count} negocios listos…` });
  }

  try {
    const gen = places.search({ query, location, onEvent: (m) => send({ type: 'progress', found: accepted, requested: count, message: m }) });
    for await (const batch of gen) {
      if (closed) break;
      const fresh = batch.filter((p) => p.id && !seen.has(p.id));
      fresh.forEach((p) => seen.add(p.id));
      candidates += fresh.length;
      if (fresh.length) send({ type: 'progress', found: accepted, requested: count, message: `Analizando ${fresh.length} negocios nuevos (revisando sus webs)…` });
      await pool(fresh, 6, processOne);
      if (accepted >= count) break;
    }
    const notes = [];
    if (accepted < count) {
      if (places.limitReached) notes.push(`Se alcanzó el límite de ${cfg.maxGoogleRequests} consultas a Google por búsqueda (puedes subirlo en Configuración).`);
      else notes.push('Google no ha devuelto más negocios para esta búsqueda y zona.');
    }
    if (discardedByFilter) notes.push(`${discardedByFilter} negocios encontrados no cumplían el filtro elegido y se descartaron.`);
    if (closedBusinesses) notes.push(`${closedBusinesses} negocios cerrados definitivamente se descartaron.`);
    if (aiErrors) notes.push(`La IA no pudo describir ${aiErrors} negocios${fatalAiError ? `: ${fatalAiError}` : ''}.`);
    send({ type: 'done', found: accepted, requested: count, candidates, googleRequests: places.requests, notes });
  } catch (e) {
    const message = e instanceof PlacesError ? e.message : `Error inesperado: ${e.message}`;
    send({ type: 'error', message, found: accepted, requested: count, googleRequests: places.requests });
  }
  res.end();
});

// ---------- Preparar llamada ----------
app.post('/api/call-prep', async (req, res) => {
  const b = req.body?.business;
  if (!b?.id || !b.analysis || !b.evaluation) return res.status(400).json({ error: 'Faltan los datos del negocio.' });
  const cfg = getConfig();
  if (!cfg.anthropicApiKey) return res.status(400).json({ error: 'Falta la clave de Anthropic (IA). Añádela en Configuración.' });
  try {
    const prep = await prepareCall({
      apiKey: cfg.anthropicApiKey,
      model: cfg.model,
      business: b,
      analysis: b.analysis,
      evaluation: b.evaluation,
      userName: cfg.userName,
      userService: cfg.userService,
    });
    const callPrep = { ...prep, createdAt: new Date().toISOString() };
    if (getClient(b.id)) updateClient(b.id, { callPrep });
    res.json({ callPrep });
  } catch (e) {
    res.status(502).json({ error: e instanceof AIError ? e.message : 'No se pudo preparar la llamada.' });
  }
});

// ---------- Clientes guardados ----------
app.get('/api/clients', (req, res) => res.json(listClients()));
app.post('/api/clients', (req, res) => {
  try { res.json(upsertClient(req.body || {})); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.patch('/api/clients/:id', (req, res) => {
  try {
    const item = updateClient(req.params.id, req.body || {});
    if (!item) return res.status(404).json({ error: 'Cliente no encontrado' });
    res.json(item);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete('/api/clients/:id', (req, res) => {
  if (!deleteClient(req.params.id)) return res.status(404).json({ error: 'Cliente no encontrado' });
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

app.listen(PORT, HOST, () => {
  console.log(`CaptaClientes funcionando en http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
