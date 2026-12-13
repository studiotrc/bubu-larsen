// Routeur par hash (#/vault/riff/ID) : fonctionne sous file://, Tauri, et en PWA sans configuration serveur.
import { $, $$, clear, h } from './lib/dom.js';

const routes = [];
let current = null;
let token = 0;

/** pattern: '/vault/riff/:id' -> handler(params) retourne un Node (ou une promesse). */
export function route(pattern, navKey, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:[a-z]+/gi, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '/?$');
  routes.push({ re, keys, navKey, handler });
}

export const go = (path) => { location.hash = '#' + path; };
export const currentPath = () => (location.hash.replace(/^#/, '').split('?')[0] || '/');
export const currentQuery = () => new URLSearchParams(location.hash.split('?')[1] || '');

async function render() {
  const my = ++token;
  const path = currentPath();
  const view = $('#view');
  for (const r of routes) {
    const m = r.re.exec(path);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    current?.cleanup?.();
    current = null;
    $$('[data-route]').forEach((a) => {
      const key = a.dataset.route;
      const on = key === r.navKey(params);
      on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    });
    document.body.dataset.mod = String(r.navKey(params) || 'home').split(':')[0];
    try {
      const out = await r.handler(params);
      if (my !== token) return; // une navigation plus récente a pris le relais
      const node = out?.node || out;
      current = out?.node ? out : null;
      clear(view).append(node);
      view.scrollTo?.(0, 0); window.scrollTo(0, 0);
      document.title = `${out?.title ? out.title + ' — ' : ''}BUBU LARSEN`;
    } catch (e) {
      console.error(e);
      clear(view).append(h('div', { class: 'empty' }, h('b', null, 'ERREUR'), h('p', null, e.message || String(e)), h('a', { class: 'btn', href: '#/' }, 'Retour à l’accueil')));
    }
    return;
  }
  clear(view).append(h('div', { class: 'empty' }, h('b', null, 'PAGE INTROUVABLE'), h('p', null, path), h('a', { class: 'btn', href: '#/' }, 'Retour à l’accueil')));
}

export function startRouter() {
  addEventListener('hashchange', render);
  return render();
}
export const refresh = () => render();
