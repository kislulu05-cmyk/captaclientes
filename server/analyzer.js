// Análisis REAL de la web de cada negocio: se descarga la página y se comprueban señales concretas.
// Todo lo que no se puede comprobar se marca como "no verificado"; nunca se inventan problemas.
import dns from 'node:dns/promises';
import net from 'node:net';

const SOCIAL = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  tiktok: ['tiktok.com'],
  linkedin: ['linkedin.com'],
  twitter: ['twitter.com', 'x.com'],
  youtube: ['youtube.com', 'youtu.be'],
  whatsapp: ['wa.me', 'api.whatsapp.com', 'whatsapp.com'],
};
const LINK_PAGES = ['linktr.ee', 'linkin.bio', 'beacons.ai', 'lnk.bio', 'taplink.cc', 'linkr.bio'];
const FREE_HOSTS = [
  'wixsite.com', 'business.site', 'negocio.site', 'sites.google.com', 'jimdofree.com', 'jimdosite.com', 'jimdo.com',
  'webnode.es', 'webnode.com', 'webnode.page', 'blogspot.com', 'wordpress.com', 'godaddysites.com', 'site123.me',
  'weebly.com', 'yolasite.com', 'strikingly.com', 'mystrikingly.com', 'carrd.co', 'ueniweb.com', 'eatbu.com',
  'square.site', 'webflow.io', 'netlify.app', 'vercel.app', 'github.io', 'mozello.es', 'emyspot.com', 'wordpress.org',
];
const BOOKING_PROVIDERS = [
  'thefork', 'eltenedor', 'opentable', 'covermanager', 'resy.com', 'sevenrooms', 'booksy', 'treatwell', 'fresha',
  'doctoralia', 'calendly', 'simplybook', 'mindbody', 'glofox', 'bookitit', 'reservio', 'setmore', 'acuityscheduling',
  'zenchef', 'quandoo', 'resengo', 'dish.co', 'exploretock', 'gloriafood', 'flowww', 'koibox', 'salonized',
  'appointlet', 'youcanbook', 'meetmaker', 'restoo', 'tagme', 'bookingkit', 'cloudbeds', 'booking.com', 'mews.com',
  'wubook', 'clinic cloud', 'clinicminds', 'google.com/maps/reserve', 'reservewithgoogle',
];
const BOOKING_WORDS = /reserv(a|ar|e|as|ation)|book (now|a table|online)|booking|pide cita|pedir cita|cita previa|cita online|solicita(r)? cita|agenda(r)? (tu )?cita|appointment/i;

// Tipos de negocio en los que tener reservas/citas online suele ser útil.
const BOOKING_TYPES = /restaurant|cafe|bar|bakery|hair|barber|beauty|nail|spa|massage|dentist|dental|doctor|clinic|physio|veterinar|gym|fitness|yoga|pilates|car_repair|lodging|hotel|hostel|psycholog|podiatr|optic|tattoo|restaurante|cafeter|peluquer|barber|estética|estetica|clínica|clinica|gimnasio|taller|fisio|veterin|hotel|uñas|masaj/i;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}
function hostMatches(host, list) {
  return list.some((d) => host === d || host.endsWith(`.${d}`) || (d.includes('/') && host === d.split('/')[0]));
}
export function socialNetworkOf(url) {
  const h = hostOf(url);
  for (const [name, hosts] of Object.entries(SOCIAL)) if (hostMatches(h, hosts)) return name;
  if (hostMatches(h, LINK_PAGES)) return 'linktree';
  return null;
}

// Protección básica: no descargar direcciones de la red local.
async function isPrivateHost(hostname) {
  if (hostname === 'localhost' || hostname.endsWith('.local')) return true;
  let addrs = [];
  if (net.isIP(hostname)) addrs = [hostname];
  else {
    try { addrs = (await dns.lookup(hostname, { all: true })).map((a) => a.address); } catch { return false; }
  }
  return addrs.some((ip) =>
    /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) || ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip));
}

async function fetchPage(url, timeoutMs = 10000) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Protocolo no soportado');
  if (!process.env.ALLOW_PRIVATE_FETCH && await isPrivateHost(u.hostname)) throw new Error('Dirección privada bloqueada');
  const started = Date.now();
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'es-ES,es;q=0.9' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const ctype = res.headers.get('content-type') || '';
  // Leer como máximo ~1,5 MB.
  let html = '';
  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      html += decoder.decode(value, { stream: true });
      if (size > 1_500_000) { reader.cancel().catch(() => {}); break; }
    }
  }
  return { status: res.status, ok: res.ok, finalUrl: res.url || url, html, ctype, ms: Date.now() - started };
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&copy;/g, '©')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim();
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const EMAIL_BLOCK = /(sentry|wixpress|example\.|domain\.|dominio\.|email\.com$|tuemail|youremail|@2x|\.png$|\.jpe?g$|\.webp$|\.gif$|\.svg$|godaddy|ingest\.)/i;

function extractEmails(html) {
  const found = new Set();
  for (const m of html.matchAll(/mailto:([^"'?\s>]+)/gi)) found.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of visibleText(html).matchAll(EMAIL_RE)) found.add(m[0].toLowerCase());
  return [...found].filter((e) => !EMAIL_BLOCK.test(e) && e.length < 80).slice(0, 5);
}

function extractLinks(html, baseUrl) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try { out.push({ href: new URL(decodeEntities(m[1]), baseUrl).href, text: visibleText(m[2]).toLowerCase() }); } catch { /* */ }
  }
  return out;
}

function extractSocials(links) {
  const socials = {};
  for (const { href } of links) {
    const net = socialNetworkOf(href);
    if (!net || socials[net]) continue;
    // Evitar enlaces genéricos de "compartir".
    if (/sharer|share\?|intent\/tweet|\/plugins\//i.test(href)) continue;
    socials[net] = href;
  }
  return socials;
}

function meta(html, name) {
  const re = new RegExp(`<meta[^>]+(?:name|property)\\s*=\\s*["']${name}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  return tag ? decodeEntities(tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1] || '').trim() : '';
}

function copyrightYear(html) {
  const text = visibleText(html);
  let max = null;
  const re = /(?:©|\(c\)|copyright)[^0-9]{0,40}((?:19|20)\d{2})(?:\s*[-–—\/]\s*((?:19|20)\d{2}))?/gi;
  for (const m of text.matchAll(re)) {
    const y = Number(m[2] || m[1]);
    if (y >= 1995 && y <= new Date().getFullYear() + 1) max = Math.max(max ?? 0, y);
  }
  return max;
}

function detectOldTech(html, generator) {
  const old = [];
  const lower = html.toLowerCase();
  if (/<frameset|<frame\s/i.test(html)) old.push('usa marcos (frames), técnica de los años 2000');
  if (/\.swf\b|application\/x-shockwave-flash/i.test(html)) old.push('usa Flash, que ya no funciona en navegadores');
  if (/<marquee/i.test(html)) old.push('usa texto en movimiento <marquee>');
  if ((lower.match(/<font\b/g) || []).length > 3) old.push('usa etiquetas <font> antiguas');
  if ((lower.match(/<table\b/g) || []).length >= 6 && (lower.match(/<div\b/g) || []).length < 10) old.push('maquetación con tablas');
  const jq = html.match(/jquery[.-]?(?:min\.)?(1\.\d+(?:\.\d+)?)|jquery\/(1\.\d+(?:\.\d+)?)/i);
  if (jq) old.push(`usa jQuery ${jq[1] || jq[2]} (versión muy antigua)`);
  const g = generator.toLowerCase();
  const wp = g.match(/wordpress\s+(\d+)\.(\d+)/);
  if (wp && Number(wp[1]) < 5) old.push(`WordPress ${wp[1]}.${wp[2]} (versión antigua)`);
  const jm = g.match(/joomla!?\s*(\d+(?:\.\d+)?)/);
  if (jm && Number(jm[1]) < 4) old.push(`Joomla ${jm[1]} (versión sin soporte)`);
  const dr = g.match(/drupal\s+(\d+)/);
  if (dr && Number(dr[1]) < 8) old.push(`Drupal ${dr[1]} (versión sin soporte)`);
  if (/frontpage|dreamweaver|microsoft word|iweb/i.test(g)) old.push(`creada con ${generator}`);
  return old;
}

/** Analiza la web (si existe) de un negocio normalizado. */
export async function analyzeWebsite(business) {
  const a = {
    hasWebsite: Boolean(business.website),
    checked: false,
    url: business.website || '',
    finalUrl: '',
    status: null,
    error: '',
    https: null,
    hasViewport: null,
    copyrightYear: null,
    generator: '',
    oldTech: [],
    freeHost: false,
    socialOnly: null,
    bookingDetected: null,
    bookingProviders: [],
    wordCount: null,
    jsRendered: false,
    emails: [],
    socials: {},
    title: '',
    description: '',
    h1: '',
    excerpt: '',
    loadMs: null,
    pagesChecked: [],
  };
  if (!business.website) return a;

  const socialNet = socialNetworkOf(business.website);
  if (socialNet) {
    a.socialOnly = socialNet;
    a.socials[socialNet] = business.website;
    return a;
  }
  a.freeHost = hostMatches(hostOf(business.website), FREE_HOSTS);

  let page;
  try {
    page = await fetchPage(business.website);
  } catch (e) {
    a.error = e.name === 'TimeoutError' ? 'La web tardó más de 10 segundos en responder' : `No se pudo abrir la web (${e.cause?.code || e.message})`;
    return a;
  }
  a.status = page.status;
  a.finalUrl = page.finalUrl;
  a.loadMs = page.ms;
  a.pagesChecked.push(page.finalUrl);
  if (!page.ok) {
    a.error = `La web responde con error ${page.status}`;
    // 403 suele ser un bloqueo anti-robots: no lo tratamos como web rota segura.
    if (page.status === 403 || page.status === 429) a.error += ' (puede ser un bloqueo a visitas automáticas)';
    return a;
  }
  if (!/html|text\/plain|^$/i.test(page.ctype)) {
    a.error = `La dirección no devuelve una página web (${page.ctype})`;
    return a;
  }
  a.checked = true;
  const html = page.html;
  a.https = page.finalUrl.startsWith('https://');
  a.freeHost = a.freeHost || hostMatches(hostOf(page.finalUrl), FREE_HOSTS);
  // Si redirige a una red social, en realidad no tiene web propia.
  const redirectedSocial = socialNetworkOf(page.finalUrl);
  if (redirectedSocial) {
    a.socialOnly = redirectedSocial;
    a.socials[redirectedSocial] = page.finalUrl;
    a.checked = false;
    return a;
  }
  a.hasViewport = /<meta[^>]+name\s*=\s*["']?viewport/i.test(html);
  a.generator = meta(html, 'generator');
  a.title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  a.description = (meta(html, 'description') || meta(html, 'og:description')).slice(0, 400);
  a.h1 = visibleText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '').slice(0, 200);
  const text = visibleText(html);
  a.wordCount = text ? text.split(' ').length : 0;
  a.excerpt = text.slice(0, 1500);
  a.jsRendered = a.wordCount < 80 && /id=["'](root|app|__next|__nuxt)["']|<script[^>]+type=["']module/i.test(html);
  a.copyrightYear = copyrightYear(html);
  a.oldTech = detectOldTech(html, a.generator);

  const links = extractLinks(html, page.finalUrl);
  a.socials = { ...a.socials, ...extractSocials(links) };
  a.emails = extractEmails(html);

  const lower = html.toLowerCase();
  a.bookingProviders = BOOKING_PROVIDERS.filter((p) => lower.includes(p));
  a.bookingDetected = a.bookingProviders.length > 0 || BOOKING_WORDS.test(text) || links.some((l) => BOOKING_WORDS.test(l.text) || /reserv|booking|cita/i.test(l.href));

  // Si no hay email en la portada, revisar como mucho 2 páginas de contacto / aviso legal de la misma web.
  if (!a.emails.length) {
    const host = hostOf(page.finalUrl);
    const candidates = links
      .filter((l) => hostOf(l.href) === host && /contact|contacto|aviso-legal|aviso_legal|legal|about|quienes|nosotros/i.test(l.href + ' ' + l.text))
      .map((l) => l.href.split('#')[0])
      .filter((v, i, arr) => arr.indexOf(v) === i && v !== page.finalUrl)
      .slice(0, 2);
    for (const url of candidates) {
      try {
        const p2 = await fetchPage(url, 7000);
        if (!p2.ok) continue;
        a.pagesChecked.push(p2.finalUrl);
        a.emails = extractEmails(p2.html);
        const extraSocials = extractSocials(extractLinks(p2.html, p2.finalUrl));
        a.socials = { ...extraSocials, ...a.socials };
        if (a.emails.length) break;
      } catch { /* página secundaria opcional */ }
    }
  }
  return a;
}

/** Calcula oportunidades (etiquetas), puntuación 1-10 y explicación, solo a partir de datos comprobados. */
export function evaluateOpportunity(business, a, query = '') {
  const tags = [];
  const unverified = [];
  const reasons = [];
  let score = 2;
  const year = new Date().getFullYear();
  const typeText = `${business.primaryType} ${business.types.join(' ')} ${business.type} ${query}`;
  const bookingRelevant = BOOKING_TYPES.test(typeText);
  const active = business.ratingCount >= 50 && (business.rating ?? 0) >= 4;

  if (!a.hasWebsite) {
    tags.push({ code: 'sin_web', label: 'No tiene página web', verified: true, detail: 'Google Maps no tiene ninguna web registrada para este negocio.' });
    score += 5; reasons.push('no tiene web registrada en Google');
    unverified.push('Redes sociales: no se pueden comprobar porque no hay web enlazada (búscalas manualmente).');
  } else if (a.socialOnly) {
    const name = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linktree: 'una página de enlaces (tipo Linktree)', whatsapp: 'WhatsApp' }[a.socialOnly] || a.socialOnly;
    tags.push({ code: 'solo_redes', label: `Solo usa ${name.startsWith('una') ? 'enlaces' : name}`, verified: true, detail: `La "web" que aparece en Google Maps es ${name}, no una página propia.` });
    score += 5; reasons.push(`su única presencia online enlazada es ${name}`);
  } else if (!a.checked) {
    tags.push({ code: 'web_no_accesible', label: 'Web no accesible', verified: true, detail: `${a.error}. Comprobado en el momento de la búsqueda; puede ser un fallo temporal.` });
    score += 3; reasons.push('su web no se pudo abrir al comprobarla');
    unverified.push('Adaptación a móviles, antigüedad y sistema de reservas: no verificados (la web no se pudo abrir).');
  } else {
    if (a.hasViewport === false) {
      tags.push({ code: 'no_movil', label: 'No adaptada a móviles', verified: true, detail: 'La página no incluye la etiqueta "viewport", imprescindible para verse bien en el móvil.' });
      score += 3; reasons.push('su web no está preparada para móviles');
    }
    const oldYear = a.copyrightYear && a.copyrightYear <= year - 3;
    if (a.oldTech.length || oldYear) {
      const det = [...a.oldTech];
      if (oldYear) det.unshift(`el pie de página indica © ${a.copyrightYear}`);
      tags.push({ code: 'web_antigua', label: 'Web antigua', verified: true, detail: `Señales detectadas: ${det.join('; ')}.` });
      score += a.oldTech.length ? 2 : 1; reasons.push('hay señales de que la web es antigua');
    } else if (!a.copyrightYear) {
      unverified.push('Antigüedad de la web: no verificada (no aparece año de copyright).');
    }
    const unprof = [];
    if (a.freeHost) unprof.push('usa un dominio gratuito o de plataforma');
    if (a.https === false) unprof.push('no usa conexión segura (HTTPS)');
    if (unprof.length) {
      tags.push({ code: 'poco_profesional', label: 'Web poco profesional', verified: true, detail: `Su web ${unprof.join(' y ')}.` });
      score += a.freeHost ? 2 : 1; reasons.push(unprof.join(' y '));
    }
    if (a.jsRendered) {
      unverified.push('Cantidad de información: no verificada (la web se genera con JavaScript).');
    } else if (a.wordCount !== null && a.wordCount < 150) {
      tags.push({ code: 'poca_info', label: 'Poca información', verified: true, detail: `La página principal solo tiene unas ${a.wordCount} palabras de texto.` });
      score += 1; reasons.push('su web tiene muy poco contenido');
    }
    if (bookingRelevant) {
      if (a.bookingDetected === false) {
        tags.push({ code: 'sin_reservas', label: 'Sin reservas online', verified: true, detail: 'No se ha detectado ningún sistema de reservas o citas en la página principal (podría estar en otra sección).' });
        score += 1; reasons.push('no se ha visto sistema de reservas en su web');
      }
    }
  }
  if (!a.hasWebsite || a.socialOnly) {
    if (bookingRelevant) unverified.push('Sistema de reservas: no verificado (podría usar plataformas externas).');
  }

  if (active) { score += 1; reasons.push(`tiene buena reputación (${String(business.rating).replace('.', ',')}★, ${business.ratingCount} reseñas), señal de negocio activo`); }
  if (business.ratingCount === 0) unverified.push('Actividad del negocio: sin reseñas en Google, no se puede confirmar cuánto se mueve.');

  const strongSite = a.checked && tags.length === 0;
  if (strongSite) { score = 1; reasons.length = 0; reasons.push('su web parece moderna: se adapta a móviles y no se han encontrado problemas claros'); if (active) score = 2; }
  score = Math.max(1, Math.min(10, score));

  const explanation = `Puntuación ${score}/10 porque ${reasons.join(', ')}.`;
  return { tags, unverified, score, explanation, bookingRelevant };
}

export function matchesFilter(evalResult, filter) {
  const codes = new Set(evalResult.tags.map((t) => t.code));
  switch (filter) {
    case 'sin_web': return codes.has('sin_web') || codes.has('solo_redes');
    case 'web_antigua': return codes.has('web_antigua') || codes.has('no_movil');
    case 'poco_profesional': return codes.has('poco_profesional') || codes.has('poca_info') || codes.has('web_no_accesible') || codes.has('no_movil');
    case 'mejorable': return evalResult.tags.length > 0;
    default: return true;
  }
}
