// 記録の保存先: ブラウザ内の IndexedDB（写真も Blob のまま保存）
// サーバーには何も送りません。端末を移るときはバックアップファイルを使います。

const DB_NAME = 'goshuin-map';
const STORE = 'goshuin';
let dbp = null;

function open() {
  if (!dbp) {
    dbp = new Promise((ok, ng) => {
      if (!('indexedDB' in window)) { ng(new Error('このブラウザでは記録を保存できません')); return; }
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ng(r.error);
    });
    // ブラウザに「消さないで」と依頼（対応ブラウザのみ）
    navigator.storage?.persist?.().catch(() => {});
  }
  return dbp;
}
const req = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
const done = (t) => new Promise((ok, ng) => { t.oncomplete = () => ok(); t.onerror = () => ng(t.error); t.onabort = () => ng(t.error); });

export async function listAll() {
  const d = await open();
  return req(d.transaction(STORE).objectStore(STORE).getAll());
}
export async function getOne(id) {
  const d = await open();
  return req(d.transaction(STORE).objectStore(STORE).get(id));
}
export async function save(rec) {
  const d = await open();
  const now = new Date().toISOString();
  const r = { ...rec, created_at: rec.created_at || now, updated_at: now };
  const t = d.transaction(STORE, 'readwrite');
  t.objectStore(STORE).put(r);
  await done(t);
  markChanged();
  return r;
}
export async function removeOne(id) {
  const d = await open();
  const t = d.transaction(STORE, 'readwrite');
  t.objectStore(STORE).delete(id);
  await done(t);
  markChanged();
}

// ---------- 画像の表示用 URL ----------
const urls = new Map();
export function imageUrl(rec) {
  if (!rec?.image) return '';
  const hit = urls.get(rec.id);
  if (hit && hit.blob === rec.image) return hit.url;
  if (hit) URL.revokeObjectURL(hit.url);
  const url = URL.createObjectURL(rec.image);
  urls.set(rec.id, { blob: rec.image, url });
  return url;
}

// ---------- バックアップ ----------
const LS_CHANGED = 'goshuin-changed-at', LS_BACKUP = 'goshuin-backup-at';
function markChanged() { try { localStorage.setItem(LS_CHANGED, String(Date.now())); } catch { /* 無視 */ } }
export function backupState() {
  try {
    return { changed: Number(localStorage.getItem(LS_CHANGED) || 0), backup: Number(localStorage.getItem(LS_BACKUP) || 0) };
  } catch { return { changed: 0, backup: 0 }; }
}
const blobToDataUrl = (b) => new Promise((ok, ng) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => ng(f.error); f.readAsDataURL(b); });

/** すべての記録と写真を 1 つの JSON ファイルにして保存させる */
export async function exportBackup() {
  const all = await listAll();
  const items = [];
  for (const r of all) items.push({ ...r, image: r.image ? await blobToDataUrl(r.image) : null });
  const data = { app: 'goshuin-map', version: 1, exported_at: new Date().toISOString(), count: items.length, items };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const d = new Date();
  const name = `goshuin-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  // スマホでは共有シート（「ファイルに保存」「Google ドライブ」など）を優先
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file], title: '御朱印マップのバックアップ' }); }
    catch (e) { if (e.name === 'AbortError') return null; download(blob, name); }
  } else download(blob, name);
  try { localStorage.setItem(LS_BACKUP, String(Date.now())); } catch { /* 無視 */ }
  return items.length;
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** バックアップファイルを読み込み、同じ記録は新しい方を残して統合する */
export async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('バックアップファイルを読み取れませんでした'); }
  if (data?.app !== 'goshuin-map' || !Array.isArray(data.items)) throw new Error('御朱印マップのバックアップファイルではありません');
  const existing = new Map((await listAll()).map((r) => [r.id, r]));
  const toPut = [];
  let added = 0, updated = 0, skipped = 0;
  for (const it of data.items) {
    if (!it?.id || !it.name) { skipped++; continue; }
    const cur = existing.get(it.id);
    if (cur && (cur.updated_at || '') >= (it.updated_at || '')) { skipped++; continue; }
    let image = null;
    if (typeof it.image === 'string' && it.image.startsWith('data:image/')) image = await (await fetch(it.image)).blob();
    toPut.push({ ...it, image: image || cur?.image || null });
    cur ? updated++ : added++;
  }
  if (toPut.length) {
    const d = await open();
    const t = d.transaction(STORE, 'readwrite');
    const s = t.objectStore(STORE);
    for (const r of toPut) s.put(r);
    await done(t);
    markChanged();
  }
  return { added, updated, skipped };
}
