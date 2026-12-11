// 首頁照片：縮小後存在裝置的 IndexedDB，開啟時先讀進記憶體。
export const photos = { bg: '', hero: '' };
export const photoOk = v => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v);

const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('piano-teacher', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction('photos', mode), req = fn(tx.objectStore('photos'));
    tx.oncomplete = () => { d.close(); ok(req.result); };
    tx.onerror = tx.onabort = () => { d.close(); no(tx.error); };
  });
}
export async function loadPhotos() {
  for (const k of Object.keys(photos)) { const v = await run('readonly', s => s.get(k)); if (photoOk(v)) photos[k] = v; }
}
export async function setPhoto(k, v) { await run('readwrite', s => v ? s.put(v, k) : s.delete(k)); photos[k] = v || ''; }

export async function shrink(file, kind) {
  const img = new Image(), url = URL.createObjectURL(file);
  try {
    img.src = url; await img.decode();
    const c = document.createElement('canvas'), w = img.naturalWidth, h = img.naturalHeight;
    let sx = 0, sy = 0, sw = w, sh = h;
    if (kind === 'hero') { sw = sh = Math.min(w, h); sx = (w - sw) / 2; sy = (h - sh) / 2; c.width = c.height = Math.min(640, sw); }
    else { const k = Math.min(1, 1600 / Math.max(w, h)); c.width = Math.round(w * k); c.height = Math.round(h * k); }
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .85);
  } finally { URL.revokeObjectURL(url); }
}
