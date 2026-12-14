// Composants d'interface partagés (toasts, modales, confirmations, éléments de liste).
import { h, svg, $ } from '../lib/dom.js';

// ---------- Notifications ----------
export function toast(message, { error = false, action = null, ms = 4500 } = {}) {
  const host = $('#toasts');
  if (!host) return;
  const el = h('div', { class: `toast${error ? ' toast--err' : ''}`, role: error ? 'alert' : 'status' }, h('span', null, message));
  if (action) el.append(h('button', { type: 'button', onclick: () => { action.run(); el.remove(); } }, action.label));
  host.append(el);
  if (ms) setTimeout(() => el.remove(), error ? Math.max(ms, 8000) : ms);
  return el;
}

// ---------- Modales ----------
export function modal({ title, body, actions = [], onClose } = {}) {
  const dlg = h('dialog', { class: 'modal' });
  const close = (value) => { dlg.close(value); };
  const head = h('div', { class: 'modal__head' },
    h('h2', { class: 'display h3' }, title),
    h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Fermer', onclick: () => close('cancel') }, '✕'));
  const foot = h('div', { class: 'modal__foot' },
    actions.map((a) => h('button', {
      class: `btn${a.primary ? ' btn--solid' : ''}`, type: 'button',
      onclick: async (e) => {
        if (a.run) { const keep = await a.run(e, dlg); if (keep === false) return; }
        close(a.id || 'ok');
      },
    }, a.label)));
  dlg.append(head, h('div', { class: 'modal__body' }, body), actions.length ? foot : '');
  document.body.append(dlg);
  dlg.addEventListener('close', () => { onClose?.(dlg.returnValue); dlg.remove(); });
  dlg.addEventListener('cancel', () => { dlg.returnValue = 'cancel'; });
  dlg.showModal();
  return { dlg, close };
}

export function confirmBox({ title = 'CONFIRMER', message, confirmLabel = 'CONFIRMER', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    modal({
      title,
      body: h('p', null, message),
      actions: [
        { id: 'cancel', label: 'ANNULER' },
        { id: 'ok', label: confirmLabel, primary: true, run: () => { result = true; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

/** allowEmpty : un champ vidé puis validé renvoie '' (« retirer ») au lieu de null (« annuler »). */
export function promptBox({ title, label, value = '', confirmLabel = 'OK', allowEmpty = false }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { type: 'text', id: 'prompt-input', value, autocomplete: 'off' });
    const read = () => { const v = input.value.trim(); return v || (allowEmpty ? '' : null); };
    const { dlg } = modal({
      title,
      body: h('div', { class: 'field' }, h('label', { for: 'prompt-input' }, label), input),
      actions: [
        { id: 'cancel', label: 'ANNULER' },
        { id: 'ok', label: confirmLabel, primary: true, run: () => { result = read(); } },
      ],
      onClose: () => resolve(result),
    });
    // preventDefault : sans lui, le focus rendu au bouton d'origine par la fermeture déclenche son « keypress » Entrée et rouvre la boîte.
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); result = read(); dlg.close('ok'); } });
    setTimeout(() => input.select(), 30);
  });
}

// ---------- Éléments de liste ----------
export function ledgerRow({ href, title, meta = '', star = false, onclick }) {
  const tag = href ? 'a' : 'div';
  return h(tag, { class: `ledger__row${href || onclick ? ' is-link' : ''}`, href: href || null, onclick, role: !href && onclick ? 'button' : null, tabindex: !href && onclick ? 0 : null },
    h('span', { class: 'ledger__title' }, star ? h('span', { class: 'star' }, '★ ') : '', title),
    h('span', { class: 'ledger__lead', 'aria-hidden': 'true' }),
    h('span', { class: 'ledger__meta' }, meta));
}

export const ledger = (rows) => h('div', { class: 'ledger', role: 'list' }, rows);

export function empty(title, text, action) {
  return h('div', { class: 'empty' }, h('b', null, title), h('p', null, text), action ? h('div', { style: { marginTop: '12px' } }, action) : '');
}

/** Une ligne d'aide sous un titre : à quoi sert le bloc, en une phrase. */
export const lede = (text) => h('p', { class: 'lede' }, text);

export function section(title, content, actions) {
  return h('section', { class: 'sec' },
    h('div', { class: 'sec__head' }, h('h2', { class: 'display h2' }, title), actions ? h('div', { class: 'actions' }, actions) : ''),
    content);
}

export function tags(list = []) {
  return list.length ? h('div', { class: 'tags' }, list.map((t) => h('span', { class: 'tag' }, t))) : null;
}

export function field(label, control, { span = false, id } = {}) {
  const fid = id || control.id || `f-${Math.random().toString(36).slice(2, 8)}`;
  if (!control.id && 'id' in control) control.id = fid;
  return h('div', { class: `field${span ? ' span-all' : ''}` }, h('label', { for: fid }, label), control);
}

export function selectEl(options, value, props = {}) {
  const el = h('select', props, options.map((o) => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return h('option', { value: v }, l);
  }));
  el.value = value ?? options[0]?.[0] ?? options[0];
  return el;
}

export function pageHead({ num, title, art, subtitle }) {
  return h('header', { class: 'pagehead' },
    h('div', { class: 'pagehead__title' },
      num ? h('span', { class: 'display num-outline pagehead__num', 'aria-hidden': 'true' }, num) : '',
      h('div', null, h('h1', { class: 'display h1' }, title), subtitle ? h('p', { class: 'kicker', style: { marginTop: '12px' } }, subtitle) : '')),
    art ? h('div', { class: 'pagehead__art' }, h('img', { src: art, alt: '', width: 400, height: 400 })) : '');
}

export const iconSvg = (paths, size = 22) => svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'square' }, paths.map((d) => svg('path', { d })));
