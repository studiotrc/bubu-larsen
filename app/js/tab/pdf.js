// Export PDF d'une tablature : PDF 1.4 écrit à la main (polices standard Helvetica/Courier, aucune dépendance).
// Rendu vectoriel : lignes de cordes, numéros de cases sur pastille blanche, repères de technique au-dessus,
// rythme sous la portée (hampes + barres de croches) — lisible sans savoir lire une partition.
import { describeDur, measureCapacity, noteNameOf, midiNote, effectiveTimeSig, timeline } from './model.js';

const A4 = [595.28, 841.89];
const M = { l: 40, r: 40, t: 46, b: 44 };
const latin = (s) => String(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const esc = (s) => latin(s).replace(/([\\()])/g, '\\$1');
const f2 = (n) => (Math.round(n * 100) / 100).toString();

class Page {
  constructor() { this.ops = []; }
  line(x1, y1, x2, y2, w = 0.6, gray = 0) { this.ops.push(`${f2(gray)} G ${f2(w)} w ${f2(x1)} ${f2(y1)} m ${f2(x2)} ${f2(y2)} l S`); }
  rect(x, y, w, h, { fill = null, stroke = null, lw = 0.6 } = {}) {
    let op = '';
    if (fill != null) op += `${f2(fill)} g `;
    if (stroke != null) op += `${f2(stroke)} G ${f2(lw)} w `;
    op += `${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re ${fill != null && stroke != null ? 'B' : fill != null ? 'f' : 'S'}`;
    this.ops.push(op);
  }
  text(x, y, s, { font = 'F1', size = 9, gray = 0, align = 'l' } = {}) {
    const wid = textWidth(s, font, size);
    const xx = align === 'c' ? x - wid / 2 : align === 'r' ? x - wid : x;
    this.ops.push(`BT ${f2(gray)} g /${font} ${f2(size)} Tf ${f2(xx)} ${f2(y)} Td (${esc(s)}) Tj ET`);
  }
  dashed(x1, y, x2, gray = 0.3) { this.ops.push(`${f2(gray)} G 0.6 w [2 2] 0 d ${f2(x1)} ${f2(y)} m ${f2(x2)} ${f2(y)} l S [] 0 d`); }
}
const textWidth = (s, font, size) => (font === 'F3' ? 0.6 : font === 'F2' ? 0.58 : 0.54) * size * String(s).length; // approximation suffisante pour centrer

/** Largeur horizontale d'un beat (points). */
const beatW = (b) => Math.max(17, (b.dur / 48) * 30);

function techLabel(b) {
  const out = new Set();
  for (const n of b.notes) {
    if (n.link === 'h') out.add('H'); if (n.link === 'p') out.add('P');
    if (n.slide) out.add('/'); if (n.vib) out.add('~'); if (n.trem) out.add('tr'); if (n.tap) out.add('T');
    if (n.bend) out.add(`b${n.bend.to / 2 === 0.5 ? '1/2' : n.bend.to / 2}`);
    if (n.bend?.release != null) out.add('r');
    if (n.tie) out.add('tie');
  }
  return [...out].join(' ');
}

/** → { bytes, warnings, pages } */
export function toPDF(tab, { subtitle = '', author = 'BUBU LARSEN - Studio TRC' } = {}) {
  const nS = tab.tuning.length;
  const LH = 11, // écart entre cordes
    staffH = LH * (nS - 1), sysH = staffH + 92;
  const usableW = A4[0] - M.l - M.r - 14; // 14 : étiquettes de cordes
  const pages = [];
  let page = new Page(), y = A4[1] - M.t;
  const head = (p, first) => {
    if (first) {
      p.text(M.l, A4[1] - M.t + 8, (tab.title || 'TABLATURE').toUpperCase(), { font: 'F2', size: 20 });
      const info = `Accordage ${[...tab.tuning].map(midiNote).join(' ')}${tab.capo ? `  -  capo ${tab.capo}` : ''}  -  noire = ${tab.tempo}  -  ${tab.timeSig.join('/')}${subtitle ? '  -  ' + subtitle : ''}`;
      p.text(M.l, A4[1] - M.t - 8, info, { font: 'F3', size: 8.5, gray: 0.25 });
      p.line(M.l, A4[1] - M.t - 16, A4[0] - M.r, A4[1] - M.t - 16, 1.2);
    }
  };
  head(page, true);
  y -= 44;
  const footer = (p, n, total) => {
    p.text(M.l, 24, 'Designed & developed by Studio TRC', { font: 'F3', size: 7, gray: 0.4 });
    p.text(A4[0] - M.r, 24, `${n} / ${total}`, { font: 'F3', size: 7, gray: 0.4, align: 'r' });
  };

  // répartition des mesures en systèmes
  const widths = tab.measures.map((m) => m.beats.reduce((s, b) => s + beatW(b), 0) + 16 + (m.repeatStart ? 8 : 0) + (m.repeatEnd ? 8 : 0));
  const systems = [];
  let cur = [], curW = 0;
  widths.forEach((w, i) => {
    if (cur.length && curW + w > usableW) { systems.push(cur); cur = []; curW = 0; }
    cur.push(i); curW += w;
  });
  if (cur.length) systems.push(cur);

  let sysCount = 0;
  const tl = timeline(tab);
  void tl;
  for (const sys of systems) {
    if (y - sysH < M.b + 14) { pages.push(page); page = new Page(); y = A4[1] - M.t; }
    sysCount++;
    const top = y - 26; // première corde (la plus aiguë)
    const scale = Math.min(1.35, usableW / sys.reduce((s, i) => s + widths[i], 0));
    let x = M.l + 14;
    // étiquettes
    for (let r = 0; r < nS; r++) page.text(M.l + 10, top - r * LH - 3, noteNameOf(tab.tuning[nS - 1 - r] + (tab.capo || 0)), { font: 'F3', size: 7.5, gray: 0.35, align: 'r' });
    const xStart = x;
    for (const mi of sys) {
      const m = tab.measures[mi];
      const w = widths[mi] * scale;
      const x0 = x, x1 = x + w;
      for (let r = 0; r < nS; r++) page.line(x0, top - r * LH, x1, top - r * LH, 0.55, 0.15);
      page.line(x0, top, x0, top - staffH, m.repeatStart ? 1.6 : 0.8);
      page.line(x1, top, x1, top - staffH, m.repeatEnd ? 1.6 : 0.8);
      if (m.repeatStart) { page.line(x0 + 3.5, top, x0 + 3.5, top - staffH, 0.5); page.rect(x0 + 6, top - staffH / 2 + 4, 1.6, 1.6, { fill: 0 }); page.rect(x0 + 6, top - staffH / 2 - 4, 1.6, 1.6, { fill: 0 }); }
      if (m.repeatEnd) { page.line(x1 - 3.5, top, x1 - 3.5, top - staffH, 0.5); page.rect(x1 - 8, top - staffH / 2 + 4, 1.6, 1.6, { fill: 0 }); page.rect(x1 - 8, top - staffH / 2 - 4, 1.6, 1.6, { fill: 0 }); if (m.repeatEnd >= 2) page.text(x1 - 2, top + 7, `x${m.repeatEnd}`, { font: 'F2', size: 8, align: 'r' }); }
      page.text(x0 + 2, top + 18 - 2, String(mi + 1), { font: 'F3', size: 6.5, gray: 0.45 });
      const name = m.marker || (tab.sections || []).find((s) => s.from === mi)?.name;
      if (name) { const tw = textWidth(name.toUpperCase(), 'F2', 8) + 8; page.rect(x0 + 14, top + 11, tw, 11, { fill: 0 }); page.ops.push(`1 g BT /F2 8 Tf ${f2(x0 + 18)} ${f2(top + 13.5)} Td (${esc(name.toUpperCase())}) Tj ET`); }
      if (m.ending) { page.line(x0 + 2, top + 14, x0 + 2, top + 22, 0.7); page.line(x0 + 2, top + 22, x1 - 4, top + 22, 0.7); page.text(x0 + 5, top + 14, `${m.ending}.`, { font: 'F2', size: 7.5 }); }
      if (m.tempo && mi > 0) page.text(x0 + 2, top + 28 - 5, `noire = ${m.tempo}`, { font: 'F3', size: 7, gray: 0.3 });
      // beats
      let bx = x0 + (m.repeatStart ? 12 : 8) * scale;
      const stems = [];
      m.beats.forEach((b, bi) => {
        const bw = beatW(b) * scale;
        const cx = bx + 5;
        if (b.chord) page.text(cx, top + 9, b.chord, { font: 'F2', size: 8 });
        if (!b.rest) {
          for (const n of b.notes) {
            const yy = top - (nS - 1 - n.s) * LH;
            let label = n.mute ? 'x' : String(n.f);
            if (n.harm) label = `<${n.f}>`;
            if (n.ghost) label = `(${label})`;
            const tw = textWidth(label, 'F2', 8.5) + 3;
            page.rect(cx - tw / 2, yy - 4.4, tw, 8.8, { fill: 1 });
            page.text(cx, yy - 3, label, { font: 'F2', size: 8.5, align: 'c' });
          }
          const tl = techLabel(b);
          if (tl) page.text(cx, top + 2.5, tl, { font: 'F3', size: 6.5, align: 'c', gray: 0.2 });
        }
        stems.push({ x: cx, b, bi, quarter: Math.floor(((m.beats.slice(0, bi).reduce((s, q) => s + q.dur, 0)) / 48)) });
        bx += bw;
      });
      // palm mute : trait pointillé sur les beats consécutifs
      let run = null;
      m.beats.forEach((b, bi) => {
        const on = !b.rest && b.notes.some((n) => n.pm);
        const sx = stems[bi].x;
        if (on && !run) run = { x: sx };
        if (run && (!on || bi === m.beats.length - 1)) { const ex = on ? sx + 6 : stems[bi - 1].x + 6; page.text(run.x - 4, top + 5, 'P.M.', { font: 'F3', size: 6.5 }); page.dashed(run.x + 14, top + 7.5, ex); run = null; }
      });
      // rythme sous la portée
      const base = top - staffH - 14, stemLen = 17;
      for (const st of stems) {
        const d = describeDur(st.b.dur);
        if (st.b.rest) { page.rect(st.x - 2.5, base - 2.5, 5, 5, { stroke: 0.2, lw: 0.6 }); if (d) page.text(st.x, base - 12, d.base === 'q' ? '' : d.base, { font: 'F3', size: 6, align: 'c', gray: 0.35 }); continue; }
        page.line(st.x, base, st.x, base - stemLen, 0.9);
        const beams = !d ? 0 : d.base === 'e' ? 1 : d.base === 's' ? 2 : d.base === 't' ? 3 : 0;
        const open = d?.base === 'w' ? true : d?.base === 'h';
        if (open) page.rect(st.x - 2, base - 0.5, 4, 3, { stroke: 0, lw: 0.7 });
        if (d?.dots) page.rect(st.x + 3, base - stemLen - 0.5, 1.4, 1.4, { fill: 0 });
        if (d?.tuplet) page.text(st.x, base - stemLen - 8, '3', { font: 'F3', size: 6.5, align: 'c' });
        st.beams = beams;
      }
      for (let i = 0; i < stems.length; i++) {
        const a = stems[i]; if (!a.beams) continue;
        const nx = stems[i + 1];
        const joinNext = nx && !nx.b.rest && nx.beams && nx.quarter === a.quarter;
        for (let k = 0; k < a.beams; k++) {
          const yy = base - stemLen + k * 3.2;
          if (joinNext && nx.beams > k) page.line(a.x, yy, nx.x, yy, 1.8);
          else { const prev = stems[i - 1]; const joinedPrev = prev && !prev.b.rest && prev.beams > k && prev.quarter === a.quarter; if (!joinedPrev) page.line(a.x, yy, a.x + 5, yy - 3, 1.2); }
        }
      }
      x = x1;
    }
    void xStart;
    y -= sysH;
  }
  pages.push(page);
  // légende en bas de la dernière page
  const last = pages[pages.length - 1];
  const legendY = Math.max(M.b + 4, y + 4);
  const legend = ['H marteau - P tire - b bend - r relache - / glisse - ~ vibrato - x etouffee - (n) fantome - <n> harmonique - P.M. palm mute',
    'Sous la portee : hampe = attaque ; une barre = croche, deux = double-croche ; cercle = blanche/ronde',
    'point = note pointee ; 3 = triolet ; petit carre = silence'];
  legend.forEach((l, i) => last.text(M.l, legendY - i * 9, l, { font: 'F3', size: 6.5, gray: 0.35 }));
  pages.forEach((p, i) => footer(p, i + 1, pages.length));
  return { bytes: buildPdf(pages, { title: tab.title || 'Tablature', author }), warnings: [], pages: pages.length, systems: sysCount };
}

function buildPdf(pages, { title, author }) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null), pagesObj = add(null);
  const fonts = [add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'), add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>')];
  const kids = [];
  for (const p of pages) {
    const content = p.ops.join('\n');
    const cid = add({ stream: content });
    const pid = add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${f2(A4[0])} ${f2(A4[1])}] /Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >> >> /Contents ${cid} 0 R >>`);
    kids.push(pid);
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title (${esc(title)}) /Author (${esc(author)}) /Producer (BUBU LARSEN - Studio TRC) >>`);
  const chunks = [];
  let offset = 0;
  const push = (s) => { const b = new Uint8Array([...s].map((c) => c.charCodeAt(0) & 255)); chunks.push(b); offset += b.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(offset);
    if (o && o.stream != null) { const s = latinBytes(o.stream); push(`${i + 1} 0 obj\n<< /Length ${s.length} >>\nstream\n`); chunks.push(s); offset += s.length; push('\nendstream\nendobj\n'); }
    else push(`${i + 1} 0 obj\n${o}\nendobj\n`);
  });
  const xref = offset;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(offset);
  let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
const latinBytes = (s) => { const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255; return out; };
export { measureCapacity, effectiveTimeSig };
