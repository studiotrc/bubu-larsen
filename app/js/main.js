// Point d'entrée commun (Tauri macOS + PWA Android).
import { $ } from './lib/dom.js';
import { startRouter } from './router.js';
import { registerHome } from './views/home.js';
import { registerVault } from './views/vault.js';
import { registerLab } from './views/lab.js';
import { registerArchive } from './views/archive.js';
import { registerSpace } from './views/space.js';
import { registerData } from './views/data.js';
import { installFlushHooks } from './ui/autosave.js';
import { toast } from './ui/common.js';
import { registerServiceWorker, requestPersistence } from './lib/platform.js';
import { autoSnapshot } from './lib/snapshots.js';
import { open as openDb } from './lib/db.js';

async function boot() {
  try { await openDb(); } catch (e) {
    $('#view').textContent = `BUBU LARSEN ne parvient pas à ouvrir ta bibliothèque (${e.message}). Ferme les autres fenêtres de l’application, désactive la navigation privée si elle est active, puis relance.`;
    $('#splash').classList.add('is-out');
    return;
  }
  registerHome(); registerVault(); registerLab(); registerArchive(); registerSpace(); registerData();
  installFlushHooks();
  await startRouter();
  requestAnimationFrame(() => { const s = $('#splash'); s.classList.add('is-out'); setTimeout(() => s.remove(), 400); });

  // Tâches de fond, sans bloquer l'interface.
  requestPersistence();
  autoSnapshot().catch((e) => console.warn('instantané automatique impossible', e));
  registerServiceWorker(() => toast('Mise à jour installée.', { ms: 0, action: { label: 'RECHARGER', run: () => location.reload() } }));
}

boot();
