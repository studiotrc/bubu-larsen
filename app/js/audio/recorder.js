// Capture micro / interface audio avec protection contre la perte de données :
// chaque seconde, le morceau enregistré est écrit dans IndexedDB. Si l'onglet ou l'app se ferme en plein enregistrement,
// la prise est récupérable au prochain lancement (page DONNÉES et accueil).
import { putChunk, getChunkSessions, deleteChunkSession, uid } from '../lib/db.js';

const MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'];
export const pickMime = () => (window.MediaRecorder ? MIMES.find((m) => MediaRecorder.isTypeSupported(m)) || '' : '');

export function recordingSupported() {
  return !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

export async function listInputs() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Entrée ${i + 1}` }));
  } catch { return []; }
}

/**
 * Démarre une capture. Les traitements « voix » du navigateur sont coupés (annulation d'écho, réduction de bruit,
 * contrôle de gain) : ils dénaturent une guitare et un ampli.
 * Retourne { stop(): Promise<{blob, mime, duration}>, cancel(), level(): 0..1, elapsed(): s, stream }.
 */
export async function startRecording({ deviceId } = {}) {
  if (!recordingSupported()) throw new Error("L'enregistrement audio n'est pas disponible dans ce navigateur.");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
  });
  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const session = uid();
  const chunks = [];
  let seq = 0;
  const writes = [];

  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);

  rec.ondataavailable = (e) => {
    if (!e.data?.size) return;
    chunks.push(e.data);
    writes.push(putChunk(session, seq++, e.data).catch((err) => console.warn('tampon non écrit', err)));
  };

  const t0 = performance.now();
  rec.start(1000);

  const cleanup = () => { stream.getTracks().forEach((t) => t.stop()); ctx.close?.(); };

  return {
    stream,
    session,
    level() {
      an.getFloatTimeDomainData(buf);
      let p = 0;
      for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i]));
      return p;
    },
    elapsed: () => (performance.now() - t0) / 1000,
    stop() {
      return new Promise((resolve, reject) => {
        const duration = (performance.now() - t0) / 1000;
        rec.onstop = async () => {
          try {
            await Promise.all(writes);
            cleanup();
            await deleteChunkSession(session);
            const type = rec.mimeType || mime || chunks[0]?.type || 'audio/webm';
            resolve({ blob: new Blob(chunks, { type }), mime: type, duration });
          } catch (e) { reject(e); }
        };
        rec.state !== 'inactive' ? rec.stop() : rec.onstop();
      });
    },
    async cancel() {
      rec.ondataavailable = null;
      try { if (rec.state !== 'inactive') rec.stop(); } catch { /* déjà arrêté */ }
      cleanup();
      await Promise.all(writes);
      await deleteChunkSession(session);
    },
  };
}

/** Sessions interrompues (crash, fermeture) : renvoie { session, blob, at, seconds? }. */
export async function findInterruptedRecordings() {
  const sessions = await getChunkSessions();
  return sessions
    .filter((s) => s.chunks.length)
    .map((s) => {
      const type = s.chunks[0].blob.type || 'audio/webm';
      return { session: s.session, blob: new Blob(s.chunks.map((c) => c.blob), { type }), at: s.at, parts: s.chunks.length };
    });
}
export const discardInterrupted = deleteChunkSession;
