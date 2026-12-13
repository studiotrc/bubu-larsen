// Photos attachées à une fiche (feuille de riff griffonnée, schéma de pédalier…) : stockées en local comme blobs `image`,
// réduites avant stockage, zoomables, retirables (corbeille). Aucune photo n'est envoyée nulle part.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { pickFile } from '../lib/platform.js';
import { modal, toast } from './common.js';

/** Réduit une photo (côté max `maxPx`, JPEG) avant stockage : le stockage local reste léger, le texte manuscrit reste lisible à 1600 px. */
export async function shrinkImage(file, maxPx = 900) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
    return blob || file;
  } catch { return file; }
}

/** Galerie d'images liées à un enregistrement : owner = { store, id, field }. */
export function photoGallery({ store, id, field = 'photos', label = 'Photo', onChange }) {
  const host = h('div', { class: 'stack photos' });
  const urls = [];
  const owner = () => db.get(store, id);
  const revoke = () => { urls.splice(0).forEach((u) => URL.revokeObjectURL(u)); };

  async function add() {
    const f = await pickFile('image/*');
    if (!f) return;
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|gif|bmp)$/i.test(f.name)) { toast('Ce fichier n’est pas une image.', { error: true }); return; }
    const small = await shrinkImage(f, 1600);
    const rec = await db.saveBlob({ blob: small, kind: 'image', name: f.name.replace(/\.[^.]+$/, '') || label });
    await db.patch(store, id, (o) => ({ [field]: [...(o[field] || []), rec.id] }));
    onChange?.(); await draw();
    toast('Photo ajoutée.');
  }
  async function remove(blobId) {
    await db.trash('blobs', blobId);
    await db.patch(store, id, (o) => ({ [field]: (o[field] || []).filter((x) => x !== blobId) }));
    onChange?.(); await draw();
    toast('Photo retirée (récupérable dans la corbeille).', { action: { label: 'ANNULER', run: async () => { await db.untrash('blobs', blobId); await db.patch(store, id, (o) => ({ [field]: [...(o[field] || []), blobId] })); onChange?.(); await draw(); } } });
  }
  function zoom(blobId, url, name) {
    modal({
      title: name || label,
      body: h('div', { class: 'photozoom' }, h('img', { src: url, alt: name || label })),
      actions: [{ id: 'del', label: 'RETIRER', run: async () => { await remove(blobId); } }, { id: 'ok', label: 'FERMER', primary: true }],
    });
  }
  async function draw() {
    revoke();
    const o = await owner();
    const ids = o?.[field] || [];
    const recs = (await Promise.all(ids.map((b) => db.getBlobRec(b)))).filter((r) => r?.blob && !r.deletedAt);
    host.replaceChildren(
      recs.length
        ? h('div', { class: 'photos__grid' }, recs.map((r) => { const u = URL.createObjectURL(r.blob); urls.push(u); return h('button', { class: 'photos__th', type: 'button', 'aria-label': `Agrandir : ${r.name || label}`, onclick: () => zoom(r.id, u, r.name) }, h('img', { src: u, alt: r.name || label, loading: 'lazy' })); }))
        : h('p', { class: 'muted' }, 'Aucune photo : feuille de tab griffonnée, schéma de pédalier, page de cahier…'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: add }, 'AJOUTER UNE PHOTO')));
  }
  draw();
  return { node: host, dispose: revoke };
}
