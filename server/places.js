// Búsqueda de negocios REALES con Google Places API (New) - Text Search.
// Google devuelve como máximo 20 resultados por página y 60 por consulta (3 páginas).
// Para conseguir más, la zona se divide en cuadrículas (búsqueda por zonas) y se
// subdivide de nuevo cada cuadrícula que llega al tope de 60.

// PLACES_ENDPOINT solo se usa en las pruebas automáticas.
const endpoint = () => process.env.PLACES_ENDPOINT || 'https://places.googleapis.com/v1/places:searchText';

const PLACE_FIELDS = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.shortFormattedAddress',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.types',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.editorialSummary',
  'places.priceLevel',
  'places.location',
];

export class PlacesError extends Error {
  constructor(message, { status, fatal = false } = {}) {
    super(message);
    this.status = status;
    this.fatal = fatal;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function explainGoogleError(status, body) {
  const msg = body?.error?.message || '';
  const reason = body?.error?.details?.find?.((d) => d.reason)?.reason || body?.error?.status || '';
  if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(msg + reason)) {
    return new PlacesError('La clave de Google no es válida. Revísala en Configuración.', { status, fatal: true });
  }
  if (status === 403) {
    if (/billing/i.test(msg)) return new PlacesError('Google Places requiere tener la facturación activada en tu proyecto de Google Cloud.', { status, fatal: true });
    if (/not been used|disabled|SERVICE_DISABLED/i.test(msg + reason)) {
      return new PlacesError('La API "Places API (New)" no está activada en tu proyecto de Google Cloud. Actívala y vuelve a intentarlo.', { status, fatal: true });
    }
    return new PlacesError(`Google ha rechazado la petición (403): ${msg || 'permiso denegado'}. Revisa las restricciones de la clave.`, { status, fatal: true });
  }
  if (status === 429) return new PlacesError('Se ha alcanzado el límite de peticiones o la cuota de Google Places. Espera un poco o revisa tu cuota.', { status, fatal: true });
  return new PlacesError(`Error de Google Places (${status}): ${msg || 'respuesta inesperada'}`, { status, fatal: status >= 400 && status < 500 });
}

export function createPlacesClient(apiKey, { maxRequests = 60, fetchImpl = fetch } = {}) {
  let requests = 0;

  async function call(body, fieldMask) {
    if (requests >= maxRequests) throw new PlacesError('LIMIT', { fatal: false });
    let attempt = 0;
    while (true) {
      requests++;
      let res;
      try {
        res = await fetchImpl(endpoint(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': fieldMask,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20000),
        });
      } catch (e) {
        if (attempt < 2) { attempt++; await sleep(800 * attempt); continue; }
        throw new PlacesError(`No se pudo conectar con Google Places: ${e.message}`, { fatal: true });
      }
      const json = await res.json().catch(() => ({}));
      if (res.ok) return json;
      // Reintento con espera para límites temporales y errores del servidor.
      if ((res.status === 429 || res.status >= 500) && attempt < 2 && requests < maxRequests) {
        attempt++;
        await sleep(1500 * attempt);
        continue;
      }
      throw explainGoogleError(res.status, json);
    }
  }

  // Obtiene el área (viewport) de la ubicación para poder dividirla en zonas.
  async function geocode(location) {
    const json = await call(
      { textQuery: location, languageCode: 'es', pageSize: 1 },
      'places.viewport,places.location,places.formattedAddress',
    );
    const p = json.places?.[0];
    if (!p) return null;
    if (p.viewport?.low && p.viewport?.high) return { viewport: p.viewport, address: p.formattedAddress };
    if (p.location) {
      const d = 0.05; // ~5 km si Google no devuelve área
      return {
        address: p.formattedAddress,
        viewport: {
          low: { latitude: p.location.latitude - d, longitude: p.location.longitude - d },
          high: { latitude: p.location.latitude + d, longitude: p.location.longitude + d },
        },
      };
    }
    return null;
  }

  // Recorre hasta 3 páginas de una consulta. Devuelve los lugares y si se llegó al tope.
  async function* paginate(baseBody) {
    let pageToken;
    let total = 0;
    for (let page = 0; page < 3; page++) {
      const body = { ...baseBody, languageCode: 'es', pageSize: 20 };
      if (pageToken) body.pageToken = pageToken;
      const json = await call(body, `${PLACE_FIELDS.join(',')},nextPageToken`);
      const places = json.places || [];
      total += places.length;
      yield places;
      pageToken = json.nextPageToken;
      if (!pageToken) return { saturated: false, total };
      // Google recomienda una pequeña pausa antes de usar el token de la página siguiente.
      await sleep(300);
    }
    return { saturated: total >= 60, total };
  }

  /**
   * Generador de lotes de lugares. Quien lo consume deja de pedir cuando tiene bastantes.
   * onEvent recibe mensajes de progreso.
   */
  async function* search({ query, location, onEvent = () => {} }) {
    // Fase 1: consulta directa "tipo en ubicación".
    onEvent(`Buscando "${query}" en ${location}…`);
    try {
      const it = paginate({ textQuery: `${query} en ${location}` });
      let r;
      while (!(r = await it.next()).done) yield r.value;
    } catch (e) {
      if (e.message === 'LIMIT') return;
      throw e;
    }

    // Fase 2: búsqueda por zonas.
    let area;
    try {
      area = await geocode(location);
    } catch (e) {
      if (e.message === 'LIMIT') return;
      throw e;
    }
    if (!area) {
      onEvent('No se pudo delimitar la zona para ampliar la búsqueda.');
      return;
    }
    const queue = splitRect(area.viewport, 3).map((rect) => ({ rect, depth: 1 }));
    let zoneIndex = 0;
    while (queue.length) {
      const { rect, depth } = queue.shift();
      zoneIndex++;
      onEvent(`Ampliando búsqueda por zonas (zona ${zoneIndex})…`);
      try {
        const it = paginate({ textQuery: query, locationRestriction: { rectangle: rect } });
        let r;
        while (!(r = await it.next()).done) yield r.value;
        if (r.value?.saturated && depth < 3) {
          queue.push(...splitRect(rect, 2).map((sub) => ({ rect: sub, depth: depth + 1 })));
        }
      } catch (e) {
        if (e.message === 'LIMIT') return;
        throw e;
      }
    }
  }

  return {
    search,
    geocode,
    get requests() { return requests; },
    get limitReached() { return requests >= maxRequests; },
  };
}

export function splitRect(rect, n) {
  const { low, high } = rect;
  const dLat = (high.latitude - low.latitude) / n;
  const dLng = (high.longitude - low.longitude) / n;
  const out = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out.push({
        low: { latitude: low.latitude + i * dLat, longitude: low.longitude + j * dLng },
        high: { latitude: low.latitude + (i + 1) * dLat, longitude: low.longitude + (j + 1) * dLng },
      });
    }
  }
  return out;
}

// Normaliza un lugar de Google al formato que usa la aplicación.
export function normalizePlace(p) {
  return {
    id: p.id,
    name: p.displayName?.text || 'Sin nombre',
    type: p.primaryTypeDisplayName?.text || '',
    primaryType: p.primaryType || '',
    types: p.types || [],
    address: p.formattedAddress || '',
    shortAddress: p.shortFormattedAddress || '',
    phone: p.nationalPhoneNumber || p.internationalPhoneNumber || '',
    internationalPhone: p.internationalPhoneNumber || '',
    website: p.websiteUri || '',
    mapsUrl: p.googleMapsUri || `https://www.google.com/maps/place/?q=place_id:${p.id}`,
    rating: p.rating ?? null,
    ratingCount: p.userRatingCount ?? 0,
    businessStatus: p.businessStatus || '',
    editorialSummary: p.editorialSummary?.text || '',
    priceLevel: p.priceLevel || '',
    location: p.location || null,
    source: 'Google Places',
  };
}
