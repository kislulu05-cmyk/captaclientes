// Configuración y claves API. Se guardan SOLO en el servidor (data/config.json, permisos 600).
// Nunca se envían completas al navegador: solo se devuelve si están configuradas y sus 4 últimos caracteres.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const FILE = path.join(DATA_DIR, 'config.json');

const DEFAULTS = {
  googleApiKey: '',
  anthropicApiKey: '',
  model: 'claude-opus-5-5',
  maxGoogleRequests: 60,
  userName: '',
  userService: 'diseño y creación de páginas web',
};

function readFile() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

export function getConfig() {
  const stored = readFile();
  const cfg = { ...DEFAULTS, ...stored };
  // Las variables de entorno sirven como alternativa si no hay clave guardada.
  if (!cfg.googleApiKey && process.env.GOOGLE_PLACES_API_KEY) cfg.googleApiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!cfg.anthropicApiKey && process.env.ANTHROPIC_API_KEY) cfg.anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  return cfg;
}

function hint(key) {
  return key ? `••••${key.slice(-4)}` : '';
}

export function publicConfig() {
  const c = getConfig();
  return {
    googleConfigured: Boolean(c.googleApiKey),
    googleKeyHint: hint(c.googleApiKey),
    anthropicConfigured: Boolean(c.anthropicApiKey),
    anthropicKeyHint: hint(c.anthropicApiKey),
    model: c.model,
    maxGoogleRequests: c.maxGoogleRequests,
    userName: c.userName,
    userService: c.userService,
  };
}

export function saveConfig(input) {
  const stored = readFile();
  const next = { ...DEFAULTS, ...stored };
  // Una clave vacía significa "no cambiar"; para borrarla se usa el flag clear*.
  if (typeof input.googleApiKey === 'string' && input.googleApiKey.trim()) next.googleApiKey = input.googleApiKey.trim();
  if (typeof input.anthropicApiKey === 'string' && input.anthropicApiKey.trim()) next.anthropicApiKey = input.anthropicApiKey.trim();
  if (input.clearGoogle) next.googleApiKey = '';
  if (input.clearAnthropic) next.anthropicApiKey = '';
  if (typeof input.model === 'string' && /^[a-z0-9.\-]{3,60}$/.test(input.model.trim())) next.model = input.model.trim();
  const max = Number(input.maxGoogleRequests);
  if (Number.isFinite(max) && max >= 1 && max <= 500) next.maxGoogleRequests = Math.round(max);
  if (typeof input.userName === 'string') next.userName = input.userName.trim().slice(0, 80);
  if (typeof input.userService === 'string') next.userService = input.userService.trim().slice(0, 160);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  try { fs.chmodSync(FILE, 0o600); } catch { /* Windows */ }
  return publicConfig();
}
