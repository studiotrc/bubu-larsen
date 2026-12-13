// FFT radix-2 en place + analyse/synthèse STFT à recouvrement (fenêtre racine de Hann ×2, recouvrement 75 %, gain unitaire).
// Latence = taille de fenêtre (N échantillons). JavaScript pur, sans allocation dans le chemin audio.
export class FFT {
  constructor(n) {
    this.n = n; this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = -Math.sin(2 * Math.PI * i / n); }
    const bits = Math.log2(n) | 0; for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } this.rev[i] = r; }
  }
  /** Transformée directe (inverse = true : transformée inverse normalisée par 1/n). */
  transform(re, im, inverse = false) {
    const n = this.n, rev = this.rev;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = this.cos[k], wi = inverse ? -this.sin[k] : this.sin[k]; const a = i + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
}

/**
 * Processeur STFT mono. frame(re, im) est appelé tous les `hop` échantillons avec le spectre (n bins complexes) et le modifie en place.
 * process(x) : un échantillon entrant → un échantillon sortant (retard = n).
 */
export class STFT {
  constructor(n = 1024, hop = 256, frame = () => {}) {
    this.n = n; this.hop = hop; this.fft = new FFT(n); this.frame = frame;
    this.win = new Float64Array(n); for (let i = 0; i < n; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    this.inb = new Float64Array(n); this.acc = new Float64Array(n); this.re = new Float64Array(n); this.im = new Float64Array(n);
    this.w = 0; this.rp = 0; this.cnt = 0; this.scale = hop / n * 2 / 2; // somme de Hann à 75 % = 2 → ×0,5
    this.scale = 0.5;
  }
  reset() { this.inb.fill(0); this.acc.fill(0); this.w = this.rp = this.cnt = 0; }
  process(x) {
    const n = this.n; this.inb[this.w] = x; this.w = (this.w + 1) % n;
    const y = this.acc[this.rp]; this.acc[this.rp] = 0; this.rp = (this.rp + 1) % n;
    if (++this.cnt >= this.hop) {
      this.cnt = 0; const re = this.re, im = this.im, win = this.win;
      for (let k = 0; k < n; k++) { re[k] = this.inb[(this.w + k) % n] * win[k]; im[k] = 0; }
      this.fft.transform(re, im); this.frame(re, im); this.fft.transform(re, im, true);
      for (let k = 0; k < n; k++) this.acc[(this.rp + k) % n] += re[k] * win[k] * this.scale;
    }
    return y;
  }
}
