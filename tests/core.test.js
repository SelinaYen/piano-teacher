import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';

const mk = () => {
  const s = C.emptyState();
  s.students.push(
    { id: 'a', name: '小明', parentName: '王媽媽', billing: 'per', fee: 800, slots: [{ id: 'sa', weekday: 3, time: '16:00', from: '2026-11-01' }] },
    { id: 'b', name: '小華', billing: 'package', packageSize: 4, packageFee: 3000, remindAt: 1, slots: [] });
  return s;
};
const add = (s, sid, date, status, extra = {}) => {
  const l = { ...C.newLesson(s.students.find(x => x.id === sid), date, '16:00', status), ...extra };
  s.lessons.push(l); return l;
};

const msg = (s, sid, m) => C.noticeText(C.notice(s, C.feeGroups(s, m).find(g => g.members.some(x => x.student.id === sid))));

test('日期：跨年、閏年、月底', () => {
  assert.equal(C.addMonths('2026-12', 1), '2027-01');
  assert.equal(C.addMonths('2026-01', -1), '2025-12');
  assert.equal(C.monthEnd('2028-02'), '2028-02-29');
  assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.weekdayOf('2026-12-10'), 4);
});

test('請假不收、曠課照收、停課不收、手動覆寫', () => {
  const s = mk();
  add(s, 'a', '2026-11-04', 'present'); add(s, 'a', '2026-11-11', 'leave');
  add(s, 'a', '2026-11-18', 'absent'); add(s, 'a', '2026-11-25', 'cancel');
  assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 1600);
  add(s, 'a', '2026-11-26', 'leave', { charge: true });
  add(s, 'a', '2026-11-27', 'absent', { charge: false });
  assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 2400);
});

test('只計當月；調漲不影響舊紀錄', () => {
  const s = mk();
  add(s, 'a', '2026-10-31', 'present'); add(s, 'a', '2026-11-01', 'present');
  s.students[0].fee = 1000;
  add(s, 'a', '2026-11-30', 'present'); add(s, 'a', '2026-12-01', 'present');
  assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 1800);
});

test('已繳後補登課程，會出現差額；前期未繳會列出', () => {
  const s = mk();
  add(s, 'a', '2026-11-04', 'present');
  s.bills['a|2026-11|per'] = { paid: 800, notifiedAt: 'x', notifiedAmount: 800 };
  assert.deepEqual(C.unpaidBefore(s, '2026-12'), []);
  add(s, 'a', '2026-11-05', 'present');
  const b = C.perBill(s, s.students[0], '2026-11');
  assert.equal(b.due, 800); assert.equal(b.changed, true);
  assert.deepEqual(C.unpaidBefore(s, '2026-12'), [{ month: '2026-11', due: 800 }]);
});

test('一人溢收不會抵掉別人的未繳', () => {
  const s = mk();
  s.students.push({ ...s.students[0], id: 'c', slots: [] });
  add(s, 'a', '2026-11-04', 'present'); add(s, 'c', '2026-11-04', 'present');
  s.bills['a|2026-11|per'] = { paid: 1600 };
  assert.equal(C.settle(s, '2026-11').due, 800);
});

test('預繳：扣堂、續繳提醒、超上', () => {
  const s = mk(), b = s.students[1];
  s.purchases.push({ id: 'p', studentId: 'b', lessons: 3, amount: 0, date: '2026-11-01' });
  add(s, 'b', '2026-11-03', 'present'); add(s, 'b', '2026-11-10', 'leave');
  assert.equal(C.remaining(s, 'b'), 2); assert.equal(C.packageNotice(s, b, '2026-11').needRenew, false);
  add(s, 'b', '2026-11-17', 'absent');
  assert.equal(C.packageNotice(s, b, '2026-11').needRenew, true);
  assert.match(msg(s, 'b', '2026-11'), /續繳下一期 4 堂：NT\$3,000/);
  add(s, 'b', '2026-11-24', 'present'); add(s, 'b', '2026-12-01', 'present');
  assert.match(msg(s, 'b', '2026-12'), /超上 1 堂/);
});

test('中途由按堂改預繳，舊課程仍按堂計', () => {
  const s = mk();
  add(s, 'a', '2026-11-04', 'present');
  Object.assign(s.students[0], { billing: 'package', packageSize: 4, packageFee: 3000 });
  add(s, 'a', '2026-11-11', 'present');
  assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 800);
  assert.equal(C.remaining(s, 'a'), -1);
});

test('固定時段：產生待記錄、記錄後消失、結束學生不列', () => {
  const s = mk();
  assert.equal(C.missing(s, '2026-11-01', '2026-11-30').length, 4);
  const l = add(s, 'a', '2026-11-04', 'present', { slotId: 'sa' });
  assert.equal(C.missing(s, '2026-11-01', '2026-11-30').length, 3);
  assert.equal(C.dayItems(s, '2026-11-04')[0].lesson, l);
  assert.equal(C.unrecorded(s, '2026-10-28').length, 0);
  s.students[0].archived = true;
  assert.equal(C.missing(s, '2026-11-01', '2026-11-30').length, 0);
});

test('已排未上的課：不計費、算待記錄、不進通知', () => {
  const s = mk();
  add(s, 'a', '2026-11-20', 'planned', { charge: true });
  const b = C.perBill(s, s.students[0], '2026-11');
  assert.equal(b.amount, 0); assert.equal(b.all.length, 0);
  assert.equal(C.missing(s, '2026-11-20', '2026-11-20').length, 1);
  assert.equal(C.dayItems(s, '2026-11-20').length, 1);
});

test('通知文字', () => {
  const s = mk();
  s.settings.payInfo = '匯款帳號：000'; s.settings.teacherName = '陳老師';
  add(s, 'a', '2026-11-04', 'present'); add(s, 'a', '2026-11-18', 'absent'); add(s, 'a', '2026-11-11', 'leave');
  const m = msg(s, 'a', '2026-11');
  for (const t of ['王媽媽您好', '11/4、11/18（曠課）', '2 堂 × NT$800 = NT$1,600', '請假不計費：11/11', '應繳合計：NT$1,600', '匯款帳號', '陳老師'])
    assert.ok(m.includes(t), t);
});

test('備份檢查', () => {
  assert.ok(C.isState(JSON.parse(JSON.stringify(mk()))));
  for (const bad of [null, [], {}, { version: 1, students: [] }]) assert.ok(!C.isState(bad));
});

test('半堂：預設收一半、可自訂金額、預繳扣 0.5 堂', () => {
  const s = mk(), [a, b] = s.students;
  assert.equal(C.newLesson(a, '2026-11-04', '16:00', 'present', null, 0.5).fee, 400);
  a.halfFee = 450; a.units = 0.5;
  assert.equal(C.newLesson(a, '2026-11-04', '16:00', 'present').fee, 450);
  assert.equal(C.newLesson(a, '2026-11-04', '16:00', 'present', null, 1).fee, 800);
  s.purchases.push({ id: 'p', studentId: 'b', lessons: 4, amount: 3000, date: '2026-11-01' });
  add(s, 'b', '2026-11-03', 'present', { units: 0.5 }); add(s, 'b', '2026-11-10', 'present');
  assert.equal(C.remaining(s, 'b'), 2.5);
});

test('家庭合併通知：逐人列出並加總', () => {
  const s = C.emptyState();
  const st = (id, name, fee) => s.students.push({ id, name, billing: 'per', fee, slots: [], familyId: 'f', parentName: '測試媽媽', units: 1 });
  st('m', '測試媽媽', 1000); st('x', '甲', 1200); st('y', '乙', 1300);
  const put = (sid, ds) => ds.forEach(([d, u]) => s.lessons.push(C.newLesson(s.students.find(q => q.id === sid), `2026-11-${d}`, '16:00', 'present', null, u)));
  put('m', [['20', 0.5]]); put('x', [['06', 1], ['13', 1], ['20', 0.5], ['27', 1]]); put('y', [['01', 1], ['12', 1], ['19', 0.5], ['28', 1]]);
  const gs = C.feeGroups(s, '2026-11');
  assert.equal(gs.length, 1);
  const n = C.notice(s, gs[0]);
  assert.deepEqual(n.rows.map(r => r.amount), [500, 4200, 4550]);
  assert.equal(n.total, 9250); assert.equal(gs[0].due, 9250);
  assert.deepEqual(n.rows[1].dates, ['11/6', '11/13', '11/20（半）', '11/27']);
});

test('家庭含預繳：續繳金額算進合計', () => {
  const s = mk(); s.students.forEach(x => x.familyId = 'f');
  add(s, 'a', '2026-11-04', 'present');
  const g = C.feeGroups(s, '2026-11')[0];
  assert.equal(C.notice(s, g).total, 3800);
  assert.deepEqual(g.items.map(x => x.type), ['per', 'renew']);
});

test('搜尋學生：中英文、不列已結束', () => {
  const s = mk(); s.students[0].enName = 'Ming';
  assert.deepEqual(C.findStudents(s, 'mi').map(x => x.id), ['a']);
  assert.equal(C.findStudents(s, '小').length, 2);
  s.students[1].archived = true;
  assert.equal(C.findStudents(s, '小').length, 1);
  assert.equal(C.findStudents(s, '  ').length, 0);
});

test('舊版資料升級後金額不變', () => {
  const s = mk(); add(s, 'a', '2026-11-04', 'present');
  s.version = 1; s.settings = { teacherName: '陳', payInfo: '', closing: '', lastBackup: '' };
  s.lessons.forEach(l => delete l.units);
  assert.ok(C.isState(s));
  const n = C.upgrade(s);
  assert.equal(n.settings.theme.preset, 'mist'); assert.equal(n.lessons[0].units, 1);
  assert.equal(C.perBill(n, n.students[0], '2026-11').amount, 800);
});

test('備份內的識別碼不能夾帶程式碼', () => {
  const s = mk(); s.students[0].id = '"><img src=x>';
  assert.ok(!C.isState(s));
});

test('家人溢收會抵扣，卡片合計與通知合計一致', () => {
  const s = mk(); s.students[1] = { ...s.students[0], id: 'c', slots: [] }; s.students.forEach(x => x.familyId = 'f');
  add(s, 'a', '2026-11-04', 'present'); add(s, 'c', '2026-11-04', 'present');
  s.bills['a|2026-11|per'] = { paid: 1000 };
  const g = C.feeGroups(s, '2026-11')[0];
  assert.equal(g.due, 600); assert.equal(C.notice(s, g).total, 600);
});

test('沒按出席隔天算曠課；更新以前漏記的不受影響', () => {
  const s = mk(); // 週三上課
  C.autoAbsent(s, '2026-11-18');
  assert.equal(s.lessons.length, 0); assert.equal(C.missing(s, '2026-11-01', '2026-11-17').length, 2);
  assert.equal(C.autoAbsent(s, '2026-11-18'), false);
  C.autoAbsent(s, '2026-11-19');
  assert.deepEqual(s.lessons.map(l => [l.date, l.status, l.auto]), [['2026-11-18', 'absent', true]]);
  assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 800);
  assert.equal(C.toReview(s, ['a'], '2026-11').length, 1);
  add(s, 'a', '2026-11-25', 'leave', { slotId: 'sa' });
  C.autoAbsent(s, '2026-12-03');
  assert.deepEqual(s.lessons.map(l => l.status), ['absent', 'leave', 'absent']);
  C.autoAbsent(s, '2026-12-01'); // 時鐘往回調
  assert.equal(s.lessons.length, 3);
});

test('還沒開始上課的學生不算曠課', () => {
  const s = mk(); s.students[0].startDate = '2026-11-20'; s.settings.absentThru = '2026-11-01';
  C.autoAbsent(s, '2026-11-27');
  assert.deepEqual(s.lessons.map(l => l.date), ['2026-11-25']);
});

test('調課：原時段不收、新時段上完才收，通知寫明', () => {
  const s = mk(), l = add(s, 'a', '2026-11-18', 'planned', { slotId: 'sa' });
  const n = C.moveLesson(s, l, '2026-11-20', '17:00', 0.5, '2026-11-17');
  assert.equal(n.fee, 400); assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 0);
  assert.equal(C.unrecorded(s, '2026-11-18').length, 0); assert.equal(C.unrecorded(s, '2026-11-20').length, 1);
  assert.equal(C.moveLesson(s, n, '2026-11-21', '17:00', 1, '2026-11-17'), n); // 再調一次
  assert.equal(n.fee, 800); assert.equal(s.lessons.length, 2);
  n.status = 'present';
  assert.equal(C.perBill(s, s.students[0], '2026-11').amount, 800);
  assert.match(msg(s, 'a', '2026-11'), /11\/18 調課至 11\/21/);
  assert.ok(C.isState(JSON.parse(JSON.stringify(s))));
  C.undoMove(s, n, '2026-11-17');
  assert.equal(s.lessons.length, 0); assert.equal(C.unrecorded(s, '2026-11-18').length, 1);
});

test('請假後補約時間改調課；調到過去的日期直接算出席', () => {
  const s = mk(), l = add(s, 'a', '2026-11-18', 'leave', { slotId: 'sa' });
  const n = C.moveLesson(s, l, '2026-11-19', '16:00', 1, '2026-11-25');
  assert.equal(l.status, 'moved'); assert.equal(n.status, 'present');
  C.undoMove(s, l, '2026-11-25');
  assert.equal(s.lessons.length, 1); assert.equal(l.status, 'absent');
});

test('清除過去的固定課紀錄會回到曠課，其他直接刪除', () => {
  const s = mk(), a = add(s, 'a', '2026-11-18', 'present', { slotId: 'sa' }), b = add(s, 'a', '2026-11-19', 'present');
  C.clearLesson(s, a, '2026-11-25'); C.clearLesson(s, b, '2026-11-25');
  assert.deepEqual(s.lessons, [a]); assert.equal(a.status, 'absent');
});

test('每期上完再繳：上滿一期才收，列出那幾堂，收款後歸零', () => {
  const s = mk(), b = s.students[1];
  Object.assign(b, { payWhen: 'after', packageSize: 3, fee: 1000, packageFee: 3000 });
  add(s, 'b', '2026-11-03', 'present'); add(s, 'b', '2026-11-10', 'leave'); add(s, 'b', '2026-11-17', 'present', { units: 0.5 });
  let p = C.packageNotice(s, b, '2026-11');
  assert.equal(p.needRenew, false); assert.equal(p.progress, 1.5);
  assert.match(msg(s, 'b', '2026-11'), /本期已上 1.5／3 堂/);
  assert.match(msg(s, 'b', '2026-12'), /上課：11\/3、11\/17（半）/); // 還沒滿一期，列出所有未結算的課（跨月）
  add(s, 'b', '2026-11-24', 'absent'); add(s, 'b', '2026-12-01', 'present'); add(s, 'b', '2026-12-08', 'present');
  p = C.packageNotice(s, b, '2026-12');
  assert.equal(p.periods, 1); assert.equal(p.renewAmount, 3000); assert.equal(p.progress, 1.5);
  assert.deepEqual(p.billed.map(l => l.date), ['2026-11-03', '2026-11-17', '2026-11-24']);
  const m = msg(s, 'b', '2026-12');
  assert.match(m, /11\/3、11\/17（半）、11\/24（曠課）/); assert.match(m, /3 堂（1 期）：NT\$3,000/); assert.match(m, /下一期已上 1.5／3 堂/);
  assert.match(m, /應繳合計：NT\$3,000/);
  assert.match(m, /已上滿 3 堂，請繳交本期學費 NT\$3,000/);
  const g = C.feeGroups(s, '2026-12').find(x => x.key === 'b');
  assert.deepEqual(g.items.map(x => [x.type, x.amount, x.lessons]), [['renew', 3000, 3]]);
  s.purchases.push({ id: 'q', studentId: 'b', lessons: 3, amount: 3000, date: '2026-12-09' });
  p = C.packageNotice(s, b, '2026-12');
  assert.equal(p.needRenew, false); assert.deepEqual(p.unpaid.map(l => l.date), ['2026-12-01', '2026-12-08']);
  s.purchases.push({ id: 'r', studentId: 'b', lessons: 3, amount: 3000, date: '2026-12-10' }); s.lessons = s.lessons.filter(l => l.date < '2026-12');
  assert.match(msg(s, 'b', '2026-12'), /上課：目前沒有未結算的課/);
});

test('舊的預繳學生升級後仍是先繳；時間未定排在最後；搜尋含已結束學生', () => {
  const s = mk(); s.version = 1; s.students[1].packageFee = 3000; s.students[1].packageSize = 4;
  const n = C.upgrade(s);
  assert.equal(n.students[1].payWhen, 'before'); assert.equal(n.students[1].fee, 750);
  n.students[0].slots.push({ id: 'sx', weekday: 3, time: '', from: '2026-11-01' });
  assert.deepEqual(C.dayItems(n, '2026-11-04').map(x => x.time), ['16:00', '']);
  assert.ok(C.isState(JSON.parse(JSON.stringify(n))));
  Object.assign(n.students[0], { archived: true, level: '拜爾 下冊', parentName: '王媽媽' });
  assert.deepEqual(C.searchStudents(n, '拜爾').map(x => x.id), ['a']);
  assert.deepEqual(C.searchStudents(n, '王媽').map(x => x.id), ['a']);
});
