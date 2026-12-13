// Pruebas automáticas. Usan un servidor local que imita a Google Places y unas webs de prueba,
// para comprobar la lógica (paginación, búsqueda por zonas, análisis de webs, filtros, guardado)
// sin gastar cuota. Estos datos de prueba NUNCA se usan en la aplicación real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

process.env.ALLOW_PRIVATE_FETCH = '1';
const { analyzeWebsite, evaluateOpportunity, matchesFilter } = await import('../server/analyzer.js');
const { createPlacesClient, normalizePlace, splitRect } = await import('../server/places.js');

const SITES = {
  '/antigua': `<html><head><title>Bar Pepe</title><meta name="generator" content="Joomla! 1.5 - Open Source"></head><body>
    <table><tr><td><font face="Arial">Bienvenidos</font></td></tr></table><table></table><table></table><table></table><table></table><table></table>
    <font>a</font><font>b</font><font>c</font><script src="/js/jquery-1.8.3.min.js"></script>
    <p>Bar Pepe, tapas caseras desde 1985.</p><p>© 2014 Bar Pepe</p><a href="mailto:barpepe@gmail.com">Escríbenos</a></body></html>`,
  '/moderna': `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Clínica Sonrisa</title>
    <meta name="description" content="Clínica dental en el centro"></head><body><h1>Clínica Dental Sonrisa</h1>
    ${'<p>Implantes, ortodoncia invisible y odontología general con un equipo de profesionales cualificados. </p>'.repeat(20)}
    <a href="https://www.doctoralia.es/clinica-sonrisa">Pide cita online</a><a href="https://instagram.com/clinicasonrisa">IG</a>
    <a href="https://www.facebook.com/sharer/sharer.php?u=x">compartir</a><a href="/contacto">Contacto</a>
    <footer>© 2019 - ${new Date().getFullYear()} Clínica Sonrisa</footer></body></html>`,
  '/conpagina': `<html><head><meta name="viewport" content="width=device-width"><title>Taller</title></head><body>
    <p>Taller mecánico</p><a href="/aviso-legal">Aviso legal</a></body></html>`,
  '/aviso-legal': '<html><body>Titular: Taller SL. Contacto: info@tallerprueba.es</body></html>',
};

let fixture; let base;
let googleCalls = [];
before(async () => {
  fixture = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/places') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const b = JSON.parse(body);
        googleCalls.push({ body: b, key: req.headers['x-goog-api-key'], mask: req.headers['x-goog-fieldmask'] });
        res.setHeader('content-type', 'application/json');
        if (req.headers['x-goog-api-key'] === 'mala') {
          res.statusCode = 403;
          return res.end(JSON.stringify({ error: { message: 'Places API (New) has not been used in project 1 before or it is disabled.', status: 'PERMISSION_DENIED' } }));
        }
        if (b.pageSize === 1) {
          return res.end(JSON.stringify({ places: [{ formattedAddress: 'Zona', viewport: { low: { latitude: 36.4, longitude: -5.0 }, high: { latitude: 36.6, longitude: -4.8 } } }] }));
        }
        const page = Number(b.pageToken || 0);
        const zone = b.locationRestriction ? `z${b.locationRestriction.rectangle.low.latitude.toFixed(3)}_${b.locationRestriction.rectangle.low.longitude.toFixed(3)}` : 'main';
        const n = b.locationRestriction ? 5 : 20;
        const websites = [`${base}/antigua`, `${base}/moderna`, `${base}/conpagina`, '', 'https://www.instagram.com/negocio'];
        const places = Array.from({ length: n }, (_, i) => ({
          id: `${zone}_${page}_${i}`,
          displayName: { text: `Negocio ${zone} ${page}-${i}` },
          formattedAddress: 'Calle Falsa 1, Marbella',
          nationalPhoneNumber: '600 000 000',
          websiteUri: websites[i % 5] || undefined,
          googleMapsUri: 'https://maps.google.com/?cid=1',
          primaryType: 'restaurant',
          primaryTypeDisplayName: { text: 'Restaurante' },
          types: ['restaurant'],
          rating: 4.5,
          userRatingCount: 120,
          businessStatus: i === 7 ? 'CLOSED_PERMANENTLY' : 'OPERATIONAL',
        }));
        const out = { places };
        if (!b.locationRestriction && page < 2) out.nextPageToken = String(page + 1);
        res.end(JSON.stringify(out));
      });
      return;
    }
    const html = SITES[req.url];
    if (!html) { res.statusCode = 404; return res.end('no'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${fixture.address().port}`;
  process.env.PLACES_ENDPOINT = `${base}/places`;
});
after(() => fixture.close());

const biz = (website, extra = {}) => ({ id: 'x', name: 'N', type: 'Restaurante', primaryType: 'restaurant', types: ['restaurant'], website, rating: 4.6, ratingCount: 200, ...extra });

test('web antigua: detecta falta de viewport, copyright viejo, tecnología antigua, sin HTTPS y email', async () => {
  const b = biz(`${base}/antigua`);
  const a = await analyzeWebsite(b);
  assert.equal(a.checked, true);
  assert.equal(a.hasViewport, false);
  assert.equal(a.copyrightYear, 2014);
  assert.equal(a.https, false);
  assert.ok(a.oldTech.some((t) => t.includes('Joomla')));
  assert.ok(a.oldTech.some((t) => t.includes('jQuery 1.8')));
  assert.deepEqual(a.emails, ['barpepe@gmail.com']);
  const ev = evaluateOpportunity(b, a, 'restaurantes');
  const codes = ev.tags.map((t) => t.code);
  for (const c of ['no_movil', 'web_antigua', 'poco_profesional', 'poca_info', 'sin_reservas']) assert.ok(codes.includes(c), c);
  assert.equal(ev.score, 10);
  assert.ok(matchesFilter(ev, 'web_antigua'));
  assert.ok(!matchesFilter(ev, 'sin_web'));
});

test('web moderna: sin problemas inventados, reservas y redes detectadas, puntuación baja', async () => {
  const b = biz(`${base}/moderna`, { type: 'Dentista', primaryType: 'dentist', types: ['dentist'] });
  const a = await analyzeWebsite(b);
  assert.equal(a.hasViewport, true);
  assert.equal(a.bookingDetected, true);
  assert.ok(a.bookingProviders.includes('doctoralia'));
  assert.equal(a.socials.instagram, 'https://instagram.com/clinicasonrisa');
  assert.equal(a.socials.facebook, undefined, 'los enlaces de "compartir" no cuentan como red social');
  // La web de prueba se sirve por http://, así que lo único que debe señalar es la falta de HTTPS.
  const ev = evaluateOpportunity(b, a);
  assert.deepEqual(ev.tags.map((t) => t.code), ['poco_profesional']);
  assert.match(ev.tags[0].detail, /HTTPS/);
  const evHttps = evaluateOpportunity(b, { ...a, https: true });
  assert.equal(evHttps.tags.length, 0);
  assert.ok(evHttps.score <= 2);
  assert.ok(!matchesFilter(evHttps, 'mejorable'));
});

test('busca el email en la página de aviso legal si no está en la portada', async () => {
  const a = await analyzeWebsite(biz(`${base}/conpagina`));
  assert.deepEqual(a.emails, ['info@tallerprueba.es']);
  assert.equal(a.pagesChecked.length, 2);
});

test('sin web y solo Instagram; web rota se marca como no accesible, sin inventar más problemas', async () => {
  const none = biz('');
  const evNone = evaluateOpportunity(none, await analyzeWebsite(none));
  assert.equal(evNone.tags[0].code, 'sin_web');
  assert.ok(evNone.unverified.length > 0);
  const ig = biz('https://www.instagram.com/barpepe');
  const aIg = await analyzeWebsite(ig);
  assert.equal(aIg.socialOnly, 'instagram');
  assert.ok(matchesFilter(evaluateOpportunity(ig, aIg), 'sin_web'));
  const broken = biz(`${base}/no-existe`);
  const aB = await analyzeWebsite(broken);
  assert.equal(aB.checked, false);
  const evB = evaluateOpportunity(broken, aB);
  assert.deepEqual(evB.tags.map((t) => t.code), ['web_no_accesible']);
  assert.ok(evB.unverified.some((u) => u.includes('no verificados')));
});

test('Google Places: pagina (3 páginas), luego busca por zonas y respeta el límite de consultas', async () => {
  googleCalls = [];
  const client = createPlacesClient('clave', { maxRequests: 8 });
  const got = [];
  for await (const batch of client.search({ query: 'restaurantes', location: 'Marbella' })) got.push(...batch);
  assert.equal(client.requests, 8);
  assert.equal(googleCalls[0].body.textQuery, 'restaurantes en Marbella');
  assert.equal(googleCalls[1].body.pageToken, '1');
  assert.ok(googleCalls[0].mask.includes('nextPageToken'));
  assert.equal(googleCalls[3].body.pageSize, 1, 'geocodifica la zona tras agotar las 3 páginas');
  assert.ok(googleCalls[4].body.locationRestriction.rectangle);
  assert.equal(got.length, 60 + 4 * 5);
  assert.equal(new Set(got.map((p) => p.id)).size, got.length);
});

test('Google Places: error de API desactivada se explica en español', async () => {
  const client = createPlacesClient('mala', { maxRequests: 5 });
  await assert.rejects(async () => { for await (const _ of client.search({ query: 'a', location: 'b' })); }, /no está activada/);
});

test('splitRect y normalizePlace', () => {
  const cells = splitRect({ low: { latitude: 0, longitude: 0 }, high: { latitude: 3, longitude: 3 } }, 3);
  assert.equal(cells.length, 9);
  assert.deepEqual(cells[4], { low: { latitude: 1, longitude: 1 }, high: { latitude: 2, longitude: 2 } });
  const n = normalizePlace({ id: 'abc', displayName: { text: 'Hola' } });
  assert.equal(n.name, 'Hola');
  assert.ok(n.mapsUrl.includes('abc'));
});

test('servidor completo: búsqueda en streaming, cantidad exacta, filtros y gestión de clientes', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const port = 3900 + Math.floor(Math.random() * 90);
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir, GOOGLE_PLACES_API_KEY: 'clave', ANTHROPIC_API_KEY: '' };
  delete env.HTTPS_PROXY; delete env.HTTP_PROXY; delete env.https_proxy; delete env.http_proxy;
  const srv = spawn(process.execPath, ['server/index.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => srv.stdout.once('data', r));
  const url = `http://127.0.0.1:${port}`;
  try {
    const search = async (body) => {
      const r = await fetch(`${url}/api/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return (await r.text()).trim().split('\n').map((l) => JSON.parse(l));
    };
    let evs = await search({ query: 'restaurantes', location: 'Marbella', count: 50, filter: 'cualquiera' });
    let biz50 = evs.filter((e) => e.type === 'business');
    let done = evs.find((e) => e.type === 'done');
    assert.equal(biz50.length, 50);
    assert.equal(done.found, 50);
    assert.ok(evs.some((e) => e.type === 'warning'), 'avisa de que falta la clave de IA');
    assert.equal(biz50[0].data.ai, null, 'sin clave de IA no se inventa descripción');
    assert.ok(biz50.every((e) => e.data.businessStatus !== 'CLOSED_PERMANENTLY'));

    evs = await search({ query: 'restaurantes', location: 'Marbella', count: 10, filter: 'sin_web' });
    const sinWeb = evs.filter((e) => e.type === 'business');
    assert.equal(sinWeb.length, 10);
    assert.ok(sinWeb.every((e) => !e.data.website || e.data.analysis.socialOnly));

    evs = await search({ query: 'restaurantes', location: 'Marbella', count: 500, filter: 'web_antigua' });
    done = evs.find((e) => e.type === 'done');
    const antiguas = evs.filter((e) => e.type === 'business');
    assert.equal(done.found, antiguas.length);
    assert.ok(done.found < 500 && done.notes.some((n) => n.includes('límite') || n.includes('no ha devuelto')), 'indica cuántos se encontraron realmente');

    const b = biz50[0].data;
    let r = await fetch(`${url}/api/clients`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ business: b }) });
    assert.equal((await r.json()).status, 'pendiente');
    r = await fetch(`${url}/api/clients/${b.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'interesado', notes: 'Llamar el lunes', favorite: true }) });
    const upd = await r.json();
    assert.equal(upd.status, 'interesado');
    assert.equal(upd.notes, 'Llamar el lunes');
    r = await fetch(`${url}/api/clients/${b.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'inventado' }) });
    assert.equal(r.status, 400);
    const list = await (await fetch(`${url}/api/clients`)).json();
    assert.equal(list.length, 1);
    assert.ok(fs.readFileSync(path.join(dataDir, 'clients.json'), 'utf8').includes('Llamar el lunes'));

    r = await fetch(`${url}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicApiKey: 'sk-ant-secreta-1234' }) });
    const pub = await r.json();
    assert.equal(pub.anthropicKeyHint, '••••1234');
    assert.ok(!JSON.stringify(pub).includes('secreta'), 'la clave nunca vuelve al navegador');
    assert.equal(fs.statSync(path.join(dataDir, 'config.json')).mode & 0o777, 0o600);

    r = await fetch(`${url}/api/call-prep`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
    assert.equal(r.status, 400);
  } finally {
    srv.kill();
  }
});
