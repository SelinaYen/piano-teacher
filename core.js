// 純邏輯：日期、排課、學費計算、通知文字。不碰畫面，方便測試。

export const STATUS = { present: '出席', leave: '請假', absent: '曠課', cancel: '老師停課', moved: '已調課', planned: '已排課' };
export const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return ymd(d); };
export const monthOf = s => s.slice(0, 7);
export const addMonths = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + n, 1, 12);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
export const monthEnd = m => addDays(addMonths(m, 1) + '-01', -1);
export const monthLabel = m => `${+m.slice(0, 4)} 年 ${+m.slice(5)} 月`;
export const shortDate = s => `${+s.slice(5, 7)}/${+s.slice(8)}`;
export const weekdayOf = s => toDate(s).getDay();
export const money = n => (n < 0 ? '-' : '') + 'NT$' + Math.abs(n).toLocaleString('en-US');

export const billText = s => s.billing === 'per' ? '按月結算' : s.payWhen === 'after' ? '每期上完再繳' : '每期先繳';
export const fullName = s => s.name + (s.enName ? ` / ${s.enName}` : '');
export const timeText = (t, short) => t || (short ? '未定' : '時間未定');
export const unitText = u => u === 0.5 ? '半堂' : `${u} 堂`;

export const emptyState = () => ({
  version: 2,
  settings: { teacherName: '', studioName: '', payInfo: '', closing: '謝謝您！', lastBackup: '', lastExport: '', since: '', absentThru: '',
    autoExport: 'weekly', feeView: 'list', theme: { preset: 'mist' } },
  students: [], lessons: [], purchases: [], bills: {},
});

const idOk = x => typeof x === 'string' && /^\w+$/.test(x);
const dateOk = x => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);
const timeOk = x => typeof x === 'string' && /^(\d\d:\d\d)?$/.test(x); // 空字串＝時間未定
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);

export const isState = s => isObj(s) && [1, 2].includes(s.version) && Array.isArray(s.students) && Array.isArray(s.lessons)
  && Array.isArray(s.purchases) && isObj(s.bills) && isObj(s.settings)
  && s.students.every(x => x && idOk(x.id) && typeof x.name === 'string' && ['per', 'package'].includes(x.billing)
    && Array.isArray(x.slots) && x.slots.every(y => idOk(y.id) && y.weekday in WEEK && timeOk(y.time) && dateOk(y.from)))
  && s.lessons.every(x => x && idOk(x.id) && idOk(x.studentId) && dateOk(x.date) && timeOk(x.time) && x.status in STATUS
    && Number.isFinite(x.fee))
  && s.purchases.every(x => x && idOk(x.id) && idOk(x.studentId) && dateOk(x.date) && Number.isFinite(x.lessons) && Number.isFinite(x.amount));

// 舊版資料補上新欄位
export function upgrade(s) {
  s.settings = { ...emptyState().settings, ...s.settings };
  for (const x of s.students) {
    x.units ??= 1;
    if (x.billing === 'package') { x.payWhen ??= 'before'; x.fee ??= Math.round((x.packageFee || 0) / (x.packageSize || 1)); }
  }
  for (const x of s.lessons) x.units ??= 1;
  s.version = 2;
  return s;
}

// 同一家長的學生（含自己）
export function family(state, sid) {
  const s = state.students.find(x => x.id === sid);
  return s?.familyId ? state.students.filter(x => x.familyId === s.familyId) : s ? [s] : [];
}

// 學生頁搜尋：含已結束的學生
export function searchStudents(state, text) {
  const q = text.trim().toLowerCase();
  return q ? state.students.filter(s => ['name', 'enName', 'parentName', 'phone', 'school', 'level', 'notes']
    .some(k => String(s[k] ?? '').toLowerCase().includes(q))) : [];
}

export function findStudents(state, text) {
  const q = text.trim().toLowerCase();
  return q ? state.students.filter(s => !s.archived && `${s.name} ${s.enName || ''}`.toLowerCase().includes(q)) : [];
}

// ── 上課 ──
// 記錄當下的收費方式與單價，之後調漲不會影響舊紀錄。
export const feeFor = (student, units) => units === 0.5 ? student.halfFee ?? Math.round(student.fee / 2) : student.fee;

// 改時長後的費用：單價沒變就用學生設定，否則按當時單價折算
export const refee = (s, l, units) => units === l.units ? l.fee
  : s.billing === 'per' && l.fee === feeFor(s, l.units) ? feeFor(s, units)
  : units === 0.5 ? Math.round(l.fee / 2) : l.fee * 2;

export const newLesson = (student, date, time, status, slotId = null, units = student.units ?? 1) => ({
  id: uid(), studentId: student.id, date, time, slotId, status, units,
  charge: null, billing: student.billing, fee: student.billing === 'per' ? feeFor(student, units) : 0,
  progress: '', homework: '', nextNote: '',
});

// 出席、曠課計費；請假、調課（原時段）不計費，停課是舊紀錄，也不計費。charge 為 true/false 時代表老師手動指定。
// 已排但還沒上的課、已調走的課一律不計費。
export const isCharged = l => l.status !== 'planned' && l.status !== 'moved' && (l.charge ?? (l.status === 'present' || l.status === 'absent'));

export const sumUnits = ls => ls.reduce((n, l) => n + (l.units ?? 1), 0);

const tkey = x => x.date + (x.time || '~');
const byTime = (a, b) => tkey(a) < tkey(b) ? -1 : tkey(a) > tkey(b) ? 1 : 0; // 時間未定排在當天最後

export function unrecorded(state, date) {
  const wd = weekdayOf(date), out = [];
  for (const l of state.lessons) {
    if (l.date !== date || l.status !== 'planned') continue;
    const s = state.students.find(x => x.id === l.studentId);
    if (s && !s.archived) out.push({ student: s, date, time: l.time, slotId: l.slotId, lesson: l });
  }
  for (const s of state.students) {
    if (s.archived || s.startDate > date) continue;
    for (const slot of s.slots) {
      if (slot.weekday !== wd || slot.from > date) continue;
      if (state.lessons.some(l => l.slotId === slot.id && l.date === date)) continue;
      out.push({ student: s, date, time: slot.time, slotId: slot.id, lesson: null });
    }
  }
  return out;
}

export function dayItems(state, date) {
  const recs = state.lessons.filter(l => l.date === date && l.status !== 'planned').map(l => ({
    student: state.students.find(s => s.id === l.studentId), date, time: l.time, slotId: l.slotId, lesson: l,
  })).filter(x => x.student);
  return [...recs, ...unrecorded(state, date)].sort(byTime);
}

export function missing(state, from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(...unrecorded(state, d));
  return out;
}

// 過了當天還沒記錄的課算曠課，並標 auto 讓老師核對。
// absentThru 是已處理到哪一天；第一次執行從今天起算，以前漏記的不會變成收費。
export function autoAbsent(state, today) {
  const st = state.settings, end = addDays(today, -1), from = dateOk(st.absentThru) ? addDays(st.absentThru, 1) : today;
  if (st.absentThru && st.absentThru >= end) return false;
  for (const x of missing(state, from, end)) {
    const l = x.lesson || newLesson(x.student, x.date, x.time, 'absent', x.slotId);
    Object.assign(l, { status: 'absent', auto: true });
    if (!x.lesson) state.lessons.push(l);
  }
  st.absentThru = end;
  return true;
}
// 自動算成曠課、老師還沒核對的
export const toReview = (state, sids, month) => state.lessons.filter(l => l.status === 'absent' && l.auto
  && (!sids || sids.includes(l.studentId)) && (!month || monthOf(l.date) === month)
  && state.students.some(s => s.id === l.studentId)).sort(byTime);

// 調課：原時段標成已調課，另排一堂新的。新日期已過去就直接記出席。
export function moveLesson(state, l, date, time, units, today) {
  const status = date < today ? 'present' : 'planned', s = state.students.find(x => x.id === l.studentId);
  if (l.movedFrom && l.status === 'planned') { // 已調過、還沒上：直接改時間
    Object.assign(l, { date, time, status, fee: refee(s, l, units), units });
    return l;
  }
  const n = { ...newLesson(s, date, time, status, null, units), billing: l.billing, fee: l.billing === 'per' ? refee(s, l, units) : 0, movedFrom: l.id };
  Object.assign(l, { status: 'moved', movedTo: n.id, charge: null });
  state.lessons.push(n);
  return n;
}
// 清除紀錄：固定課回到未記錄，過去的固定課算曠課；其他刪除
export function clearLesson(state, l, today) {
  if (l.slotId && l.date < today) Object.assign(l, { status: 'absent', auto: true, charge: null });
  else state.lessons = state.lessons.filter(x => x !== l);
}
// 取消調課：刪掉新時段，原時段恢復。傳入原時段或新時段皆可。
export function undoMove(state, l, today) {
  const to = l.status === 'moved' ? state.lessons.find(x => x.id === l.movedTo) : l;
  const from = l.status === 'moved' ? l : state.lessons.find(x => x.id === l.movedFrom);
  state.lessons = state.lessons.filter(x => x !== to);
  if (!from) return;
  delete from.movedTo;
  if (from.date >= today && from.slotId) state.lessons = state.lessons.filter(x => x !== from);
  else Object.assign(from, from.date < today ? { status: 'absent', auto: true } : { status: 'planned' });
}

export const lessonsOf = (state, sid) => state.lessons.filter(l => l.studentId === sid).sort(byTime);

export const lastNote = (state, sid, date, time) =>
  lessonsOf(state, sid).filter(l => l.date + l.time < date + time && l.nextNote).pop() || null;

// ── 學費 ──
export const billKey = (sid, month, type) => `${sid}|${month}|${type}`;

export function remaining(state, sid) {
  const bought = state.purchases.filter(p => p.studentId === sid).reduce((n, p) => n + p.lessons, 0);
  const used = sumUnits(state.lessons.filter(l => l.studentId === sid && l.billing === 'package' && isCharged(l)));
  return bought - used;
}

export function perBill(state, student, month) {
  const all = lessonsOf(state, student.id).filter(l => l.billing === 'per' && l.status !== 'planned' && monthOf(l.date) === month);
  const charged = all.filter(isCharged);
  const bill = state.bills[billKey(student.id, month, 'per')] || {};
  const adjust = bill.adjust || 0, paid = bill.paid || 0;
  const amount = charged.reduce((n, l) => n + l.fee, 0) + adjust;
  return { type: 'per', student, month, all, charged, bill, adjust, paid, amount, due: amount - paid,
    changed: !!bill.notifiedAt && bill.notifiedAmount !== amount };
}

// 每期 N 堂：先繳（剩幾堂時提醒續繳）或上完再繳（上滿一期就收）。兩種都用「已繳堂數－已上堂數」計算。
export function packageNotice(state, student, month) {
  const mine = lessonsOf(state, student.id).filter(l => l.billing === 'package' && l.status !== 'planned');
  const all = mine.filter(l => monthOf(l.date) === month);
  const left = remaining(state, student.id), size = student.packageSize || 10, fee = student.packageFee || 0;
  const after = student.billing === 'package' && student.payWhen === 'after', on = student.billing === 'package' && !student.archived;
  const owed = Math.max(0, -left), periods = after ? Math.floor(owed / size + 1e-9) : 0;
  // 還沒繳費的課：扣掉已繳的堂數後剩下的；billed 是這次要收的那幾期
  let paid = left + sumUnits(mine.filter(isCharged)), n = 0;
  const unpaid = mine.filter(isCharged).filter(l => (paid -= l.units ?? 1) < -1e-9);
  const billed = unpaid.filter(l => (n += l.units ?? 1) <= periods * size + 1e-9);
  return { type: 'package', student, month, all, charged: all.filter(isCharged), left, after, size, owed, periods, unpaid, billed,
    progress: owed - periods * size,
    needRenew: on && (after ? periods > 0 : left <= (student.remindAt ?? 1)),
    renewLessons: after ? periods * size : size, renewAmount: after ? periods * fee : fee,
    bill: state.bills[billKey(student.id, month, 'package')] || {} };
}

export function settle(state, month) {
  const per = [], pkg = [];
  for (const s of state.students) {
    const b = perBill(state, s, month);
    if (b.all.length || b.amount || b.paid) per.push(b);
    const p = packageNotice(state, s, month);
    if (p.all.length || (s.billing === 'package' && !s.archived)) pkg.push(p);
  }
  return { per, pkg,
    total: per.reduce((n, b) => n + b.amount, 0),
    paid: per.reduce((n, b) => n + b.paid, 0),
    due: per.reduce((n, b) => n + Math.max(0, b.due), 0) };
}

// 指定月份之前，還有未收學費的月份
export function unpaidBefore(state, month) {
  const months = new Set([
    ...state.lessons.filter(l => l.billing === 'per').map(l => monthOf(l.date)),
    ...Object.keys(state.bills).map(k => k.split('|')[1]),
  ]);
  return [...months].filter(m => m < month).sort()
    .map(m => ({ month: m, due: settle(state, m).due })).filter(x => x.due > 0);
}

// 把同一家的人併成一組
export function feeGroups(state, month) {
  const t = settle(state, month), map = new Map();
  for (const b of [...t.per, ...t.pkg]) {
    const k = b.student.familyId || b.student.id;
    if (!map.has(k)) map.set(k, { key: k, month, members: [] });
    const g = map.get(k);
    let m = g.members.find(x => x.student === b.student);
    if (!m) g.members.push(m = { student: b.student, per: null, pkg: null });
    m[b.type === 'per' ? 'per' : 'pkg'] = b;
  }
  for (const g of map.values()) {
    const bs = g.members.flatMap(m => [m.per, m.pkg].filter(Boolean));
    g.bills = bs;
    // 收款項目：按堂的應繳（溢收為負數，會抵扣），加上需要續繳的預繳
    g.items = g.members.flatMap(m => [
      m.per?.due && { student: m.student, type: 'per', amount: m.per.due },
      m.pkg?.needRenew && { student: m.student, type: 'renew', amount: m.pkg.renewAmount, lessons: m.pkg.renewLessons, after: m.pkg.after },
    ].filter(Boolean));
    g.due = g.items.reduce((n, x) => n + x.amount, 0);
    g.changed = bs.some(b => b.changed);
    g.notifiedAt = bs.every(b => b.bill.notifiedAt) ? bs.map(b => b.bill.notifiedAt).sort().pop() : '';
    g.parentName = g.members.find(m => m.student.parentName)?.student.parentName || '';
  }
  return [...map.values()];
}

export function lessonLabel(l) {
  const tags = [l.units === 0.5 && '半', l.status !== 'present' && STATUS[l.status]].filter(Boolean);
  return shortDate(l.date) + (tags.length ? `（${tags.join('，')}）` : '');
}

// 家長通知的內容，圖片版與文字版共用
export function notice(state, g) {
  const st = state.settings, month = g.month;
  const rows = g.members.map(({ student: s, per, pkg }) => {
    const all = [...(per?.all || []), ...(pkg?.all || [])].sort(byTime);
    const notes = [], calc = [], off = {};
    for (const l of all) if (!isCharged(l) && l.status !== 'moved') (off[l.status] ||= []).push(shortDate(l.date) + (l.units === 0.5 ? '（半）' : ''));
    for (const [k, ds] of Object.entries(off)) notes.push(`${STATUS[k]}不計費：${ds.join('、')}`);
    for (const l of all) if (l.status === 'moved') {
      const to = state.lessons.find(x => x.id === l.movedTo);
      notes.push(`${shortDate(l.date)} 調課${to ? `至 ${shortDate(to.date)}` : ''}`);
    }
    if (per) {
      const groups = new Map();
      for (const l of per.charged) {
        const k = `${l.units}|${l.fee}`;
        groups.set(k, { units: l.units, fee: l.fee, n: (groups.get(k)?.n || 0) + 1 });
      }
      for (const x of groups.values()) calc.push(`${x.units === 0.5 ? `半堂 ${x.n} 次` : `${x.n} 堂`} × ${money(x.fee)} = ${money(x.fee * x.n)}`);
      if (per.adjust) notes.push(`${per.bill.adjustNote || '調整'}：${money(per.adjust)}`);
      if (per.paid) notes.push(`已繳：${money(per.paid)}`);
    }
    if (pkg?.after) {
      if (pkg.needRenew) {
        calc.push(`${pkg.renewLessons} 堂（${pkg.periods > 1 ? `${pkg.periods} 期` : '1 期'}）：${money(pkg.renewAmount)}`);
        notes.push(`已上滿 ${pkg.renewLessons} 堂，請繳交${pkg.periods > 1 ? '' : '本期'}學費 ${money(pkg.renewAmount)}`);
      }
      if (pkg.progress > 0 || !pkg.needRenew) notes.push(`${pkg.needRenew ? '下一期' : '本期'}已上 ${+pkg.progress.toFixed(1)}／${pkg.size} 堂`);
    } else if (pkg) {
      if (pkg.charged.length) notes.push(`本月扣 ${unitText(sumUnits(pkg.charged))}`);
      notes.push(pkg.left < 0 ? `預繳已用完，超上 ${unitText(-pkg.left)}` : `目前剩餘 ${unitText(pkg.left)}`);
      if (pkg.needRenew) notes.push(`續繳下一期 ${pkg.size} 堂：${money(pkg.renewAmount)}`);
    }
    const amount = (per?.due || 0) + (pkg?.needRenew ? pkg.renewAmount : 0);
    const feeText = amount < 0 ? `溢收 ${money(-amount)}` : amount ? money(amount)
      : per?.paid ? '已繳清' : pkg?.after ? `已上 ${+pkg.progress.toFixed(1)}／${pkg.size}` : pkg ? `剩 ${unitText(pkg.left)}` : money(0);
    // 上完再繳：上滿一期列出這次收費的那幾堂，還沒滿就列出所有未結算的課（都可能跨月）；其他列出本月計費的課
    const shown = [...(per?.charged || []), ...(pkg?.after ? (pkg.needRenew ? pkg.billed : pkg.unpaid) : pkg?.charged || [])].sort(byTime);
    return { name: fullName(s), dates: shown.map(lessonLabel), calc, notes, amount, feeText,
      empty: pkg?.after && !per?.charged.length ? '目前沒有未結算的課' : '本月沒有上課' };
  });
  const total = rows.reduce((n, r) => n + r.amount, 0);
  return {
    studio: st.studioName, title: g.members.every(m => !m.per && m.pkg?.after) ? '鋼琴課學費' : `${monthLabel(month)}鋼琴課學費`, greet: `${g.parentName || '家長'}您好`, rows, total,
    totalText: total < 0 ? `溢收 ${money(-total)}` : money(total),
    pay: total > 0 ? st.payInfo : '', closing: [st.closing, st.teacherName].filter(Boolean).join('\n'),
  };
}

export function noticeText(n) {
  const out = [`${n.greet}：`, '', n.title];
  for (const r of n.rows) out.push('', `【${r.name}】`, `上課：${r.dates.join('、') || r.empty || '無'}`, ...r.calc, ...r.notes, `小計：${r.feeText}`);
  out.push('', `應繳合計：${n.totalText}`);
  if (n.pay) out.push('', n.pay);
  out.push('', n.closing);
  return out.join('\n').trim();
}
