// 全ページ共通: ヘッダー/タブバー、ユーティリティ
import { CONFIG } from './config.js';
import { listAll } from './store.js';

export { CONFIG };
export const aiEnabled = /^https:\/\//.test(CONFIG.AI_ENDPOINT || '');

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function fmtDate(s) {
  if (!s) return '—';
  const t = String(s).trim();
  // 日付だけ（2026-12-14、2026/12/14、2026.12.14、2026年12月14日）はそのまま読む
  const m0 = t.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/);
  if (m0) return `${+m0[1]}年${+m0[2]}月${+m0[3]}日`;
  const d = new Date(t); // 日時は現地時刻の日付で表示
  if (isNaN(d)) return t; // 読めない書き方はそのまま表示
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export const KINDS = ['神社', '寺院', 'その他'];
export const PREFS = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ');
export function normPref(p) {
  p = String(p || '').trim();
  if (!p) return '';
  return PREFS.find((x) => x === p || x.replace(/[都府県]$/, '') === p.replace(/[都府県]$/, '')) || p;
}
export function prefOf(rec) {
  return normPref(rec.prefecture) || PREFS.find((p) => (rec.address || '').startsWith(p)) || '';
}

// ---------- ヘッダー・タブバー・フッター ----------
const ICONS = {
  record: '<path d="M12 5v14M5 12h14"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/>',
  list: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  contact: '<path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/>',
};
const NAV = [
  ['record', 'record.html', '記録する'],
  ['map', 'map.html', 'マップ'],
  ['list', 'list.html', 'コレクション'],
  ['contact', 'contact.html', 'お問い合わせ'],
];
const icon = (k) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;

export function mountChrome(active) {
  const head = document.createElement('header');
  head.className = 'site-head';
  head.innerHTML = `<div class="wrap head-in">
      <a class="brand" href="index.html"><span class="brand-seal" aria-hidden="true">朱</span><span>${esc(CONFIG.SITE_NAME)}</span></a>
      <nav class="head-nav" aria-label="メイン">${NAV.map(([k, h, t]) => `<a href="${h}"${k === active ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    </div>`;
  document.body.prepend(head);

  const tab = document.createElement('nav');
  tab.className = 'tabbar';
  tab.setAttribute('aria-label', 'メイン');
  tab.innerHTML = NAV.map(([k, h, t]) => `<a href="${h}"${k === active ? ' aria-current="page"' : ''}>${icon(k)}<span>${t}</span></a>`).join('');
  document.body.append(tab);

  const foot = document.createElement('footer');
  foot.className = 'site-foot';
  foot.innerHTML = `<div class="wrap">
      <p>${esc(CONFIG.SITE_NAME)}　·　地図データ © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>　·　住所検索 Nominatim　·　寺社データ Overpass API</p>
      <p>記録と写真はお使いのブラウザの中だけに保存され、サーバーには送られません（AI判別のときだけ、切り抜いた写真を判別に使います）。</p>
      <p><a href="contact.html">お問い合わせ・支援</a></p>
    </div>`;
  document.body.append(foot);
}

// ---------- トースト ----------
export function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 3200);
}

// ---------- 自分の御朱印 ----------
export async function loadMyGoshuin() {
  return listAll();
}

// ページの JavaScript が動き始めた印（読み込み失敗の案内を出さないため）
window.__appReady = true;
