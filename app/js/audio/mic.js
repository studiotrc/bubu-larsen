// Accès micro partagé : états clairs, messages en français, traitements « voix » du navigateur coupés (ils dénaturent une guitare).
export const MIC_MESSAGES = {
  unsupported: 'Ce navigateur ne donne pas accès au micro.',
  denied: 'Accès au micro refusé. Autorise le micro pour ce site dans les réglages du navigateur (icône à gauche de l’adresse), puis réessaie.',
  nodevice: 'Aucune entrée audio détectée. Branche une interface ou un micro, puis réessaie.',
  busy: 'Le micro est utilisé par une autre application. Ferme-la, puis réessaie.',
  insecure: 'Le micro demande une connexion sécurisée (HTTPS ou localhost).',
  error: 'Impossible d’ouvrir le micro.',
};
export const micSupported = () => !!navigator.mediaDevices?.getUserMedia;
/** État de l'autorisation sans la demander : 'granted' | 'denied' | 'prompt' | 'unknown'. */
export async function micPermission() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'unknown'; }
}
export function micErrorKind(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return window.isSecureContext === false ? 'insecure' : 'denied';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'nodevice';
  if (n === 'NotReadableError' || n === 'AbortError') return 'busy';
  return 'error';
}
/** Ouvre le micro. Renvoie { stream, ctx, source, analyser, stop() } ; rejette avec une Error dont `.kind` et `.message` sont exploitables. */
export async function openMic({ deviceId = null, fftSize = 8192, smoothing = 0.4 } = {}) {
  if (!micSupported()) { const e = new Error(MIC_MESSAGES.unsupported); e.kind = 'unsupported'; throw e; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch (err) { const kind = micErrorKind(err); const e = new Error(MIC_MESSAGES[kind]); e.kind = kind; throw e; }
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC(); await ctx.resume?.();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser(); analyser.fftSize = fftSize; analyser.smoothingTimeConstant = smoothing; analyser.minDecibels = -110; analyser.maxDecibels = -10;
  source.connect(analyser); // jamais relié aux haut-parleurs : pas de larsen involontaire
  return { stream, ctx, source, analyser, sampleRate: ctx.sampleRate, stop() { stream.getTracks().forEach((t) => t.stop()); try { source.disconnect(); } catch { /* déjà */ } ctx.close?.(); } };
}
