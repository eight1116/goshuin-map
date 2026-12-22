// 運営者用: 寺社データ（data/*.csv）を作るツール
import { PREFS, esc } from './common.js';
import { overpass, place, FILTER, reverseGeocode } from './geo.js';
import { csvToObjects, toCsv, hasGoshuin, CSV_COLUMNS, safeUrl, fmtFee } from './places.js';
import { loadImage } from './exif.js';
import { toCanvas, detectQuad, warp } from './crop.js';
import { describe } from './visual.js';

const $ = (s) => document.querySelector(s);
const code = (i) => String(i + 1).padStart(2, '0');

function download(text, name, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- ① OSM から書き出す ----------
$('#pref').innerHTML = PREFS.map((p, i) => `<option value="${i}">${code(i)} ${p}</option>`).join('');
$('#pref').value = '25';
$('#exportBtn').onclick = async () => {
  const i = Number($('#pref').value), name = PREFS[i];
  const out = $('#exportOut');
  $('#exportBtn').disabled = true;
  out.innerHTML = `<span class="spin"></span>${esc(name)}の神社・寺院を取得中…（混んでいると数分かかります）`;
  try {
    const q = `[out:json][timeout:180];area["ISO3166-2"="JP-${code(i)}"]->.a;nwr${FILTER}(area.a);out center tags;`;
    const ps = (await overpass(q, undefined, 200000)).map(place).filter((p) => p.name && isFinite(p.lat));
    const rows = ps.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'ja')).map((p) => ({
      id: p.osm_type[0] + p.osm_id, name: p.name, kind: p.kind, postal_code: p.postal_code, address: p.address,
      lat: p.lat.toFixed(6), lng: p.lng.toFixed(6), goshuin: '', hours: '', fee: '', website: p.website || '', features: '', note: '', checked_on: '',
      source: `OpenStreetMap ${p.osm_type}/${p.osm_id}`,
    }));
    download(toCsv(rows), `${code(i)}.csv`);
    const shrine = rows.filter((r) => r.kind === '神社').length;
    out.innerHTML = `<span class="ok">${esc(name)}: ${rows.length}件（神社 ${shrine}・寺院 ${rows.length - shrine}）を ${code(i)}.csv に書き出しました。</span><br>
      Google スプレッドシートで開き（ファイル → インポート → アップロード）、御朱印がいただける寺社の goshuin 列を埋めてください。`;
  } catch (e) {
    out.innerHTML = `<span class="ng">取得できませんでした（${esc(e.message)}）。サーバーが混んでいる可能性があります。時間をおいてもう一度お試しください。</span>`;
  } finally { $('#exportBtn').disabled = false; }
};

// ---------- ② 確認・住所補完 ----------
let rows = [], fileName = 'data.csv', stop = false;
function check() {
  const errs = [], ids = new Set();
  rows.forEach((r, n) => {
    const line = n + 2;
    if (!r.id) errs.push(`${line}行目: id が空です`);
    else if (ids.has(r.id)) errs.push(`${line}行目: id「${r.id}」が重複しています`);
    ids.add(r.id);
    if (!r.name) errs.push(`${line}行目: name が空です`);
    if (hasGoshuin(r.goshuin)) {
      const lat = parseFloat(r.lat), lng = parseFloat(r.lng);
      if (!(lat > 20 && lat < 46.5 && lng > 122 && lng < 154)) errs.push(`${line}行目（${r.name}）: 緯度・経度が正しくありません`);
      if (r.kind && !['神社', '寺院', 'その他'].includes(r.kind)) errs.push(`${line}行目（${r.name}）: kind は「神社」「寺院」「その他」のどれかにしてください`);
      if (r.website && !safeUrl(r.website)) errs.push(`${line}行目（${r.name}）: website は https:// で始まる URL にしてください`);
    }
  });
  const shown = rows.filter((r) => hasGoshuin(r.goshuin));
  const noAddr = shown.filter((r) => !r.address).length;
  const feat = shown.filter((r) => r.features).length;
  $('#checkOut').innerHTML = `<p>全 ${rows.length}行のうち、サイトに表示されるのは <span class="ok">${shown.length}件</span>（goshuin が空欄・「なし」でない行）。住所なし ${noAddr}件、御朱印の特徴あり ${feat}件。</p>`
    + (errs.length ? `<p class="ng">直したほうがよい行が ${errs.length}件あります</p><ul>${errs.slice(0, 30).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '<p class="ok">おかしな行はありません。</p>');
  $('#fillBtn').disabled = !noAddr;
  const sel = $('#refPlace');
  sel.disabled = !shown.length;
  sel.innerHTML = shown.length ? shown.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}（${esc(r.id)}）</option>`).join('') : '<option>御朱印ありの行がありません</option>';
  $('#saveBtn').disabled = !rows.length;
  $('#preview').innerHTML = shown.length ? `<table><thead><tr><th>名前</th><th>種類</th><th>御朱印</th><th>初穂料・納経料</th><th>住所</th><th>公式サイト</th><th>特徴</th></tr></thead><tbody>${shown.slice(0, 50).map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.kind)}</td><td>${esc(r.goshuin)}</td><td>${esc(fmtFee(r.fee))}</td><td>${esc(r.address)}</td><td>${esc(r.website)}</td><td>${esc(r.features)}</td></tr>`).join('')}</tbody></table>${shown.length > 50 ? `<p class="mute small">ほか ${shown.length - 50}件</p>` : ''}` : '';
}
$('#csvIn').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  fileName = f.name.replace(/\s*\(\d+\)(?=\.csv$)/, '');
  rows = csvToObjects(await f.text());
  const missing = CSV_COLUMNS.filter((c) => rows.length && !(c in rows[0]));
  if (missing.length) $('#checkOut').innerHTML = `<p class="ng">列が足りません: ${esc(missing.join(', '))}（1行目は列名にしてください）</p>`;
  check();
};
$('#fillBtn').onclick = async () => {
  const targets = rows.filter((r) => hasGoshuin(r.goshuin) && !r.address && isFinite(parseFloat(r.lat)));
  stop = false;
  $('#fillBtn').disabled = true; $('#stopBtn').hidden = false; $('#bar').hidden = false;
  let n = 0;
  for (const r of targets) {
    if (stop) break;
    try {
      const a = await reverseGeocode(parseFloat(r.lat), parseFloat(r.lng));
      if (a.address) r.address = a.address;
      if (!r.postal_code && a.postal_code) r.postal_code = a.postal_code;
    } catch { /* 1件失敗しても続ける */ }
    n++;
    $('#bar i').style.width = (n / targets.length) * 100 + '%';
    $('#checkOut').innerHTML = `<p><span class="spin"></span>住所を補完中… ${n} / ${targets.length}（残り約${Math.ceil((targets.length - n) * 1.1 / 60)}分）</p>`;
  }
  $('#stopBtn').hidden = true;
  check();
};
$('#stopBtn').onclick = () => { stop = true; };
$('#saveBtn').onclick = () => {
  const cols = [...CSV_COLUMNS, ...Object.keys(rows[0] || {}).filter((c) => !CSV_COLUMNS.includes(c))];
  download(toCsv(rows, cols), /^\d{2}\.csv$/.test(fileName) ? fileName : fileName.replace(/\.csv$/i, '') + '.csv');
};

// ---------- ③ index.json ----------
(async () => {
  let current = [];
  try { current = (await (await fetch('../data/index.json', { cache: 'no-cache' })).json()).prefectures || []; } catch { /* 初回は空 */ }
  const have = new Set(current.map((p) => p.file));
  $('#prefs').innerHTML = PREFS.map((p, i) => `<label><input type="checkbox" value="${i}"${have.has(code(i) + '.csv') ? ' checked' : ''}>${p}</label>`).join('');
})();
$('#indexBtn').onclick = () => {
  const sel = [...document.querySelectorAll('#prefs input:checked')].map((x) => Number(x.value));
  const d = new Date();
  const data = {
    version: `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${d.getHours()}${d.getMinutes()}`,
    prefectures: sel.map((i) => ({ code: code(i), name: PREFS[i], file: `${code(i)}.csv` })),
  };
  download(JSON.stringify(data, null, 2) + '\n', 'index.json', 'application/json');
  $('#indexOut').innerHTML = `<span class="ok">${sel.length}都道府県の index.json を保存しました。</span>`;
};

// ---------- ④ 見本の御朱印 ----------
let existingRefs = [];
const newRefs = [];
fetch('../data/refs/refs.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : { items: [] })).then((j) => {
  existingRefs = Array.isArray(j.items) ? j.items : [];
  if (existingRefs.length) $('#refOut').textContent = `登録済みの見本: ${existingRefs.length}件（書き出すと、これに追加した refs.json ができます）`;
}).catch(() => {});

function paintRefs() {
  $('#refList').innerHTML = newRefs.map((r, i) => `<figure><img src="${r.url}" alt=""><figcaption>${esc(r.name)}</figcaption><button type="button" data-i="${i}" aria-label="取り消す">×</button></figure>`).join('');
  $('#refSave').disabled = !newRefs.length;
}
$('#refList').onclick = (e) => { const b = e.target.closest('button[data-i]'); if (b) { newRefs.splice(+b.dataset.i, 1); paintRefs(); } };
$('#refIn').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  const id = $('#refPlace').value, row = rows.find((r) => r.id === id);
  if (!row) { $('#refOut').textContent = '先に②で CSV を読み込み、寺社を選んでください。'; return; }
  for (const f of files) {
    try {
      const src = toCanvas(await loadImage(f), 2000);
      const c = $('#refAuto').checked ? warp(src, detectQuad(src).quad, 1200) : toCanvas(src, 1200);
      const small = toCanvas(c, 700);
      newRefs.push({ place_id: row.id, name: row.name, d: describe(c), url: small.toDataURL('image/jpeg', 0.8) });
    } catch { $('#refOut').textContent = `${f.name} を読み込めませんでした`; }
  }
  paintRefs();
};
$('#refSave').onclick = async () => {
  if (!window.JSZip) { $('#refOut').textContent = 'zip を作る部品を読み込めませんでした。ページを再読み込みしてください。'; return; }
  const zip = new window.JSZip();
  const used = new Set(existingRefs.map((r) => r.file));
  const items = [...existingRefs];
  for (const r of newRefs) {
    let n = 1, file;
    do { file = `refs/${r.place_id}-${n++}.jpg`; } while (used.has(file));
    used.add(file);
    zip.file(file, r.url.split(',')[1], { base64: true });
    items.push({ place_id: r.place_id, name: r.name, file, d: r.d });
  }
  zip.file('refs/refs.json', JSON.stringify({ version: Date.now(), items }) + '\n');
  const blob = await zip.generateAsync({ type: 'blob' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'refs.zip';
  document.body.append(a); a.click(); a.remove();
  $('#refOut').innerHTML = `<span class="ok">見本 ${newRefs.length}件を追加した refs.zip を保存しました。</span>展開してできた <code>refs</code> フォルダの中身を、サイトの <code>data/refs/</code> に上書きでアップロードしてください。`;
};
