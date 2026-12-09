/* CT abdomen viewer: a small, dependency-light DICOM stack viewer.
   Parses uncompressed DICOM with dicomParser, builds a volume, and renders
   axial, coronal and sagittal planes on a canvas with W/L, zoom, pan,
   length and ROI (HU) measurements. */
{
const $ = id => document.getElementById(id);
const VERSION = 'v8';
$('ver').textContent = VERSION;
const cv = $('cv'), ctx = cv.getContext('2d'), vp = $('vp');
const off = document.createElement('canvas'), offc = off.getContext('2d');
const PRESETS = [[400, 40], [160, 70], [600, 150], [1800, 400], [1500, -600]];
const UNCOMPRESSED = ['1.2.840.10008.1.2', '1.2.840.10008.1.2.1'];

const S = {
  series: [],        // {id,label,note,count,uid,files?,slices[],loaded,vol?}
  cur: null,         // current series
  view: 'ax', idx: { ax: 0, cor: 0, sag: 0 },
  ww: 400, wc: 40, inv: false, zoom: 1, panX: 0, panY: 0,
  tool: 'stack', meas: [], paths: [], ap: null, cine: null, lutKey: '', lut: null,
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- DICOM parsing ---------- */
function parse(buf, name) {
  const bytes = new Uint8Array(buf);
  const ds = dicomParser.parseDicom(bytes);
  const str = t => ds.string(t);
  const nums = t => (str(t) || '').split('\\').map(Number).filter(v => !isNaN(v));
  const ts = str('x00020010') || '1.2.840.10008.1.2';
  const el = ds.elements.x7fe00010;
  if (!el) throw new Error('geen beelddata');
  if (!UNCOMPRESSED.includes(ts) || el.encapsulatedPixelData) throw new Error('gecomprimeerd DICOM (' + ts + ') wordt niet ondersteund');
  const rows = ds.uint16('x00280010'), cols = ds.uint16('x00280011');
  const bits = ds.uint16('x00280100'), signed = ds.uint16('x00280103') === 1;
  if ((ds.uint16('x00280002') || 1) !== 1) throw new Error('kleurenbeelden worden niet ondersteund');
  const slope = ds.floatString('x00281053') ?? 1, icpt = ds.floatString('x00281052') ?? 0;
  const n = rows * cols;
  const raw = buf.slice(el.dataOffset, el.dataOffset + n * (bits / 8));
  const src = bits === 8 ? new Uint8Array(raw) : signed ? new Int16Array(raw) : new Uint16Array(raw);
  const px = new Int16Array(n);
  for (let i = 0; i < n; i++) { const v = src[i] * slope + icpt; px[i] = v < -32768 ? -32768 : v > 32767 ? 32767 : v; }
  const ps = nums('x00280030'), ipp = nums('x00200032'), iop = nums('x00200037');
  return {
    name, rows, cols, px,
    rowSp: ps[0] || 1, colSp: ps[1] || ps[0] || 1,
    ipp: ipp.length === 3 ? ipp : [0, 0, ds.floatString('x00201041') || 0],
    iop: iop.length === 6 ? iop : [1, 0, 0, 0, 1, 0],
    inst: ds.intString('x00200013') || 0,
    wc: nums('x00281050')[0], ww: nums('x00281051')[0],
    inv: str('x00280004') === 'MONOCHROME1',
    uid: str('x0020000e') || 'onbekend', desc: str('x0008103e') || '', mod: str('x00080060') || '',
    thick: ds.floatString('x00180050'), age: str('x00101010') || '', sex: str('x00100040') || '',
    date: str('x00080020') || '', study: str('x00081030') || '',
  };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/* Sort slices along the normal (index 0 = most superior/first), derive geometry. */
function buildVolume(se) {
  let sl = se.slices.filter(Boolean);
  const f = sl[0];
  sl = sl.filter(s => s.rows === f.rows && s.cols === f.cols);
  const r = f.iop.slice(0, 3), c = f.iop.slice(3), nrm = cross(r, c);
  sl.sort((a, b) => dot(b.ipp, nrm) - dot(a.ipp, nrm) || a.inst - b.inst);
  let dz = 0;
  for (let i = 1; i < sl.length; i++) dz += Math.abs(dot(sl[i].ipp, nrm) - dot(sl[i - 1].ipp, nrm));
  dz = sl.length > 1 ? dz / (sl.length - 1) : (f.thick || 1);
  se.slices = sl;
  se.vol = { rows: f.rows, cols: f.cols, n: sl.length, rowSp: f.rowSp, colSp: f.colSp, dz: dz || 1, r, c, nrm };
}

/* ---------- loading ---------- */
async function loadCaseSeries(se) {
  if (se.loaded || se.loading) return se.loading;
  se.slices = new Array(se.count).fill(null);
  let done = 0;
  const urls = Array.from({ length: se.count }, (_, i) => `${S.base}${se.id}/${String(i + 1).padStart(4, '0')}.dcm`);
  showLoad(true, 0, se.count);
  se.loading = (async () => {
    let next = 0;
    const worker = async () => {
      while (next < urls.length) {
        const i = next++;
        const res = await fetch(urls[i]);
        if (!res.ok) throw new Error('kon ' + urls[i] + ' niet laden');
        se.slices[i] = parse(await res.arrayBuffer(), urls[i]);
        done++;
        if (S.cur === se) { showLoad(true, done, se.count); if (i === S.idx.ax && S.view === 'ax') render(); }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    buildVolume(se); se.loaded = true;
    thumb(se);
  })();
  try { await se.loading; } catch (e) { se.loading = null; throw e; }
  return se.loading;
}

async function loadLocal(files) {
  const groups = new Map(); let bad = 0, lastErr = '';
  showLoad(true, 0, files.length);
  let k = 0;
  for (const f of files) {
    try {
      const s = parse(await f.arrayBuffer(), f.name);
      if (!groups.has(s.uid)) groups.set(s.uid, []);
      groups.get(s.uid).push(s);
    } catch (e) { bad++; lastErr = e.message; }
    showLoad(true, ++k, files.length);
  }
  if (!groups.size) { showLoad(false); flash('Geen leesbare DICOM-beelden gevonden' + (lastErr ? ': ' + lastErr : '.')); return; }
  const added = [];
  for (const [uid, sl] of groups) {
    const se = { id: 'local-' + uid, uid, label: sl[0].desc || sl[0].mod || 'Eigen serie', note: 'eigen bestand', count: sl.length, slices: sl, loaded: true, local: true };
    buildVolume(se); S.series.push(se); added.push(se); thumb(se);
  }
  renderSeriesList();
  await select(added.sort((a, b) => b.count - a.count)[0]);
  if (bad) flash(`${bad} bestand(en) overgeslagen: ${lastErr}`);
}

function showLoad(on, d, t) {
  $('load').style.display = on && d < t ? 'block' : 'none';
  if (on) { $('barf').style.width = (t ? 100 * d / t : 0) + '%'; $('loadt').textContent = `${d} van ${t} beelden`; }
}
let flashT;
function flash(msg) {
  const el = $('loadt'); $('load').style.display = 'block'; $('barf').style.width = '0';
  $('load').firstChild.textContent = ''; el.textContent = msg;
  clearTimeout(flashT); flashT = setTimeout(() => { $('load').style.display = 'none'; $('load').firstChild.textContent = 'Scan laden…'; }, 5000);
}

/* ---------- planes ---------- */
function planeSize(v = S.view, se = S.cur) {
  const V = se.vol;
  if (!V) return { w: se.slices.find(Boolean)?.cols || 512, h: se.slices.find(Boolean)?.rows || 512, sx: 1, sy: 1, n: se.count };
  if (v === 'ax') return { w: V.cols, h: V.rows, sx: V.colSp, sy: V.rowSp, n: V.n };
  if (v === 'cor') return { w: V.cols, h: V.n, sx: V.colSp, sy: V.dz, n: V.rows };
  return { w: V.rows, h: V.n, sx: V.rowSp, sy: V.dz, n: V.cols };
}
/* returns Int16Array of HU for the current plane, or null if not loaded */
function plane(v = S.view, i = S.idx[v], se = S.cur) {
  if (v === 'ax') return se.slices[i]?.px || null;
  if (!se.vol) return null;
  const V = se.vol, out = new Int16Array(v === 'cor' ? V.cols * V.n : V.rows * V.n);
  if (v === 'cor') for (let k = 0; k < V.n; k++) out.set(se.slices[k].px.subarray(i * V.cols, (i + 1) * V.cols), k * V.cols);
  else for (let k = 0; k < V.n; k++) { const p = se.slices[k].px; for (let j = 0; j < V.rows; j++) out[k * V.rows + j] = p[j * V.cols + i]; }
  return out;
}
function oriLabel(vec) {
  const L = [['R', 'L'], ['A', 'P'], ['I', 'S']];
  const a = vec.map(Math.abs), m = a.indexOf(Math.max(...a));
  return L[m][vec[m] > 0 ? 1 : 0];
}
function axes(v = S.view) {
  const V = S.cur?.vol; if (!V) return null;
  const down = V.nrm.map(x => -x);
  return v === 'ax' ? [V.r, V.c] : v === 'cor' ? [V.r, down] : [V.c, down];
}

/* ---------- multi-slice path (e.g. bowel length) ---------- */
/* voxel coords [col,row,k] from a point in a plane, and back */
function toVox(v, idx, x, y) { return v === 'ax' ? [x, y, idx] : v === 'cor' ? [x, idx, y] : [idx, x, y]; }
function fromVox(v, p) { return v === 'ax' ? { x: p[0], y: p[1], d: p[2] } : v === 'cor' ? { x: p[0], y: p[2], d: p[1] } : { x: p[1], y: p[2], d: p[0] }; }
function segMM(se, a, b) { const V = se.vol; return Math.hypot((b[0] - a[0]) * V.colSp, (b[1] - a[1]) * V.rowSp, (b[2] - a[2]) * V.dz); }
function pathLen(P) { let t = 0; for (let i = 1; i < P.pts.length; i++) t += segMM(P.se, P.pts[i - 1], P.pts[i]); return t; }
function addPathPoint(e) {
  if (!S.cur.vol) { flash('Wacht tot de serie geladen is.'); return; }
  const [x, y] = toImg(e), p = planeSize();
  if (x < 0 || y < 0 || x >= p.w || y >= p.h) return;
  if (!S.ap || S.ap.se !== S.cur) { S.ap = { se: S.cur, pts: [], t: performance.now() }; S.paths.push(S.ap); }
  S.ap.pts.push(toVox(S.view, S.idx[S.view], x, y));
  pathUI(); renderMeasList(); render();
}
function undoPathPoint() {
  if (!S.ap) return;
  S.ap.pts.pop();
  if (!S.ap.pts.length) { S.paths.splice(S.paths.indexOf(S.ap), 1); S.ap = null; }
  pathUI(); renderMeasList(); render();
}
function finishPath() {
  if (S.ap && S.ap.pts.length < 2) S.paths.splice(S.paths.indexOf(S.ap), 1);
  S.ap = null; pathUI(); renderMeasList(); render();
}
function pathUI() {
  $('pbox').classList.toggle('on', S.tool === 'path');
  const P = S.ap;
  $('ptxt').textContent = !P ? 'Pad: klik een punt, scrol, klik het volgende punt'
    : `Pad: ${P.pts.length} punt${P.pts.length === 1 ? '' : 'en'} · ${pathLen(P).toFixed(1)} mm`;
  $('pundo').hidden = !P; $('pdone').hidden = !P;
}
function drawPaths(g) {
  const k = devicePixelRatio, i = S.idx[S.view];
  const X = x => g.x0 + x * g.p.sx * g.fit, Y = y => g.y0 + y * g.p.sy * g.fit;
  ctx.shadowColor = '#000';
  for (const P of S.paths) {
    if (P.se !== S.cur || !P.pts.length) continue;
    const pr = P.pts.map(p => fromVox(S.view, p)), col = P === S.ap ? '#ffcf5a' : '#5ad1ff';
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2 * k;
    /* the part of each segment that lies in this slice (slab i-0.5 .. i+0.5) */
    for (let j = 1; j < pr.length; j++) {
      const a = pr[j - 1], b = pr[j], dd = b.d - a.d;
      let t0 = 0, t1 = 1;
      if (Math.abs(dd) < 1e-6) { if (Math.abs(a.d - i) >= .5) continue; }
      else {
        let u = (i - .5 - a.d) / dd, v = (i + .5 - a.d) / dd; if (u > v) [u, v] = [v, u];
        t0 = Math.max(0, u); t1 = Math.min(1, v); if (t0 >= t1) continue;
      }
      ctx.beginPath();
      ctx.moveTo(X(a.x + (b.x - a.x) * t0), Y(a.y + (b.y - a.y) * t0));
      ctx.lineTo(X(a.x + (b.x - a.x) * t1), Y(a.y + (b.y - a.y) * t1));
      ctx.stroke();
    }
    let label = null;
    pr.forEach((q, j) => {
      const dist = Math.abs(q.d - i);
      if (dist >= 3.5) return;
      const on = dist < .5;
      ctx.globalAlpha = on ? 1 : .55 - dist * .12;
      ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.arc(X(q.x), Y(q.y), (on ? 4.5 : 3) * k, 0, Math.PI * 2);
      on ? ctx.fill() : ctx.stroke();
      if (on) { ctx.shadowBlur = 3 * k; ctx.fillText(String(j + 1), X(q.x) + 7 * k, Y(q.y) - 6 * k); ctx.shadowBlur = 0; label = q; }
    });
    ctx.globalAlpha = 1;
    if (label && P.pts.length > 1) { ctx.shadowBlur = 3 * k; ctx.fillText(`${pathLen(P).toFixed(1)} mm`, X(label.x) + 8 * k, Y(label.y) + 16 * k); ctx.shadowBlur = 0; }
  }
}

/* ---------- rendering ---------- */
function lut() {
  const key = S.ww + '|' + S.wc + '|' + S.inv;
  if (key === S.lutKey) return S.lut;
  const L = new Uint8ClampedArray(65536), lo = S.wc - S.ww / 2;
  for (let i = 0; i < 65536; i++) { let g = ((i - 32768) - lo) / S.ww * 255; if (S.inv) g = 255 - g; L[i] = g; }
  S.lutKey = key; S.lut = L; return L;
}
function geom() {
  const p = planeSize(), W = cv.width, H = cv.height;
  const fit = Math.min(W / (p.w * p.sx), H / (p.h * p.sy)) * S.zoom;
  const dw = p.w * p.sx * fit, dh = p.h * p.sy * fit;
  return { p, fit, x0: (W - dw) / 2 + S.panX * devicePixelRatio, y0: (H - dh) / 2 + S.panY * devicePixelRatio, dw, dh };
}
function toImg(e) {
  const r = cv.getBoundingClientRect(), g = geom();
  const X = (e.clientX - r.left) * devicePixelRatio, Y = (e.clientY - r.top) * devicePixelRatio;
  return [(X - g.x0) / (g.p.sx * g.fit), (Y - g.y0) / (g.p.sy * g.fit)];
}
let raf = 0;
function render() { if (!raf) raf = requestAnimationFrame(draw); }
function draw() {
  raf = 0;
  const W = Math.round(vp.clientWidth * devicePixelRatio), H = Math.round(vp.clientHeight * devicePixelRatio);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (!S.cur) return;
  const g = geom(), data = plane();
  if (data) {
    const { w, h } = g.p;
    if (off.width !== w || off.height !== h) { off.width = w; off.height = h; }
    const img = offc.createImageData(w, h), d = img.data, L = lut();
    for (let i = 0, j = 0; i < data.length; i++, j += 4) { const v = L[data[i] + 32768]; d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255; }
    offc.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, g.x0, g.y0, g.dw, g.dh);
  }
  drawMeas(g);
  drawPaths(g);
  overlay(g);
}
function drawMeas(g) {
  const k = devicePixelRatio, X = p => g.x0 + p[0] * g.p.sx * g.fit, Y = p => g.y0 + p[1] * g.p.sy * g.fit;
  ctx.lineWidth = 1.6 * k; ctx.font = `${13 * k}px "IBM Plex Sans", system-ui, sans-serif`;
  for (const m of S.meas) {
    if (m.se !== S.cur || m.view !== S.view || m.idx !== S.idx[S.view]) continue;
    ctx.strokeStyle = '#7ee0a1'; ctx.fillStyle = '#7ee0a1';
    ctx.beginPath();
    if (m.type === 'len') { ctx.moveTo(X(m.a), Y(m.a)); ctx.lineTo(X(m.b), Y(m.b)); }
    else { const cx = (X(m.a) + X(m.b)) / 2, cy = (Y(m.a) + Y(m.b)) / 2; ctx.ellipse(cx, cy, Math.abs(X(m.b) - X(m.a)) / 2, Math.abs(Y(m.b) - Y(m.a)) / 2, 0, 0, Math.PI * 2); }
    ctx.stroke();
    const tx = Math.max(X(m.a), X(m.b)) + 6 * k, ty = Math.min(Y(m.a), Y(m.b));
    const lines = measText(m);
    ctx.shadowColor = '#000'; ctx.shadowBlur = 3 * k;
    lines.forEach((t, i) => ctx.fillText(t, tx, ty + (i + 1) * 15 * k));
    ctx.shadowBlur = 0;
  }
}
function measStats(m) {
  const p = planeSize(m.view, m.se);
  if (m.type === 'len') return { mm: Math.hypot((m.b[0] - m.a[0]) * p.sx, (m.b[1] - m.a[1]) * p.sy) };
  const data = plane(m.view, m.idx, m.se); if (!data) return null;
  const cx = (m.a[0] + m.b[0]) / 2, cy = (m.a[1] + m.b[1]) / 2, rx = Math.abs(m.b[0] - m.a[0]) / 2, ry = Math.abs(m.b[1] - m.a[1]) / 2;
  let n = 0, s = 0, s2 = 0, mn = Infinity, mx = -Infinity;
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(p.h - 1, Math.ceil(cy + ry)); y++)
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(p.w - 1, Math.ceil(cx + rx)); x++) {
      if (rx && ry && ((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2 > 1) continue;
      const v = data[y * p.w + x]; n++; s += v; s2 += v * v; if (v < mn) mn = v; if (v > mx) mx = v;
    }
  if (!n) return null;
  const mean = s / n;
  return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), area: n * p.sx * p.sy / 100, mn, mx };
}
function measText(m) {
  const st = m.st || (m.st = measStats(m)); if (!st) return [];
  return m.type === 'len' ? [`${st.mm.toFixed(1)} mm`] : [`gem ${st.mean.toFixed(0)} HU, sd ${st.sd.toFixed(0)}`, `${st.area.toFixed(2)} cm²`];
}
function overlay(g) {
  const se = S.cur, p = g.p, i = S.idx[S.view], f = se.slices.find(Boolean);
  const vname = { ax: 'Axiaal', cor: 'Coronaal', sag: 'Sagittaal' }[S.view];
  let pos = '';
  if (S.view === 'ax' && se.slices[i]) pos = `Positie ${dot(se.slices[i].ipp, se.vol?.nrm || [0, 0, 1]).toFixed(1)} mm`;
  $('otl').innerHTML = `${esc(se.label)}<br>${vname} ${i + 1} / ${p.n}<br>${pos}`;
  $('otr').innerHTML = f ? `${esc(f.mod)} ${esc(f.sex)} ${esc(f.age.replace(/^0+/, '').replace('Y', ' jaar'))}<br>${f.thick ? 'Coupedikte ' + (+f.thick).toFixed(1) + ' mm' : ''}` : '';
  $('obl').innerHTML = `W ${Math.round(S.ww)} L ${Math.round(S.wc)}${S.inv ? '<br>Geïnverteerd' : ''}`;
  $('obr').innerHTML = `Zoom ${(g.fit / (Math.min(cv.width / (p.w * p.sx), cv.height / (p.h * p.sy))) * 100).toFixed(0)}%`;
  const ax = axes();
  if (ax) { const [rt, dn] = ax; $('or').textContent = oriLabel(rt); $('ol').textContent = oriLabel(rt.map(x => -x)); $('ob').textContent = oriLabel(dn); $('ot').textContent = oriLabel(dn.map(x => -x)); }
  else ['or', 'ol', 'ob', 'ot'].forEach(id => $(id).textContent = '');
  $('sl').max = p.n - 1; $('sl').value = i; $('sn').textContent = `${i + 1}/${p.n}`;
  cv.setAttribute('aria-label', `${se.label}, ${vname.toLowerCase()} beeld ${i + 1} van ${p.n}, venster ${Math.round(S.ww)}, niveau ${Math.round(S.wc)}`);
}

/* ---------- state changes ---------- */
function setIdx(v) {
  const n = planeSize().n; v = Math.max(0, Math.min(n - 1, Math.round(v)));
  if (v !== S.idx[S.view]) { S.idx[S.view] = v; render(); }
}
function setView(v) {
  if ((v === 'cor' || v === 'sag') && !S.cur?.vol) { flash('Coronaal en sagittaal zijn beschikbaar zodra de serie geladen is.'); return; }
  S.view = v; S.zoom = 1; S.panX = S.panY = 0;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === v));
  render();
}
function setTool(t) { if (t !== 'path' && S.ap) finishPath(); S.tool = t; document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t)); pathUI(); }
function setWL(ww, wc) { S.ww = Math.max(1, ww); S.wc = wc; render(); }
function applyPreset(val) {
  if (val) { const [w, c] = val.split(',').map(Number); setWL(w, c); return; }
  const f = S.cur?.slices.find(Boolean); if (f?.ww) setWL(f.ww, f.wc);
}
function reset() { S.zoom = 1; S.panX = S.panY = 0; S.inv = false; $('inv').setAttribute('aria-pressed', 'false'); applyPreset($('preset').value); render(); }

async function select(se) {
  S.cur = se;
  document.querySelectorAll('.sr').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === se.id));
  const keepView = S.view;
  S.view = 'ax'; S.idx = { ax: 0, cor: 0, sag: 0 };
  if (se.vol) { S.idx.cor = se.vol.rows >> 1; S.idx.sag = se.vol.cols >> 1; }
  render();
  try { if (!se.loaded) await loadCaseSeries(se); }
  catch (e) { flash('Laden mislukt: ' + e.message); return; }
  if (S.cur !== se) return;
  showLoad(false);
  S.idx.cor = se.vol.rows >> 1; S.idx.sag = se.vol.cols >> 1;
  if (se.local) { const f = se.slices[0]; if (f.ww) setWL(f.ww, f.wc); }
  setView(keepView);
  renderMeasList();
}

/* ---------- series list and thumbnails ---------- */
function renderSeriesList() {
  $('series').innerHTML = S.series.map(se => `<button class="sr" data-id="${esc(se.id)}" aria-pressed="${se === S.cur}"><canvas width="64" height="64"></canvas><div><b>${esc(se.label)}</b><span>${esc(se.note || '')} · ${se.count} beelden</span></div></button>`).join('');
  document.querySelectorAll('.sr canvas').forEach(c => {
    const x = c.getContext('2d'); x.fillStyle = '#9aa6b0'; x.font = '11px system-ui, sans-serif'; x.textAlign = 'center';
    x.fillText('Tik om', 32, 30); x.fillText('te laden', 32, 44);
  });
  S.series.forEach(se => se.loaded && thumb(se));
}
function thumb(se) {
  const btn = [...document.querySelectorAll('.sr')].find(b => b.dataset.id === se.id); if (!btn || !se.vol) return;
  const c = btn.querySelector('canvas'), x = c.getContext('2d'), s = se.slices[se.slices.length >> 1];
  const t = document.createElement('canvas'); t.width = s.cols; t.height = s.rows;
  const img = t.getContext('2d').createImageData(s.cols, s.rows);
  for (let i = 0; i < s.px.length; i++) { const g = (s.px[i] + 160) / 400 * 255; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g; img.data[i * 4 + 3] = 255; }
  t.getContext('2d').putImageData(img, 0, 0);
  x.drawImage(t, 0, 0, 64, 64);
}
function renderMeasList() {
  const list = S.meas.filter(m => m.se === S.cur), paths = S.paths.filter(P => P.se === S.cur);
  const ph = paths.map(P => `<div><span>Pad · ${P.pts.length} punten${P === S.ap ? ' (bezig)' : ''}</span><span>${pathLen(P).toFixed(1)} mm <button data-p="${S.paths.indexOf(P)}" aria-label="Verwijder pad">×</button></span></div>`).join('');
  if (!list.length && !paths.length) { $('ms').innerHTML = '<span class="meta">Nog geen metingen. Kies Lengte of ROI en sleep in het beeld.</span>'; return; }
  $('ms').innerHTML = list.map(m => `<div><span>${m.type === 'len' ? 'Lengte' : 'ROI'} · ${{ ax: 'Ax', cor: 'Cor', sag: 'Sag' }[m.view]} ${m.idx + 1}</span><span>${esc(measText(m).join(', '))} <button data-m="${S.meas.indexOf(m)}" aria-label="Verwijder meting">×</button></span></div>`).join('') + ph;
}

/* ---------- pointer interaction ---------- */
const ptrs = new Map(); let drag = null, pinch = null;
vp.addEventListener('contextmenu', e => e.preventDefault());
vp.addEventListener('pointerdown', e => {
  if (!S.cur || e.target !== cv) return;
  vp.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) {
    if (drag?.m) S.meas.splice(S.meas.indexOf(drag.m), 1);
    drag = null; const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, zoom: S.zoom, px: S.panX, py: S.panY };
    return;
  }
  const tool = e.button === 2 ? 'wl' : e.button === 1 ? 'pan' : S.tool;
  if (tool === 'path') { addPathPoint(e); return; }
  drag = { tool, x: e.clientX, y: e.clientY, idx: S.idx[S.view], ww: S.ww, wc: S.wc, zoom: S.zoom, px: S.panX, py: S.panY };
  if (tool === 'len' || tool === 'roi') {
    const p = toImg(e);
    drag.m = { type: tool, se: S.cur, view: S.view, idx: S.idx[S.view], a: p, b: p.slice() };
    drag.m.t = performance.now(); S.meas.push(drag.m);
  }
});
vp.addEventListener('pointermove', e => {
  if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    S.zoom = Math.max(.2, Math.min(20, pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
    S.panX = pinch.px + (a.x + b.x) / 2 - pinch.mx; S.panY = pinch.py + (a.y + b.y) / 2 - pinch.my;
    render(); return;
  }
  if (!drag) { probe(e); return; }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (drag.tool === 'stack') setIdx(drag.idx + dy / 8);
  else if (drag.tool === 'wl') setWL(drag.ww + dx * 2, drag.wc + dy * 2);
  else if (drag.tool === 'zoom') { S.zoom = Math.max(.2, Math.min(20, drag.zoom * Math.exp(-dy / 150))); render(); }
  else if (drag.tool === 'pan') { S.panX = drag.px + dx; S.panY = drag.py + dy; render(); }
  else if (drag.m) { drag.m.b = toImg(e); drag.m.st = null; render(); }
  probe(e);
});
const end = e => {
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch = null;
  if (drag?.m) {
    const m = drag.m, p = planeSize(m.view, m.se);
    if (Math.hypot((m.b[0] - m.a[0]) * p.sx, (m.b[1] - m.a[1]) * p.sy) < 1.5) S.meas.splice(S.meas.indexOf(m), 1);
    renderMeasList(); render();
  }
  drag = null;
};
vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end);
vp.addEventListener('pointerleave', () => { if (!drag) $('hu').textContent = 'HU –'; });
function probe(e) {
  if (!S.cur) return;
  const [x, y] = toImg(e).map(Math.floor), p = planeSize(), d = plane();
  $('hu').textContent = d && x >= 0 && y >= 0 && x < p.w && y < p.h ? `${d[y * p.w + x]} HU` : 'HU –';
}
let wheelAcc = 0;
vp.addEventListener('wheel', e => {
  if (!S.cur) return; e.preventDefault();
  if (e.ctrlKey || e.metaKey) { S.zoom = Math.max(.2, Math.min(20, S.zoom * Math.exp(-e.deltaY / 300))); render(); return; }
  wheelAcc += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
  const steps = Math.trunc(wheelAcc / 40); if (steps) { wheelAcc -= steps * 40; setIdx(S.idx[S.view] + steps); }
}, { passive: false });
vp.addEventListener('dblclick', e => {
  if (!S.cur?.vol || S.tool === 'path') return;
  const [x, y] = toImg(e).map(Math.round), i = S.idx[S.view], V = S.cur.vol, cl = (v, n) => Math.max(0, Math.min(n - 1, v));
  if (S.view === 'ax') { S.idx.cor = cl(y, V.rows); S.idx.sag = cl(x, V.cols); }
  else if (S.view === 'cor') { S.idx.ax = cl(y, V.n); S.idx.sag = cl(x, V.cols); S.idx.cor = i; }
  else { S.idx.ax = cl(y, V.n); S.idx.cor = cl(x, V.rows); }
  flash('Punt gezet: wissel naar een ander vlak om het te zien.');
});

/* drag and drop / open files */
['dragenter', 'dragover'].forEach(t => vp.addEventListener(t, e => { e.preventDefault(); vp.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(t => vp.addEventListener(t, e => { e.preventDefault(); vp.classList.remove('dragging'); }));
vp.addEventListener('drop', e => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) loadLocal(f); });
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => { const f = [...e.target.files]; if (f.length) loadLocal(f); e.target.value = ''; });

/* ---------- toolbar and keys ---------- */
document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
$('preset').addEventListener('change', e => applyPreset(e.target.value));
$('sl').addEventListener('input', e => setIdx(+e.target.value));
$('inv').addEventListener('click', () => { S.inv = !S.inv; $('inv').setAttribute('aria-pressed', S.inv); render(); });
$('reset').addEventListener('click', reset);
let undoClear = null, toastT;
function toast(msg, onUndo) {
  $('toastt').textContent = msg; $('toast').hidden = false; undoClear = onUndo;
  clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; undoClear = null; }, 8000);
}
$('toastu').addEventListener('click', () => { if (undoClear) undoClear(); $('toast').hidden = true; undoClear = null; });
$('clear').addEventListener('click', () => {
  const se = S.cur, m = S.meas.filter(x => x.se === se), P = S.paths.filter(x => x.se === se);
  if (!m.length && !P.length) { toast('Er zijn geen metingen om te wissen.'); $('toastu').hidden = true; return; }
  $('toastu').hidden = false;
  S.meas = S.meas.filter(x => x.se !== se); S.paths = S.paths.filter(x => x.se !== se); if (S.ap?.se === se) S.ap = null;
  pathUI(); renderMeasList(); render();
  toast(`${m.length + P.length} meting${m.length + P.length === 1 ? '' : 'en'} gewist`, () => { S.meas.push(...m); S.paths.push(...P); renderMeasList(); render(); });
});
function undoLast() {
  if (undoClear) { $('toastu').click(); return; }
  if (S.ap && S.ap.se === S.cur) { undoPathPoint(); return; }
  const last = [...S.meas, ...S.paths].filter(x => x.se === S.cur).sort((a, b) => (a.t || 0) - (b.t || 0)).pop();
  if (!last) return;
  const a = S.meas.indexOf(last); if (a >= 0) S.meas.splice(a, 1); else S.paths.splice(S.paths.indexOf(last), 1);
  renderMeasList(); render();
}
$('pundo').addEventListener('click', undoPathPoint);
$('pdone').addEventListener('click', finishPath);
$('ms').addEventListener('click', e => {
  const b = e.target.closest('[data-m]'); if (b) { S.meas.splice(+b.dataset.m, 1); renderMeasList(); render(); return; }
  const q = e.target.closest('[data-p]'); if (q) { const P = S.paths[+q.dataset.p]; S.paths.splice(+q.dataset.p, 1); if (P === S.ap) S.ap = null; pathUI(); renderMeasList(); render(); }
});
$('series').addEventListener('click', e => { const b = e.target.closest('.sr'); if (b) { const se = S.series.find(s => s.id === b.dataset.id); if (se && se !== S.cur) select(se); } });
function toggleCine() {
  if (S.cine) { clearInterval(S.cine); S.cine = null; }
  else S.cine = setInterval(() => { const n = planeSize().n; S.idx[S.view] = (S.idx[S.view] + 1) % n; render(); }, 90);
  $('cine').setAttribute('aria-pressed', !!S.cine);
}
$('cine').addEventListener('click', toggleCine);
document.addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea') && e.target.type !== 'range') return;
  if (!S.cur) return;
  const k = e.key, i = S.idx[S.view];
  const map = {
    ArrowUp: () => setIdx(i - 1), ArrowDown: () => setIdx(i + 1), PageUp: () => setIdx(i - 10), PageDown: () => setIdx(i + 10),
    Home: () => setIdx(0), End: () => setIdx(1e6), ' ': toggleCine, r: reset, i: () => $('inv').click(),
    a: () => setView('ax'), c: () => setView('cor'), g: () => setView('sag'),
    s: () => setTool('stack'), w: () => setTool('wl'), z: () => setTool('zoom'), p: () => setTool('pan'), l: () => setTool('len'), o: () => setTool('roi'), d: () => setTool('path'), k: () => $('side').click(),
    Backspace: undoPathPoint, Enter: finishPath, Escape: finishPath,
  };
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { undoLast(); e.preventDefault(); return; }
  if (/^[1-5]$/.test(k)) { const [w, c] = PRESETS[+k - 1]; $('preset').selectedIndex = +k - 1; setWL(w, c); e.preventDefault(); return; }
  if (map[k] && !e.ctrlKey && !e.metaKey && !e.altKey) { map[k](); e.preventDefault(); }
});
new ResizeObserver(render).observe(vp);
function setSide(on) {
  document.querySelector('.app').classList.toggle('nocase', !on);
  $('side').setAttribute('aria-pressed', on);
  try { localStorage.setItem('dicomjwk-side', on ? '1' : '0'); } catch (e) {}
}
$('side').addEventListener('click', () => setSide($('side').getAttribute('aria-pressed') !== 'true'));
try { if (localStorage.getItem('dicomjwk-side') === '0') setSide(false); } catch (e) {}

/* ---------- case ---------- */
(async () => {
  S.base = 'cases/kits-00108/';
  let c;
  try { c = await (await fetch(S.base + 'case.json', { cache: 'no-cache' })).json(); }
  catch (e) { showLoad(false); flash('Casus kon niet geladen worden. Open zelf DICOM-bestanden met "Open DICOM".'); return; }
  $('htitle').textContent = c.title; $('cpat').textContent = c.patient; $('cintro').textContent = c.intro; $('cq').textContent = c.question;
  $('cans').innerHTML = c.answer.map(a => `<li>${esc(a)}</li>`).join('');
  $('cred').innerHTML = c.credits.map(x => `<p>${esc(x.text)} <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.url.replace(/^https:\/\//, ''))}</a></p>`).join('');
  document.title = c.title;
  S.series = c.series.map(s => ({ ...s }));
  renderSeriesList();
  await select(S.series.find(s => s.id === c.defaultSeries) || S.series[0]);
})();
}
