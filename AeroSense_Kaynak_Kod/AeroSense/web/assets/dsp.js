/* AeroSense - sinyal işleme yardımcıları */
(function (g) {
  'use strict';

  // Yerinde radix-2 FFT (re, im uzunluğu 2'nin kuvveti olmalı)
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  // Tek taraflı güç spektrumu (Hann penceresi, ortalama çıkarılmış)
  function spectrum(x, fs) {
    const n = x.length;
    let m = 0; for (let i = 0; i < n; i++) m += x[i]; m /= n;
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = (x[i] - m) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
    fft(re, im);
    const half = n / 2, p = new Float64Array(half);
    for (let k = 0; k < half; k++) p[k] = (re[k] * re[k] + im[k] * im[k]) / n;
    return { p, df: fs / n };
  }

  // Baskın tepe (parabolik ara değerleme ile), fmin altı yok sayılır
  function peak(sp, fmin, fmax) {
    const { p, df } = sp;
    let k0 = Math.max(1, Math.ceil(fmin / df)), k1 = Math.min(p.length - 2, Math.floor(fmax / df)), best = k0;
    for (let k = k0; k <= k1; k++) if (p[k] > p[best]) best = k;
    const a = p[best - 1], b = p[best], c = p[best + 1], den = a - 2 * b + c;
    const d = den ? 0.5 * (a - c) / den : 0;
    return { f: (best + d) * df, pow: b };
  }

  function mean(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i]; return s / x.length; }
  function std(x) { const m = mean(x); let s = 0; for (let i = 0; i < x.length; i++) s += (x[i] - m) ** 2; return Math.sqrt(s / x.length); }
  function mav(x) { const m = mean(x); let s = 0; for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - m); return s / x.length; }
  function p2p(x) { let lo = Infinity, hi = -Infinity; for (const v of x) { if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo; }

  /* Bir pencere için öznitelik vektörü.
     a1, a2: 1 s ivme pencereleri; a1L, a2L: frekans çözünürlüğü için uzun pencereler; ld: yük penceresi */
  function features(a1, a2, ld, a1L, a2L, fs) {
    const s1 = spectrum(a1L, fs), s2 = spectrum(a2L, fs);
    return {
      std1: std(a1), std2: std(a2), mav1: mav(a1), mav2: mav(a2), pp2: p2p(a2),
      f1: peak(s1, 5, fs / 2.2).f, f2: peak(s2, 5, fs / 2.2).f,
      dF: mean(ld), ldStd: std(ld)
    };
  }

  g.DSP = { fft, spectrum, peak, mean, std, mav, p2p, features };
})(window);
