/* global L */
import { $, esc, uuid, today, fmtDate, mountChrome, toast, normPref, KINDS, aiEnabled, CONFIG } from './common.js';
import { save } from './store.js';
import { readExif, loadImage, canvasToBlob, canvasToBase64 } from './exif.js';
import { toCanvas, detectQuad, inset, warp, QuadEditor } from './crop.js';
import { reverseGeocode, geocode, placesAround, bestPlace } from './geo.js';
import { addOsmLayer, collectedIcon } from './pins.js';

mountChrome('record');

init();

function init() {
  $('#steps').hidden = false;

  // 地図ページから「この寺社の御朱印を記録」で来た場合
  const qp = new URLSearchParams(location.search);
  const preset = qp.get('name') ? {
    name: qp.get('name'), kind: KINDS.includes(qp.get('kind')) ? qp.get('kind') : '神社',
    lat: parseFloat(qp.get('lat')), lng: parseFloat(qp.get('lng')),
    address: qp.get('address') || '', postal_code: qp.get('zip') || '',
    osm_type: qp.get('osm_type') || null, osm_id: qp.get('osm_id') ? Number(qp.get('osm_id')) : null,
  } : null;
  if (preset) {
    $('#prefill').hidden = false;
    $('#prefill').textContent = `「${preset.name}」の御朱印を記録します。写真を撮るか選んでください。`;
  }

  let exif = {}, srcCanvas = null, rotation = 0, original = null, cropped = null;
  let rec = {};
  const editor = new QuadEditor($('#cropCanvas'));

  const show = (id, on = true) => $(id).classList.toggle('off', !on);

  // ---------- 1. 写真 ----------
  for (const inp of [$('#camIn'), $('#fileIn')]) {
    inp.onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) await onPhoto(f);
    };
  }

  async function onPhoto(file) {
    exif = await readExif(file);
    try { original = await loadImage(file); }
    catch { toast('この画像は読み込めませんでした。JPEG か PNG の写真を選んでください。'); return; }
    rotation = 0;
    show('#s2'); show('#s3', false); $('#s4').hidden = true;
    prepareSource(true);
    $('#s2').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function prepareSource(auto) {
    srcCanvas = toCanvas(original, 2400, rotation);
    if (auto) {
      const { quad, auto: ok } = detectQuad(srcCanvas);
      $('#cropMsg').textContent = ok
        ? '御朱印の四隅を自動で検出しました。ずれていれば赤い丸をドラッグして合わせてください。'
        : '御朱印の輪郭をうまく見つけられませんでした。赤い丸をドラッグして四隅に合わせてください。';
      editor.set(srcCanvas, quad);
    } else editor.set(srcCanvas, inset(srcCanvas.width, srcCanvas.height, 0.03));
  }

  // ---------- 2. 切り抜き ----------
  $('#autoBtn').onclick = () => prepareSource(true);
  $('#fullBtn').onclick = () => editor.set(srcCanvas, inset(srcCanvas.width, srcCanvas.height, 0));
  $('#rotBtn').onclick = () => { rotation = (rotation + 90) % 360; prepareSource(true); };
  $('#cropBtn').onclick = async () => {
    $('#cropBtn').disabled = true;
    await new Promise((r) => setTimeout(r, 20));
    cropped = warp(srcCanvas, editor.quad, 1600);
    $('#cropBtn').disabled = false;
    $('#shot').src = cropped.toDataURL('image/jpeg', 0.85);
    show('#s3');
    $('#s3').scrollIntoView({ behavior: 'smooth', block: 'start' });
    startResult();
  };

  // ---------- 3. 判別・住所・位置 ----------
  let mini = null, marker = null;
  function ensureMap() {
    if (mini) { setTimeout(() => mini.invalidateSize(), 50); return; }
    mini = L.map('miniMap', { scrollWheelZoom: false }).setView([35.68, 139.76], 5);
    addOsmLayer(mini);
    mini.on('click', (e) => setPos(e.latlng.lat, e.latlng.lng, true));
  }
  function setPos(lat, lng, fly = true) {
    if (!isFinite(lat) || !isFinite(lng)) return;
    rec.lat = +(+lat).toFixed(6); rec.lng = +(+lng).toFixed(6);
    ensureMap();
    if (!marker) {
      marker = L.marker([rec.lat, rec.lng], { draggable: true, icon: collectedIcon($('#fKind').value) }).addTo(mini);
      marker.on('dragend', () => { const p = marker.getLatLng(); rec.lat = +p.lat.toFixed(6); rec.lng = +p.lng.toFixed(6); rec.osm_id = null; rec.osm_type = null; paintLL(); });
    } else marker.setLatLng([rec.lat, rec.lng]);
    if (fly) mini.setView([rec.lat, rec.lng], 16);
    paintLL();
  }
  const paintLL = () => { $('#llText').textContent = isFinite(rec.lat) ? `緯度 ${rec.lat} / 経度 ${rec.lng}` : '位置が未設定です'; };
  $('#fKind').onchange = () => marker?.setIcon(collectedIcon($('#fKind').value));

  function fill(p) {
    if (p.name !== undefined) $('#fName').value = p.name || '';
    if (p.kind) $('#fKind').value = KINDS.includes(p.kind) ? p.kind : 'その他';
    if (p.postal_code !== undefined) $('#fZip').value = p.postal_code || '';
    if (p.prefecture !== undefined) $('#fPref').value = normPref(p.prefecture);
    if (p.city !== undefined) $('#fCity').value = p.city || '';
    if (p.address !== undefined) $('#fAddr').value = p.address || '';
    marker?.setIcon(collectedIcon($('#fKind').value));
  }
  const status = (html) => { $('#status').innerHTML = html; };
  const logLine = (t) => { let ul = $('#status .log'); if (!ul) { ul = document.createElement('ul'); ul.className = 'log'; $('#status').append(ul); } const li = document.createElement('li'); li.textContent = t; ul.append(li); return li; };

  async function startResult() {
    rec = { osm_type: null, osm_id: null, read_text: null, confidence: null };
    $('#err').textContent = ''; $('#cands').hidden = true;
    fill({ name: '', kind: '神社', postal_code: '', prefecture: '', city: '', address: '' });
    $('#fMemo').value = '';
    $('#fDate').value = exif.date || today();
    ensureMap();
    if (marker) { marker.remove(); marker = null; }
    paintLL();
    if (preset) {
      fill(preset);
      rec.osm_type = preset.osm_type; rec.osm_id = preset.osm_id;
      setPos(preset.lat, preset.lng);
      status(`<span class="big">${esc(preset.name)}</span>地図で選んだ寺社です。`);
      $('#aiBtn').hidden = !aiEnabled;
      if (!preset.address || !preset.postal_code) completeAddress(true);
      return;
    }
    $('#aiBtn').hidden = true;
    if (exif.gps) setPos(exif.gps[0], exif.gps[1]);
    if (!aiEnabled) {
      status('<span class="big">寺社名を入力</span>寺社名を入れて「名前で位置を探す」を押すと、位置と住所が入ります。地図をタップして位置を決めることもできます。');
      if (exif.gps) completeAddress(true);
      return;
    }
    await identify();
  }
  $('#aiBtn').onclick = () => identify();

  async function identify() {
    status('<span class="big"><span class="spin"></span>判別中…</span>墨書きと朱印を読み取っています（10〜30秒ほど）');
    let j;
    try {
      const res = await fetch(CONFIG.AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: canvasToBase64(cropped, 1400, 0.85), mediaType: 'image/jpeg', gps: exif.gps || null }),
      });
      const data = await res.json().catch(() => ({ error: 'bad_response' }));
      if (!res.ok || data?.error) throw new Error(data?.error || String(res.status));
      j = data;
    } catch (e) {
      const m = String(e?.message || e);
      status(`<span class="big">手入力で記録</span>${m.includes('daily_limit') ? '今日の判別回数の上限に達しました。寺社名を入力して「名前で位置を探す」を押してください。' : m.includes('rate_limited') ? '判別が混み合っています。少し待ってから「AIで判別する」をお試しください。' : '判別できませんでした。寺社名を入力して「名前で位置を探す」を押してください。'}`);
      $('#aiBtn').hidden = false;
      return;
    }
    $('#aiBtn').hidden = false;
    rec.read_text = j.read_text || null;
    rec.confidence = j.confidence || null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(j.stamp_date || '')) $('#fDate').value = j.stamp_date;

    if (j.name) {
      status(`<span class="big">${esc(j.name)}</span>${esc([normPref(j.prefecture), j.city].filter(Boolean).join(' '))}　<span class="conf">確度 ${esc(j.confidence || '—')}</span>${j.reason ? `<div class="small mute">${esc(j.reason)}</div>` : ''}`);
      await applyPlace(j);
    } else {
      status('<span class="big">特定できませんでした</span>下の候補から選ぶか、寺社名を入力してください。');
    }
    if (j.read_text) { const r = document.createElement('div'); r.className = 'read'; r.textContent = '読み取った文字: ' + j.read_text.replace(/\n/g, ' / '); $('#status').append(r); }

    const cs = (Array.isArray(j.candidates) ? j.candidates : []).filter((c) => c?.name && c.name !== j.name).slice(0, 3);
    const box = $('#cands');
    box.hidden = !cs.length;
    box.innerHTML = cs.length ? '<span class="small mute" style="width:100%">ほかの候補</span>' + cs.map((c, i) => `<button type="button" data-i="${i}">${esc(c.name)}${c.prefecture ? '（' + esc(normPref(c.prefecture)) + '）' : ''}</button>`).join('') : '';
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const c = cs[+b.dataset.i];
      status(`<span class="big">${esc(c.name)}</span>候補から選びました`);
      await applyPlace(c);
    };
  }

  /** AI の結果を入れ、OSM の寺社と照合して位置を合わせ、住所を補う */
  async function applyPlace(p) {
    rec.osm_type = null; rec.osm_id = null;
    fill({ name: p.name, kind: p.kind, postal_code: p.postal_code || '', prefecture: p.prefecture || '', city: p.city || '', address: p.address || '' });
    let lat = parseFloat(p.lat), lng = parseFloat(p.lng);
    if (!isFinite(lat) && exif.gps) [lat, lng] = exif.gps;
    if (!isFinite(lat)) {
      const li = logLine('名前から位置を検索中…');
      try {
        const g = await geocode([p.name, normPref(p.prefecture), p.city].filter(Boolean).join(' '));
        if (g[0]) { lat = g[0].lat; lng = g[0].lng; li.textContent = '名前から位置を見つけました'; } else li.textContent = '位置が見つかりませんでした。地図をタップして指定してください';
      } catch { li.textContent = '位置の検索に失敗しました'; }
    }
    if (isFinite(lat)) {
      setPos(lat, lng);
      const li = logLine('OpenStreetMap の寺社と照合中…');
      try {
        const near = await placesAround(lat, lng, 900);
        const m = bestPlace(p.name, lat, lng, near);
        if (m) {
          rec.osm_type = m.osm_type; rec.osm_id = m.osm_id;
          setPos(m.lat, m.lng);
          li.textContent = `地図上の「${m.name}」と対応づけました`;
          if (!$('#fAddr').value && m.address) $('#fAddr').value = m.address;
          if (!$('#fZip').value && m.postal_code) $('#fZip').value = m.postal_code;
        } else li.textContent = '地図上の寺社とは対応づけられませんでした（位置はそのまま使えます）';
      } catch { li.textContent = '寺社データの照合に失敗しました（位置はそのまま使えます）'; }
      await completeAddress(false);
    }
  }

  /** 番地・郵便番号が欠けていれば、ピンの位置から住所を補う */
  async function completeAddress(force) {
    if (!isFinite(rec.lat)) return;
    const addr = $('#fAddr').value;
    const lacks = force || !addr || !/\d/.test(addr) || !$('#fZip').value || !$('#fPref').value || !$('#fCity').value;
    if (!lacks) return;
    const li = logLine('住所を補完中…');
    try {
      const a = await reverseGeocode(rec.lat, rec.lng);
      if (!$('#fZip').value && a.postal_code) $('#fZip').value = a.postal_code;
      if (!$('#fPref').value && a.prefecture) $('#fPref').value = normPref(a.prefecture);
      if (!$('#fCity').value && a.city) $('#fCity').value = a.city;
      if ((!addr || (!/\d/.test(addr) && a.address.length > addr.length)) && a.address) $('#fAddr').value = a.address;
      li.textContent = '住所を補完しました。番地が正しいか確認してください';
    } catch { li.textContent = '住所の補完に失敗しました'; }
  }

  $('#geoNameBtn').onclick = async () => {
    const q = [$('#fName').value, $('#fPref').value, $('#fCity').value].filter(Boolean).join(' ');
    if (!q.trim()) { $('#err').textContent = '先に寺社名を入力してください。'; return; }
    $('#geoNameBtn').disabled = true;
    try {
      await applyPlace({ name: $('#fName').value, kind: $('#fKind').value, prefecture: $('#fPref').value, city: $('#fCity').value, address: $('#fAddr').value, postal_code: $('#fZip').value, lat: null, lng: null });
    } finally { $('#geoNameBtn').disabled = false; }
  };
  $('#revBtn').onclick = async () => {
    if (!isFinite(rec.lat)) { $('#err').textContent = '地図をタップしてピンを置いてください。'; return; }
    $('#revBtn').disabled = true;
    try {
      const a = await reverseGeocode(rec.lat, rec.lng);
      fill({ postal_code: a.postal_code, prefecture: a.prefecture, city: a.city, address: a.address });
      toast('ピンの位置の住所を入れました');
    } catch { toast('住所を取得できませんでした'); }
    $('#revBtn').disabled = false;
  };

  $('#restartBtn').onclick = () => { show('#s2', false); show('#s3', false); $('#s1').scrollIntoView({ behavior: 'smooth' }); };

  // ---------- 保存 ----------
  $('#frm').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#fName').value.trim();
    if (!name) { $('#err').textContent = '寺社名を入力してください。'; return; }
    if (!isFinite(rec.lat)) { $('#err').textContent = '位置が未設定です。「名前で位置を探す」を押すか、地図をタップしてください。'; return; }
    $('#err').textContent = '';
    $('#saveBtn').disabled = true; $('#saveBtn').textContent = '保存中…';
    try {
      const id = uuid();
      const blob = await canvasToBlob(cropped, 0.86);
      const row = {
        id, name, kind: $('#fKind').value,
        postal_code: $('#fZip').value.trim() || null,
        prefecture: normPref($('#fPref').value) || null,
        city: $('#fCity').value.trim() || null,
        address: $('#fAddr').value.trim() || null,
        lat: rec.lat, lng: rec.lng,
        osm_type: rec.osm_type, osm_id: rec.osm_id,
        acquired_on: $('#fDate').value || null,
        memo: $('#fMemo').value.trim() || null,
        read_text: rec.read_text, confidence: rec.confidence,
        image: blob,
      };
      await save(row);
      $('#doneImg').src = $('#shot').src;
      $('#doneTitle').textContent = `${name} を記録しました`;
      $('#doneSub').textContent = `取得日 ${fmtDate(row.acquired_on)}　${row.address || ''}`;
      $('#doneMap').href = `map.html#${row.lat},${row.lng},16`;
      show('#s2', false); show('#s3', false); $('#s4').hidden = false;
      $('#s4').scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (preset) { $('#prefill').hidden = true; history.replaceState(null, '', 'record.html'); }
    } catch (err) {
      $('#err').textContent = '保存できませんでした: ' + (err.message || err);
    } finally {
      $('#saveBtn').disabled = false; $('#saveBtn').textContent = '記録する';
    }
  };
  $('#againBtn').onclick = () => { $('#s4').hidden = true; $('#s1').scrollIntoView({ behavior: 'smooth' }); location.search && location.replace('record.html'); };
}
