// JPEG の EXIF から撮影日と GPS 位置を読む（ライブラリ不使用）
export async function readExif(file) {
  try {
    const b = new DataView(await file.slice(0, 262144).arrayBuffer());
    if (b.getUint16(0) !== 0xffd8) return {};
    let o = 2;
    while (o < b.byteLength - 4) {
      const m = b.getUint16(o), l = b.getUint16(o + 2);
      if (m === 0xffe1 && b.getUint32(o + 4) === 0x45786966) {
        const t = o + 10, le = b.getUint16(t) === 0x4949;
        const u16 = (p) => b.getUint16(p, le), u32 = (p) => b.getUint32(p, le);
        const ifd = (p) => { const n = u16(p), e = {}; for (let i = 0; i < n; i++) { const q = p + 2 + i * 12; e[u16(q)] = { cnt: u32(q + 4), val: q + 8 }; } return e; };
        const rat = (p, n) => { const a = []; for (let i = 0; i < n; i++) a.push(u32(p + i * 8) / u32(p + i * 8 + 4)); return a; };
        const str = (e) => { const p = e.cnt > 4 ? t + u32(e.val) : e.val; let s = ''; for (let i = 0; i < e.cnt - 1; i++) s += String.fromCharCode(b.getUint8(p + i)); return s; };
        const i0 = ifd(t + u32(t + 4)), r = {};
        if (i0[0x8769]) { const ex = ifd(t + u32(i0[0x8769].val)); if (ex[0x9003]) { const d = str(ex[0x9003]).slice(0, 10).replace(/:/g, '-'); if (/^\d{4}-\d{2}-\d{2}$/.test(d)) r.date = d; } }
        if (i0[0x8825]) {
          const g = ifd(t + u32(i0[0x8825].val));
          if (g[2] && g[4]) {
            const la = rat(t + u32(g[2].val), 3), lo = rat(t + u32(g[4].val), 3);
            let lat = la[0] + la[1] / 60 + la[2] / 3600, lng = lo[0] + lo[1] / 60 + lo[2] / 3600;
            if (g[1] && String.fromCharCode(b.getUint8(g[1].val)) === 'S') lat = -lat;
            if (g[3] && String.fromCharCode(b.getUint8(g[3].val)) === 'W') lng = -lng;
            if (isFinite(lat) && lat) r.gps = [+lat.toFixed(6), +lng.toFixed(6)];
          }
        }
        return r;
      }
      if ((m & 0xff00) !== 0xff00) break;
      o += 2 + l;
    }
  } catch { /* 読めなければ無視 */ }
  return {};
}

export async function loadImage(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    return await new Promise((ok, ng) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ng; i.src = URL.createObjectURL(file); });
  }
}

export function canvasToBlob(c, q = 0.86) {
  return new Promise((r) => c.toBlob(r, 'image/jpeg', q));
}
export function canvasToBase64(c, max = 1400, q = 0.85) {
  const s = Math.min(1, max / Math.max(c.width, c.height));
  let x = c;
  if (s < 1) { x = document.createElement('canvas'); x.width = Math.round(c.width * s); x.height = Math.round(c.height * s); x.getContext('2d').drawImage(c, 0, 0, x.width, x.height); }
  return x.toDataURL('image/jpeg', q).split(',')[1];
}
