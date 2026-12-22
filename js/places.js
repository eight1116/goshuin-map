// 運営者が用意した「御朱印のある寺社」データ（data/ フォルダの CSV）を読み込む
//
// data/index.json に載せた都道府県ファイルだけを読みます。
// CSV の列: id,name,kind,postal_code,address,lat,lng,goshuin,hours,fee,website,features,note,checked_on,source
//   goshuin が空欄または「なし」の行は表示しません（御朱印がある所だけ載せるため）。
import { distance, nameScore } from './geo.js';

export const CSV_COLUMNS = ['id', 'name', 'kind', 'postal_code', 'address', 'lat', 'lng', 'goshuin', 'hours', 'fee', 'website', 'features', 'note', 'checked_on', 'source'];

/** 神社は「初穂料」、寺院は「納経料」と表示する */
export const feeLabel = (kind) => (kind === '寺院' ? '納経料' : kind === '神社' ? '初穂料' : '初穂料・納経料');
/** http(s) で始まる URL だけを返す（それ以外は空） */
export const safeUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
/** 「500」だけなら「500円」にする */
export const fmtFee = (v) => { const s = String(v || '').trim(); return /^[0-9,]+$/.test(s) ? s + '円' : s; };

/** RFC 4180 形式の CSV を配列に（引用符・改行入りのセルにも対応） */
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** CSV を「列名 → 値」のオブジェクト配列に */
export function csvToObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

export function toCsv(objs, cols = CSV_COLUMNS) {
  const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [cols.join(','), ...objs.map((o) => cols.map((c) => cell(o[c])).join(','))].join('\r\n') + '\r\n';
}

export const hasGoshuin = (v) => !!v && !/^(なし|無し|無|×|no)$/i.test(String(v).trim());

let cache = null;
/** すべての寺社データ（御朱印ありのみ）を読み込む */
export function loadPlaces() {
  if (!cache) cache = (async () => {
    let index;
    try { index = await (await fetch('data/index.json', { cache: 'no-cache' })).json(); }
    catch { return { places: [], all: [], prefectures: [], error: 'index' }; }
    const prefs = Array.isArray(index.prefectures) ? index.prefectures : [];
    const failed = [];
    const v = index.version ? `?v=${encodeURIComponent(index.version)}` : '';
    const loaded = await Promise.all(prefs.map(async (p) => {
      try {
        const r = await fetch(`data/${encodeURIComponent(p.file)}${v}`);
        if (!r.ok) throw new Error(r.status);
        const rows = csvToObjects(await r.text()).map((o) => ({ ...o, prefecture: p.name }));
        if (rows.length && !('goshuin' in rows[0] && 'lat' in rows[0])) failed.push(`${p.file}（1行目の列名が違います）`);
        return rows;
      } catch (e) { failed.push(`${p.file}（読み込めません: ${e.message || e}）`); return []; }
    }));
    const places = [];
    const all = []; // 御朱印欄が空の寺社も含む全件（「○○にて授与」の授与場所を探すため）
    const seen = new Set();
    let total = 0, noGoshuin = 0;
    for (const o of loaded.flat()) {
      const lat = parseFloat(o.lat), lng = parseFloat(o.lng);
      total++;
      if (!o.id || !o.name || !isFinite(lat) || !isFinite(lng) || seen.has(o.id)) { if (!hasGoshuin(o.goshuin)) noGoshuin++; continue; }
      seen.add(o.id);
      const rec = { ...o, lat, lng, kind: ['神社', '寺院'].includes(o.kind) ? o.kind : 'その他' };
      all.push(rec);
      if (!hasGoshuin(o.goshuin)) { noGoshuin++; continue; }
      places.push(rec);
    }
    return { places, all, prefectures: prefs, total, noGoshuin, failed };
  })();
  return cache;
}

/** 位置の近い順に寺社を返す */
export function nearby(places, lat, lng, radius = 5000, limit = 40) {
  return places.map((p) => ({ p, d: distance(lat, lng, p.lat, p.lng) }))
    .filter((x) => x.d <= radius).sort((a, b) => a.d - b.d).slice(0, limit).map((x) => x.p);
}

/** 名前（と位置）からいちばん合う寺社を探す。位置がなければ名前だけで探す */
export function findPlace(places, name, lat, lng) {
  let best = null, bs = 0;
  for (const p of places) {
    const ns = nameScore(name, p.name);
    if (ns < 0.5) continue;
    const s = isFinite(lat) ? ns - Math.min(distance(lat, lng, p.lat, p.lng) / 3000, 0.4) : ns;
    if (s > bs) { bs = s; best = p; }
  }
  return bs >= 0.45 ? best : null;
}
