// Différences Tauri (macOS) / navigateur (PWA Android) isolées ici.

export const isTauri = () => typeof window !== 'undefined' && (!!window.__TAURI__ || !!window.__TAURI_INTERNALS__);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Demande au navigateur de ne pas évincer le stockage (indispensable pour ne rien perdre). */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return { supported: false, persisted: false };
    const already = await navigator.storage.persisted();
    if (already) return { supported: true, persisted: true };
    return { supported: true, persisted: await navigator.storage.persist() };
  } catch { return { supported: false, persisted: false }; }
}

export async function storageEstimate() {
  try { return (await navigator.storage?.estimate?.()) || null; } catch { return null; }
}

/**
 * Enregistre un fichier pour l'utilisateur.
 *  - Tauri : boîte de dialogue native + écriture disque (plugins dialog et fs — NON TESTÉ dans cet environnement).
 *  - Chrome desktop : File System Access API.
 *  - Sinon : téléchargement classique (Android / Safari).
 */
export async function saveFile(blob, filename) {
  if (isTauri() && window.__TAURI__?.dialog?.save && window.__TAURI__?.fs?.writeFile) {
    const path = await window.__TAURI__.dialog.save({ defaultPath: filename });
    if (!path) return { saved: false };
    await window.__TAURI__.fs.writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    return { saved: true, path };
  }
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: filename });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return { saved: true, path: handle.name };
    } catch (e) {
      if (e.name === 'AbortError') return { saved: false };
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return { saved: true, path: filename };
}

export function pickFile(accept = '*/*', { capture = null } = {}) {
  return new Promise((resolve) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    if (capture) i.setAttribute('capture', capture); // « environment » : ouvre l'appareil photo arrière sur téléphone
    i.onchange = () => resolve(i.files[0] || null);
    i.oncancel = () => resolve(null);
    i.click();
  });
}

export async function registerServiceWorker(onUpdate) {
  if (!('serviceWorker' in navigator) || isTauri()) return null;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) onUpdate?.();
      hadController = true;
    });
    return reg;
  } catch (e) { console.warn('Service worker indisponible', e); return null; }
}
