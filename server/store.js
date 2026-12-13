// Almacenamiento de clientes guardados en data/clients.json (escritura atómica).
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const FILE = path.join(DATA_DIR, 'clients.json');
export const STATUSES = ['pendiente', 'llamado', 'interesado', 'no_interesado', 'cliente'];

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!Array.isArray(cache)) cache = [];
  } catch {
    cache = [];
  }
  return cache;
}

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  fs.renameSync(tmp, FILE);
}

export function listClients() {
  return [...load()].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function getClient(id) {
  return load().find((c) => c.id === id) || null;
}

export function upsertClient({ business, status, notes, favorite, callPrep }) {
  if (!business || typeof business.id !== 'string' || !business.id) throw new Error('Negocio no válido');
  const list = load();
  const now = new Date().toISOString();
  let item = list.find((c) => c.id === business.id);
  if (!item) {
    item = { id: business.id, business, status: 'pendiente', notes: '', favorite: false, callPrep: null, createdAt: now };
    list.push(item);
  } else {
    item.business = business;
  }
  if (status !== undefined) item.status = STATUSES.includes(status) ? status : item.status;
  if (notes !== undefined) item.notes = String(notes).slice(0, 10000);
  if (favorite !== undefined) item.favorite = Boolean(favorite);
  if (callPrep !== undefined) item.callPrep = callPrep;
  item.updatedAt = now;
  persist();
  return item;
}

export function updateClient(id, patch) {
  const item = load().find((c) => c.id === id);
  if (!item) return null;
  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) throw new Error('Estado no válido');
    item.status = patch.status;
  }
  if (patch.notes !== undefined) item.notes = String(patch.notes).slice(0, 10000);
  if (patch.favorite !== undefined) item.favorite = Boolean(patch.favorite);
  if (patch.callPrep !== undefined) item.callPrep = patch.callPrep;
  item.updatedAt = new Date().toISOString();
  persist();
  return item;
}

export function deleteClient(id) {
  const list = load();
  const i = list.findIndex((c) => c.id === id);
  if (i === -1) return false;
  list.splice(i, 1);
  persist();
  return true;
}
