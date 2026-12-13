// Zones d'un enregistrement (sélections de temps réutilisables) — CONTRAT PARTAGÉ Forensics ↔ Noise Generator.
// Stockage : champ `zones` de la fiche blob audio : [{ id, t0, t1, label, at }] (secondes). Aucune donnée audio dupliquée.
import * as db from '../lib/db.js';
import { resampleBuf } from '../noise/resample.js';

const rid = () => 'z' + Math.random().toString(36).slice(2, 9);
export const getZones = async (blobId) => (await db.getBlobRec(blobId))?.zones || [];
export async function addZone(blobId, { t0, t1, label = '' }) {
  if (!(t1 > t0) || t0 < 0) throw new Error('Zone invalide');
  const z = { id: rid(), t0, t1, label: label || `${t0.toFixed(2)}–${t1.toFixed(2)} s`, at: Date.now() };
  await db.patch('blobs', blobId, (cur) => ({ zones: [...(cur.zones || []), z] }));
  return z;
}
export const removeZone = (blobId, zoneId) => db.patch('blobs', blobId, (cur) => ({ zones: (cur.zones || []).filter((z) => z.id !== zoneId) }));
export const renameZone = (blobId, zoneId, label) => db.patch('blobs', blobId, (cur) => ({ zones: (cur.zones || []).map((z) => (z.id === zoneId ? { ...z, label } : z)) }));

/** Décode une prise (ou une zone de la prise) → { L, R, sr, name } prêt pour Engine.setSample. `ctx` : AudioContext existant (optionnel). */
export async function decodeZone(blobId, zone = null, { ctx = null, maxSeconds = 30, targetSr = 0 } = {}) {
  const rec = await db.getBlobRec(blobId);
  if (!rec?.blob) throw new Error('Prise introuvable');
  const ac = ctx || new (window.AudioContext || window.webkitAudioContext)();
  const buf = await ac.decodeAudioData(await rec.blob.arrayBuffer());
  const sr = buf.sampleRate;
  const a = zone ? Math.max(0, Math.floor(zone.t0 * sr)) : 0;
  const b = Math.min(buf.length, zone ? Math.ceil(zone.t1 * sr) : buf.length, a + Math.round(sr * maxSeconds));
  const L = Float32Array.from(buf.getChannelData(0).subarray(a, b));
  const R = buf.numberOfChannels > 1 ? Float32Array.from(buf.getChannelData(1).subarray(a, b)) : Float32Array.from(L);
  if (!ctx) ac.close?.();
  const d = { L, R, sr, name: `${rec.name || 'Prise'}${zone ? ' · ' + (zone.label || 'zone') : ''}` };
  return targetSr ? resampleBuf(d, targetSr) : d;
}
