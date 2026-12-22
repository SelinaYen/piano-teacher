import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';
import * as K from '../checkin.js';
import qrcode from '../vendor/qrcode.js';

globalThis.self = globalThis;
await import('../vendor/jsQR.js');

const mk = () => {
  const s = C.emptyState();
  s.students.push(
    { id: 'a', name: '小明', parentName: '王媽媽', phone: '0912', billing: 'per', fee: 800, slots: [{ id: 'sa', weekday: 3, time: '16:00', from: '2026-11-01' }] },
    { id: 'b', name: '小華', billing: 'package', packageSize: 4, packageFee: 3000, slots: [{ id: 'sb', weekday: 3, time: '17:00', from: '2026-11-01' }] },
    { id: 'c', name: '小美', billing: 'per', fee: 700, slots: [], archived: true });
  return s;
};

test('加密：鑰匙對才能解開，內容被改會失敗', async () => {
  const k = K.newKey(), box = await K.seal(k, Uint8Array.of(1, 2, 3));
  assert.deepEqual([...await K.unseal(k, box)], [1, 2, 3]);
  await assert.rejects(K.unseal(K.newKey(), box));
  box[20] ^= 1; await assert.rejects(K.unseal(k, box));
  assert.equal(await K.unsealText(k, await K.sealText(k, '簽名')), '簽名');
});

test('密碼只存雜湊；重設碼固定 8 碼；輸錯越多等越久', async () => {
  const p = await K.hashPass('abc123');
  assert.ok(!JSON.stringify(p).includes('abc123'));
  assert.equal(await K.checkPass('abc123', p), true);
  assert.equal(await K.checkPass('abc124', p), false);
  const k = K.newKey();
  assert.match(await K.resetCode(k), /^\d{8}$/);
  assert.equal(await K.resetCode(k), await K.resetCode(k));
  assert.equal(K.lockMs(4), 0); assert.equal(K.lockMs(5), 60e3); assert.equal(K.lockMs(6), 120e3); assert.equal(K.lockMs(30), 3600e3);
});

test('簽到名單沒有學費、電話，也不含已結束的學生', () => {
  const s = mk();
  s.lessons.push(C.newLesson(s.students[0], '2026-12-23', '15:00', 'planned'), C.newLesson(s.students[0], '2026-11-04', '16:00', 'present'));
  const r = K.rosterOf(s, '2026-12-20', K.newKey(), K.newRid()), txt = JSON.stringify(r);
  assert.ok(K.isRoster(JSON.parse(txt)));
  assert.ok(!/fee|0912|王媽媽|800|小美/.test(txt));
  assert.equal(r.lessons.length, 1);
  assert.deepEqual(K.rosterDay(r, '2026-12-23').map(x => [x.student.name, x.time]), [['小明', '15:00'], ['小明', '16:00'], ['小華', '17:00']]);
  r.lessons.push({ id: 'm', studentId: 'b', date: '2026-12-23', time: '17:00', slotId: 'sb', status: 'leave' });
  assert.deepEqual(K.rosterDay(r, '2026-12-23').map(x => x.student.name), ['小明', '小明']);
  assert.equal(K.isRoster({ ...r, key: 'x' }), false);
});

test('簽到資料打包、切張、收齊後還原', async () => {
  const s = mk(), r = K.rosterOf(s, '2026-12-20', K.newKey(), K.newRid());
  const recs = [{ sid: 'a', date: '2026-12-16', at: '15:58', by: 'student' }, { sid: 'b', date: '2026-12-20', at: '09:05', by: 'parent' },
    { sid: 'a', date: '2026-10-01', at: '16:00', by: 'student' }, { sid: 'zz', date: '2026-12-16', at: '16:00', by: 'student' }];
  const bytes = K.packRecs(r, recs, '2026-12-20');
  assert.deepEqual(K.unpackRecs(bytes, { [r.rid]: r.students.map(x => x.id) }).recs, recs.slice(0, 2));
  assert.equal(K.unpackRecs(bytes, {}).unknown, true);
  const many = Array.from({ length: 200 }, (_, i) => ({ sid: 'a', date: C.addDays('2026-12-20', -(i % 40)), at: '16:00', by: 'student' }));
  const parts = await K.qrParts(r.key, K.packRecs(r, many, '2026-12-20'));
  assert.ok(parts.length > 1 && parts.every(p => p.length <= K.CHUNK + 7));
  const c = K.collector();
  for (const p of [...parts].reverse().slice(0, -1)) assert.equal(c.add(p), 'more');
  const box = c.add(parts[0]);
  assert.equal(K.unpackRecs(await K.unseal(r.key, box), { [r.rid]: ['a', 'b'] }).recs.length, 200);
  assert.equal(c.add(Uint8Array.of(1, 2, 3)), 'bad');
});

test('QR code 產生後可以被掃描讀回', async () => {
  const k = K.newKey(), [part] = await K.qrParts(k, K.rand(300));
  const qr = qrcode(0, 'M'); qr.addData(String.fromCharCode(...part), 'Byte'); qr.make();
  const n = qr.getModuleCount(), z = 4, pad = 16, W = n * z + pad * 2, d = new Uint8ClampedArray(W * W * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x))
    for (let a = 0; a < z; a++) for (let b = 0; b < z; b++) { const i = ((y * z + a + pad) * W + x * z + b + pad) * 4; d[i] = d[i + 1] = d[i + 2] = 0; }
  assert.deepEqual(self.jsQR(d, W, W).binaryData, [...part]);
});

test('匯入：未記錄、自動曠課改出席；老師記的保留；沒排課的可加課；記過的不再列出、沒勾選的保留', () => {
  const s = mk(), A = s.students[0], B = s.students[1];
  s.settings.absentThru = '2026-12-16';
  const auto = Object.assign(C.newLesson(A, '2026-12-16', '16:00', 'absent', 'sa'), { auto: true });
  const leave = C.newLesson(B, '2026-12-16', '17:00', 'leave', 'sb');
  s.lessons.push(auto, leave);
  const recs = [{ sid: 'a', date: '2026-12-16', at: '15:55', by: 'student' }, { sid: 'b', date: '2026-12-16', at: '16:58', by: 'parent' },
    { sid: 'a', date: '2026-12-23', at: '16:01', by: 'student' }, { sid: 'b', date: '2026-12-18', at: '10:00', by: 'student' },
    { sid: 'a', date: '2026-12-16', at: '15:59', by: 'student' }, { sid: 'x', date: '2026-12-16', at: '10:00', by: 'student' }];
  const plans = K.planCheckins(s, recs, '2026-12-23');
  const act = sid => plans.filter(p => p.rec.sid === sid).map(p => `${p.rec.date} ${p.act}`);
  assert.deepEqual(act('a'), ['2026-12-16 present', '2026-12-16 skip', '2026-12-23 present']);
  assert.deepEqual(act('b'), ['2026-12-16 skip', '2026-12-18 add']);
  assert.deepEqual(act('x'), ['2026-12-16 skip']);
  const picked = plans.map((p, i) => p.act === 'present' ? i : -1).filter(i => i >= 0);
  assert.equal(K.applyCheckins(s, plans, picked, '2026-12-23'), 2);
  assert.equal(auto.status, 'present'); assert.equal(auto.auto, false); assert.equal(auto.signedAt, '15:55');
  assert.equal(leave.status, 'leave');
  const today = s.lessons.find(l => l.date === '2026-12-23');
  assert.equal(today.status, 'present'); assert.equal(today.slotId, 'sa'); assert.equal(today.fee, 800);
  assert.ok(!s.lessons.some(l => l.date === '2026-12-18'));
  // 沒勾選的下次仍列出（標示上次沒勾選），補勾後就不再列出
  const again = K.planCheckins(s, recs, '2026-12-23');
  assert.deepEqual(again.map(p => [p.rec.sid, p.rec.date, p.act, p.later]), [['b', '2026-12-18', 'add', true]]);
  assert.equal(K.applyCheckins(s, again, [], '2026-12-23'), 0);
  assert.equal(K.applyCheckins(s, K.planCheckins(s, recs, '2026-12-23'), [0], '2026-12-23'), 1);
  assert.equal(K.planCheckins(s, recs, '2026-12-23').length, 0);
  assert.deepEqual(s.settings.checkin.later, []);
  // 已出席的課只補上簽到時間
  const s2 = mk(), p = C.newLesson(s2.students[0], '2026-12-16', '16:00', 'present', 'sa'); s2.lessons.push(p);
  const pl = K.planCheckins(s2, [recs[0]], '2026-12-20');
  assert.equal(pl[0].act, 'sign'); K.applyCheckins(s2, pl, [], '2026-12-20'); assert.equal(p.signedBy, 'student');
  // 沒排課的勾選後加一堂出席
  const s3 = mk(), pl3 = K.planCheckins(s3, [recs[3]], '2026-12-20');
  K.applyCheckins(s3, pl3, [0], '2026-12-20');
  assert.deepEqual(s3.lessons.map(l => [l.date, l.time, l.status]), [['2026-12-18', '10:00', 'present']]);
});
