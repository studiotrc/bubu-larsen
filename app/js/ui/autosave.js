// Enregistrement automatique des formulaires : on n'a jamais à penser à « sauvegarder ».
// Les modifications en attente sont écrites immédiatement quand l'onglet passe en arrière-plan ou se ferme.
import { h, debounce, fmtTime } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { toast } from './common.js';

const live = new Set();

export function autosaver(store, id, collect, { delay = 600 } = {}) {
  const status = h('span', { class: 'kicker', role: 'status' }, 'ENREGISTRÉ');
  let dirty = false;
  let running = Promise.resolve();
  const doSave = () => {
    if (!dirty) return running;
    dirty = false;
    status.textContent = 'ENREGISTREMENT…';
    running = running.then(async () => {
      try {
        await db.patch(store, id, collect());
        status.textContent = `ENREGISTRÉ ${fmtTime(Date.now())}`;
      } catch (e) {
        dirty = true;
        status.textContent = 'ÉCHEC — NON ENREGISTRÉ';
        toast(`Enregistrement impossible : ${e.message}`, { error: true });
      }
    });
    return running;
  };
  const d = debounce(doSave, delay);
  const api = {
    status,
    touch() { dirty = true; status.textContent = 'MODIFIÉ…'; d(); },
    flush() { d.cancel(); return doSave(); },
    dispose() { api.flush(); live.delete(api); },
  };
  live.add(api);
  return api;
}

export const flushAll = () => Promise.all([...live].map((a) => a.flush()));

export function installFlushHooks() {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });
  addEventListener('pagehide', () => { flushAll(); });
  addEventListener('beforeunload', () => { flushAll(); });
}
