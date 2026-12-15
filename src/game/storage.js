// Blueprint (design) storage in localStorage
import { Machine } from './machine.js';

const KEY = 'mechanica_blueprints_v1';

function readAll() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || '{}');
    return (d && typeof d === 'object') ? d : {};
  } catch { return {}; }
}
function writeAll(d) {
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* quota */ }
}

export function listBlueprints() {
  const all = readAll();
  return Object.entries(all).map(([id, b]) => ({ id, ...b }))
    .sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

export function saveBlueprint(name, desc, json, stats) {
  const all = readAll();
  const id = 'bp_' + Date.now().toString(36) + Math.floor(Math.random() * 999);
  const now = Date.now();
  all[id] = {
    name: (name || '設計図').slice(0, 40),
    desc: (desc || '').slice(0, 200),
    json,
    parts: stats?.count ?? 0,
    mass: stats?.mass ? Math.round(stats.mass) : 0,
    created: now, updated: now,
  };
  writeAll(all);
  return id;
}

export function loadBlueprint(id) {
  const b = readAll()[id];
  return b ? b.json : null;
}

export function deleteBlueprint(id) {
  const all = readAll();
  delete all[id];
  writeAll(all);
}

export function renameBlueprint(id, name, desc) {
  const all = readAll();
  if (!all[id]) return;
  if (name != null) all[id].name = name.slice(0, 40);
  if (desc != null) all[id].desc = desc.slice(0, 200);
  all[id].updated = Date.now();
  writeAll(all);
}

export function duplicateBlueprint(id) {
  const all = readAll();
  const b = all[id];
  if (!b) return null;
  const nid = 'bp_' + Date.now().toString(36) + Math.floor(Math.random() * 999);
  all[nid] = { ...b, name: b.name + ' のコピー', created: Date.now(), updated: Date.now() };
  writeAll(all);
  return nid;
}

export function clearAllBlueprints() { try { localStorage.removeItem(KEY); } catch {} }

// ---------- stage results (stars / best time) ----------
const RKEY = 'mechanica_results_v1';
export function loadResults() {
  try { return JSON.parse(localStorage.getItem(RKEY) || '{}') || {}; } catch { return {}; }
}
// returns true if this is a new best
export function saveResult(stageId, { stars, time, parts }) {
  const all = loadResults();
  const prev = all[stageId];
  const isBest = !prev || stars > prev.stars || (stars === prev.stars && time < prev.time);
  all[stageId] = {
    stars: Math.max(prev?.stars || 0, stars),
    bestTime: prev?.bestTime != null ? Math.min(prev.bestTime, time) : time,
    bestParts: prev?.bestParts != null ? Math.min(prev.bestParts, parts) : parts,
    plays: (prev?.plays || 0) + 1,
  };
  try { localStorage.setItem(RKEY, JSON.stringify(all)); } catch {}
  return isBest;
}

// ---------- export / import ----------
export function exportBlueprintJSON(id) {
  const all = readAll();
  const b = all[id];
  if (!b) return null;
  return JSON.stringify({ app: 'mechanica', v: 1, name: b.name, desc: b.desc || '', json: b.json }, null, 1);
}
export function importBlueprintJSON(str) {
  let d;
  try { d = JSON.parse(str); } catch { return null; }
  if (!d || typeof d.json !== 'string') return null;
  // light validation: must look like a machine serialization
  try {
    const m = JSON.parse(d.json);
    if (!m || !Array.isArray(m.parts)) return null;
  } catch { return null; }
  const all = readAll();
  const id = 'bp_' + Date.now().toString(36) + Math.floor(Math.random() * 999);
  const now = Date.now();
  const m = Machine.deserialize(d.json);
  const st = m ? m.stats() : { count: 0, mass: 0 };
  all[id] = {
    name: String(d.name || 'インポート設計図').slice(0, 40),
    desc: String(d.desc || '').slice(0, 200),
    json: d.json,
    parts: st.count, mass: Math.round(st.mass), created: now, updated: now, imported: true,
  };
  writeAll(all);
  return id;
}

// ---------- autosave ----------
const AKEY = 'mechanica_autosave_v1';
export function saveAutosave(json) {
  try { localStorage.setItem(AKEY, JSON.stringify({ t: Date.now(), json })); } catch {}
}
export function loadAutosave() {
  try {
    const d = JSON.parse(localStorage.getItem(AKEY) || 'null');
    return d && typeof d.json === 'string' ? d : null;
  } catch { return null; }
}
export function clearAutosave() { try { localStorage.removeItem(AKEY); } catch {} }
