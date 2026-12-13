// 御朱印の「見た目」で照合する
//
// 切り抜いた御朱印を 12×18 マスに分け、マスごとに「朱印の赤の量」と「墨の量」を数えた
// 特徴（432 個の数）を作ります。朱印の形・位置は同じ寺社ならほぼ変わらないため、
// 草書で文字が読めなくても、登録済みの見本と似ているかで候補を絞れます。
// 墨書きは書き手によって変わるので、赤（朱印）の一致を重く見ます。

export const GW = 12, GH = 18;
const N = GW * GH;

/** canvas から特徴を作る（0〜255 の整数 432 個） */
export function describe(canvas) {
  const S = 4, w = GW * S, h = GH * S;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(canvas, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const red = new Float32Array(N), ink = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    for (let xx = 0; xx < w; xx++) {
      const i = (y * w + xx) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const s = mx ? (mx - mn) / mx : 0, v = mx / 255;
      const cell = ((y / S) | 0) * GW + ((xx / S) | 0);
      if (r > g + 35 && r > b + 35 && s > 0.3) red[cell] += 1;        // 朱・赤・橙の印
      else if (v < 0.42 && s < 0.45) ink[cell] += 1;                  // 墨
    }
  }
  const out = new Array(N * 2);
  for (let k = 0; k < N; k++) { out[k] = Math.round((red[k] / (S * S)) * 255); out[N + k] = Math.round((ink[k] / (S * S)) * 255); }
  return out;
}

function cosShift(a, b, off, dx, dy) {
  let ab = 0, aa = 0, bb = 0;
  for (let y = 0; y < GH; y++) {
    const yy = y + dy; if (yy < 0 || yy >= GH) continue;
    for (let x = 0; x < GW; x++) {
      const xx = x + dx; if (xx < 0 || xx >= GW) continue;
      const p = a[off + y * GW + x], q = b[off + yy * GW + xx];
      ab += p * q; aa += p * p; bb += q * q;
    }
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** 0〜1 の似ている度合い（切り抜きのずれを 1 マスまで許す） */
export function similarity(a, b) {
  if (!a || !b || a.length !== N * 2 || b.length !== N * 2) return 0;
  let best = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const s = 0.7 * cosShift(a, b, 0, dx, dy) + 0.3 * cosShift(a, b, N, dx, dy);
    if (s > best) best = s;
  }
  return best;
}

// ---------- 運営者の見本（data/refs/refs.json） ----------
let refsCache = null;
export function loadRefs() {
  if (!refsCache) refsCache = fetch('data/refs/refs.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : { items: [] }))
    .then((j) => (Array.isArray(j.items) ? j.items.filter((it) => it.place_id && Array.isArray(it.d)) : []))
    .catch(() => []);
  return refsCache;
}

/**
 * 見本と自分の過去の記録から、似ている御朱印を寺社ごとに上位 limit 件返す
 * 戻り値: [{ key, place_id, name, score, src: 'ref' | 'mine', file?, rec? }]
 */
export function rankSimilar(desc, refs, mine, places, limit = 5) {
  const byKey = new Map();
  const put = (m) => { const cur = byKey.get(m.key); if (!cur || m.score > cur.score) byKey.set(m.key, m); };
  const placeById = new Map(places.map((p) => [p.id, p]));
  for (const r of refs) {
    const p = placeById.get(r.place_id);
    put({ key: 'p:' + r.place_id, place_id: r.place_id, name: p?.name || r.name || r.place_id, score: similarity(desc, r.d), src: 'ref', file: r.file, place: p });
  }
  for (const g of mine) {
    if (!g.desc || !g.image) continue;
    const key = g.place_id ? 'p:' + g.place_id : 'n:' + g.name;
    put({ key, place_id: g.place_id || null, name: g.name, score: similarity(desc, g.desc), src: 'mine', rec: g, place: g.place_id ? placeById.get(g.place_id) : null });
  }
  return [...byKey.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
