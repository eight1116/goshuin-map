// 御朱印の自動切り抜き
// 1) 写真を縮小し、「明るく色の薄い紙」の領域を見つける（朱印の赤や墨は穴埋め）
// 2) いちばん大きな紙の領域の四隅を求める
// 3) 四隅を射影変換して、まっすぐな長方形に切り出す
// 四隅は画面上でドラッグして調整できます。

/** 画像（ImageBitmap/HTMLImageElement/Canvas）を最大辺 max の canvas に描く */
export function toCanvas(img, max = 2400, rotate = 0) {
  const w0 = img.width, h0 = img.height;
  const s = Math.min(1, max / Math.max(w0, h0));
  const w = Math.round(w0 * s), h = Math.round(h0 * s);
  const c = document.createElement('canvas');
  const rot = ((rotate % 360) + 360) % 360;
  c.width = rot % 180 ? h : w;
  c.height = rot % 180 ? w : h;
  const x = c.getContext('2d');
  x.translate(c.width / 2, c.height / 2);
  x.rotate((rot * Math.PI) / 180);
  x.drawImage(img, -w / 2, -h / 2, w, h);
  return c;
}

function otsu(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}

function morph(mask, w, h, r, dilate) {
  // 横→縦の分離型で高速に膨張/収縮
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = dilate ? 0 : 1;
    for (let k = -r; k <= r; k++) { const xx = x + k; const m = xx < 0 || xx >= w ? 0 : mask[y * w + xx]; if (dilate ? m : !m) { v = dilate ? 1 : 0; break; } }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = dilate ? 0 : 1;
    for (let k = -r; k <= r; k++) { const yy = y + k; const m = yy < 0 || yy >= h ? 0 : tmp[yy * w + x]; if (dilate ? m : !m) { v = dilate ? 1 : 0; break; } }
    out[y * w + x] = v;
  }
  return out;
}

/** 紙の四隅を推定して [左上, 右上, 右下, 左下]（元の canvas 座標）を返す */
export function detectQuad(canvas) {
  const W = canvas.width, H = canvas.height;
  const S = 320 / Math.max(W, H);
  const w = Math.max(8, Math.round(W * S)), h = Math.max(8, Math.round(H * S));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h, val = new Uint8Array(n), sat = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    val[i] = mx; sat[i] = mx ? (mx - mn) / mx : 0; hist[mx]++;
  }
  const thr = Math.max(otsu(hist, n), 110);
  let mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = val[i] >= thr && sat[i] < 0.3 ? 1 : 0;
  // 朱印・墨の穴を埋める（閉じる）→ 細いつながりを切る（開く）
  const r = Math.max(2, Math.round(Math.max(w, h) / 60));
  mask = morph(morph(mask, w, h, r * 2, true), w, h, r * 2, false);
  mask = morph(morph(mask, w, h, r, false), w, h, r, true);

  // 最大の連結成分
  const lab = new Int32Array(n).fill(-1);
  let bestId = -1, bestArea = 0, bestScore = 0;
  const stack = new Int32Array(n);
  let id = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i] || lab[i] >= 0) continue;
    let sp = 0, area = 0, cx = 0, cy = 0;
    stack[sp++] = i; lab[i] = id;
    while (sp) {
      const p = stack[--sp]; area++;
      const x = p % w, y = (p / w) | 0; cx += x; cy += y;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) if (q >= 0 && mask[q] && lab[q] < 0) { lab[q] = id; stack[sp++] = q; }
    }
    cx /= area; cy /= area;
    const center = 1 - Math.hypot(cx / w - 0.5, cy / h - 0.5); // 中央にある紙を優先
    const score = area * (0.6 + 0.4 * center);
    if (score > bestScore) { bestScore = score; bestArea = area; bestId = id; }
    id++;
  }

  const full = inset(W, H, 0.03);
  if (bestId < 0 || bestArea < n * 0.08 || bestArea > n * 0.97) return { quad: full, auto: false };

  // 外接四角形を、対角方向の極値（x+y, x−y）で近似
  let tl = [0, 0, Infinity], br = [0, 0, -Infinity], tr = [0, 0, -Infinity], bl = [0, 0, Infinity];
  for (let i = 0; i < n; i++) {
    if (lab[i] !== bestId) continue;
    const x = i % w, y = (i / w) | 0;
    const s1 = x + y, s2 = x - y;
    if (s1 < tl[2]) tl = [x, y, s1];
    if (s1 > br[2]) br = [x, y, s1];
    if (s2 > tr[2]) tr = [x, y, s2];
    if (s2 < bl[2]) bl = [x, y, s2];
  }
  const k = 1 / S;
  const quad = [tl, tr, br, bl].map(([x, y]) => [Math.min(W, Math.max(0, (x + 0.5) * k)), Math.min(H, Math.max(0, (y + 0.5) * k))]);
  // 縮みすぎた（三角形に近い）場合は全体を使う
  if (polyArea(quad) < W * H * 0.06) return { quad: full, auto: false };
  return { quad, auto: true };
}

export function inset(W, H, f) {
  const x = W * f, y = H * f;
  return [[x, y], [W - x, y], [W - x, H - y], [x, H - y]];
}
function polyArea(q) {
  let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

// 8 元連立方程式で射影変換（dst → src）を求める
function homography(dst, src) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i], [u, v] = src[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return b.map((v, i) => v / A[i][i]);
}

/** quad の内側を長方形に切り出した canvas を返す（長辺 maxOut px まで） */
export function warp(src, quad, maxOut = 1600) {
  const [tl, tr, br, bl] = quad;
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let ow = Math.max(len(tl, tr), len(bl, br)), oh = Math.max(len(tl, bl), len(tr, br));
  const s = Math.min(1, maxOut / Math.max(ow, oh));
  ow = Math.max(1, Math.round(ow * s)); oh = Math.max(1, Math.round(oh * s));
  const H = homography([[0, 0], [ow, 0], [ow, oh], [0, oh]], quad);
  const sw = src.width, sh = src.height;
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas'); out.width = ow; out.height = oh;
  const octx = out.getContext('2d');
  const od = octx.createImageData(ow, oh), o = od.data;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const z = H[6] * X + H[7] * Y + 1;
      let u = (H[0] * X + H[1] * Y + H[2]) / z - 0.5, v = (H[3] * X + H[4] * Y + H[5]) / z - 0.5;
      u = Math.min(sw - 1.001, Math.max(0, u)); v = Math.min(sh - 1.001, Math.max(0, v));
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const j = (y * ow + x) * 4;
      for (let c = 0; c < 3; c++) {
        o[j + c] = (sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx) * (1 - fy) + (sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx) * fy;
      }
      o[j + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}

/** 四隅をドラッグで調整するエディタ */
export class QuadEditor {
  constructor(canvasEl) {
    this.el = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.src = null; this.quad = null; this.drag = -1;
    canvasEl.addEventListener('pointerdown', (e) => this.down(e));
    canvasEl.addEventListener('pointermove', (e) => this.move(e));
    canvasEl.addEventListener('pointerup', () => { this.drag = -1; });
    canvasEl.addEventListener('pointercancel', () => { this.drag = -1; });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(canvasEl);
  }
  set(src, quad) { this.src = src; this.quad = quad.map((p) => [...p]); this.draw(); }
  layout() {
    const r = this.el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(r.width)), maxH = Math.min(window.innerHeight * 0.62, 640);
    const s = Math.min(W / this.src.width, maxH / this.src.height);
    const cw = this.src.width * s, ch = this.src.height * s;
    this.el.style.height = ch + 'px';
    this.el.width = Math.round(W * dpr); this.el.height = Math.round(ch * dpr);
    this.view = { s, ox: (W - cw) / 2, oy: 0, dpr };
  }
  toScreen([x, y]) { const v = this.view; return [v.ox + x * v.s, v.oy + y * v.s]; }
  toSrc(cx, cy) {
    const r = this.el.getBoundingClientRect(), v = this.view;
    return [Math.min(this.src.width, Math.max(0, (cx - r.left - v.ox) / v.s)), Math.min(this.src.height, Math.max(0, (cy - r.top - v.oy) / v.s))];
  }
  draw() {
    if (!this.src) return;
    this.layout();
    const { ctx } = this, v = this.view;
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    ctx.clearRect(0, 0, this.el.width, this.el.height);
    ctx.drawImage(this.src, v.ox, v.oy, this.src.width * v.s, this.src.height * v.s);
    const pts = this.quad.map((p) => this.toScreen(p));
    // 外側を暗く
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, this.el.width, this.el.height);
    ctx.moveTo(...pts[0]); for (const p of pts.slice(1)) ctx.lineTo(...p); ctx.closePath();
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fill('evenodd');
    ctx.restore();
    ctx.beginPath(); ctx.moveTo(...pts[0]); for (const p of pts.slice(1)) ctx.lineTo(...p); ctx.closePath();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#ee5a43'; ctx.stroke();
    for (const [x, y] of pts) {
      ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#d23a26'; ctx.stroke();
    }
  }
  down(e) {
    if (!this.src) return;
    const r = this.el.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let bi = -1, bd = 36;
    this.quad.forEach((q, i) => { const [x, y] = this.toScreen(q); const d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; bi = i; } });
    if (bi >= 0) { this.drag = bi; this.el.setPointerCapture(e.pointerId); e.preventDefault(); }
  }
  move(e) {
    if (this.drag < 0) return;
    this.quad[this.drag] = this.toSrc(e.clientX, e.clientY);
    this.draw();
  }
}
