// iPad 簽到：配對鑰匙、加密、簽到名單、QR code 資料格式、iPhone 匯入規則。不碰畫面，方便測試。
import * as C from './core.js';

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
export const rand = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const b64 = u => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64 = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

// ── 加密：配對鑰匙只在老師 iPhone 和簽到 iPad 上 ──
export const newKey = () => b64(rand(32));
export const newRid = () => b64(rand(6)); // 名單編號，8 個字
const aes = k => subtle().importKey('raw', unb64(k), 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function seal(key, bytes) {
  const iv = rand(12);
  return cat(iv, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await aes(key), bytes)));
}
// 鑰匙不對或內容被改過會丟出錯誤
export async function unseal(key, bytes) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await aes(key), bytes.slice(12)));
}
export const sealText = async (key, s) => b64(await seal(key, enc.encode(s)));
export const unsealText = async (key, s) => dec.decode(await unseal(key, unb64(s)));

// ── 老師密碼：只存雜湊 ──
const ITER = 210000;
async function derive(pass, salt, it) {
  const k = await subtle().importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: it }, k, 256));
}
export async function hashPass(pass) { const salt = rand(16); return { salt: b64(salt), hash: b64(await derive(pass, salt, ITER)), it: ITER }; }
export async function checkPass(pass, p) {
  if (!p?.hash) return false;
  const a = await derive(pass, unb64(p.salt), p.it), b = unb64(p.hash);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
// 忘記密碼時用的重設碼：由配對鑰匙算出，只有老師 iPhone 看得到
export async function resetCode(key) {
  const k = await subtle().importKey('raw', unb64(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const h = new DataView(await subtle().sign('HMAC', k, enc.encode('piano-checkin-reset')));
  return String(h.getUint32(0) % 1e8).padStart(8, '0');
}
// 輸錯 5 次後要等：1、2、4…分鐘，最多 1 小時
export const lockMs = fails => fails < 5 ? 0 : Math.min(3600e3, 60e3 * 2 ** (fails - 5));

// ── 簽到名單（iPhone → iPad）：只有名字、上課時段和接下來的課，沒有學費和家長資料 ──
export const ROSTER = 'piano-checkin-roster';
export function rosterOf(state, today, key, rid) {
  const students = state.students.filter(s => !s.archived).map(s => ({ id: s.id, name: s.name, enName: s.enName || '', startDate: s.startDate || '',
    slots: s.slots.map(x => ({ id: x.id, weekday: x.weekday, time: x.time, from: x.from })) }));
  const ids = new Set(students.map(s => s.id));
  const lessons = state.lessons.filter(l => ids.has(l.studentId) && l.date >= C.addDays(today, -1))
    .map(l => ({ id: l.id, studentId: l.studentId, date: l.date, time: l.time, slotId: l.slotId, status: l.status }));
  const st = state.settings;
  return { kind: ROSTER, v: 1, rid, key, made: today, studio: st.studioName || '', teacher: st.teacherName || '', theme: st.theme, students, lessons };
}
const idOk = x => typeof x === 'string' && /^\w+$/.test(x);
export const isRoster = r => !!r && r.kind === ROSTER && r.v === 1 && /^[\w-]{8}$/.test(r.rid) && /^[\w-]{43}$/.test(r.key)
  && Array.isArray(r.students) && r.students.every(s => idOk(s.id) && typeof s.name === 'string' && Array.isArray(s.slots))
  && Array.isArray(r.lessons) && r.lessons.every(l => idOk(l.id) && idOk(l.studentId) && /^\d{4}-\d\d-\d\d$/.test(l.date) && l.status in C.STATUS);
// iPad 用名單算出某天要上課的學生（調走、請假、停課的不列）
export function rosterDay(r, date) {
  const st = { students: r.students, lessons: r.lessons.map(l => ({ ...l })) };
  return C.dayItems(st, date).filter(x => !['moved', 'leave', 'cancel'].includes(x.lesson?.status));
}

// ── 簽到資料（iPad → iPhone），放進 QR code ──
// 每筆 5 bytes：學生在名單的序號(2)、距基準日幾天(1)、簽到分鐘×2＋是否家長代簽(2)
const EPOCH = Date.UTC(2020, 0, 1), DAY = 864e5;
const dayNo = d => Math.round((Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - EPOCH) / DAY);
const noDay = n => new Date(EPOCH + n * DAY).toISOString().slice(0, 10);
export const WINDOW = 45; // QR code 帶最近 45 天的簽到

export function packRecs(r, recs, today) {
  const idx = new Map(r.students.map((s, i) => [s.id, i])), base = dayNo(today) - WINDOW;
  const list = recs.filter(x => idx.has(x.sid) && dayNo(x.date) >= base && dayNo(x.date) <= dayNo(today));
  const out = new Uint8Array(8 + 2 + 2 + list.length * 5), v = new DataView(out.buffer);
  out.set(enc.encode(r.rid.padEnd(8).slice(0, 8)), 0);
  v.setUint16(8, base); v.setUint16(10, list.length);
  list.forEach((x, i) => {
    const p = 12 + i * 5, [h, m] = x.at.split(':').map(Number);
    v.setUint16(p, idx.get(x.sid)); out[p + 2] = dayNo(x.date) - base; v.setUint16(p + 3, (h * 60 + m) * 2 + (x.by === 'parent' ? 1 : 0));
  });
  return out;
}
export function unpackRecs(bytes, rosters) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), rid = dec.decode(bytes.slice(0, 8)).trim();
  const ids = rosters?.[rid];
  if (!ids) return { rid, unknown: true, recs: [] };
  const base = v.getUint16(8), n = v.getUint16(10), recs = [];
  for (let i = 0; i < n; i++) {
    const p = 12 + i * 5, t = v.getUint16(p + 3), min = t >> 1;
    recs.push({ sid: ids[v.getUint16(p)], date: noDay(base + bytes[p + 2]), at: `${String(min / 60 | 0).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`, by: t & 1 ? 'parent' : 'student' });
  }
  return { rid, recs: recs.filter(x => x.sid) };
}

// 加密後切成幾張 QR code：每張開頭 'PC'、版本、這批的編號(2)、第幾張、共幾張
export const CHUNK = 360;
export async function qrParts(key, bytes) {
  const box = await seal(key, bytes), tag = rand(2), n = Math.max(1, Math.ceil(box.length / CHUNK));
  return Array.from({ length: n }, (_, i) => cat(Uint8Array.of(0x50, 0x43, 1, tag[0], tag[1], i, n), box.slice(i * CHUNK, (i + 1) * CHUNK)));
}
// 一張一張收；收齊回傳合併後的加密內容，否則回傳 null
export function collector() {
  let tag = '', parts = [];
  const self = {
    get got() { return parts.filter(Boolean).length; }, get total() { return parts.length; },
    add(b) {
      if (!b || b.length < 8 || b[0] !== 0x50 || b[1] !== 0x43 || b[2] !== 1) return 'bad';
      const t = b[3] + '.' + b[4], i = b[5], n = b[6];
      if (t !== tag || parts.length !== n) { tag = t; parts = Array(n).fill(null); }
      parts[i] = b.slice(7);
      return parts.every(Boolean) ? cat(...parts) : 'more';
    },
  };
  return self;
}
// 簽到檔（QR code 掃不到時的備用方式），內容一樣加密
export const RECS = 'piano-checkin-records';
export async function recsFile(key, bytes) { return JSON.stringify({ kind: RECS, v: 1, data: b64(await seal(key, bytes)) }); }

// ── iPhone 匯入：把簽到對到上課紀錄。老師自己記過的優先 ──
const mins = t => t ? +t.slice(0, 2) * 60 + +t.slice(3) : null;
export const recKey = x => `${x.sid}|${x.date}|${x.at}`;
// later：之前看過但老師沒勾選的，仍會列出
export function planCheckins(state, recs, today) {
  const done = new Set(state.settings.checkin?.done || []), later = new Set(state.settings.checkin?.later || []), used = new Set(), out = [];
  const sorted = [...recs].filter(x => !done.has(recKey(x))).sort((a, b) => (a.date + a.at).localeCompare(b.date + b.at));
  for (const rec of sorted) {
    if (out.some(p => recKey(p.rec) === recKey(rec))) continue;
    const s = state.students.find(x => x.id === rec.sid);
    if (!s) { out.push({ rec, act: 'skip', why: '學生已刪除' }); continue; }
    if (rec.date > today) { out.push({ rec, student: s, act: 'skip', why: 'iPad 日期不對' }); continue; }
    const k = x => x.lesson?.id || `${x.slotId}|${x.date}`;
    const all = C.dayItems(state, rec.date).filter(x => x.student.id === s.id && x.lesson?.status !== 'moved'), items = all.filter(x => !used.has(k(x)));
    const dist = x => x.time ? Math.abs(mins(x.time) - mins(rec.at)) : 90;
    const item = items.sort((a, b) => dist(a) - dist(b))[0];
    if (!item) { out.push(all.length ? { rec, student: s, act: 'skip', why: '同一天重複簽到' } : { rec, student: s, act: 'add', why: '這天沒有排課' }); continue; }
    used.add(k(item));
    const l = item.lesson, st = l?.status;
    if (!l || st === 'planned') out.push({ rec, student: s, item, act: 'present', why: '' });
    else if (st === 'absent' && l.auto) out.push({ rec, student: s, item, act: 'present', why: '原本自動算曠課' });
    else if (st === 'present') out.push({ rec, student: s, item, act: 'sign', why: '已記為出席' });
    else out.push({ rec, student: s, item, act: 'skip', why: `老師已記為${C.STATUS[st]}，保留` });
  }
  for (const p of out) p.later = later.has(recKey(p.rec));
  return out;
}
// picked：老師勾選要記出席的那幾筆。記過出席和不用更改的下次不再列出；沒勾選的下次仍會列出
export function applyCheckins(state, plans, picked, today) {
  const ck = state.settings.checkin ||= {};
  const sign = (l, rec) => Object.assign(l, { signedAt: rec.at, signedBy: rec.by });
  let n = 0;
  plans.forEach((p, i) => {
    if (p.act === 'sign') sign(p.item.lesson, p.rec);
    if (!picked.includes(i)) return;
    if (p.act === 'present') {
      let l = p.item.lesson;
      if (!l) state.lessons.push(l = C.newLesson(p.student, p.rec.date, p.item.time, 'present', p.item.slotId));
      Object.assign(l, { status: 'present', auto: false }); sign(l, p.rec); n++;
    } else if (p.act === 'add') { const l = C.newLesson(p.student, p.rec.date, p.rec.at, 'present'); sign(l, p.rec); state.lessons.push(l); n++; }
  });
  const old = C.addDays(today, -(WINDOW + 30));
  const left = plans.filter((p, i) => (p.act === 'present' || p.act === 'add') && !picked.includes(i)).map(p => recKey(p.rec));
  const seen = plans.map(p => recKey(p.rec)).filter(k => !left.includes(k)), fresh = k => k.split('|')[1] >= old;
  ck.done = [...new Set([...(ck.done || []), ...seen])].filter(fresh);
  ck.later = [...new Set([...(ck.later || []), ...left])].filter(k => fresh(k) && !seen.includes(k));
  return n;
}
