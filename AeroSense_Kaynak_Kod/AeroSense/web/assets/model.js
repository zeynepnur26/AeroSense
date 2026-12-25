/* AeroSense - durum profilleri, sınıflandırıcı ve simülatör */
(function (g) {
  'use strict';

  const CLASSES = [
    { id: 'saglam', ad: 'Sağlam', kisa: 'Sağlam' },
    { id: 'araparca', ad: 'Ara parça', kisa: 'Ara parça' },
    { id: 'gevsek', ad: 'Gevşek bağlantı', kisa: 'Gevşek' },
    { id: 'kutle', ad: 'Ek kütle', kisa: 'Ek kütle' }
  ];

  const FEATS = [
    { k: 'std1', ad: 'İvme-1 std. sapma', b: 'g', d: 3 },
    { k: 'std2', ad: 'İvme-2 std. sapma', b: 'g', d: 3 },
    { k: 'f1', ad: 'İvme-1 baskın frekans', b: 'Hz', d: 1 },
    { k: 'f2', ad: 'İvme-2 baskın frekans', b: 'Hz', d: 1 },
    { k: 'dF', ad: 'Kök yük farkı ΔF', b: 'g', d: 1 },
    { k: 'ldStd', ad: 'Yük salınımı std.', b: 'g', d: 2 }
  ];

  // Dört model: kullanılan öznitelikler
  const MODELS = [
    { ad: 'Yalnızca ivmeölçer-1', kisa: 'İvmeölçer-1 (iç)', f: ['std1', 'f1'] },
    { ad: 'Yalnızca ivmeölçer-2', kisa: 'İvmeölçer-2 (uç)', f: ['std2', 'f2'] },
    { ad: 'Yalnızca yük hücresi', kisa: 'Yük hücresi', f: ['dF', 'ldStd'] },
    { ad: 'Sensör birleştirme', kisa: 'Birleştirme', f: ['std1', 'std2', 'f2', 'dF', 'ldStd'] }
  ];

  // Varsayılan durum profilleri (ortalama m, yayılım s)
  const SIG = { std1: 0.006, std2: 0.024, f1: 2.0, f2: 1.2, dF: 1.9, ldStd: 0.15 };
  function defaultProfiles() {
    const m = [
      { std1: 0.042, std2: 0.118, f1: 31.8, f2: 28.4, dF: 0.0, ldStd: 0.90 },
      { std1: 0.056, std2: 0.149, f1: 26.3, f2: 25.8, dF: 4.2, ldStd: 0.92 },
      { std1: 0.079, std2: 0.214, f1: 22.1, f2: 22.1, dF: -2.5, ldStd: 0.98 },
      { std1: 0.045, std2: 0.104, f1: 27.8, f2: 23.6, dF: 49.6, ldStd: 0.90 }
    ];
    return m.map(x => ({ m: x, s: Object.assign({}, SIG), n: 0 }));
  }

  // Gauss naive Bayes: olasılık vektörü döndürür
  function classify(feat, profiles, keys) {
    const ll = profiles.map(p => {
      let s = 0;
      for (const k of keys) {
        const sd = Math.max(p.s[k] || SIG[k], SIG[k] * 0.5);
        const z = (feat[k] - p.m[k]) / sd;
        s += -0.5 * z * z - Math.log(sd);
      }
      return s;
    });
    const mx = Math.max(...ll);
    const e = ll.map(v => Math.exp(v - mx));
    const t = e.reduce((a, b) => a + b, 0);
    return e.map(v => v / t);
  }

  // Bir sensör düğümünün referansa göre sapması (σ cinsinden)
  function deviation(feat, ref, keys) {
    let z = 0;
    for (const k of keys) z = Math.max(z, Math.abs(feat[k] - ref.m[k]) / Math.max(ref.s[k] || SIG[k], SIG[k] * 0.5));
    return z;
  }

  // ---- Simülatör ----
  const SIM = [
    { a1: 0.042, a2: 0.118, f: 28.4, dF: 0.0, ld: 0.75 },
    { a1: 0.056, a2: 0.149, f: 25.8, dF: 4.2, ld: 0.8 },
    { a1: 0.079, a2: 0.214, f: 22.1, dF: -2.5, ld: 0.9 },
    { a1: 0.045, a2: 0.104, f: 23.6, dF: 49.6, ld: 0.75 }
  ];
  const FMOTOR = 33.0;

  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  function Simulator(fs) {
    this.fs = fs || 100;
    this.cls = 0; this.exc = true;
    this.cur = Object.assign({}, SIM[0]);
    this.ph = 0; this.phm = 0; this.am = 1; this.fj = 0; this.t = 0; this.burst = 0; this.drift = 0;
  }
  Simulator.prototype.setClass = function (c, snap) { this.cls = c; if (snap) Object.assign(this.cur, SIM[c]); };
  // Bir örnek üretir: [ivme1, ivme2, yük]
  Simulator.prototype.next = function () {
    const tgt = SIM[this.cls], c = this.cur, a = 1 / (this.fs * 0.8);
    for (const k in tgt) c[k] += (tgt[k] - c[k]) * a;           // yumuşak geçiş
    this.am += (1 - this.am) * 0.002 + gauss() * 0.010;           // genlik dalgalanması
    this.fj += -this.fj * 0.004 + gauss() * 0.11;                 // frekans titremesi
    this.drift += -this.drift * 0.001 + gauss() * 0.085;           // yük kayması
    const dt = 1 / this.fs, f = c.f + this.fj;
    this.ph += 2 * Math.PI * f * dt; this.phm += 2 * Math.PI * FMOTOR * dt; this.t += dt;
    const e = this.exc ? 1 : 0;
    const n1 = 0.010, n2 = 0.014;
    const mot = 0.030;                                            // uyarım motorunun kök bölgesindeki izi
    const s1 = Math.sqrt(Math.max(c.a1 * c.a1 - n1 * n1 - mot * mot, 0.0001)) * Math.SQRT2;
    const s2 = Math.sqrt(Math.max(c.a2 * c.a2 - n2 * n2, 0.0001)) * Math.SQRT2;
    let a1 = e * (s1 * this.am * Math.sin(this.ph) + mot * Math.SQRT2 * Math.sin(this.phm)) + gauss() * n1;
    let a2 = e * (s2 * this.am * Math.sin(this.ph - 0.3) + 0.08 * s2 * Math.sin(2 * this.ph)) + gauss() * n2;
    if (this.cls === 2 && e) {                                    // gevşek bağlantıda kökte mikro darbeler
      if (Math.random() < 0.015) this.burst = 1;
      this.burst *= 0.82; a1 += this.burst * 0.06 * Math.sin(2 * Math.PI * 41 * this.t);
    }
    const ld = (this.extraMass || 0) + c.dF + e * c.ld * Math.SQRT2 * this.am * Math.sin(this.ph + 1.2) + gauss() * 0.35 + this.drift;
    return [a1, a2, ld];
  };

  g.Model = { CLASSES, FEATS, MODELS, SIG, defaultProfiles, classify, deviation, Simulator };
})(window);
