// Inteligencia artificial (Claude) para describir negocios y preparar llamadas.
// Solo recibe datos reales recogidos de Google Places y de la web del negocio.
import Anthropic from '@anthropic-ai/sdk';

export class AIError extends Error {}

function client(apiKey) {
  return new Anthropic({ apiKey, maxRetries: 3, timeout: 120_000 });
}

function explain(e) {
  if (e instanceof Anthropic.AuthenticationError) return 'La clave de Anthropic no es válida. Revísala en Configuración.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'La clave de Anthropic no tiene permiso para usar este modelo.';
  if (e instanceof Anthropic.NotFoundError) return 'El modelo configurado no existe. Revísalo en Configuración.';
  if (e instanceof Anthropic.RateLimitError) return 'Se ha alcanzado el límite de uso de la API de Anthropic. Espera un momento.';
  if (e instanceof Anthropic.APIConnectionError) return 'No se pudo conectar con la API de Anthropic.';
  if (e instanceof Anthropic.APIError) return `Error de la API de Anthropic (${e.status ?? '?'}): ${e.message}`;
  return e.message || String(e);
}

async function askJSON({ apiKey, model, system, prompt, schema, effort = 'low' }) {
  const params = {
    model,
    max_tokens: 8000,
    system,
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: prompt }],
  };
  let response;
  try {
    // Con "fallbacks", si el modelo rechaza la petición, la API la repite automáticamente con otro modelo.
    response = await client(apiKey).beta.messages.create({
      ...params,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  } catch (e) {
    // Si el modelo elegido no admite esa opción, se repite la petición normal.
    if (e instanceof Anthropic.BadRequestError) {
      try {
        response = await client(apiKey).messages.create(params);
      } catch (e2) {
        throw new AIError(explain(e2));
      }
    } else {
      throw new AIError(explain(e));
    }
  }
  if (response.stop_reason === 'refusal') throw new AIError('La IA no ha podido generar este contenido.');
  if (response.stop_reason === 'max_tokens') throw new AIError('La respuesta de la IA se cortó. Inténtalo de nuevo.');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new AIError('La IA devolvió una respuesta con formato inesperado.');
  }
}

// Solo los datos que se pasan a la IA: así no puede "ver" nada que no hayamos comprobado.
export function factsFor(business, analysis, evaluation) {
  return {
    nombre: business.name,
    tipo_en_google: business.type || null,
    categorias_google: business.types?.slice(0, 6),
    direccion: business.address,
    valoracion_google: business.rating,
    numero_resenas: business.ratingCount,
    nivel_precios: business.priceLevel || null,
    resumen_de_google: business.editorialSummary || null,
    tiene_web: analysis.hasWebsite,
    url_web: business.website || null,
    web_es_solo_red_social: analysis.socialOnly || null,
    web_revisada: analysis.checked,
    error_al_abrir_web: analysis.error || null,
    titulo_web: analysis.title || null,
    descripcion_meta_web: analysis.description || null,
    titulo_principal_web: analysis.h1 || null,
    texto_web_extracto: analysis.excerpt ? analysis.excerpt.slice(0, 1200) : null,
    redes_sociales_encontradas: Object.keys(analysis.socials || {}),
    reservas_online_detectadas: analysis.bookingDetected,
    oportunidades_comprobadas: evaluation.tags.map((t) => `${t.label}: ${t.detail}`),
    aspectos_no_verificados: evaluation.unverified,
  };
}

const DESCRIBE_SYSTEM = `Eres un asistente comercial para un profesional que vende diseño y creación de páginas web a pequeños negocios en España.
Escribes en español de España, natural y directo, sin frases hechas de marketing.
Regla principal: usa SOLO los datos que se te dan. No inventes especialidades, público, ubicación turística, horarios, años de antigüedad ni nada que no esté en los datos.
Si deduces algo (por ejemplo, el tipo de cocina a partir del texto de su web), debe salir claramente de los datos.
Si los datos son escasos (solo nombre, dirección y categoría), dilo con claridad en la descripción: "Hay pocos datos públicos sobre este negocio…" y marca datos_suficientes como false.`;

const DESCRIBE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['descripcion', 'por_que_necesita_web', 'datos_suficientes'],
  properties: {
    descripcion: { type: 'string', description: '2 a 3 frases: qué es el negocio y qué se sabe de él, útil para preparar una llamada.' },
    por_que_necesita_web: { type: 'string', description: '1 o 2 frases: qué podría aportarle una web, basado en las oportunidades comprobadas y su tipo de negocio. Si su web ya parece buena, dilo.' },
    datos_suficientes: { type: 'boolean' },
  },
};

export async function describeBusiness({ apiKey, model, business, analysis, evaluation }) {
  const facts = factsFor(business, analysis, evaluation);
  return askJSON({
    apiKey,
    model,
    system: DESCRIBE_SYSTEM,
    schema: DESCRIBE_SCHEMA,
    effort: 'low',
    prompt: `Datos reales del negocio (JSON):\n${JSON.stringify(facts, null, 2)}\n\nEscribe la descripción breve y por qué podría necesitar una página web.`,
  });
}

const CALL_SYSTEM = `Preparas llamadas comerciales para un profesional independiente que ofrece {SERVICIO}.
Escribes en español de España, en un tono cercano y respetuoso, como una conversación real entre personas del mismo barrio. Nada de telemarketing: sin frases enlatadas, sin presión, sin exagerar.
Usa SOLO los datos proporcionados. No inventes datos del negocio. Si algo no está verificado, no lo afirmes: puedes preguntarlo.
Habla de beneficios concretos para ese tipo de negocio (por ejemplo, carta digital y reservas para un restaurante, citas online para una peluquería), sin prometer resultados numéricos.`;

const CALL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['introduccion', 'frase_inicio', 'como_ayuda', 'propuesta', 'pregunta_interes', 'si_dice_que_no'],
  properties: {
    introduccion: { type: 'string', description: 'Resumen para mí (2-3 frases) de lo que sé de este negocio antes de llamar.' },
    frase_inicio: { type: 'string', description: 'Lo primero que diré al llamar: presentarme y el motivo, de forma natural (2-3 frases).' },
    como_ayuda: { type: 'string', description: 'Cómo una web podría ayudar a este negocio concreto (2-4 frases).' },
    propuesta: { type: 'string', description: 'Propuesta adaptada: qué incluiría su web (secciones/funciones concretas).' },
    pregunta_interes: { type: 'string', description: 'Una pregunta abierta para despertar su interés.' },
    si_dice_que_no: { type: 'string', description: 'Cómo cerrar con amabilidad si no le interesa, dejando la puerta abierta.' },
  },
};

export async function prepareCall({ apiKey, model, business, analysis, evaluation, userName, userService }) {
  const facts = factsFor(business, analysis, evaluation);
  return askJSON({
    apiKey,
    model,
    system: CALL_SYSTEM.replace('{SERVICIO}', userService || 'diseño y creación de páginas web'),
    schema: CALL_SCHEMA,
    effort: 'medium',
    prompt: `Me llamo ${userName || '[tu nombre]'}.\nDatos reales del negocio al que voy a llamar (JSON):\n${JSON.stringify(facts, null, 2)}\n\nPuntuación de oportunidad calculada: ${evaluation.score}/10 (${evaluation.explanation})\n\nPrepara la llamada.`,
  });
}

export async function testAnthropic(apiKey, model) {
  try {
    const m = await client(apiKey).models.retrieve(model);
    return { ok: true, message: `Conexión correcta. Modelo disponible: ${m.display_name || m.id}.` };
  } catch (e) {
    return { ok: false, message: explain(e) };
  }
}
