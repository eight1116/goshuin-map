import { $, $$, esc, fmtDate, mountChrome, toast, PREFS, prefOf, normPref } from './common.js';
import { listAll, save, removeOne, imageUrl, exportBackup, importBackup, backupState } from './store.js';
import { setMapLink } from './gmap.js';
import { loadPlaces, feeLabel, fmtFee, safeUrl } from './places.js';

mountChrome('list');

init();

async function init() {
  $('#app').hidden = false;
  let all = [];
  let sort = 'created', dir = 'desc', kind = 'all', q = '', pref = '';
  // 登録順の通し番号（1 = 最初に登録した御朱印）
  let serial = new Map();

  // 寺社データ（初穂料・公式サイトの表示用）。読めなくても一覧は表示する
  let placeById = new Map();
  loadPlaces().then((r) => { placeById = new Map(r.places.map((p) => [p.id, p])); }).catch(() => {});
  try { all = await listAll(); }
  catch (e) { $('#out').innerHTML = `<p class="err">記録を読み込めませんでした: ${esc(e.message)}</p>`; return; }
  renumber();
  paintBackup();

  function renumber() {
    serial = new Map([...all].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((g, i) => [g.id, i + 1]));
  }

  function stats() {
    const prefs = new Set(all.map(prefOf).filter((p) => PREFS.includes(p)));
    $('#sAll').textContent = all.length;
    $('#sShrine').textContent = all.filter((g) => g.kind === '神社').length;
    $('#sTemple').textContent = all.filter((g) => g.kind === '寺院').length;
    $('#sPref').textContent = prefs.size;
    $('#prefBar').style.width = (prefs.size / 47) * 100 + '%';
    const cur = $('#pref').value;
    $('#pref').innerHTML = '<option value="">すべての都道府県</option>' + PREFS.filter((p) => prefs.has(p)).map((p) => `<option${p === cur ? ' selected' : ''}>${p}</option>`).join('');
  }

  function keyOf(g) {
    return sort === 'created' ? g.created_at : (g.acquired_on || '0000-00-00') + 'T' + g.created_at;
  }
  function groupOf(g) {
    const d = sort === 'created' ? g.created_at.slice(0, 7) : (g.acquired_on || '').slice(0, 7);
    if (!d) return '取得日なし';
    const [y, m] = d.split('-');
    return `${y}年${Number(m)}月`;
  }

  function render() {
    stats();
    const qq = q.trim().toLowerCase();
    const v = all
      .filter((g) => kind === 'all' || g.kind === kind)
      .filter((g) => !pref || prefOf(g) === pref)
      .filter((g) => !qq || [g.name, g.address, g.city, g.prefecture, g.memo].join(' ').toLowerCase().includes(qq))
      .sort((a, b) => (dir === 'desc' ? -1 : 1) * keyOf(a).localeCompare(keyOf(b)));
    if (!all.length) {
      $('#out').innerHTML = '<div class="empty">まだ御朱印がありません。<br><a class="btn p" href="record.html" style="margin-top:14px">最初の御朱印を記録する</a></div>';
      return;
    }
    if (!v.length) { $('#out').innerHTML = '<div class="empty">条件に合う御朱印はありません。</div>'; return; }
    let html = '', cur = null;
    for (const g of v) {
      const grp = groupOf(g);
      if (grp !== cur) {
        if (cur !== null) html += '</div>';
        const n = v.filter((x) => groupOf(x) === grp).length;
        html += `<h2 class="grp">${esc(grp)}<span>${n}件</span></h2><div class="cards">`;
        cur = grp;
      }
      const u = imageUrl(g);
      html += `<button class="card" type="button" data-id="${esc(g.id)}">
        <span class="img" style="${u ? `background-image:url('${esc(u)}')` : ''}"><span class="no">No.${serial.get(g.id)}</span></span>
        <span><span class="tag${g.kind === '寺院' ? ' t' : ''}">${esc(g.kind)}</span></span>
        <h3>${esc(g.name)}</h3>
        <p>${esc([prefOf(g), g.city].filter(Boolean).join(' '))}</p>
        <p>${sort === 'created' ? '登録 ' + esc(fmtDate(g.created_at)) : '取得 ' + esc(fmtDate(g.acquired_on))}</p>
      </button>`;
    }
    html += '</div>';
    $('#out').innerHTML = html;
  }

  $$('[data-sort]').forEach((b) => b.onclick = () => { sort = b.dataset.sort; $$('[data-sort]').forEach((x) => x.setAttribute('aria-pressed', x === b)); render(); });
  $$('[data-dir]').forEach((b) => b.onclick = () => { dir = b.dataset.dir; $$('[data-dir]').forEach((x) => x.setAttribute('aria-pressed', x === b)); render(); });
  $$('[data-k]').forEach((b) => b.onclick = () => { kind = b.dataset.k; $$('[data-k]').forEach((x) => x.setAttribute('aria-pressed', x === b)); render(); });
  $('#q').oninput = (e) => { q = e.target.value; render(); };
  $('#pref').onchange = (e) => { pref = e.target.value; render(); };
  $('#out').addEventListener('click', (e) => { const c = e.target.closest('.card'); if (c) openDetail(c.dataset.id); });

  // ---------- 詳細・編集 ----------
  const dlg = $('#dlg');
  let cur = null;
  function openDetail(id) {
    cur = all.find((g) => g.id === id); if (!cur) return;
    const g = cur;
    $('#dImg').src = imageUrl(g); $('#dImg').alt = `${g.name}の御朱印`;
    $('#dKind').textContent = `No.${serial.get(g.id)} · ${g.kind}`; $('#dKind').className = 'tag' + (g.kind === '寺院' ? ' t' : '');
    $('#dName').textContent = g.name;
    $('#dAddr').textContent = [g.postal_code ? '〒' + g.postal_code : '', g.address || [g.prefecture, g.city].filter(Boolean).join('')].filter(Boolean).join(' ') || '—';
    $('#dAcq').textContent = fmtDate(g.acquired_on);
    const pl = g.place_id ? placeById.get(g.place_id) : null;
    const fee = fmtFee(pl?.fee), web = safeUrl(pl?.website);
    $('#dFeeL').textContent = feeLabel(g.kind); $('#dFee').textContent = fee;
    $('#dFeeL').hidden = $('#dFee').hidden = !fee;
    $('#dWebA').href = web || '#'; $('#dWebA').textContent = web.replace(/^https?:\/\//, '').replace(/\/$/, '');
    $('#dWebL').hidden = $('#dWeb').hidden = !web;
    $('#dCreated').textContent = fmtDate(g.created_at);
    $('#dMemo').textContent = g.memo || '—';
    $('#dRead').textContent = g.read_text ? g.read_text.replace(/\n/g, ' / ') : '—';
    $('#dMap').href = isFinite(g.lat) ? `map.html#${g.lat},${g.lng},16` : 'map.html';
    if (isFinite(g.lat)) { setMapLink($('#dOsm'), g.lat, g.lng); $('#dOsm').hidden = false; } else $('#dOsm').hidden = true;
    $('#view').hidden = false; $('#edit').hidden = true;
    history.replaceState(null, '', '#' + g.id);
    if (!dlg.open) dlg.showModal();
  }
  dlg.addEventListener('close', () => history.replaceState(null, '', location.pathname));
  $('#dlgX').onclick = () => dlg.close();
  $('#editBtn').onclick = () => {
    const g = cur;
    $('#eName').value = g.name; $('#eKind').value = g.kind; $('#eDate').value = g.acquired_on || '';
    $('#eZip').value = g.postal_code || ''; $('#ePref').value = g.prefecture || ''; $('#eCity').value = g.city || '';
    $('#eAddr').value = g.address || ''; $('#eLat').value = g.lat ?? ''; $('#eLng').value = g.lng ?? ''; $('#eMemo').value = g.memo || '';
    $('#eErr').textContent = '';
    $('#view').hidden = true; $('#edit').hidden = false;
  };
  $('#cancelEdit').onclick = () => { $('#view').hidden = false; $('#edit').hidden = true; };
  $('#edit').onsubmit = async (e) => {
    e.preventDefault();
    const lat = parseFloat($('#eLat').value), lng = parseFloat($('#eLng').value);
    const patch = {
      name: $('#eName').value.trim(), kind: $('#eKind').value, acquired_on: $('#eDate').value || null,
      postal_code: $('#eZip').value.trim() || null, prefecture: normPref($('#ePref').value) || null, city: $('#eCity').value.trim() || null,
      address: $('#eAddr').value.trim() || null, lat: isFinite(lat) ? lat : null, lng: isFinite(lng) ? lng : null, memo: $('#eMemo').value.trim() || null,
    };
    if (!patch.name) { $('#eErr').textContent = '寺社名を入力してください。'; return; }
    if ((patch.lat === null) !== (patch.lng === null)) { $('#eErr').textContent = '緯度と経度は両方入力してください。'; return; }
    try { Object.assign(cur, await save({ ...cur, ...patch })); }
    catch (err) { $('#eErr').textContent = '保存できませんでした: ' + err.message; return; }
    paintBackup();
    toast('保存しました');
    render(); openDetail(cur.id);
  };
  let armed = false;
  $('#delBtn').onclick = async () => {
    if (!armed) { armed = true; $('#delBtn').textContent = 'もう一度押すと削除'; setTimeout(() => { armed = false; $('#delBtn').textContent = '削除'; }, 3500); return; }
    armed = false;
    try { await removeOne(cur.id); }
    catch (err) { $('#eErr').textContent = '削除できませんでした: ' + err.message; return; }
    paintBackup();
    all = all.filter((g) => g.id !== cur.id);
    renumber();
    dlg.close(); toast('削除しました'); render();
  };

  // ---------- バックアップ ----------
  function paintBackup() {
    const { changed, backup } = backupState();
    const el = $('#bkNote');
    if (!all.length) { el.textContent = '記録がまだないので、バックアップは不要です。ほかの端末のバックアップを読み込むこともできます。'; el.className = 'mute small'; return; }
    if (!backup) { el.textContent = 'まだバックアップしていません。ブラウザのデータ削除や機種変更に備えて、ときどき書き出してください。'; el.className = 'warn small'; return; }
    const days = Math.floor((Date.now() - backup) / 86400000);
    const stale = changed > backup;
    el.textContent = `最後のバックアップ: ${fmtDate(new Date(backup).toISOString())}（${days ? days + '日前' : '今日'}）` + (stale ? '。そのあと記録が変わっています。' : '');
    el.className = stale ? 'warn small' : 'mute small';
  }
  $('#bkOut').onclick = async () => {
    $('#bkOut').disabled = true;
    try { const n = await exportBackup(); if (n !== null) toast(`${n}件の御朱印を書き出しました`); }
    catch (e) { toast('書き出せませんでした: ' + e.message); }
    $('#bkOut').disabled = false; paintBackup();
  };
  $('#bkIn').parentElement.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#bkIn').click(); } };
  $('#bkIn').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const r = await importBackup(f);
      all = await listAll(); renumber(); render(); paintBackup();
      toast(`読み込みました（追加 ${r.added}件・更新 ${r.updated}件・変更なし ${r.skipped}件）`);
    } catch (err) { toast(err.message); }
  };

  render();
  const h = decodeURIComponent(location.hash.slice(1));
  if (h && all.some((g) => g.id === h)) openDetail(h);
}
