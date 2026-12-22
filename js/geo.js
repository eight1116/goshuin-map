// 住所・位置・寺社データ: Nominatim（住所検索）と Overpass API（OSM の寺社）
// どちらも無料の公開サービスです。利用規約に従い、Nominatim は 1 秒に 1 回までに抑えています。

const NOMINATIM = 'https://nominatim.openstreetmap.org/';
// 公開 Overpass サーバー（上から順に試し、つながった所を次から優先）
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

let lastNomi = 0;
let nomiChain = Promise.resolve();
function nomi(path, params) {
  const run = async () => {
    const wait = Math.max(0, lastNomi + 1100 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastNomi = Date.now();
    const u = new URL(NOMINATIM + path);
    Object.entries({ format: 'jsonv2', 'accept-language': 'ja', addressdetails: 1, ...params }).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await fetch(u);
    if (!r.ok) throw new Error('nominatim ' + r.status);
    return r.json();
  };
  const p = nomiChain.then(run, run);
  nomiChain = p.catch(() => {});
  return p;
}

/** Nominatim の address を日本式の住所に組み立てる */
export function nomiToAddress(j) {
  const a = j?.address || {};
  const pref = a.province || a.state || '';
  const city = [a.county, a.city, a.city_district, a.town, a.village].filter(Boolean);
  const local = [a.suburb, a.quarter, a.neighbourhood, a.hamlet, a.city_block, a.block].filter(Boolean);
  const num = a.house_number || '';
  const parts = [];
  for (const p of [pref, ...city, ...local]) if (p && !parts.includes(p)) parts.push(p);
  let address = parts.join('');
  if (num) address += /^\d/.test(num) ? num : num;
  return {
    postal_code: a.postcode || '',
    prefecture: pref,
    city: city.filter((c) => !/郡$/.test(c)).join('') || city.join(''),
    address,
  };
}

export async function reverseGeocode(lat, lng) {
  const j = await nomi('reverse', { lat, lon: lng, zoom: 18 });
  return nomiToAddress(j);
}

export async function geocode(q) {
  const j = await nomi('search', { q, countrycodes: 'jp', limit: 5 });
  return (j || []).map((x) => ({ name: x.name || x.display_name, lat: +x.lat, lng: +x.lon, display: x.display_name, ...nomiToAddress(x) }));
}

// ---------- Overpass ----------
export const FILTER = '["amenity"="place_of_worship"]["religion"~"^(shinto|buddhist)$"]["name"]';

let preferred = 0;
export async function overpass(q, signal, timeoutMs = 25000) {
  let err = new Error('overpass unavailable');
  for (let k = 0; k < OVERPASS.length; k++) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const i = (preferred + k) % OVERPASS.length;
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => ac.abort(), timeoutMs); // 1 台あたりの待ち時間を過ぎたら次へ
    try {
      const r = await fetch(OVERPASS[i], { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ac.signal });
      if (r.ok) {
        const j = await r.json();
        // 混雑時は 200 のまま remark にエラーが入ることがある
        if (j.remark && /error|timed out|out of memory/i.test(j.remark)) throw new Error(j.remark);
        preferred = i;
        return j.elements || [];
      }
      err = new Error('overpass ' + r.status);
    } catch (e) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      err = e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw err;
}

export function osmAddress(t) {
  if (t['addr:full']) return t['addr:full'];
  const base = ['addr:province', 'addr:county', 'addr:city', 'addr:suburb', 'addr:quarter', 'addr:neighbourhood'].map((k) => t[k] || '').join('');
  const blk = t['addr:block_number'], hn = t['addr:housenumber'];
  const num = blk && hn ? `${blk}-${hn}` : blk || hn || '';
  return base ? base + num : '';
}

export function place(el) {
  const t = el.tags || {};
  return {
    osm_type: el.type,
    osm_id: el.id,
    name: t['name:ja'] || t.name || '',
    kind: t.religion === 'shinto' ? '神社' : '寺院',
    lat: el.lat ?? el.center?.lat,
    lng: el.lon ?? el.center?.lon,
    address: osmAddress(t),
    postal_code: t['addr:postcode'] || '',
    website: t.website || t['contact:website'] || '',
  };
}

// ---------- 名前・距離の照合 ----------
export function normName(s) {
  return String(s || '').normalize('NFKC').replace(/[\s・･()（）「」〈〉]/g, '').replace(/^(宗教法人)/, '');
}
function bigrams(s) { const a = []; for (let i = 0; i < s.length - 1; i++) a.push(s.slice(i, i + 2)); return a; }
export function nameScore(a, b) {
  a = normName(a); b = normName(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.85;
  const A = bigrams(a), B = bigrams(b);
  if (!A.length || !B.length) return 0;
  const m = A.filter((x) => B.includes(x)).length;
  return (2 * m) / (A.length + B.length);
}
export function distance(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = Math.PI / 180;
  const dl = (lat2 - lat1) * r, dn = (lng2 - lng1) * r;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** 名前と距離から、AI の結果に最も合う OSM の寺社を選ぶ */
export function bestPlace(name, lat, lng, places) {
  let best = null, bs = 0;
  for (const p of places) {
    const ns = nameScore(name, p.name);
    const d = isFinite(lat) ? distance(lat, lng, p.lat, p.lng) : 0;
    const s = ns - Math.min(d / 2000, 0.3);
    if (ns >= 0.5 && s > bs) { bs = s; best = p; }
  }
  return best;
}

export const osmLink = (lat, lng) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
/** Google マップの共通 URL。スマートフォンでは Google マップアプリが入っていればアプリで開き、なければブラウザで開く */
export const gmapLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
/** リンクを Google マップ用にする。PC は新しいタブ、スマートフォンは同じタブで開く（アプリに渡すため） */
export function setMapLink(a, lat, lng) {
  a.href = gmapLink(lat, lng);
  a.rel = 'noopener';
  if (isMobile()) a.removeAttribute('target'); else a.target = '_blank';
  return a;
}
