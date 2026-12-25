/* AeroSense - uygulama arayüzü */
{
'use strict';
const $ = id => document.getElementById(id);
const C = Model.CLASSES, M = Model.MODELS;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d) => Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '—';
const sgn = (v, d) => (v >= 0 ? '+' : '') + fmt(v, d);

// ---------- Kalıcı ayarlar ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('aerosense.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('aerosense.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
};
const S = Object.assign({ span: 80, chord: 18, x1: 20, x2: 65, fs: 100, warn: 2.5, bad: 4, baud: 115200, ws: 'ws://192.168.4.1:81/', src: 'sim' }, store.get('settings', {}));
const CAL = Object.assign({ off1: 0, off2: 0, tare: 0, scale: 1, match: null, date: null }, store.get('cal', {}));
let PROF = store.get('profiles', null) || Model.defaultProfiles();
let RECS = store.get('recs', []);

// ---------- Veri tamponu ----------
const N = 4096;
const B = { t: new Float64Array(N), a1: new Float32Array(N), a2: new Float32Array(N), ld: new Float32Array(N), i: 0, n: 0 };
function last(arr, k) { const out = new Float64Array(k); for (let j = 0; j < k; j++) out[j] = arr[(B.i - k + j + N) % N]; return out; }

let src = null, running = false, sinceAn = 0;
let feat = null, probs = [1, 0, 0, 0], modelP = [], state = 0, stateSince = Date.now(), pend = { c: 0, k: 0 };
const fHist = [];
let rec = null, collector = null;
const params = new URLSearchParams(location.search);

function onSamples(rows) {
  for (const r of rows) {
    const a1 = r[1] - CAL.off1, a2 = r[2] - CAL.off2, ld = (r[3] - CAL.tare) * CAL.scale;
    B.t[B.i] = r[0]; B.a1[B.i] = a1; B.a2[B.i] = a2; B.ld[B.i] = ld;
    B.i = (B.i + 1) % N; B.n = Math.min(B.n + 1, N);
    if (rec) rec.rows.push([r[0], +a1.toFixed(5), +a2.toFixed(5), +ld.toFixed(3)]);
    if (++sinceAn >= S.fs / 4) { sinceAn = 0; analyse(); }
  }
}

// ---------- Analiz ----------
function longLen() { let n = 1; while (n < S.fs * 2.5) n <<= 1; return n; }
function analyse() {
  const L = longLen(), W = Math.round(S.fs);
  if (B.n < L) return;
  const a1L = last(B.a1, L), a2L = last(B.a2, L);
  feat = DSP.features(a1L.subarray(L - W), a2L.subarray(L - W), last(B.ld, W), a1L, a2L, S.fs);
  modelP = M.map(m => Model.classify(feat, PROF, m.f));
  probs = probs.map((p, i) => p * 0.55 + modelP[3][i] * 0.45);
  fHist.push(feat.f2); if (fHist.length > 60) fHist.shift();
  const top = probs.indexOf(Math.max(...probs));
  if (top !== state) {
    if (pend.c === top) pend.k++; else pend = { c: top, k: 1 };
    if (pend.k >= 3) { const prev = state; state = top; stateSince = Date.now(); log(top === 0 ? 'g' : top === 2 ? 'b' : 'w', `Durum değişti: ${C[prev].ad} → ${C[top].ad} (%${Math.round(probs[top] * 100)})`); }
  } else pend.k = 0;
  if (collector) { collector.list.push(Object.assign({}, feat)); }
}

// ---------- Olay günlüğü ----------
const LOG = [];
function log(kind, msg) {
  LOG.unshift({ t: new Date(), kind, msg }); if (LOG.length > 100) LOG.pop();
  $('log').innerHTML = LOG.map(e => `<li><time>${e.t.toLocaleTimeString('tr-TR')}</time><span class="${e.kind}">${esc(e.msg)}</span></li>`).join('');
}
$('clrLog').onclick = () => { LOG.length = 0; $('log').innerHTML = ''; };
let toastId = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastId); toastId = setTimeout(() => t.classList.remove('on'), 3200); }

// ---------- Renkler (tema uyumlu) ----------
const COL = {};
function readColors() {
  const p = document.createElement('i'); document.body.appendChild(p);
  for (const k of ['ink', 'mut', 'line', 'acc', 'c2', 'ok', 'warn', 'bad', 'card']) { p.style.color = `var(--${k})`; COL[k] = getComputedStyle(p).color; }
  p.remove();
}

// ---------- Görünümler ----------
const VIEWS = ['izleme', 'spektrum', 'analiz', 'kalibrasyon', 'kayitlar', 'ayarlar'];
let view = 'izleme';
function route() {
  const h = location.hash.slice(1); view = VIEWS.includes(h) ? h : 'izleme';
  for (const v of VIEWS) $('v-' + v).classList.toggle('on', v === view);
  for (const a of $('tabs').children) a.classList.toggle('on', a.dataset.v === view);
  if (view === 'kalibrasyon') renderCal();
  if (view === 'kayitlar') renderRecs();
  if (view === 'ayarlar') renderSettings();
  requestAnimationFrame(drawAll);
}
addEventListener('hashchange', route);

// ---------- Dijital ikiz (SVG) ----------
const X0 = 120, X1 = 860;
const sx = cm => X0 + (X1 - X0) * cm / S.span;
function buildWing() {
  const rc = 150, tc = 92, sweep = 34, y0 = 40;
  const le = x => y0 + sweep * (x - X0) / (X1 - X0);
  const ch = x => rc + (tc - rc) * (x - X0) / (X1 - X0);
  const ribs = [];
  for (let cm = 10; cm < S.span; cm += 10) { const x = sx(cm); ribs.push(`<line x1="${x}" y1="${le(x) + 4}" x2="${x}" y2="${le(x) + ch(x) - 4}"/>`); }
  const spar = x => le(x) + ch(x) * 0.3;
  const node = (id, x, y, lab) => `<g id="${id}" class="node"><circle class="halo" cx="${x}" cy="${y}" r="17" fill-opacity=".18"/><circle class="dot" cx="${x}" cy="${y}" r="9" stroke="#fff" stroke-width="2.5"/><text x="${x}" y="${y - 24}" text-anchor="middle" class="nl">${lab}</text></g>`;
  const x1 = sx(S.x1), x2 = sx(S.x2), xm = sx(Math.min(70, S.span - 4));
  const FY = 312;
  $('wing').innerHTML = `
  <style>
    #wing text{font:500 13px var(--f);fill:var(--mut);paint-order:stroke;stroke:var(--card);stroke-width:4px;stroke-linejoin:round}
    #wing .nl{font-weight:600;fill:var(--ink)}#wing .val{font:500 13px var(--m);fill:var(--ink)}
    #wing .ribs line{stroke:var(--line);stroke-width:1.5}#wing .inv{fill:var(--card);stroke:none}
  </style>
  <rect x="34" y="${y0 - 14}" width="${X0 - 50}" height="${rc + 28}" rx="6" fill="var(--ink)" opacity=".9"/>
  <text class="inv" transform="translate(${(34 + X0 - 16) / 2 - 4},${y0 + rc / 2 + 34}) rotate(-90)">Test standı</text>
  <path d="M${X0} ${y0} L${X1} ${le(X1)} Q${X1 + 22} ${le(X1) + tc / 2} ${X1} ${le(X1) + tc} L${X0} ${y0 + rc} Z" fill="color-mix(in srgb,var(--mut) 14%,var(--card))" stroke="var(--ink)" stroke-width="2"/>
  <path d="M${X0} ${y0} L${X1} ${le(X1)} Q${X1 + 22} ${le(X1) + tc / 2} ${X1} ${le(X1) + tc} L${X0} ${y0 + rc} Z" fill="url(#hg)"/>
  <defs><linearGradient id="hg" x1="0" x2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity="0"/><stop id="hgEnd" offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
  <g class="ribs">${ribs.join('')}</g>
  <line x1="${X0}" y1="${spar(X0)}" x2="${X1}" y2="${spar(X1)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 5" opacity=".5"/>
  <g transform="translate(${sx(6)},${le(sx(6)) + ch(sx(6)) * 0.74})"><rect x="-14" y="-9" width="28" height="18" rx="4" fill="var(--ink)"/><circle r="4" fill="var(--acc)"/><text y="28" text-anchor="middle">Uyarıcı</text></g>
  <g id="massMk" opacity="0"><rect x="${xm - 13}" y="${spar(xm) + 16}" width="26" height="26" rx="4" fill="var(--acc)"/><text x="${xm}" y="${spar(xm) + 60}" text-anchor="middle" class="nl">+50 g</text></g>
  <g id="nL" class="node"><circle class="halo" cx="${X0}" cy="${y0 + rc + 22}" r="17" fill-opacity=".18"/><circle class="dot" cx="${X0}" cy="${y0 + rc + 22}" r="9" stroke="#fff" stroke-width="2.5"/></g>
  <text x="${X0 + 22}" y="${y0 + rc + 20}" class="nl">Yük hücresi</text>
  <text id="vL" class="val" x="${X0 + 22}" y="${y0 + rc + 37}"></text>
  ${node('n1', x1, spar(x1), 'İvmeölçer-1')}
  ${node('n2', x2, spar(x2), 'İvmeölçer-2')}
  <text id="v1" class="val" x="${x1}" y="${le(x1) + ch(x1) + 22}" text-anchor="middle"></text>
  <text id="v2" class="val" x="${x2}" y="${le(x2) + ch(x2) + 22}" text-anchor="middle"></text>
  <text x="${X1}" y="${le(X1) - 12}" text-anchor="end">${S.span} cm</text>
  <text x="34" y="${FY - 52}">Önden görünüm · anlık eğilme (ölçeklenmiş)</text>
  <rect x="${X0 - 16}" y="${FY - 22}" width="16" height="44" rx="3" fill="var(--ink)"/>
  <polyline id="beam0" fill="none" stroke="var(--line)" stroke-width="3" stroke-dasharray="4 5"/>
  <polyline id="beam" fill="none" stroke="var(--ink)" stroke-width="6" stroke-linecap="round"/>
  <circle id="bt1" r="6" fill="var(--acc)"/><circle id="bt2" r="6" fill="var(--acc)"/>`;
  $('twinInfo').textContent = `Üstten görünüm · açıklık ${S.span} cm · veter ${S.chord} cm`;
}

function levelOf(z) { return z >= S.bad ? 'bad' : z >= S.warn ? 'warn' : 'ok'; }
function drawTwin() {
  if (!feat) return;
  const ref = PROF[0];
  const z1 = Model.deviation(feat, ref, ['std1']), z2 = Model.deviation(feat, ref, ['std2', 'f2']), zL = Model.deviation(feat, ref, ['dF']);
  for (const [id, z] of [['n1', z1], ['n2', z2], ['nL', zL]]) {
    const c = COL[levelOf(z)], g = $(id); if (!g) continue;
    g.querySelector('.dot').setAttribute('fill', c); g.querySelector('.halo').setAttribute('fill', c);
    g.querySelector('.halo').setAttribute('r', 15 + Math.min(z, 8) * 1.6);
  }
  $('v1').textContent = `σ ${fmt(feat.std1, 3)} g`;
  $('v2').textContent = `σ ${fmt(feat.std2, 3)} g · ${fmt(feat.f2, 1)} Hz`;
  $('vL').textContent = `${sgn(feat.dF, 1)} g`;
  $('hgEnd').setAttribute('stop-opacity', Math.min(0.55, feat.std2 * 2.2).toFixed(2));
  $('massMk').setAttribute('opacity', (S.src === 'sim' && sim() && sim().cls === 3) ? 1 : 0);
  // önden eğilme
  const FY = 312, a = B.n ? B.a2[(B.i - 1 + N) % N] : 0, st = Math.max(0, feat.dF) * 0.4;
  const pts = [], pts0 = [];
  for (let k = 0; k <= 30; k++) {
    const xi = k / 30, ph = xi * xi * (3 - xi) / 2;
    const x = X0 + (X1 - X0) * xi;
    pts.push(`${x.toFixed(1)},${(FY + (st - a * 150) * ph).toFixed(1)}`); pts0.push(`${x},${FY}`);
  }
  $('beam').setAttribute('points', pts.join(' ')); $('beam0').setAttribute('points', pts0.join(' '));
  const yAt = cm => { const xi = cm / S.span, ph = xi * xi * (3 - xi) / 2; return FY + (st - a * 150) * ph; };
  $('bt1').setAttribute('cx', sx(S.x1)); $('bt1').setAttribute('cy', yAt(S.x1));
  $('bt2').setAttribute('cx', sx(S.x2)); $('bt2').setAttribute('cy', yAt(S.x2));
}

function drawState() {
  if (!feat) return;
  const top = state;
  $('stateCard').className = 'card state s' + top;
  $('stName').textContent = C[top].ad;
  $('stConf').textContent = '%' + Math.round(probs[top] * 100);
  const s = Math.round((Date.now() - stateSince) / 1000);
  $('stSince').textContent = s < 60 ? `${s} s önce` : `${Math.floor(s / 60)} dk önce`;
  $('probs').innerHTML = C.map((c, i) => `<div class="r${i === top ? ' sel' : ''}"><span>${c.ad}</span><div class="bar"><b style="width:${(probs[i] * 100).toFixed(1)}%"></b></div><em>%${Math.round(probs[i] * 100)}</em></div>`).join('');
  $('models').innerHTML = M.map((m, i) => { const p = modelP[i] || [0, 0, 0, 0], k = p.indexOf(Math.max(...p)); return `<div class="r"><span>${m.kisa}</span><span class="tag">${C[k].kisa}</span><em>%${Math.round(p[k] * 100)}</em></div>`; }).join('');
  const ref = PROF[0].m;
  const K = [
    ['İvmeölçer-1 std. sapma', fmt(feat.std1, 3), 'g', feat.std1 / ref.std1 - 1],
    ['İvmeölçer-2 std. sapma', fmt(feat.std2, 3), 'g', feat.std2 / ref.std2 - 1],
    ['Baskın frekans', fmt(feat.f2, 1), 'Hz', feat.f2 / ref.f2 - 1],
    ['Kök yük farkı ΔF', sgn(feat.dF, 1), 'g', null]
  ];
  $('kpis').innerHTML = K.map(k => `<div class="kpi"><span>${k[0]}</span><b>${k[1]} <small>${k[2]}</small></b>${k[3] === null ? `<small>Referans 0 g</small>` : `<small class="${Math.abs(k[3]) < 0.08 ? '' : k[3] > 0 ? 'up' : 'dn'}">Referansa göre %${fmt(Math.abs(k[3] * 100), 1)} ${k[3] >= 0 ? 'yüksek' : 'düşük'}</small>`}</div>`).join('');
}

// ---------- Kanvas çizimleri ----------
function prep(cv) {
  const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = +cv.getAttribute('height');
  if (!w) return null;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.style.height = h + 'px'; }
  cv.height = Math.round(h * dpr);
  const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.font = '12px ' + getComputedStyle(document.body).fontFamily;
  return { x, w, h };
}
function drawTS() {
  const c = prep($('ts')); if (!c || !B.n) return;
  const { x, w, h } = c, n = Math.min(B.n, Math.round(S.fs * 6)), L = 64, lane = h / 3;
  const lanes = [['İvme-1 (iç)', B.a1, COL.c2, 0.35, 'g'], ['İvme-2 (uç)', B.a2, COL.ink, 0.6, 'g'], ['Yük ΔF', B.ld, COL.acc, null, 'g']];
  lanes.forEach(([lab, arr, col, rng, u], li) => {
    const y0 = li * lane, mid = y0 + lane / 2;
    let lo, hi;
    if (rng) { lo = -rng; hi = rng; } else { lo = Infinity; hi = -Infinity; for (let j = 0; j < n; j++) { const v = arr[(B.i - n + j + N) % N]; if (v < lo) lo = v; if (v > hi) hi = v; } const pad = Math.max(3, (hi - lo) * 0.2); lo -= pad; hi += pad; }
    x.strokeStyle = COL.line; x.lineWidth = 1; x.beginPath(); x.moveTo(L, y0 + lane - 0.5); x.lineTo(w, y0 + lane - 0.5); x.stroke();
    x.fillStyle = COL.mut; x.fillText(lab, 0, y0 + 16); x.fillText(fmt(hi, rng ? 2 : 0), 0, y0 + 32); x.fillText(fmt(lo, rng ? 2 : 0), 0, y0 + lane - 6);
    x.strokeStyle = col; x.lineWidth = 1.4; x.beginPath();
    for (let j = 0; j < n; j++) {
      const v = arr[(B.i - n + j + N) % N], px = L + (w - L) * j / (n - 1), py = y0 + 6 + (lane - 12) * (1 - (v - lo) / (hi - lo));
      j ? x.lineTo(px, py) : x.moveTo(px, py);
    }
    x.stroke();
    const lv = arr[(B.i - 1 + N) % N]; x.fillStyle = COL.ink; x.textAlign = 'right'; x.fillText(`${fmt(lv, rng ? 3 : 1)} ${u}`, w - 4, y0 + 16); x.textAlign = 'left';
  });
  x.fillStyle = COL.mut; x.textAlign = 'right'; x.fillText('şimdi', w - 4, h - 4); x.textAlign = 'left'; x.fillText('−6 s', L, h - 4);
}
function drawFFT() {
  const c = prep($('fft')); if (!c || B.n < 512) return;
  const { x, w, h } = c, L = 46, Bt = 26, ny = S.fs / 2;
  const s2 = DSP.spectrum(last(B.a2, 512), S.fs), s1 = DSP.spectrum(last(B.a1, 512), S.fs);
  const db = v => 10 * Math.log10(v + 1e-9), lo = -60, hi = 10;
  const X = f => L + (w - L - 10) * f / ny, Y = d => 8 + (h - Bt - 8) * (1 - (Math.max(lo, Math.min(hi, d)) - lo) / (hi - lo));
  x.strokeStyle = COL.line; x.fillStyle = COL.mut; x.lineWidth = 1;
  for (let f = 0; f <= ny; f += 10) { x.beginPath(); x.moveTo(X(f), 8); x.lineTo(X(f), h - Bt); x.stroke(); x.fillText(f + ' Hz', X(f) - 10, h - 8); }
  for (let d = lo; d <= hi; d += 20) { x.fillText(d + ' dB', 0, Y(d) + 4); }
  for (const [sp, col] of [[s1, COL.c2], [s2, COL.ink]]) {
    x.strokeStyle = col; x.lineWidth = 1.6; x.beginPath();
    sp.p.forEach((v, k) => { const px = X(k * sp.df), py = Y(db(v)); k ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
  }
  const pk = DSP.peak(s2, 5, ny / 1.1);
  x.strokeStyle = COL.acc; x.setLineDash([4, 4]); x.beginPath(); x.moveTo(X(pk.f), 8); x.lineTo(X(pk.f), h - Bt); x.stroke(); x.setLineDash([]);
  x.fillStyle = COL.acc; x.font = '600 13px ' + getComputedStyle(document.body).fontFamily; x.fillText(`${fmt(pk.f, 1)} Hz`, X(pk.f) + 6, 22);
}
function drawTrend() {
  const c = prep($('ftrend')); if (!c) return;
  const { x, w, h } = c, L = 46, R = 92;
  const lo = 18, hi = 32, Y = f => 8 + (h - 30) * (1 - (f - lo) / (hi - lo)), X = i => L + (w - L - R) * i / 59;
  x.fillStyle = COL.mut; x.strokeStyle = COL.line;
  for (let f = lo; f <= hi; f += 2) { x.fillText(f + ' Hz', 0, Y(f) + 4); }
  PROF.forEach((p, i) => { const y = Y(p.m.f2); x.setLineDash([3, 4]); x.beginPath(); x.moveTo(L, y); x.lineTo(w - R, y); x.stroke(); x.setLineDash([]); x.fillText(C[i].kisa, w - R + 6, y + 4); });
  if (fHist.length > 1) {
    x.strokeStyle = COL.acc; x.lineWidth = 2; x.beginPath();
    fHist.forEach((f, i) => { const px = X(60 - fHist.length + i), py = Y(f); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
  }
  x.fillStyle = COL.mut; x.fillText('15 s önce', L, h - 6); x.textAlign = 'right'; x.fillText('şimdi', w - R, h - 6); x.textAlign = 'left';
}
function drawFeat() {
  if (!feat) return;
  const ref = PROF[0];
  $('featTbl').innerHTML = `<thead><tr><th>Öznitelik</th><th>Anlık</th><th>Sağlam referans</th><th>Fark</th><th>Durum</th></tr></thead><tbody>` +
    Model.FEATS.map(f => { const z = Math.abs(feat[f.k] - ref.m[f.k]) / ref.s[f.k], lv = levelOf(z); return `<tr><td>${f.ad}</td><td class="n">${fmt(feat[f.k], f.d)} ${f.b}</td><td class="n">${fmt(ref.m[f.k], f.d)} ${f.b}</td><td class="n">${sgn(feat[f.k] - ref.m[f.k], f.d)}</td><td><span class="chip ${lv}">${lv === 'ok' ? 'Normal' : lv === 'warn' ? 'Sınırda' : 'Sapma'}</span></td></tr>`; }).join('') + '</tbody>';
}
function drawAll() {
  if (view === 'izleme') { drawTwin(); drawState(); drawTS(); }
  if (view === 'spektrum') { drawFFT(); drawTrend(); drawFeat(); }
  if (view === 'analiz') drawScatter();
}

// ---------- Kaynak yönetimi ----------
function sim() { return src instanceof Sources.SimSource ? src.sim : null; }
function setStatus(kind, txt) { $('srcPill').className = 'pill ' + kind; $('srcTxt').textContent = txt; running = kind === 'live'; $('btnRun').textContent = running ? 'Durdur' : 'Başlat'; }
async function startSource(kind, quiet) {
  if (src) { try { await src.stop(); } catch (e) {} }
  B.n = 0; B.i = 0; fHist.length = 0; feat = null;
  if (kind === 'sim') {
    src = new Sources.SimSource(onSamples, setStatus, S.fs);
    const sc = +params.get('senaryo'); if (params.has('senaryo') && sc >= 0 && sc < 4) { src.sim.setClass(sc, true); state = sc; probs = [0, 0, 0, 0]; probs[sc] = 1; }
    $('exc').checked = true; renderScen();
    src.prefill(10);
  } else if (kind === 'serial') src = new Sources.SerialSource(onSamples, setStatus, +S.baud);
  else src = new Sources.WsSource(onSamples, setStatus, S.ws);
  $('simbar').hidden = kind !== 'sim';
  try { await src.start(); if (!quiet) log('g', `${src.name} kaynağı başlatıldı`); $('srcMsg').textContent = ''; }
  catch (e) { $('srcMsg').textContent = e.message; log('b', e.message); toast(e.message); }
}
$('btnRun').onclick = async () => {
  if (!src) return startSource(S.src);
  if (running) { await src.stop(); log('w', 'Veri akışı durduruldu'); }
  else { try { await src.start(); log('g', 'Veri akışı yeniden başlatıldı'); } catch (e) { toast(e.message); } }
};

// Simülasyon senaryosu
function renderScen() {
  const s = sim(); if (!s) return;
  $('scen').innerHTML = C.map((c, i) => `<button data-c="${i}" class="${s.cls === i ? 'on' : ''}">${c.ad}</button>`).join('');
}
$('scen').onclick = e => { const b = e.target.closest('button'); if (!b || !sim()) return; sim().setClass(+b.dataset.c); renderScen(); log('w', `Simülasyon: kanat "${C[+b.dataset.c].ad}" durumuna getirildi`); };
$('exc').onchange = e => { if (sim()) sim().exc = e.target.checked; };

// ---------- Kayıt ----------
$('btnRec').onclick = () => {
  if (!rec) { if (!running) return toast('Önce veri akışını başlatın'); rec = { rows: [], start: new Date() }; $('btnRec').classList.add('on'); $('btnRec').querySelector('span').textContent = 'Kaydı bitir'; log('w', 'Kayıt başladı'); return; }
  $('btnRec').classList.remove('on'); $('btnRec').querySelector('span').textContent = 'Kaydet';
  const r = rec; rec = null;
  if (r.rows.length < S.fs) return toast('Kayıt çok kısa, kaydedilmedi');
  openDlg(r);
};
function openDlg(r) {
  $('dlgLbl').innerHTML = C.map((c, i) => `<option value="${i}" ${i === state ? 'selected' : ''}>${c.ad}</option>`).join('') + '<option value="-1">Etiketsiz</option>';
  $('dlgName').value = `Ölçüm ${r.start.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
  $('dlg').hidden = false; $('dlgName').focus();
  $('dlgForm').onsubmit = e => {
    e.preventDefault(); $('dlg').hidden = true;
    RECS.unshift({ id: Date.now(), name: $('dlgName').value.trim() || 'Ölçüm', label: +$('dlgLbl').value, date: r.start.getTime(), fs: S.fs, rows: r.rows });
    saveRecs(); log('g', `Kayıt saklandı: ${r.rows.length} örnek`); toast('Kayıt saklandı');
  };
  $('dlgCancel').onclick = () => { $('dlg').hidden = true; };
}
function saveRecs() { if (!store.set('recs', RECS)) toast('Tarayıcı depolama alanı dolu. Eski kayıtları CSV olarak alıp silin.'); renderRecs(); }
function toCSV(r) { return 'zaman_ms,ivme1_g,ivme2_g,yuk_g\n' + r.rows.map(x => x.join(',')).join('\n'); }
function renderRecs() {
  const t = $('recTbl');
  if (!RECS.length) { t.innerHTML = '<tbody><tr><td>Henüz kayıt yok. Üst çubuktaki "Kaydet" ile ölçüm alın veya CSV içe aktarın.</td></tr></tbody>'; return; }
  t.innerHTML = '<thead><tr><th>Ad</th><th>Etiket</th><th>Tarih</th><th>Süre</th><th>Örnek</th><th></th></tr></thead><tbody>' + RECS.map(r => `<tr data-id="${r.id}">
    <td>${esc(r.name)}</td>
    <td><select data-a="lbl" aria-label="Etiket">${C.map((c, i) => `<option value="${i}" ${r.label === i ? 'selected' : ''}>${c.ad}</option>`).join('')}<option value="-1" ${r.label === -1 ? 'selected' : ''}>Etiketsiz</option></select></td>
    <td>${new Date(r.date).toLocaleString('tr-TR')}</td><td class="n">${fmt(r.rows.length / r.fs, 1)} s</td><td class="n">${r.rows.length.toLocaleString('tr-TR')}</td>
    <td><div class="row"><button class="btn" data-a="play">Oynat</button><button class="btn" data-a="csv">CSV indir</button><button class="btn" data-a="copy">Kopyala</button><button class="lnk" data-a="del">Sil</button></div></td></tr>`).join('') + '</tbody>';
}
$('recTbl').onclick = async e => {
  const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
  const r = RECS.find(x => x.id === +b.closest('tr').dataset.id); if (!r) return;
  const a = b.dataset.a;
  if (a === 'del') { RECS = RECS.filter(x => x !== r); saveRecs(); }
  if (a === 'csv') {
    const fname = r.name.replace(/[^\wçğıöşüÇĞİÖŞÜ -]/g, '') + '.csv';
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads').catch(() => null) : null;
    if (dl) { try { await dl.save({ filename: fname, data: toCSV(r) }); } catch (er) { toast('İndirme yapılamadı. "Kopyala" ile alabilirsiniz.'); } return; }
    const u = URL.createObjectURL(new Blob([toCSV(r)], { type: 'text/csv' })), l = document.createElement('a'); l.href = u; l.download = fname; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000);
  }
  if (a === 'copy') { try { await navigator.clipboard.writeText(toCSV(r)); toast('CSV panoya kopyalandı'); } catch (er) { toast('Kopyalanamadı'); } }
  if (a === 'play') {
    if (src) { try { await src.stop(); } catch (er) {} }
    B.n = 0; B.i = 0; fHist.length = 0; feat = null;
    src = new Sources.ReplaySource(onSamples, setStatus, r.rows, r.fs, r.name); $('simbar').hidden = true; src.start(); location.hash = 'izleme';
    log('g', `Kayıt oynatılıyor: ${r.name}`);
  }
};
$('recTbl').onchange = e => { if (e.target.dataset.a !== 'lbl') return; const r = RECS.find(x => x.id === +e.target.closest('tr').dataset.id); if (r) { r.label = +e.target.value; saveRecs(); } };
$('csvIn').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const rows = (await f.text()).split(/\r?\n/).map(Sources.parseLine).filter(Boolean);
  e.target.value = '';
  if (rows.length < 10) return toast('CSV dosyasında geçerli satır bulunamadı');
  const dt = (rows[rows.length - 1][0] - rows[0][0]) / (rows.length - 1);
  RECS.unshift({ id: Date.now(), name: f.name.replace(/\.csv$/i, ''), label: -1, date: Date.now(), fs: dt > 0 ? Math.round(1000 / dt) : S.fs, rows });
  saveRecs(); toast(`${rows.length.toLocaleString('tr-TR')} satır içe aktarıldı`);
};

// ---------- Kalibrasyon ----------
function collect(sec, label) {
  return new Promise((res, rej) => {
    if (!running) return rej(new Error('Önce veri akışını başlatın'));
    const need = Math.round(sec * S.fs);
    const pg = $('calProg'); pg.hidden = false;
    const t0 = Date.now();
    const id = setInterval(() => {
      const p = Math.min(1, (Date.now() - t0) / (sec * 1000));
      pg.firstElementChild.style.width = (p * 100) + '%'; pg.lastElementChild.textContent = `${label} · ${Math.ceil(sec - p * sec)} s`;
      if (p >= 1) {
        clearInterval(id); pg.hidden = true;
        const k = Math.min(need, B.n);
        res({ a1: last(B.a1, k), a2: last(B.a2, k), ld: last(B.ld, k) });
      }
    }, 100);
  });
}
$('calSteps').onclick = async e => {
  const b = e.target.closest('[data-cal]'); if (!b) return;
  const kind = b.dataset.cal, out = $('cr-' + kind);
  b.disabled = true;
  try {
    const s = sim();
    if (kind === 'zero') {
      if (s && s.exc) toast('Simülasyon: ofset ölçümü için titreşim uyarımı kapatıldı');
      if (s) { s.exc = false; $('exc').checked = false; }
      const d = await collect(10, 'Durgun ölçüm');
      const m1 = DSP.mean(d.a1), m2 = DSP.mean(d.a2);
      CAL.off1 += m1; CAL.off2 += m2;
      out.textContent = `Ofset: İvme-1 ${fmt(CAL.off1, 4)} g · İvme-2 ${fmt(CAL.off2, 4)} g · gürültü σ ${fmt(DSP.std(d.a2), 4)} g`;
      if (s) { s.exc = true; $('exc').checked = true; }
    }
    if (kind === 'tare') {
      const d = await collect(5, 'Dara'); CAL.tare += DSP.mean(d.ld) / CAL.scale;
      out.textContent = `Dara: ${fmt(CAL.tare, 2)} (ham birim)`;
    }
    if (kind === 'span') {
      const mass = +$('calMass').value;
      if (s) s.extraMass = mass;
      const d = await collect(5, `${mass} g kütle`);
      if (s) s.extraMass = 0;
      const m = DSP.mean(d.ld) - (s ? s.cur.dF * CAL.scale : 0);
      if (Math.abs(m) < mass * 0.2) throw new Error('Kütle algılanmadı. Kütleyi yerleştirip tekrar deneyin.');
      CAL.scale *= mass / m;
      out.textContent = `Okunan ${fmt(m, 1)} g → ölçek katsayısı ${fmt(CAL.scale, 4)}`;
    }
    if (kind === 'match') {
      let dev;
      if (s) { const a = [], c = []; for (let i = 0; i < 1000; i++) { const v = Math.sin(i * 0.37) * 0.15, n = () => (Math.random() - .5) * 0.006; a.push(v + n()); c.push(v * 1.006 + n()); } dev = Math.abs(DSP.std(a) - DSP.std(c)) / DSP.std(a) * 100; await collect(10, 'Eşleştirme'); }
      else { const d = await collect(10, 'Eşleştirme'); dev = Math.abs(DSP.std(d.a1) - DSP.std(d.a2)) / ((DSP.std(d.a1) + DSP.std(d.a2)) / 2) * 100; }
      CAL.match = dev;
      out.innerHTML = `Sapma %${fmt(dev, 2)} · <span class="chip ${dev < 1.5 ? 'ok' : 'bad'}">${dev < 1.5 ? 'Uygun' : 'Yeniden bağlayın'}</span>`;
    }
    CAL.date = Date.now(); store.set('cal', CAL); renderCal(); log('g', `Kalibrasyon adımı tamamlandı: ${b.textContent}`);
  } catch (er) { toast(er.message); out.textContent = er.message; }
  b.disabled = false;
};
function renderCal() {
  const v = [['İvme-1 ofset', fmt(CAL.off1, 4) + ' g'], ['İvme-2 ofset', fmt(CAL.off2, 4) + ' g'], ['Yük darası', fmt(CAL.tare, 2)], ['Yük ölçek katsayısı', fmt(CAL.scale, 4)], ['Eşleştirme sapması', CAL.match == null ? '—' : '%' + fmt(CAL.match, 2)], ['Son kalibrasyon', CAL.date ? new Date(CAL.date).toLocaleString('tr-TR') : '—']];
  $('calVals').innerHTML = v.map(x => `<div><span>${x[0]}</span><b>${x[1]}</b></div>`).join('');
  $('profTbl').innerHTML = `<thead><tr><th>Durum</th><th>İvme-1 σ</th><th>İvme-2 σ</th><th>Frekans</th><th>ΔF</th><th></th></tr></thead><tbody>` +
    PROF.map((p, i) => `<tr><td>${C[i].ad}${p.n ? `<br><small class="muted">${p.n} pencere</small>` : ''}</td><td class="n">${fmt(p.m.std1, 3)}</td><td class="n">${fmt(p.m.std2, 3)}</td><td class="n">${fmt(p.m.f2, 1)}</td><td class="n">${sgn(p.m.dF, 1)}</td><td><button class="btn" data-teach="${i}">Öğret</button></td></tr>`).join('') + '</tbody>';
}
$('profTbl').onclick = async e => {
  const b = e.target.closest('[data-teach]'); if (!b) return;
  if (!running) return toast('Önce veri akışını başlatın');
  const c = +b.dataset.teach; b.disabled = true;
  collector = { list: [] };
  try { await collect(15, `${C[c].ad} profili`); } catch (er) { toast(er.message); }
  const L = collector.list; collector = null; b.disabled = false;
  if (L.length < 10) return toast('Yeterli pencere toplanamadı');
  const m = {}, s = {};
  for (const f of Model.FEATS) { const arr = L.map(x => x[f.k]); m[f.k] = DSP.mean(arr); s[f.k] = Math.max(DSP.std(arr), Model.SIG[f.k] * 0.5); }
  PROF[c] = { m, s, n: L.length }; store.set('profiles', PROF); renderCal(); log('g', `"${C[c].ad}" profili ${L.length} pencereden öğretildi`);
};
$('profReset').onclick = () => { PROF = Model.defaultProfiles(); store.set('profiles', PROF); renderCal(); toast('Profiller varsayılana döndü'); };

// ---------- Model analizi ----------
let AN = null;
function windowsFromSim(per) {
  const out = [], L = longLen(), W = Math.round(S.fs);
  for (let c = 0; c < 4; c++) {
    const s = new Model.Simulator(S.fs); s.setClass(c, true);
    for (let i = 0; i < 400; i++) s.next();
    for (let w = 0; w < per; w++) {
      const a1 = [], a2 = [], ld = [];
      for (let i = 0; i < L; i++) { const v = s.next(); a1.push(v[0]); a2.push(v[1]); ld.push(v[2]); }
      out.push({ c, f: DSP.features(a1.slice(L - W), a2.slice(L - W), ld.slice(L - W), a1, a2, S.fs) });
    }
  }
  return out;
}
function windowsFromRecs() {
  const out = [];
  for (const r of RECS) {
    if (r.label < 0) continue;
    let L = 1; while (L < r.fs * 2.5) L <<= 1; const W = Math.round(r.fs);
    for (let e = L; e <= r.rows.length; e += W) {
      const seg = r.rows.slice(e - L, e), a1 = seg.map(x => x[1]), a2 = seg.map(x => x[2]), ld = seg.map(x => x[3]);
      out.push({ c: r.label, f: DSP.features(a1.slice(L - W), a2.slice(L - W), ld.slice(L - W), a1, a2, r.fs) });
    }
  }
  return out;
}
$('anRun').onclick = () => {
  const ws = $('anSrc').value === 'sim' ? windowsFromSim(50) : windowsFromRecs();
  if (ws.length < 8) return toast('Analiz için yeterli etiketli kayıt yok');
  AN = M.map(m => {
    const cm = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    for (const w of ws) { const p = Model.classify(w.f, PROF, m.f); cm[w.c][p.indexOf(Math.max(...p))]++; }
    const n = ws.length, acc = cm.reduce((s, r, i) => s + r[i], 0) / n;
    const f1 = cm.map((r, i) => { const tp = r[i], fp = cm.reduce((s, x, j) => s + (j !== i ? x[i] : 0), 0), fn = r.reduce((s, x, j) => s + (j !== i ? x : 0), 0); return tp ? 2 * tp / (2 * tp + fp + fn) : 0; });
    return { acc, f1: f1.reduce((a, b) => a + b, 0) / 4, cm };
  });
  AN.n = ws.length; AN.ws = ws; renderAn(); log('g', `Model analizi tamamlandı: ${ws.length} pencere`);
};
$('anModel').onchange = () => AN && renderAn();
function drawScatter() {
  const c = prep($('sc')); if (!c) return;
  const { x, w, h } = c, L = 52, Bt = 30;
  const ws = AN && AN.ws ? AN.ws : null;
  const fx = [18, 32], fy = [-10, 60];
  const X = v => L + (w - L - 34) * (v - fx[0]) / (fx[1] - fx[0]), Y = v => 10 + (h - Bt - 10) * (1 - (v - fy[0]) / (fy[1] - fy[0]));
  x.strokeStyle = COL.line; x.fillStyle = COL.mut; x.lineWidth = 1;
  for (let f = 18; f <= 32; f += 2) { x.beginPath(); x.moveTo(X(f), 10); x.lineTo(X(f), h - Bt); x.stroke(); x.fillText(f + ' Hz', X(f) - 12, h - 10); }
  for (let v = -10; v <= 60; v += 10) { x.fillText(v + ' g', 0, Y(v) + 4); }
  if (!ws) { x.fillText('Analiz çalıştırıldığında her pencere burada bir nokta olarak görünür.', L + 10, h / 2); return; }
  const cols = [COL.ok, COL.ink, COL.bad, COL.acc];
  for (const p of ws) { x.fillStyle = cols[p.c]; x.globalAlpha = .75; x.beginPath(); x.arc(X(Math.max(fx[0], Math.min(fx[1], p.f.f2))), Y(Math.max(fy[0], Math.min(fy[1], p.f.dF))), 4, 0, 7); x.fill(); }
  x.globalAlpha = 1;
}
function renderAn() {
  const best = AN.indexOf(AN.reduce((a, b) => b.acc > a.acc ? b : a));
  $('anBars').innerHTML = AN.map((r, i) => `<div class="r${i === best ? ' best' : ''}"><span>${M[i].ad}</span><div class="bar"><b style="width:${(r.acc * 100).toFixed(1)}%"></b></div><em>%${fmt(r.acc * 100, 1)}</em></div>`).join('') +
    `<p class="muted small">Makro F1: ${AN.map((r, i) => `${M[i].kisa} ${fmt(r.f1, 2)}`).join(' · ')}<br>Toplam ${AN.n} test penceresi.</p>`;
  const k = +$('anModel').value, cm = AN[k].cm;
  $('cmTitle').textContent = `Karışıklık matrisi · ${M[k].ad}`;
  $('cm').innerHTML = `<thead><tr><th>Gerçek \\ Tahmin</th>${C.map(c => `<th>${c.kisa}</th>`).join('')}</tr></thead><tbody>` +
    cm.map((r, i) => { const t = r.reduce((a, b) => a + b, 0) || 1; return `<tr><th>${C[i].ad}</th>${r.map((v, j) => `<td class="${i === j ? 'd' : ''}" style="background:color-mix(in srgb,${i === j ? 'var(--acc)' : 'var(--mut)'} ${Math.round(v / t * (i === j ? 55 : 40))}%,transparent)">${v}<br><small>%${fmt(v / t * 100, 0)}</small></td>`).join('')}</tr>`; }).join('') + '</tbody>';
}

// ---------- Ayarlar ----------
function renderSettings() {
  for (const r of document.querySelectorAll('input[name=src]')) r.checked = r.value === S.src;
  $('sBaud').value = String(S.baud); $('sWs').value = S.ws; $('sSpan').value = S.span; $('sChord').value = S.chord;
  $('sX1').value = S.x1; $('sX2').value = S.x2; $('sFs').value = S.fs; $('sWarn').value = S.warn; $('sBad').value = S.bad;
}
$('srcApply').onclick = () => {
  S.src = document.querySelector('input[name=src]:checked').value; S.baud = +$('sBaud').value; S.ws = $('sWs').value.trim();
  store.set('settings', S); startSource(S.src); if (S.src === 'sim') location.hash = 'izleme';
};
$('setSave').onclick = () => {
  const n = id => +$(id).value;
  if (!(n('sSpan') > 10 && n('sX1') > 0 && n('sX2') > n('sX1') && n('sX2') < n('sSpan'))) return toast('Sensör konumları kanat açıklığı içinde ve sıralı olmalı');
  Object.assign(S, { span: n('sSpan'), chord: n('sChord'), x1: n('sX1'), x2: n('sX2'), fs: Math.max(20, n('sFs')), warn: n('sWarn'), bad: Math.max(n('sBad'), n('sWarn') + 0.5) });
  store.set('settings', S); buildWing(); toast('Ayarlar kaydedildi');
};

// ---------- Başlangıç ----------
readColors();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);
new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
buildWing();
log('g', 'AeroSense başlatıldı');
startSource('sim', true).then(() => { if (S.src !== 'sim') { $('srcMsg').textContent = 'Kayıtlı kaynağa bağlanmak için "Bağlan" düğmesine basın.'; } });
route();
setInterval(drawAll, 60);
if (params.get('ornek') === 'kayit' && !RECS.length) {
  C.forEach((c, k) => { const s = new Model.Simulator(S.fs); s.setClass(k, true); const rows = []; for (let i = 0; i < 15 * S.fs; i++) { const v = s.next(); rows.push([i * 10, +v[0].toFixed(5), +v[1].toFixed(5), +v[2].toFixed(3)]); } RECS.push({ id: Date.now() + k, name: `Örnek ölçüm · ${c.ad}`, label: k, date: Date.now() - (4 - k) * 600000, fs: S.fs, rows }); });
  saveRecs();
}
if (params.get('oto') === 'analiz') setTimeout(() => $('anRun').click(), 300);
}
