// Leaflet のマーカー（画像ファイル不要の SVG ピン）
/* global L */
export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function addOsmLayer(map) {
  return L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTR }).addTo(map);
}

const shapes = {
  '神社': '<path d="M8 13h14M9.5 16h11M11 13v9M19 13v9" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/>',
  '寺院': '<circle cx="15" cy="16" r="4.5" fill="none" stroke="#fff" stroke-width="2.2"/>',
  'その他': '<circle cx="15" cy="16" r="2.8" fill="#fff"/>',
};

/** 取得済み: 朱（神社）/ 墨（寺院）の塗りピン */
export function collectedIcon(kind) {
  const fill = kind === '寺院' ? '#1b1a18' : '#d23a26';
  return L.divIcon({
    className: 'pin',
    html: `<svg width="30" height="38" viewBox="0 0 30 38"><path d="M15 37C11 30 2 25 2 15a13 13 0 0 1 26 0c0 10-9 15-13 22Z" fill="${fill}" stroke="#fff" stroke-width="2"/>${shapes[kind] || shapes['その他']}</svg>`,
    iconSize: [30, 38], iconAnchor: [15, 37], popupAnchor: [0, -32],
  });
}

/** 未取得: 白抜きの小さな点 */
export function pendingIcon(kind) {
  const c = kind === '寺院' ? '#6b655d' : '#d98c80';
  return L.divIcon({ className: '', html: `<div class="dot" style="background:${c}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8], popupAnchor: [0, -8] });
}
