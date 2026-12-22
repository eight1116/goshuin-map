/* global L */
import { $, $$, esc, fmtDate, mountChrome, loadMyGoshuin } from './common.js';
import { imageUrl } from './store.js';
import { geocode, nameScore, distance, reverseGeocode } from './geo.js';
import { setMapLink } from './gmap.js';
import { loadPlaces, feeLabel, fmtFee, safeUrl } from './places.js';
import { addOsmLayer, collectedIcon } from './pins.js';

mountChrome('map');

const map = L.map('map', { zoomControl: true }).setView([36.2, 137.8], 5);
const dots = L.canvas({ padding: 0.3 }); // 未取得の寺社は軽い canvas で描く
addOsmLayer(map);
const gotLayer = L.layerGroup().addTo(map);
const todoLayer = L.layerGroup().addTo(map);

let mine = [];          // 自分の御朱印
let places = [];        // 運営者が登録した「御朱印のある寺社」
let allPlaces = [];     // 御朱印欄が空の寺社も含む全件（授与場所を探す用）
let show = 'all', kind = 'all';

// ---- 表示位置を URL の #緯度,経度,ズーム に保存 ----
function readHash() {
  const m = location.hash.slice(1).split(',').map(Number);
  if (m.length === 3 && m.every(isFinite)) { map.setView([m[0], m[1]], m[2]); return true; }
  return false;
}
const hadHash = readHash();
map.on('moveend', () => {
  const c = map.getCenter();
  history.replaceState(null, '', `#${c.lat.toFixed(5)},${c.lng.toFixed(5)},${map.getZoom()}`);
});

// ---- 照合: 登録寺社が取得済みかどうか ----
function matchMine(p) {
  return mine.find((g) =>
    (g.place_id && g.place_id === p.id) ||
    (isFinite(g.lat) && distance(g.lat, g.lng, p.lat, p.lng) < 150 && nameScore(g.name, p.name) >= 0.5));
}

// ---- 別の場所での授与（特徴やメモに「○○にて授与」「○○で授与」と書いてある場合） ----
const GRANT_RE = /([^\s、。,，（）()「」]{2,30}?)(?:にて|で)(?:御朱印を?)?授与/;
const grantCache = new Map();
/** 「○○にて授与」の○○を、登録している寺社から探す（同じ名前が複数あれば一番近いもの） */
function grantedAt(item) {
  if (grantCache.has(item.id)) return grantCache.get(item.id);
  const m = `${item.features || ''} ${item.note || ''}`.match(GRANT_RE);
  let best = null;
  if (m) {
    const name = m[1];
    for (const q of allPlaces) {
      if (q.id === item.id) continue;
      const sc = nameScore(name, q.name);
      if (sc < 0.85) continue;
      const d = distance(item.lat, item.lng, q.lat, q.lng);
      if (d > 50000) continue; // 50km より遠い同名の寺社は別物とみなす
      const v = sc * 1e6 - d;
      if (!best || v > best.v) best = { q, v };
    }
  }
  const r = best ? best.q : null;
  if (places.length) grantCache.set(item.id, r);
  return r;
}
let grantedHere = new Map(); // 授与場所の id → そこで授与している寺社
function buildGrantIndex() {
  grantCache.clear(); grantedHere = new Map();
  for (const p of places) { const at = grantedAt(p); if (at) { if (!grantedHere.has(at.id)) grantedHere.set(at.id, []); grantedHere.get(at.id).push(p); } }
}
const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`);
/** 押すとその寺社へ移動して吹き出しを開くリンク */
let tempMarker = null; // 地図に載っていない授与場所を一時的に示す印
function jumpLink(q) {
  const a = document.createElement('a'); a.href = '#'; a.textContent = q.name;
  a.onclick = (e) => {
    e.preventDefault(); userMoved = true;
    const mineHit = matchMine(q);
    const key = mineHit ? 'g' + mineHit.id : 'p' + q.id;
    map.setView([q.lat, q.lng], Math.max(map.getZoom(), 16));
    if (markers.has(key)) { openKey = key; markers.get(key).openPopup(); return; }
    // 御朱印欄が空で地図に出していない寺社は、一時的な印で場所を示す
    if (tempMarker) tempMarker.remove();
    tempMarker = L.circleMarker([q.lat, q.lng], { radius: 9, color: '#d23a26', weight: 3, fillColor: '#fff', fillOpacity: 1 })
      .bindPopup(() => popupFor({ ...q, key: 't' + q.id, got: null, here: true }), { maxWidth: 260 }).addTo(map);
    tempMarker.on('popupclose', () => { if (tempMarker) { tempMarker.remove(); tempMarker = null; } });
    tempMarker.openPopup();
  };
  return a;
}

// ---- ポップアップ ----
function popupFor(item) {
  const el = document.createElement('div');
  el.className = 'pop';
  const tag = document.createElement('span');
  tag.className = 'tag' + (item.kind === '寺院' ? ' t' : '');
  tag.textContent = (item.here ? '授与場所 · ' : item.got ? '取得済み · ' : '未取得 · ') + item.kind;
  const h = document.createElement('h3'); h.textContent = item.name;
  el.append(tag, h);
  if (item.got) {
    const g = item.got;
    if (g.image) {
      const img = document.createElement('img'); img.alt = `${g.name}の御朱印`;
      img.src = imageUrl(g);
      el.append(img);
    }
    const d = document.createElement('p'); d.textContent = `取得日 ${fmtDate(g.acquired_on)}`; el.append(d);
  }
  if (!item.got) {
    for (const [label, v] of [['御朱印', item.goshuin], ['受付', item.hours], [feeLabel(item.kind), fmtFee(item.fee)], ['特徴', item.features], ['メモ', item.note]]) {
      if (!v) continue;
      const p = document.createElement('p'); p.textContent = `${label}: ${v}`; el.append(p);
    }
    // 御朱印を別の寺社で授与している場合は、その寺社へ移動できるようにする
    const at = grantedAt(item);
    if (at) {
      const p = document.createElement('p');
      p.append('授与場所: ', jumpLink(at), `（ここから約${fmtDist(distance(item.lat, item.lng, at.lat, at.lng))}）`);
      el.append(p);
    } else {
      // 登録データにない授与場所（売店・案内所など）は Google マップで名前を検索できるようにする
      const m = `${item.features || ''} ${item.note || ''}`.match(GRANT_RE);
      if (m) {
        const area = (String(item.address || '').match(/^(.+?[都道府県])?(.+?郡)?(.+?[市町村])/) || [''])[0];
        const a = document.createElement('a');
        a.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${area} ${m[1]}`.trim())}`;
        a.rel = 'noopener'; if (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) a.target = '_blank';
        a.textContent = `${m[1]}を Google マップで探す`;
        const p = document.createElement('p'); p.append('授与場所: ', a); el.append(p);
      }
    }
    const here = (grantedHere.get(item.id) || []).filter((x) => x.id !== item.id);
    if (here.length) {
      const p = document.createElement('p'); p.append('こちらで授与している御朱印: ');
      here.forEach((x, i) => { if (i) p.append('、'); p.append(jumpLink(x)); });
      el.append(p);
    }
    if (item.checked_on) { const p = document.createElement('p'); p.className = 'mute small'; p.textContent = `情報確認日 ${fmtDate(item.checked_on)}`; el.append(p); }
  }
  const ad = document.createElement('p'); ad.className = 'mute';
  const zip = item.postal_code ? `〒${item.postal_code} ` : '';
  ad.textContent = item.address ? zip + item.address : '住所を取得中…';
  el.append(ad);
  if (!item.address) {
    reverseGeocode(item.lat, item.lng).then((a) => {
      item.address = a.address; item.postal_code ||= a.postal_code;
      ad.textContent = (item.postal_code ? `〒${item.postal_code} ` : '') + (a.address || '住所不明');
    }).catch(() => { ad.textContent = '住所を取得できませんでした'; });
  }
  const links = document.createElement('p');
  const osm = setMapLink(document.createElement('a'), item.lat, item.lng); osm.textContent = 'Google マップで開く';
  links.append(osm);
  const web = safeUrl(item.website || item.got?.website);
  if (web) {
    const a = document.createElement('a'); a.href = web; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '公式サイト';
    links.append('　', a);
  }
  el.append(links);
  if (item.got) {
    const a = document.createElement('a'); a.className = 'btn p'; a.href = `list.html#${encodeURIComponent(item.got.id)}`; a.textContent = 'コレクションで見る'; el.append(a);
  } else {
    const a = document.createElement('a'); a.className = 'btn p';
    const qp = new URLSearchParams({ name: item.name, kind: item.kind, lat: item.lat, lng: item.lng, address: item.address || '', zip: item.postal_code || '' });
    if (item.id) qp.set('place_id', item.id);
    a.href = 'record.html?' + qp; a.textContent = 'この御朱印を記録する';
    el.append(a);
  }
  return el;
}

// ---- 描画 ----
const markers = new Map();
let openKey = null; // 開いているポップアップ（描き直しても開いたままにする）
const track = (m, key) => m.on('popupopen', () => { openKey = key; }).on('popupclose', () => { if (openKey === key) openKey = null; });
function items() {
  const got = mine.filter((g) => isFinite(g.lat)).map((g) => ({ key: 'g' + g.id, name: g.name, kind: g.kind, lat: g.lat, lng: g.lng, address: g.address, postal_code: g.postal_code, got: g }));
  const todo = places.filter((p) => !matchMine(p)).map((p) => ({ ...p, key: 'p' + p.id, got: null }));
  return { got, todo };
}
function render() {
  const { got, todo } = items();
  const okKind = (x) => kind === 'all' || x.kind === kind;
  const vg = show !== 'todo' ? got.filter(okKind) : [];
  const vt = show !== 'got' ? todo.filter(okKind) : [];
  const keep = openKey;
  gotLayer.clearLayers(); todoLayer.clearLayers(); markers.clear();
  for (const it of vg) { const m = L.marker([it.lat, it.lng], { icon: collectedIcon(it.kind), zIndexOffset: 1000, title: it.name }).bindPopup(() => popupFor(it), { maxWidth: 260 }); gotLayer.addLayer(m); markers.set(it.key, track(m, it.key)); }
  const near = map.getBounds().pad(0.5);
  for (const it of vt) {
    if (!near.contains([it.lat, it.lng])) continue;
    const m = L.circleMarker([it.lat, it.lng], { renderer: dots, radius: 7, color: '#fff', weight: 2, fillColor: it.kind === '寺院' ? '#6b655d' : '#d98c80', fillOpacity: 1 }).bindPopup(() => popupFor(it), { maxWidth: 260 });
    todoLayer.addLayer(m); markers.set(it.key, track(m, it.key));
  }
  // 描き直し中は地図の移動が終わっていないことがあるため、次のフレームで開き直す
  if (keep && markers.has(keep)) { openKey = keep; requestAnimationFrame(() => { const m = markers.get(keep); if (m && openKey === keep && !m.isPopupOpen()) m.openPopup(); }); }

  // 一覧（表示範囲内、中心に近い順）
  const b = map.getBounds(), c = map.getCenter();
  const inView = [...vg, ...vt].filter((x) => b.contains([x.lat, x.lng]))
    .map((x) => ({ ...x, d: distance(c.lat, c.lng, x.lat, x.lng) })).sort((a, z) => a.d - z.d);
  $('#cGot').textContent = got.filter(okKind).filter((x) => b.contains([x.lat, x.lng])).length;
  $('#cTodo').textContent = todo.filter(okKind).filter((x) => b.contains([x.lat, x.lng])).length;
  $('#places').innerHTML = inView.slice(0, 120).map((x) => `<li><button type="button" data-key="${esc(x.key)}">
      <span class="mk" style="background:${x.got ? (x.kind === '寺院' ? '#1b1a18' : '#d23a26') : (x.kind === '寺院' ? '#6b655d' : '#d98c80')}"></span>
      <span><span class="nm">${esc(x.name)}</span><span class="ad">${esc(x.address || x.kind)}</span></span>
      <span class="st${x.got ? ' got' : ''}">${x.got ? '取得済み' : '未取得'}</span></button></li>`).join('')
    || '<li class="msg" style="padding:14px 8px">この範囲に表示できる寺社はありません。</li>';
}
$('#places').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-key]'); if (!b) return;
  const m = markers.get(b.dataset.key); if (!m) return;
  openKey = b.dataset.key; userMoved = true;
  m.openPopup();
  map.setView(m.getLatLng(), Math.max(map.getZoom(), 16));
  if (matchMedia('(max-width: 820px)').matches) $('#map').scrollIntoView({ behavior: 'smooth' });
});

map.on('moveend', render);

// ---- フィルター・検索・現在地 ----
$$('.chips [data-v]').forEach((b) => b.onclick = () => { show = b.dataset.v; $$('.chips [data-v]').forEach((x) => x.setAttribute('aria-pressed', x === b)); render(); });
$$('.chips [data-k]').forEach((b) => b.onclick = () => { kind = b.dataset.k; $$('.chips [data-k]').forEach((x) => x.setAttribute('aria-pressed', x === b)); render(); });
$('#searchForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('#q').value.trim(); if (!q) return;
  userMoved = true;
  $('#msg').textContent = '検索中…';
  try {
    const r = await geocode(q);
    if (!r.length) { $('#msg').textContent = '見つかりませんでした。'; return; }
    map.setView([r[0].lat, r[0].lng], 15);
    $('#msg').textContent = r[0].display;
  } catch { $('#msg').textContent = '検索できませんでした。'; }
};
// ---- 現在地（ページを開いたら自動で表示し、動きに合わせて更新） ----
let me = null, meRing = null, watchId = null, follow = !hadHash, userMoved = false;
// 利用者が地図をドラッグ・検索・一覧から移動したら、現在地へ勝手に戻さない
map.on('dragstart', () => { userMoved = true; });
map.getContainer().addEventListener('wheel', () => { userMoved = true; }, { passive: true });
const setView = (ll, z) => map.setView(ll, z);
function showMe(p) {
  const ll = [p.coords.latitude, p.coords.longitude];
  const acc = Math.min(p.coords.accuracy || 0, 2000);
  if (!me) {
    meRing = L.circle(ll, { radius: acc, color: '#2a7de1', weight: 1, fillColor: '#2a7de1', fillOpacity: 0.12, interactive: false }).addTo(map);
    me = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 3, fillColor: '#2a7de1', fillOpacity: 1, interactive: false }).addTo(map);
  } else { me.setLatLng(ll); meRing.setLatLng(ll).setRadius(acc); }
  // 最初の1回だけ現在地へ移動（地図を自分で動かしたあとは勝手に動かさない）
  if (follow && !userMoved) setView(ll, Math.max(map.getZoom(), 15));
  follow = false;
}
function startWatch(onError) {
  if (!navigator.geolocation) { onError && onError('この端末では現在地を使えません。'); return; }
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition(showMe, (err) => {
    if (watchId != null && err.code === err.PERMISSION_DENIED) { navigator.geolocation.clearWatch(watchId); watchId = null; }
    onError && onError(err.code === err.PERMISSION_DENIED
      ? '現在地を表示するには、ブラウザの設定でこのサイトの位置情報を許可してください。'
      : '現在地を取得できませんでした。');
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
}
// 開いたときに現在地を表示（失敗しても何も言わない。位置情報を使えるのは https のページだけ）
startWatch(null);
$('#locate').onclick = () => {
  follow = true; userMoved = false;
  if (me) { setView(me.getLatLng(), Math.max(map.getZoom(), 15)); follow = false; }
  else $('#msg').textContent = '現在地を取得中…';
  startWatch((m) => { $('#msg').textContent = m; });
};

// ---- 自分の御朱印 ----
(async () => {
  try { mine = await loadMyGoshuin(); } catch { $('#msg').textContent = '記録を読み込めませんでした。'; }
  if (!hadHash && !me && mine.some((g) => isFinite(g.lat))) {
    const pts = mine.filter((g) => isFinite(g.lat)).map((g) => [g.lat, g.lng]);
    map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
  }
  render();
  const r = await loadPlaces();
  places = r.places;
  allPlaces = r.all || r.places;
  buildGrantIndex();
  const why = [];
  if (r.error === 'index') why.push('data/index.json を読み込めません（ファイルを直接開いている場合は、GitHub Pages などのサーバー上で開いてください）');
  else if (!r.prefectures.length) why.push('data/index.json の prefectures にファイルが登録されていません');
  for (const f of r.failed || []) why.push(f);
  if (r.noGoshuin) why.push(`御朱印の欄（goshuin）が空欄か「なし」の ${r.noGoshuin}件は地図に出していません`);
  if (why.length) console.info('[寺社データ]', why.join(' / '));
  $('#msg').innerHTML = (places.length
    ? `御朱印のある寺社 ${places.length}件（${esc(r.prefectures.map((p) => p.name).join('・'))}）を掲載しています。載っていない寺社は<a href="contact.html">お問い合わせ</a>から教えてください。`
    : '御朱印のある寺社のデータはまだ準備中です。記録した御朱印は地図に表示されます。')
    + (why.length && new URLSearchParams(location.search).has('debug') ? `<br><small>確認: ${esc(why.join(' / '))}</small>` : '');
  render();
})();
