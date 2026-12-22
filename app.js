import * as C from './core.js';
import { PRESETS, colors } from './theme.js';
import { photos, photoOk, loadPhotos, setPhoto, shrink } from './photos.js';
import { drawNotice } from './notice-image.js';
import { workbook, sheets } from './xlsx.js';
import * as R from './roster.js';
import * as K from './checkin.js';
import * as Kiosk from './kiosk.js';

const KEY = 'piano-teacher';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = $('#main'), sheet = $('#sheet'), toastEl = $('#toast');
const today = () => C.ymd(new Date());

// ── 資料 ──
function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return C.emptyState();
  try { const s = JSON.parse(raw); if (C.isState(s)) return C.upgrade(s); } catch {}
  localStorage.setItem(KEY + '-damaged-' + Date.now(), raw); // 讀不懂就先留一份，不要蓋掉
  alert('資料讀取失敗，原始資料已另外保留。請到「設定」用備份檔還原。');
  return C.emptyState();
}
let state = load();
const freshView = () => ({ tab: 'today', date: today(), cal: null, q: '', month: null, student: null, feeStudent: null, showArchived: false });
let view = freshView();
let lastToday = today();

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
  catch { alert('儲存失敗，這次的修改沒有存下來。請先到「設定」存檔。'); return false; }
}
// 從下一個還沒處理的日子起，把沒記錄的課算曠課
function checkAbsent() { if (C.autoAbsent(state, today())) persist(); }
// 今天的上課時間已過，固定課就從明天開始排，才不會一新增就算曠課
const slotFrom = time => time > new Date().toTimeString().slice(0, 5) ? today() : C.addDays(today(), 1);
function save() { persist(); render(); }
const student = id => state.students.find(s => s.id === id);
const lesson = id => state.lessons.find(l => l.id === id);
const active = () => state.students.filter(s => !s.archived).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));

let toastTimer;
function toast(t) {
  (sheet.open ? sheet : document.body).append(toastEl); // 視窗開著時要放進去才看得到
  toastEl.textContent = t; toastEl.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('on'), 2600);
}
function applyTheme(theme = state.settings.theme) {
  const c = colors(theme);
  for (const [k, v] of Object.entries(c)) if (k !== 'dark') document.documentElement.style.setProperty('--' + k, v);
  document.documentElement.style.colorScheme = c.dark ? 'dark' : 'light';
  $('meta[name=theme-color]').content = c.bg;
}

// ── 畫面 ──
const TABS = { today: '今日', cal: '課表', students: '學生', fees: '學費', settings: '設定' };
function render() {
  $('#nav').innerHTML = Object.entries(TABS).map(([k, t]) =>
    `<button data-act="tab" data-v="${k}" ${view.tab === k ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  document.body.dataset.tab = view.tab;
  main.innerHTML = {
    today: vToday, cal: vCal, settings: vSettings,
    students: () => student(view.student) ? vStudent() : vStudents(),
    fees: () => student(view.feeStudent) ? vFeeStudent() : vFees(),
  }[view.tab]();
  const bg = $('.banner.pic'); if (bg) bg.style.setProperty('--pic', `url("${photos.bg}")`);
}

const TONE = { present: 'good', absent: 'due' };
const statusTag = l => `<span class="tag ${TONE[l.status] || 'mute'}">${C.STATUS[l.status]}</span>`;
const dayName = d => `${C.shortDate(d)}（${C.WEEK[C.weekdayOf(d)]}）`;
const unitTag = l => `<span class="sub">${C.unitText(l.units)}</span>`;

function unpaidNotice(month) {
  return C.unpaidBefore(state, month).map(u =>
    `<div class="notice row between"><span>${C.monthLabel(u.month)}尚有 ${C.money(u.due)} 未收</span><button class="link" data-act="month" data-v="${u.month}">查看</button></div>`).join('');
}

function banner() {
  const st = state.settings, d = today(), n = C.dayItems(state, d).filter(x => x.lesson?.status !== 'moved').length, h = new Date().getHours();
  const hi = h < 5 ? '晚安' : h < 11 ? '早安' : h < 18 ? '午安' : '晚安';
  return `<header class="banner ${photos.bg ? 'pic' : 'keys'}">${photos.hero ? `<img class="hero" src="${photos.hero}" alt="主題照片">` : ''}
    <div><h1>${esc(st.studioName || '我的鋼琴教室')}</h1><p>${hi}${st.teacherName ? `，${esc(st.teacherName)}` : ''}${state.students.length ? `，今天${n ? `有 ${n} 堂課` : '沒有排課'}` : ''}</p>
    ${!st.studioName && !photos.bg && !photos.hero ? '<button class="link" data-act="tab" data-v="settings">設定工作室名稱與照片</button>' : ''}</div></header>`;
}

function vToday() {
  const d = view.date, isToday = d === today();
  if (!state.students.length) return `${banner()}<div class="empty"><p>先新增第一位學生，設定上課時間後，<br>每天的課就會自動出現在這裡。</p><button class="primary" data-act="edit-student">新增學生</button></div>`;
  const late = isToday ? C.missing(state, C.addDays(d, -45), C.addDays(d, -1)) : [], auto = isToday ? C.toReview(state).length : 0;
  return `${isToday ? banner() : ''}${view.cal ? '<button class="link" data-act="back-cal">‹ 回課表</button>' : ''}<h1>${isToday ? '今天 ' : ''}${dayName(d)}</h1>
  <div class="btns gap">
    <button data-act="day" data-v="${C.addDays(d, -1)}">前一天</button>
    <button data-act="day" data-v="${today()}" ${isToday ? 'disabled' : ''}>今天</button>
    <button data-act="day" data-v="${C.addDays(d, 1)}">後一天</button></div>
  ${isToday ? noTimeNotice() : ''}
  ${isToday && state.settings.checkin?.key ? '<button class="wide gap" data-act="scan">讀取 iPad 簽到</button>' : ''}
  ${auto ? `<div class="notice row between"><span>有 ${auto} 堂沒按出席，已算曠課</span><button class="link" data-act="review">核對</button></div>` : ''}
  ${late.length ? `<div class="notice row between"><span>有 ${late.length} 堂課還沒記錄</span><button class="link" data-act="day" data-v="${late[0].date}">去補 ${C.shortDate(late[0].date)}</button></div>` : ''}
  ${C.dayItems(state, d).map(lessonCard).join('') || '<div class="empty">這天沒有排課</div>'}
  <button class="wide" data-act="add-lesson">加課／補課</button>
  ${isToday ? `<div class="top">${unpaidNotice(C.monthOf(d))}</div>` : ''}`;
}

const noTime = () => active().filter(s => s.slots.some(x => !x.time));
const noTimeNotice = (here) => { const n = noTime(); return n.length ? `<div class="notice row between"><span>有 ${n.length} 位學生還沒設定上課時間${here ? `：${esc(n.map(s => s.name).join('、'))}` : ''}</span>${here ? '' : '<button class="link" data-act="tab" data-v="students">查看</button>'}</div>` : ''; };
const when = l => l ? `${dayName(l.date)} ${C.timeText(l.time)}` : '';
const moveNote = l => l.status === 'moved' ? `改到 ${when(lesson(l.movedTo)) || '其他時間'}` : l.movedFrom && lesson(l.movedFrom) ? `由 ${when(lesson(l.movedFrom))} 調來` : '';

function lessonCard(x) {
  const note = C.lastNote(state, x.student.id, x.date, x.time);
  const l = x.lesson, st = l?.status;
  const key = `data-sid="${x.student.id}" data-date="${x.date}" data-time="${esc(x.time)}" data-slot="${esc(x.slotId || '')}" data-id="${l?.id || ''}"`;
  const move = `<button data-act="move" ${key}>調課</button>`;
  const btns = st === 'moved' ? `<button data-act="undo-move" data-id="${l.id}">取消調課</button>`
    : !l || st === 'planned' || st === 'absent' ? (x.date <= today() ? `<button class="primary" data-act="mark" data-v="present" ${key}>出席</button>` : '')
      + move + `<button data-act="mark" data-v="leave" ${key}>請假</button>` + (st === 'absent' ? editBtn(l) : '')
      + (st !== 'planned' ? '' : l.movedFrom ? `<button data-act="undo-move" data-id="${l.id}">取消調課</button>` : `<button data-act="del-lesson" data-id="${l.id}">取消排課</button>`)
    : editBtn(l) + (st === 'leave' ? move : '');
  return `<div class="card">
    <div class="row between"><h3 class="grow"><span class="num">${esc(C.timeText(x.time))}</span>　${esc(x.student.name)}　${unitTag(l || { units: x.student.units ?? 1 })}</h3>${l ? statusTag(l) : `<span class="tag mute">${x.date > today() ? '已排課' : '未記錄'}</span>`}</div>
    ${l && moveNote(l) ? `<p class="sub">${moveNote(l)}</p>` : ''}${signNote(l)}
    ${note ? `<p class="note"><span class="warn tag">上次提醒</span>　<span class="pre">${esc(note.nextNote)}</span></p>` : ''}
    ${l ? lessonNotes(l) : ''}
    <div class="btns top">${btns}</div></div>`;
}
const signNote = l => l?.signedAt ? `<p class="sub">iPad 簽到 <span class="num">${esc(l.signedAt)}</span>${l.signedBy === 'parent' ? '（家長代簽）' : ''}</p>` : '';
const editBtn = l => `<button data-act="edit-lesson" data-id="${l.id}">${l.progress || l.homework || l.nextNote ? '修改紀錄' : '寫上課紀錄'}</button>`;

// ── 課表 ──
const monday = d => C.addDays(d, -(C.weekdayOf(d) + 6) % 7);
const evKind = x => x.lesson ? x.lesson.status : 'todo';
const evLabel = x => `${dayName(x.date)} ${esc(C.timeText(x.time))} ${esc(x.student.name)} ${C.unitText(x.lesson?.units ?? x.student.units ?? 1)} ${x.lesson ? C.STATUS[x.lesson.status] : '已排課'}`;
function vCal() {
  const week = state.settings.calView !== 'month', d = view.cal ??= today(), m = C.monthOf(d), mon = monday(d), sun = C.addDays(mon, 6);
  const prev = week ? C.addDays(d, -7) : C.addMonths(m, -1) + '-01', next = week ? C.addDays(d, 7) : C.addMonths(m, 1) + '-01';
  const u = week ? '週' : '月', now = week ? monday(today()) === mon : C.monthOf(today()) === m;
  return `<div class="row between"><h1>${week ? `${mon.slice(0, 4) === today().slice(0, 4) ? '' : `<span class="sub">${mon.slice(0, 4)} 年</span> `}${C.shortDate(mon)}–${C.shortDate(sun)}` : C.monthLabel(m)}</h1><div class="seg gap fixed" role="group" aria-label="顯示方式">
    <button data-act="cal-view" data-v="week" aria-pressed="${week}">週</button><button data-act="cal-view" data-v="month" aria-pressed="${!week}">月</button></div></div>
  <div class="btns gap"><button data-act="cal" data-v="${prev}">上${week ? '一' : '個'}${u}</button><button data-act="cal" data-v="${today()}" ${now ? 'disabled' : ''}>本${u}</button><button data-act="cal" data-v="${next}">下${week ? '一' : '個'}${u}</button></div>
  ${week ? weekGrid(mon) : monthGrid(m, e => C.dayItems(state, e).map(x =>
    `<button class="ev ${evKind(x)}" data-act="goto-day" data-v="${e}" aria-label="${evLabel(x)}"><b>${esc(C.timeText(x.time, 1))}</b>${esc(x.student.name)}</button>`).join(''), true)}
  <p class="sub top">點日期或課堂，可看當天明細、調課或加課。</p>`;
}
// 1 堂畫 60 分鐘高、半堂 30 分鐘高；同時段並排
function weekGrid(mon) {
  const H = 88, mins = t => +t.slice(0, 2) * 60 + +t.slice(3);
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(mon, i)).map(d => {
    const items = C.dayItems(state, d);
    return { d, none: items.filter(x => !x.time), evs: items.filter(x => x.time).map(x => {
      const a = mins(x.time), u = x.lesson?.units ?? x.student.units ?? 1; return { x, a, b: a + 60 * u };
    }) };
  });
  const band = Math.max(0, ...days.map(x => x.none.length)) * 24 + (days.some(x => x.none.length) ? 24 : 0);
  for (const { evs } of days) {
    let grp = [], end = -1;
    const close = () => { const n = Math.max(0, ...grp.map(e => e.lane + 1)); grp.forEach(e => e.n = n); grp = []; };
    for (const e of evs) {
      if (e.a >= end) { close(); end = -1; }
      for (e.lane = 0; grp.some(o => o.lane === e.lane && o.b > e.a);) e.lane++;
      grp.push(e); end = Math.max(end, e.b);
    }
    close();
  }
  const all = days.flatMap(x => x.evs), noTime = days.some(x => x.none.length);
  const h0 = all.length ? Math.floor(Math.min(...all.map(e => e.a)) / 60) : 14, h1 = Math.max(h0 + 4, all.length ? Math.ceil(Math.max(...all.map(e => e.b)) / 60) : 20);
  return `<div class="week"><div class="axis" style="height:${(h1 - h0) * H}px;margin-top:${52 + band}px">${Array.from({ length: h1 - h0 }, (_, i) => `<span style="top:${i * H}px">${h0 + i}</span>`).join('')}</div>
  ${days.map(({ d, evs }) => `<div class="col ${d === today() ? 'now' : ''}"><button class="dayhead" data-act="goto-day" data-v="${d}" aria-label="${dayName(d)}">${C.WEEK[C.weekdayOf(d)]}<b>${+d.slice(8)}</b></button>
    ${noTime ? `<div class="untimed" style="height:${band}px">${days.find(x => x.d === d).none.map(x => `<button class="uev ${evKind(x)}" data-act="goto-day" data-v="${d}" aria-label="${evLabel(x)}">${esc(x.student.name)}</button>`).join('')}</div>` : ''}
    <div class="lanes" style="height:${(h1 - h0) * H}px;background-size:100% ${H}px">${evs.map(e => `<button class="wev ${evKind(e.x)}" data-act="goto-day" data-v="${d}" aria-label="${evLabel(e.x)}" style="top:${(e.a / 60 - h0) * H}px;height:${(e.b - e.a) / 60 * H - 2}px;left:${e.lane / e.n * 100}%;width:${100 / e.n}%">${esc(e.x.student.name)}${e.b - e.a > 30 && e.n === 1 ? `<br>${esc(e.x.time)}` : ''}</button>`).join('')}</div></div>`).join('')}</div>
  ${noTime ? '<p class="sub top">每天標題下方是還沒設定時間的課。</p>' : ''}${all.length || noTime ? '' : '<p class="empty">這週沒有排課</p>'}`;
}

const lessonNotes = l => [['學習狀況', l.progress], ['作業', l.homework], ['下次提醒', l.nextNote]].filter(x => x[1])
  .map(([t, v]) => `<span class="line"><span class="sub">${t}</span><br><span class="pre">${esc(v)}</span></span>`).join('');
const lessonRow = l => `<button class="card" data-act="edit-lesson" data-id="${l.id}"><span class="row between"><span class="grow"><strong class="num">${dayName(l.date)} ${esc(C.timeText(l.time))}</strong>　${unitTag(l)}</span>${statusTag(l)}</span>${moveNote(l) ? `<span class="sub">${moveNote(l)}</span>` : ''}${l.signedAt ? `<span class="sub line">iPad 簽到 ${esc(l.signedAt)}${l.signedBy === 'parent' ? '（家長代簽）' : ''}</span>` : ''}${lessonNotes(l)}</button>`;

const slotText = s => s.slots.map(x => `週${C.WEEK[x.weekday]} ${C.timeText(x.time)}`).join('、') || '未排固定時段';
const pkgState = s => { const p = C.packageNotice(state, s, C.monthOf(today())); return p.after ? `已上 ${+p.progress.toFixed(1)}／${p.size} 堂${p.periods ? `，${p.periods} 期待收` : ''}` : `剩 ${C.unitText(p.left)}`; };
const feeText = s => s.billing === 'per' ? `每堂 ${C.money(s.fee)}` : pkgState(s);
const kin = s => C.family(state, s.id).filter(f => f !== s);

const studentCards = a => a.map(s => `<button class="card" data-act="open-student" data-id="${s.id}">
    <span class="row between"><strong class="grow">${esc(C.fullName(s))}${s.archived ? ' <span class="sub">已結束</span>' : ''}</strong><span class="sub num">${feeText(s)}</span></span>
    <span class="sub">${esc(slotText(s))}${kin(s).length ? `　家人：${esc(kin(s).map(f => f.name).join('、'))}` : ''}</span></button>`).join('');
function studentList() {
  if (view.q?.trim()) return studentCards(C.searchStudents(state, view.q).sort((a, b) => !!a.archived - !!b.archived || a.name.localeCompare(b.name, 'zh-Hant'))) || '<div class="empty">找不到符合的學生</div>';
  const off = state.students.filter(s => s.archived);
  return `${studentCards(active()) || '<div class="empty">還沒有學生</div>'}
  ${off.length ? `<button class="link" data-act="toggle-archived">${view.showArchived ? '隱藏' : '顯示'}已結束的學生（${off.length}）</button>${view.showArchived ? studentCards(off) : ''}` : ''}`;
}
function vStudents() {
  return `<div class="row between"><h1>學生</h1><button class="primary" data-act="edit-student">新增學生</button></div>
  ${state.students.length ? `<label class="gap"><span class="sr">搜尋學生</span><input type="search" name="sq" value="${esc(view.q || '')}" placeholder="搜尋姓名、家長、電話、教材、備註…" autocomplete="off"></label>` : ''}
  ${noTimeNotice(true)}
  <div id="slist">${studentList()}</div>`;
}

function vStudent() {
  const s = student(view.student), ls = C.lessonsOf(state, s.id).reverse();
  const count = k => ls.filter(l => l.status === k).length;
  const price = s.billing === 'per' ? `按月結算，1 堂 ${C.money(s.fee)}，半堂 ${C.money(C.feeFor(s, .5))}` : `${C.billText(s)}，每期 ${s.packageSize} 堂 ${C.money(s.packageFee)}，${pkgState(s)}`;
  const info = [['上課時段', `${slotText(s)}，每次 ${C.unitText(s.units ?? 1)}`], ['收費', price], ['家長', s.parentName], ['家人', kin(s).map(f => f.name).join('、')],
    ['生日', s.birthday], ['學校／年級', s.school], ['程度／教材', s.level], ['開始上課', s.startDate], ['備註', s.notes]].filter(x => x[1]);
  const ps = state.purchases.filter(p => p.studentId === s.id).sort((a, b) => b.date.localeCompare(a.date));
  let year = '';
  return `<button class="link" data-act="tab" data-v="students">‹ 所有學生</button>
  <div class="row between"><h1>${esc(C.fullName(s))}${s.archived ? ' <span class="sub">已結束</span>' : ''}</h1><button data-act="edit-student" data-id="${s.id}">編輯</button></div>
  <div class="card">${info.map(([t, v]) => `<p><span class="sub">${t}</span><br><span class="pre">${esc(v)}</span></p>`).join('')}
  ${s.phone ? `<p><span class="sub">電話</span><br><a href="tel:${esc(String(s.phone).replace(/[^\d+]/g, ''))}">${esc(s.phone)}</a></p>` : ''}</div>
  ${s.billing === 'package' || ps.length ? `<div class="row between"><h2>每期繳費紀錄</h2>${s.archived ? '' : `<button class="link" data-act="buy" data-id="${s.id}">記錄繳費</button>`}</div>
    ${ps.map(p => `<div class="card row between"><span>${C.shortDate(p.date)}　${C.unitText(p.lessons)}${p.opening ? '（期初剩餘）' : `　${C.money(p.amount)}`}</span><button class="link" data-act="del-buy" data-id="${p.id}">刪除</button></div>`).join('')}` : ''}
  <h2>上課紀錄</h2><p class="sub gap">出席 ${count('present')}　請假 ${count('leave')}　曠課 ${count('absent')}${count('moved') ? `　調課 ${count('moved')}` : ''}${count('cancel') ? `　停課 ${count('cancel')}` : ''}</p>
  ${ls.map(l => { const y = l.date.slice(0, 4), head = y !== year ? `<p class="sub">${y} 年</p>` : ''; year = y; return head + lessonRow(l); }).join('') || '<p class="sub">還沒有紀錄</p>'}`;
}

// ── 學費 ──
function defaultMonth() {
  const cur = C.monthOf(today()), prev = C.addMonths(cur, -1), p = C.settle(state, prev);
  return p.due > 0 || p.pkg.some(x => x.all.length && !x.bill.notifiedAt) ? prev : cur;
}
const monthNav = m => `<div class="btns gap"><button data-act="month" data-v="${C.addMonths(m, -1)}">上個月</button><button data-act="month" data-v="${C.addMonths(m, 1)}" ${m >= C.monthOf(today()) ? 'disabled' : ''}>下個月</button></div>`;

function vFees() {
  const m = view.month ??= defaultMonth(), t = C.settle(state, m), open = m >= C.monthOf(today());
  const end = C.monthEnd(m) < today() ? C.monthEnd(m) : today();
  const miss = C.missing(state, m + '-01', end), groups = C.feeGroups(state, m);
  return `<h1>${C.monthLabel(m)}學費</h1>${monthNav(m)}
  ${open ? '<div class="notice">本月還沒結束，以下是目前累計</div>' : ''}
  ${miss.length ? `<div class="notice row between"><span>有 ${miss.length} 堂課還沒記錄，金額可能不完整</span><button class="link" data-act="goto-day" data-v="${miss[0].date}">去補</button></div>` : ''}
  ${unpaidNotice(m)}
  <div class="card"><span class="sub">按月結算學費尚未收</span><div class="big num">${C.money(t.due)}</div><p class="sub num">學費 ${C.money(t.total)}，已收 ${C.money(t.paid)}</p></div>
  ${groups.map(groupCard).join('') || '<div class="empty">這個月沒有上課紀錄</div>'}`;
}

function groupCard(g) {
  const many = g.members.length > 1;
  const rv = C.toReview(state, g.members.map(m => m.student.id), g.month).length;
  return `<div class="card">
    ${many ? `<div class="row between"><h3 class="grow">${esc(g.parentName || g.members[0].student.name)} 一家</h3><strong class="num">合計 ${C.money(g.due)}</strong></div>` : ''}
    ${g.members.map(m => memberRow(m)).join('')}
    ${rv ? `<p class="warn tag">含 ${rv} 堂曠課待核對</p>` : ''}
    ${groupAction(g)}</div>`;
}
// 卡片底部只放「現在該做的事」：還沒通知→通知家長；已通知→收款；收齊→已收款
// 每張卡片都有「通知家長」和「收款」兩個按鈕；上面一行寫狀態，該做的那一個用深色
function groupAction(g) {
  const due = g.items.some(x => x.amount > 0), ids = g.members.map(m => m.student.id);
  const going = g.members.some(m => m.pkg?.after && m.pkg.progress > 0); // 每期上完再繳、還沒上滿：每月仍要通知家長目前上了幾堂
  const paid = [...g.members.filter(m => m.per?.paid > 0).map(m => m.per.bill.paidAt || ''),
    ...state.purchases.filter(p => ids.includes(p.studentId) && !p.opening && C.monthOf(p.date) === g.month).map(p => p.date)].sort().pop();
  const status = g.changed ? '<p class="warn tag top">通知後金額有變動，請再通知一次</p>'
    : due ? (g.notifiedAt ? `<p class="sub top">${C.shortDate(g.notifiedAt)} 已通知，等待收款</p>` : '')
    : paid !== undefined ? `<p class="top"><span class="tag good">已收款${paid ? `　${C.shortDate(paid)}` : ''}</span></p>`
    : going ? (g.notifiedAt ? `<p class="sub top">${C.shortDate(g.notifiedAt)} 已通知上課進度</p>` : '')
    : '<p class="sub top">目前不用收費</p>';
  const tell = due ? !g.notifiedAt || g.changed : going && !g.notifiedAt, take = due; // 深色＝這件事還沒做
  return `${status}<div class="btns top"><button class="${tell ? 'primary' : ''}" data-act="notify" data-key="${g.key}">通知家長</button>
    <button class="${take ? 'primary' : ''}" data-act="collect" data-key="${g.key}">${g.members.length > 1 ? '全家收款' : '收款'}</button></div>`;
}
function memberRow({ student: s, per: b, pkg: p }) {
  const tags = [];
  if (b) tags.push(b.due > 0 ? `<span class="tag due">${b.paid ? `差 ${C.money(b.due)}` : '未繳'}</span>` : b.due < 0 ? `<span class="tag warn">溢收 ${C.money(-b.due)}</span>` : b.paid ? '<span class="tag good">已繳清</span>' : '<span class="tag mute">免繳</span>');
  if (p?.needRenew) tags.push(`<span class="tag due">${p.after ? '該收學費了' : '該續繳了'}</span>`);
  const charged = [...(b?.charged || []), ...(p?.after ? p.unpaid : p?.charged || [])];
  return `<button class="member" data-act="fee-student" data-id="${s.id}" aria-label="${esc(s.name)} 的上課明細"><span class="grow">
    <span class="row between"><strong class="grow">${esc(s.name)}</strong><strong class="num">${b ? C.money(b.amount) : p.after ? (p.needRenew ? C.money(p.renewAmount) : `已上 ${+p.progress.toFixed(1)}／${p.size}`) : `剩 ${C.unitText(p.left)}`}</strong></span>
    <span class="row between"><span class="sub grow">${p?.after && charged.length ? '未結算：' : ''}${charged.map(C.lessonLabel).join('、') || (p?.after ? '沒有未結算的課' : '沒有計費的課')}${b?.adjust ? `，${esc(b.bill.adjustNote || '調整')} ${C.money(b.adjust)}` : ''}</span><span>${tags.join('　')}</span></span>
    <span class="more">看上課明細</span></span><span class="chev" aria-hidden="true">›</span></button>`;
}

function vFeeStudent() {
  const s = student(view.feeStudent), m = view.month, b = C.perBill(state, s, m), p = C.packageNotice(state, s, m);
  const ls = C.lessonsOf(state, s.id).filter(l => C.monthOf(l.date) === m), cal = state.settings.feeView === 'calendar';
  const hasPkg = p.all.length || s.billing === 'package', hasPer = b.all.length || b.amount || b.paid || !hasPkg;
  const line = (t, v, cls = '') => `<p class="row between"><span class="sub">${t}</span><span class="num ${cls}">${v}</span></p>`;
  return `<button class="link" data-act="tab" data-v="fees" data-month="${m}">‹ 所有學費</button>
  <h1>${esc(C.fullName(s))} <span class="sub">${C.monthLabel(m)}</span></h1>${monthNav(m)}
  <div class="card">
    ${hasPer ? line('計費堂數', C.unitText(C.sumUnits(b.charged))) + (b.adjust ? line(esc(b.bill.adjustNote || '調整'), C.money(b.adjust)) : '') + line('學費', C.money(b.amount)) + line('已收', C.money(b.paid)) + line(b.due < 0 ? '溢收' : '應收', `<strong>${C.money(Math.abs(b.due))}</strong>`, b.due > 0 ? 'due' : '') : ''}
    ${!hasPkg ? '' : p.after ? line(C.billText(s), `每期 ${p.size} 堂 ${C.money(s.packageFee)}`) + line('未結算', C.unitText(p.owed)) + line('應收', `<strong>${C.money(p.needRenew ? p.renewAmount : 0)}</strong>`, p.needRenew ? 'due' : '')
      : line('本月扣堂', C.unitText(C.sumUnits(p.charged))) + line('目前剩餘', `<strong>${C.unitText(p.left)}</strong>`, p.needRenew ? 'due' : '')}
    <div class="btns top">${hasPer ? `<button data-act="adjust" data-id="${s.id}">調整金額</button>${b.paid ? `<button data-act="unpaid" data-id="${s.id}">取消收款</button>` : ''}` : ''}${hasPkg && (!s.archived || p.owed) ? `<button data-act="buy" data-id="${s.id}">${p.after ? '記錄收款' : '記錄續繳'}</button>` : ''}</div></div>
  <div class="row between"><h2>上課紀錄</h2><div class="seg small" role="group" aria-label="顯示方式">
    <button data-act="fee-view" data-v="list" aria-pressed="${!cal}">條列</button><button data-act="fee-view" data-v="calendar" aria-pressed="${cal}">月曆</button></div></div>
  ${cal ? calendar(m, ls) : ls.map(lessonRow).join('') || '<div class="empty">這個月沒有上課紀錄</div>'}`;
}

const calendar = (m, ls) => monthGrid(m, d => ls.filter(l => l.date === d).map(l =>
  `<button class="ev ${l.status}" data-act="edit-lesson" data-id="${l.id}" aria-label="${dayName(d)} ${esc(C.timeText(l.time))} ${C.unitText(l.units)} ${C.STATUS[l.status]}"><b>${esc(C.timeText(l.time, 1))}</b>${C.unitText(l.units)}${l.status === 'present' ? '' : `<br>${l.status === 'planned' ? '已排' : C.STATUS[l.status].slice(-2)}`}</button>`).join(''));
function monthGrid(m, fill, link) {
  const first = m + '-01', lead = (C.weekdayOf(first) + 6) % 7, days = +C.monthEnd(m).slice(8); // 週一為首
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => {
    const n = i - lead + 1;
    if (n < 1 || n > days) return '<div class="day off"></div>';
    const d = C.addDays(first, n - 1);
    return `<div class="day ${d === today() ? 'now' : ''}">${link ? `<button class="dn" data-act="goto-day" data-v="${d}" aria-label="${dayName(d)}">${n}</button>` : `<span class="dn">${n}</span>`}${fill(d)}</div>`;
  });
  return `<div class="cal">${[1, 2, 3, 4, 5, 6, 0].map(w => `<div class="wd">${C.WEEK[w]}</div>`).join('')}${cells.join('')}</div>`;
}

// ── 設定 ──
function vSettings() {
  const st = state.settings, cur = colors(st.theme), last = st.lastExport;
  const swatch = ([k, p]) => `<button class="swatch" data-act="theme" data-v="${k}" aria-pressed="${st.theme.preset === k}"><span class="chip" style="background:linear-gradient(135deg,${p.accent} 50%,${p.bg} 50%)"></span>${p.name}</button>`;
  const photo = (k, t) => `<div class="row between photo"><span class="row">${photos[k] ? `<img class="thumb ${k}" src="${photos[k]}" alt="">` : ''}<span>${t}</span></span><span class="row">${photos[k] ? `<button class="link" data-act="del-photo" data-v="${k}">移除</button>` : ''}<button data-act="photo" data-v="${k}">${photos[k] ? '更換' : '選照片'}</button></span></div>`;
  return `<h1>設定</h1>
  <h2>今日頁面</h2>
  <form class="card" data-form="settings">
    <label>工作室名稱<input name="studioName" value="${esc(st.studioName)}" placeholder="例：小星星鋼琴教室"></label>
    <label>老師署名<input name="teacherName" value="${esc(st.teacherName)}" placeholder="例：陳老師"></label>
    ${photo('bg', '背景照片')}${photo('hero', '主題照片')}
    <p class="sub">照片只存在這台裝置，不會上傳。</p>
  </form>
  <h2>佈景主題</h2>
  <div class="card">${['暖色', '冷色'].map(g => `<p class="sub">${g}</p><div class="swatches">${Object.entries(PRESETS).filter(x => x[1].group === g).map(swatch).join('')}</div>`).join('')}
    <p class="sub">自訂</p><div class="cols"><label>主色<input type="color" name="accent" data-color value="${cur.accent}"></label><label>背景色<input type="color" name="bg" data-color value="${cur.bg}"></label></div>
    ${st.theme.preset === 'custom' ? '<button class="wide" data-act="theme" data-v="mist">恢復預設</button>' : ''}</div>
  <h2>學費通知</h2>
  <form class="card" data-form="settings">
    <label>繳費方式（會附在通知裡）<textarea name="payInfo" placeholder="例：請於 10 日前匯款或上課時繳交現金">${esc(st.payInfo)}</textarea></label>
    <label>結尾語<input name="closing" value="${esc(st.closing)}"></label></form>
  <h2>存檔</h2>
  <div class="card"><p>資料只存在這台裝置，請定期存檔。每次會存兩個檔案：<strong>Excel</strong> 用來查看，<strong>備份檔</strong> 用來在換手機時還原。</p>
    <p class="sub">${last ? `上次存檔：${+last.slice(0, 4)}/${dayName(last)}` : '還沒有存過檔'}</p>
    <fieldset class="top"><legend>提醒方式</legend><div class="seg" role="group"><button data-act="auto" data-v="weekly" aria-pressed="${st.autoExport === 'weekly'}">每週提醒儲存</button><button data-act="auto" data-v="manual" aria-pressed="${st.autoExport !== 'weekly'}">手動匯出</button></div></fieldset>
    <div class="btns"><button class="primary" data-act="export">立即存檔</button><button data-act="restore">從備份還原</button></div></div>
  ${checkinSettings()}
  <h2>匯入學生名冊</h2>
  <div class="card"><p>從 Excel 或 CSV 一次新增多位學生。名冊依星期分組，每列寫「中文名/英文名 (生日)」，名字後加 * 代表按月結算；1～5 欄是還沒結算的上課日期，「起始日」欄會放進備註。</p>
    <p class="sub">Numbers 的檔案請先轉成 Excel：Mac 選「檔案 → 輸出至 → Excel」，iPhone／iPad 按「⋯ → 匯出 → Excel」。匯入前會先讓你確認。</p>
    <button class="wide top" data-act="import">選擇名冊檔案</button></div>`;
}

// ── 簽到 iPad ──
let resetCode = { key: '', code: '' };
const isPhone = /iPhone|iPod|Android.*Mobile/.test(navigator.userAgent);
function checkinSettings() {
  const ck = state.settings.checkin;
  if (!state.students.length && isPhone) return `<h2>簽到 iPad</h2>
  <div class="card"><p>可以讓學生在 iPad 上手寫簽名簽到。請先新增學生，這裡就會出現「產生簽到名單」，再把名單傳到 iPad。</p></div>`;
  if (!state.students.length) return `<h2>簽到 iPad</h2>
  <div class="card"><p>這台要給學生簽到用嗎？先在老師 iPhone 的「設定 → 簽到 iPad」按「產生簽到名單」，用 AirDrop 傳到這台，再按下面的按鈕選那個檔案。</p>
    <p class="sub">設定後這台只能簽到，其他功能要輸入老師密碼。</p><button class="wide top" data-act="kiosk-setup">設成簽到 iPad</button></div>`;
  if (ck?.key && resetCode.key !== ck.key) K.resetCode(ck.key).then(c => { resetCode = { key: ck.key, code: c }; const el = $('#rcode'); if (el) el.textContent = c; });
  return `<h2>簽到 iPad</h2>
  <div class="card"><p>學生在 iPad 上點名字、手寫簽名，iPhone 掃 iPad 上的 QR code 就能把簽到記成出席。</p>
    <p class="sub">1. 按「產生簽到名單」，用 AirDrop 傳到 iPad，在 iPad 的鋼琴課 App 匯入。新增學生、改上課時間或調課後，再傳一次。<br>2. 下課後在「今日」按「讀取 iPad 簽到」，掃 iPad 右下角的 QR code。<br>名單只有學生名字和上課時間，沒有學費和家長資料；簽名只存在 iPad。</p>
    <div class="btns top"><button data-act="roster-file">產生簽到名單</button>${ck?.key ? '<button data-act="scan">讀取 iPad 簽到</button>' : ''}</div>
    ${ck?.key ? `<details><summary>iPad 忘記老師密碼</summary><p>在 iPad 輸入密碼的畫面按「忘記密碼」，再輸入重設碼：</p><p class="big num" id="rcode">${resetCode.key === ck.key ? resetCode.code : '…'}</p><p class="sub">重設碼不要讓學生看到。簽到紀錄和簽名都會保留。</p></details>` : ''}</div>`;
}
async function rosterFile() {
  const ck = state.settings.checkin ||= {}, t = today(), rid = K.newRid();
  ck.key ||= K.newKey();
  const r = K.rosterOf(state, t, ck.key, rid);
  ck.rosters = Object.fromEntries([...Object.entries(ck.rosters || {}).slice(-9), [rid, r.students.map(s => s.id)]]);
  if (!persist()) return;
  const file = new File([JSON.stringify(r)], `鋼琴課簽到名單-${t}.json`, { type: 'application/json' });
  try {
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else download(file);
    toast('請在 iPad 匯入這個名單'); render();
  } catch (e) { if (e.name !== 'AbortError') toast('無法分享，請再試一次'); }
}
// 掃 iPad 上的 QR code。資料多時 iPad 會輪流顯示好幾張，全部掃到才算完成
let scan = null;
async function scanForm() {
  openSheet('scan', `<h1>讀取 iPad 簽到</h1><p class="sub gap">把 iPhone 對準 iPad 簽到畫面右下角的 QR code，點一下可以放大。</p>
  <div class="cam"><video playsinline muted autoplay></video></div><p class="top" id="scanst" role="status">正在開啟相機…</p>
  <button type="button" class="link" data-act="checkin-file">相機不能用？改選簽到檔</button>
  <div class="foot btns"><button type="button" data-act="close">取消</button></div>`);
  const col = K.collector(), video = $('video', sheet), st = $('#scanst');
  let stream;
  try {
    if (!self.jsQR) await import('./vendor/jsQR.js');
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch { st.textContent = '無法開啟相機。請在 iPhone 設定允許使用相機，或改選簽到檔。'; return; }
  if (!sheet.open || $('form', sheet)?.dataset.form !== 'scan') return stream.getTracks().forEach(t => t.stop());
  scan = { stream }; video.srcObject = stream; await video.play().catch(() => {});
  st.textContent = '對準 QR code…';
  const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
  const tick = async () => {
    if (!scan || scan.stream !== stream) return;
    if (video.videoWidth) {
      const k = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
      cv.width = video.videoWidth * k; cv.height = video.videoHeight * k; g.drawImage(video, 0, 0, cv.width, cv.height);
      const hit = self.jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
      if (hit) {
        const r = col.add(Uint8Array.from(hit.binaryData));
        if (r === 'bad') st.textContent = '這不是簽到 iPad 的 QR code';
        else if (r === 'more') st.textContent = `已讀到 ${col.got}／${col.total} 張，繼續對準…`;
        else { stopScan(); navigator.vibrate?.(60); return gotBox(r); }
      }
    }
    setTimeout(tick, 120);
  };
  tick();
}
function stopScan() { scan?.stream.getTracks().forEach(t => t.stop()); scan = null; }
sheet.addEventListener('close', stopScan);
async function gotBox(box) {
  const ck = state.settings.checkin || {};
  let out;
  try { out = K.unpackRecs(await K.unseal(ck.key, box), ck.rosters); }
  catch { sheet.close(); return alert('這台 iPad 不是跟這支 iPhone 配對的，讀不出來。\n請按「設定 → 簽到 iPad → 產生簽到名單」，重新傳到 iPad 匯入。'); }
  if (out.unknown) { sheet.close(); return alert('iPad 的簽到名單太舊了。請在「設定 → 簽到 iPad」按「產生簽到名單」，重新傳到 iPad 匯入後再讀取。'); }
  checkinForm(K.planCheckins(state, out.recs, today()));
}
async function readCheckinFile(f) {
  let box;
  try { const o = JSON.parse(await f.text()); if (o.kind !== K.RECS) throw 0; box = K.unb64(o.data); }
  catch { return alert('這不是簽到檔。'); }
  gotBox(box);
}
const signer = r => `${C.shortDate(r.date)}（${C.WEEK[C.weekdayOf(r.date)]}）<span class="num">${r.at}</span> ${r.by === 'parent' ? '家長代簽' : '本人簽到'}`;
function checkinForm(plans) {
  const todo = plans.map((p, i) => [p, i]).filter(([p]) => p.act === 'present' || p.act === 'add'), rest = plans.filter(p => p.act === 'skip' || p.act === 'sign');
  if (!plans.length) { sheet.close(); return toast('沒有新的簽到'); }
  openSheet('checkins', `<h1>核對簽到</h1><p class="sub gap">勾選的會記為出席並計費。老師已經記錄過的課不會更改。</p>
  ${todo.map(([p, i]) => `<label class="check card"><input type="checkbox" name="i" value="${i}" ${p.act === 'present' && !p.later ? 'checked' : ''}><span class="grow"><strong>${esc(p.student.name)}</strong>　<span class="sub">${signer(p.rec)}</span>
    ${p.act === 'add' ? '<br><span class="warn">這天沒有排課，勾選會加一堂出席</span>' : p.why ? `<br><span class="sub">${p.why}</span>` : ''}${p.later ? '<br><span class="sub">上次沒有勾選</span>' : ''}</span></label>`).join('') || '<p>沒有要新增的出席。</p>'}
  ${rest.length ? `<h2>不會更改</h2>${rest.map(p => `<p class="sub">${esc(p.student?.name || '')}　${signer(p.rec)}：${p.why}</p>`).join('')}` : ''}
  ${foot('確認')}`, { plans });
}
// 按「確認」之後：記了哪些課、到哪裡看、簽名在哪裡
function checkinsDone(plans, picked) {
  const ok = plans.filter((p, i) => picked.includes(i)), left = plans.filter((p, i) => (p.act === 'present' || p.act === 'add') && !picked.includes(i)).length;
  openSheet('checkins-done', `<h1>${ok.length ? `已記錄 ${ok.length} 堂出席` : '這次沒有新增出席'}</h1>
  ${ok.length ? `<div class="card">${ok.map(p => `<p><strong>${esc(p.student.name)}</strong>　<span class="sub">${signer(p.rec)}</span></p>`).join('')}</div>
  <p class="gap">到「今日」選那一天，或打開學生的上課紀錄，就能看到「iPad 簽到」的時間。</p>` : ''}
  ${left ? `<p class="notice">有 ${left} 筆沒有勾選，下次讀取時還會列出。</p>` : ''}
  <p class="sub">手寫簽名沒有傳過來，還在 iPad 上。家長需要看簽名時，到「學費 → 通知家長」，照「附上簽名證明」的步驟傳。</p>
  <div class="foot btns"><button type="button" class="primary" data-act="close">知道了</button></div>`);
}

// ── 表單元件 ──
function openSheet(name, html, data = {}) {
  sheet.innerHTML = `<form data-form="${name}">${html}</form>`;
  sheet._data = data; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0;
}
const foot = (ok, extra = '') => `<div class="foot btns"><button type="button" data-act="close">取消</button>${extra}<button class="primary">${ok}</button></div>`;
const radio = (name, v, t, cur) => `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(cur) ? 'checked' : ''}><span>${t}</span></label>`;
const unitPick = (cur = 1, name = 'units') => `<div class="seg">${radio(name, 1, '1 堂', cur)}${radio(name, 0.5, '半堂', cur)}</div>`;

// 分鐘以 00、30 為主，選「其他」可手動輸入。undecided：時、分都有「未定」，小時未定就算時間未定
function timeField(v = '16:00', undecided) {
  const none = !v, [h, m] = none ? ['', ''] : v.split(':'), std = ['', '00', '30'].includes(m);
  const hours = [...new Set([...Array.from({ length: 18 }, (_, i) => i + 6), ...(none ? [] : [+h])])].sort((a, b) => a - b);
  const opt = (val, text, on) => `<option value="${val}" ${on ? 'selected' : ''}>${text}</option>`;
  return `<span class="time"><select data-h aria-label="時">${undecided || none ? opt('', '未定', none) : ''}${hours.map(x => opt(String(x).padStart(2, '0'), x, !none && x === +h)).join('')}</select><b>:</b>
  <select data-m aria-label="分">${undecided || none ? opt('', '未定', m === '') : ''}${['00', '30'].map(x => opt(x, x, x === m)).join('')}${opt('x', '其他', !std)}</select>
  <input data-mx type="number" inputmode="numeric" min="0" max="59" step="1" placeholder="幾分" aria-label="分（手動輸入）" required value="${std ? '' : +m}" ${std ? 'hidden disabled' : ''}></span>`;
}
function readTime(el) {
  const h = $('[data-h]', el).value, m = $('[data-m]', el).value;
  return h && `${h}:${m === 'x' ? String(+$('[data-mx]', el).value).padStart(2, '0') : m || '00'}`;
}
const wdSelect = (wd, attr = 'data-day') => `<select ${attr} aria-label="星期">${[1, 2, 3, 4, 5, 6, 0].map(w => `<option value="${w}" ${w === wd ? 'selected' : ''}>週${C.WEEK[w]}</option>`).join('')}</select>`;
const slotRow = (x = { weekday: 1, time: '16:00' }) => `<div class="slot" data-id="${esc(x.id || '')}" data-wd="${x.weekday}" data-from="${esc(x.from || '')}">
  ${wdSelect(x.weekday)}
  ${timeField(x.time, true)}<button type="button" class="link" data-act="del-slot">移除</button></div>`;

// ── 學生表單 ──
function studentForm(s) {
  const n = !s; s ||= { billing: 'per', payWhen: 'after', packageSize: 10, slots: [], remindAt: 1, startDate: today(), units: 1 };
  const f = (k, t, attr = '') => `<label>${t}<input name="${k}" value="${esc(s[k])}" ${attr}></label>`;
  const int = 'type="number" inputmode="numeric" step="1"';
  const others = state.students.filter(x => x.id !== s.id), mate = n ? null : kin(s)[0];
  openSheet('student', `<h1>${n ? '新增學生' : '編輯資料'}</h1>
  <div class="cols">${f('name', '姓名', 'required')}${f('enName', '英文名')}</div>
  ${others.length ? `<label>家人也是學生嗎？<select name="kin"><option value="">沒有</option>${others.map(x => `<option value="${x.id}" ${x === mate ? 'selected' : ''}>和 ${esc(C.fullName(x))} 同一家${x.archived ? '（已結束）' : ''}</option>`).join('')}</select></label>` : ''}
  <div class="cols">${f('parentName', '家長稱呼', 'placeholder="例：王媽媽"')}${f('phone', '聯絡電話', 'type="tel"')}</div>
  <fieldset><legend>固定上課時段</legend><div id="slots">${(n ? [undefined] : s.slots).map(x => slotRow(x)).join('')}</div><button type="button" data-act="add-slot">加一個時段</button></fieldset>
  <fieldset><legend>每次上課</legend>${unitPick(s.units ?? 1)}</fieldset>
  <fieldset><legend>收費方式</legend><div class="seg">${radio('billing', 'per', '按月結算', s.billing)}${radio('billing', 'package', '每期 N 堂', s.billing)}</div></fieldset>
  <div class="cols">${f('fee', '1 堂費用（元）', int + ' min="1" required')}<span data-bill="per">${f('halfFee', '半堂費用（元）', int + ' min="0" placeholder="空白＝一半"')}</span></div>
  <div data-bill="package"><div class="cols">${f('packageSize', '每期堂數', int + ' min="1" required')}${f('packageFee', '每期費用（元）', int + ` min="1" required ${n || s.packageFee === s.fee * s.packageSize ? 'data-auto' : ''}`)}</div>
  <fieldset><legend>什麼時候繳</legend><div class="seg">${radio('payWhen', 'after', '上完再繳', s.payWhen ?? 'after')}${radio('payWhen', 'before', '先繳', s.payWhen ?? 'after')}</div></fieldset>
  <div class="cols" data-when="before">${f('remindAt', '剩幾堂時提醒續繳', int + ' min="0" required')}${n ? '<label>目前剩餘堂數<input name="opening" type="number" inputmode="decimal" min="0" step="0.5" value="0" required></label>' : ''}</div>
  <p class="sub" data-when="after">上滿一期會提醒收學費；半堂算 0.5 堂，曠課也算。</p></div>
  <div class="cols">${f('birthday', '生日', 'type="date"')}${f('startDate', '開始上課日', 'type="date"')}${f('school', '學校／年級')}${f('level', '程度／教材')}</div>
  <label>備註<textarea name="notes">${esc(s.notes)}</textarea></label>
  ${n ? '' : `<div class="btns"><button type="button" data-act="archive" data-id="${s.id}">${s.archived ? '恢復上課' : '結束上課'}</button><button type="button" class="danger" data-act="del-student" data-id="${s.id}">刪除學生</button></div>`}
  ${foot('儲存')}`, { id: s.id });
  syncBilling();
}
function syncBilling() {
  const v = $('[name=billing]:checked', sheet)?.value;
  const w = $('[name=payWhen]:checked', sheet)?.value;
  $$('[data-bill], [data-when]', sheet).forEach(el => {
    el.hidden = el.dataset.bill ? el.dataset.bill !== v : el.dataset.when !== w;
    $$('input', el).forEach(i => i.disabled = !!el.closest('[hidden]'));
  });
}

// ── 上課表單 ──
function lessonForm(l) {
  const s = student(l.studentId), c = l.charge === null ? 'auto' : l.charge ? 'yes' : 'no';
  const head = `<h1>${esc(s.name)} <span class="sub">${when(l)}</span></h1>${moveNote(l) ? `<p class="sub gap">${moveNote(l)}</p>` : ''}`;
  if (l.status === 'moved') return openSheet('lesson', `${head}<p>這堂已調課，不計費。</p><div class="foot btns"><button type="button" data-act="close">關閉</button><button type="button" data-act="undo-move" data-id="${l.id}">取消調課</button></div>`, { id: l.id });
  const area = (k, t) => `<label>${t}<textarea name="${k}">${esc(l[k])}</textarea></label>`;
  openSheet('lesson', `${head}
  <fieldset><legend>出缺席</legend><div class="seg">${Object.entries(C.STATUS).filter(([k]) => k === 'present' || k === 'leave' || l.status === k).map(([k, t]) => radio('status', k, t, l.status)).join('')}</div>
  ${l.status === 'present' ? '' : `<button type="button" class="wide line" data-act="move" data-id="${l.id}">調課</button>`}</fieldset>
  <fieldset><legend>時長</legend>${unitPick(l.units)}</fieldset>
  ${area('progress', '學習狀況')}${area('homework', '作業')}${area('nextNote', '下次注意／提醒')}
  <fieldset><legend>${l.billing === 'per' ? '這堂計費' : '這堂扣堂數'}</legend><div class="seg">${radio('charge', 'auto', '依出缺席', c)}${radio('charge', 'yes', '要計', c)}${radio('charge', 'no', '不計', c)}</div></fieldset>
  ${l.billing === 'per' ? `<label>這堂費用（元）<input name="fee" type="number" inputmode="numeric" min="0" step="1" value="${l.fee}" required></label>` : ''}
  ${l.movedFrom ? `<button type="button" class="link danger" data-act="undo-move" data-id="${l.id}">取消調課</button>`
    : l.status === 'absent' && l.slotId ? '' : `<button type="button" class="link danger" data-act="del-lesson" data-id="${l.id}">${l.slotId ? '清除這筆紀錄' : '刪除這筆紀錄'}</button>`}${foot('儲存')}`, { id: l.id });
}
function refee(units) {
  const l = lesson(sheet._data.id), el = $('[name=fee]', sheet);
  if (el) el.value = C.refee(student(l.studentId), l, units);
}

// 找出按鈕對應的那堂課；固定課還沒有紀錄時，create 才會新增
function pickLesson({ id, sid, date, time, slot }, create) {
  let l = id ? lesson(id) : state.lessons.find(x => x.slotId === slot && x.date === date);
  if (!l && create) state.lessons.push(l = C.newLesson(student(sid), date, time, 'planned', slot || null));
  return l;
}
function presentForm(d) {
  const s = student(d.sid), l = pickLesson(d) || C.newLesson(s, d.date, d.time, 'planned');
  const t = (u, x) => `${x}${l.billing === 'per' ? `　${C.money(C.refee(s, l, u))}` : ''}`;
  openSheet('present', `<h1>${esc(s.name)} 出席 <span class="sub">${dayName(d.date)} ${esc(C.timeText(d.time))}</span></h1>
  <fieldset><legend>上課時長對嗎？</legend><div class="seg">${radio('units', 1, t(1, '1 堂'), l.units)}${radio('units', 0.5, t(0.5, '半堂'), l.units)}</div></fieldset>${foot('確認出席')}`, { ...d });
}
const busy = (date, skip) => { const a = C.dayItems(state, date).filter(x => !skip || x.lesson?.id !== skip).filter(x => !['moved', 'leave', 'cancel'].includes(x.lesson?.status)); return a.length ? `當天已有：${a.map(x => `${C.timeText(x.time, 1)} ${x.student.name}`).join('、')}` : '當天沒有其他課'; };
function moveForm(d) {
  const l = pickLesson(d), s = student(l?.studentId ?? d.sid), date = l?.date ?? d.date, time = l?.time ?? d.time, day = date < today() ? today() : date;
  openSheet('move', `<h1>${esc(s.name)} 調課</h1><p class="sub gap">原時段：${dayName(date)} ${esc(C.timeText(time))}，只調這一堂</p>
  <label>新日期<input type="date" name="date" value="${day}" required></label><p class="sub gap" id="busy">${esc(busy(day))}</p>
  <fieldset><legend>新時間</legend><div id="at">${timeField(time)}</div></fieldset>
  <fieldset><legend>時長</legend>${unitPick(l?.units ?? s.units ?? 1)}</fieldset>${foot('確認調課')}`, { ...d, sid: s.id, date, time });
}
// 自動算曠課的課，讓老師核對；key 有值時核對完接著通知家長
function reviewForm(ls, key = '') {
  openSheet('review', `<h1>核對曠課</h1><p class="sub gap">這些課沒按「出席」，已算曠課並計費。沒問題就按確認；要調課請到當天修改。</p>
  ${ls.map(l => `<fieldset class="card"><legend class="sr">${esc(student(l.studentId).name)} ${when(l)}</legend><p><strong>${esc(student(l.studentId).name)}</strong>　<span class="sub num">${when(l)}　${C.unitText(l.units)}</span></p><div class="seg">${radio('s-' + l.id, 'absent', '曠課', 'absent')}${radio('s-' + l.id, 'present', '出席', '')}${radio('s-' + l.id, 'leave', '請假', '')}</div></fieldset>`).join('')}${foot('確認')}`, { ids: ls.map(l => l.id), key });
}

function addLessonForm() {
  const on = active();
  if (!on.length) return toast('請先新增學生');
  openSheet('add-lesson', `<h1>加課／補課</h1>
  <label>學生<input type="search" name="find" placeholder="輸入中文或英文名搜尋" autocomplete="off"></label><div id="found"></div>
  <label><span class="sub">或從名單選</span><select name="sid" required><option value="">請選擇學生</option>${on.map(s => `<option value="${s.id}">${esc(C.fullName(s))}</option>`).join('')}</select></label>
  <label>日期<input type="date" name="date" value="${view.date}" required></label>
  <fieldset><legend>時間</legend><div id="at">${timeField()}</div></fieldset>
  <fieldset><legend>時長</legend>${unitPick()}</fieldset>
  <div id="kin"></div>
  <p class="sub">今天以前的課會記為出席；未來的課先排著，上完再記錄。請假沒收費的課，補課時照常計費。</p>${foot('加入')}`);
}
function findList(text) {
  const r = C.findStudents(state, text);
  $('#found').innerHTML = !text.trim() ? '' : r.length ? `<div class="btns gap">${r.slice(0, 8).map(s => `<button type="button" data-act="pick" data-id="${s.id}">${esc(C.fullName(s))}</button>`).join('')}</div>` : '<p class="sub gap">找不到符合的學生</p>';
}
function pickStudent(id) {
  const s = student(id), f = $('form', sheet);
  f.elements.sid.value = id; $('#found').innerHTML = '';
  f.elements.find.value = s ? C.fullName(s) : '';
  if (s) f.elements.units.value = String(s.units ?? 1);
  const rel = s ? kin(s).filter(x => !x.archived) : [];
  $('#kin').innerHTML = rel.length ? `<div class="card"><strong>家人要一起新增嗎？</strong>${rel.map(x => `<div class="kin" data-sid="${x.id}">
    <label class="check"><input type="checkbox" data-kin>${esc(C.fullName(x))}</label>
    <div class="kin-body" hidden><div class="kin-time"></div>${unitPick(x.units ?? 1, 'u-' + x.id)}</div></div>`).join('')}</div>` : '';
}

// ── 通知與收款 ──
const group = key => C.feeGroups(state, view.month).find(g => g.key === key);
let notifyFile = null, notifyUrl = '';
let proofs = { key: '', files: [] }; // 這張通知要一起分享的簽到證明 {file, url}
function setProofs(key, files = []) { for (const p of proofs.files) if (!files.includes(p)) URL.revokeObjectURL(p.url); proofs = { key, files }; }
async function notifyForm(key) {
  const g = group(key), n = C.notice(state, g), month = view.month;
  const blob = await new Promise(ok => drawNotice(n, colors(state.settings.theme)).toBlob(ok, 'image/png'));
  if (!blob) return toast('圖片產生失敗，請再試一次');
  const who = (g.parentName || g.members[0].student.name).replace(/[\\/:*?"<>|]/g, '');
  notifyFile = new File([blob], `學費-${month}-${who}.png`, { type: 'image/png' });
  URL.revokeObjectURL(notifyUrl); notifyUrl = URL.createObjectURL(blob);
  const can = !!navigator.canShare?.({ files: [notifyFile] });
  const adj = g.members.filter(m => m.per), pk = `${month}|${key}`;
  if (proofs.key !== pk) setProofs(pk);
  openSheet('notify', `<h1>通知家長</h1><img class="preview" src="${notifyUrl}" alt="學費通知圖片">
  ${adj.length ? `<div class="btns gap">${adj.map(m => `<button type="button" data-act="adjust" data-id="${m.student.id}" data-back="${g.key}">${adj.length > 1 ? `調整${esc(m.student.name)}的金額` : '調整金額'}</button>`).join('')}</div>` : ''}
  <p class="sub">${can ? '按「分享圖片」後選 LINE，再選家長的聊天室。' : '按「下載圖片」，再到 LINE 傳給家長。'}</p>
  ${state.settings.checkin?.key ? proofHint(g) : ''}
  <details><summary>文字版</summary><textarea name="msg" rows="12" aria-label="文字版通知">${esc(C.noticeText(n))}</textarea><button type="button" class="wide" data-act="copy">複製文字</button></details>
  <div class="btns top">${can ? '<button type="button" data-act="dl-notice">下載圖片</button>' : ''}<button type="button" data-act="told">標記已通知</button></div>
  ${can ? foot('<span id="sharen">分享圖片</span>') : '<div class="foot btns"><button type="button" data-act="close">關閉</button><button type="button" class="primary" data-act="dl-notice">下載圖片</button></div>'}`,
  { month, bills: g.bills.map(b => ({ sid: b.student.id, type: b.type, amount: b.amount ?? null })) });
  paintProofs();
}
// 需要簽名佐證時：到 iPad 產生簽到證明，傳來後選圖片，和通知一次分享
function proofHint(g) {
  const ls = g.members.flatMap(m => [...(m.per?.charged || []), ...(m.pkg ? (m.pkg.after ? (m.pkg.needRenew ? m.pkg.billed : m.pkg.unpaid) : m.pkg.charged) : [])]).map(l => l.date).sort();
  const names = g.members.map(m => m.student.name).join('、'), range = !ls.length ? '這段期間' : ls[0] === ls.at(-1) ? C.shortDate(ls[0]) : `${C.shortDate(ls[0])}～${C.shortDate(ls.at(-1))}`;
  const can = !!navigator.canShare?.({ files: [notifyFile] });
  return `<div class="card top"><strong>附上簽名證明</strong><span class="sub">（家長需要時才用）</span>
  <ol class="steps"><li>在 iPad 按右下角「老師」，輸入密碼。</li><li>「簽到證明」選 ${esc(names)}，日期選 ${range}，按「產生簽到證明」。${g.members.length > 1 ? '每位學生各產生一張。' : ''}</li><li>按「分享」選 AirDrop，傳到這支 iPhone。</li><li>${can ? '回到這裡選擇收到的圖片，就會和學費通知一起分享。' : '把收到的圖片和學費通知一起傳給家長。'}</li></ol>
  ${can ? '<div id="proofs"></div><button type="button" class="wide" data-act="add-proof">選擇簽到證明圖片</button>' : ''}</div>`;
}
function paintProofs() {
  const box = $('#proofs', sheet); if (!box) return;
  const n = proofs.files.length;
  box.innerHTML = proofs.files.map((p, i) => `<div class="row between"><img class="proof" src="${p.url}" alt="簽到證明 ${i + 1}"><button type="button" class="link danger" data-act="del-proof" data-i="${i}">移除</button></div>`).join('') + (n ? '<p class="sub gap">請確認是這位學生的簽到證明。</p>' : '');
  $('[data-act=add-proof]', sheet).textContent = n ? '再選一張' : '選擇簽到證明圖片';
  $('#sharen', sheet).textContent = n ? `分享 ${n + 1} 張圖片` : '分享圖片';
}
function bill(sid, month, type) { return state.bills[C.billKey(sid, month, type)] ||= {}; }
function markTold() {
  const d = sheet._data;
  for (const b of d.bills) Object.assign(bill(b.sid, d.month, b.type), { notifiedAt: today(), notifiedAmount: b.amount ?? undefined });
  sheet.close(); save(); toast('已標記通知');
}
function collectForm(key) {
  const g = group(key);
  openSheet('collect', `<h1>記錄收款</h1>${g.items.map((x, i) => `<label class="check card"><input type="checkbox" name="i" value="${i}" data-amount="${x.amount}" checked><span class="grow">${esc(x.student.name)}　<span class="sub">${x.amount < 0 ? '溢收抵扣' : x.type === 'per' ? C.monthLabel(view.month) : x.after ? `已上完 ${x.lessons} 堂` : `續繳 ${x.lessons} 堂`}</span></span><strong class="num">${C.money(x.amount)}</strong></label>`).join('')}
  <p class="row between"><strong>收款合計</strong><strong class="big num" id="sum">${C.money(g.due)}</strong></p>${foot('確認收款')}`, { items: g.items.map(x => ({ ...x, student: x.student.id })), month: view.month });
}

// ── 存檔 ──
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
}
async function exportFiles() {
  const t = today(), settings = { ...state.settings, lastBackup: t, lastExport: t };
  const files = [
    new File([workbook(sheets(state))], `鋼琴課-${t}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    new File([JSON.stringify({ ...state, settings, photos })], `鋼琴課備份-${t}.json`, { type: 'application/json' }),
  ];
  try {
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) await navigator.share({ files });
    else { download(files[0]); await new Promise(r => setTimeout(r, 600)); download(files[1]); }
    state.settings = settings;
    if (sheet.open) sheet.close();
    save(); toast('存檔完成');
  } catch (e) { if (e.name !== 'AbortError') toast('存檔失敗，請再試一次'); }
}
let asked = '';
function weekly() {
  const st = state.settings;
  if (st.autoExport !== 'weekly' || !state.students.length || sheet.open || asked === today()) return;
  if (!st.since) { st.since = today(); persist(); }
  if (C.addDays(st.lastExport || st.since, 7) > today()) return;
  asked = today();
  openSheet('weekly', `<h1>本週存檔</h1><p>${st.lastExport ? `上次存檔是 ${dayName(st.lastExport)}。` : '還沒有存過檔。'}按「儲存」把 Excel 和備份檔存到手機或雲端硬碟。</p>
  <div class="foot btns"><button type="button" data-act="close">稍後</button><button type="button" class="primary" data-act="export">儲存</button></div>`);
}

// ── 匯入名冊 ──
async function readRoster(f) {
  if (/\.numbers$/i.test(f.name)) return alert('請先在 Numbers 選「檔案 → 輸出至 → Excel」，再匯入轉好的檔案。');
  let list;
  try {
    if (!/\.csv$/i.test(f.name) && typeof DecompressionStream === 'undefined')
      return alert('這台裝置的系統版本太舊，讀不了 Excel 檔。請更新系統，或把名冊改存成 CSV 再匯入。');
    const rows = /\.csv$/i.test(f.name) ? R.parseCsv(await f.text()) : await R.readXlsx(await f.arrayBuffer());
    list = R.parseRoster(rows, today());
  } catch { return alert('這個檔案讀不出來，請確認是 Excel（.xlsx）或 CSV 檔。'); }
  if (!list.length) return alert('檔案裡沒有找到學生。名冊第一欄要寫學生姓名，星期寫成「Mon.」或「週一」。');
  importForm(list);
}
// App 裡已有同名的學生：改為更新，只補上新的課和新的星期
const sameName = x => state.students.find(s => s.name === x.name && !s.archived) || state.students.find(s => s.name === x.name);
function importPlan(x) {
  const ex = sameName(x);
  return { ex, add: ex ? x.lessons.filter(l => !state.lessons.some(k => k.studentId === ex.id && k.date === l.date)) : x.lessons,
    wds: ex ? x.weekdays.filter(w => !ex.slots.some(s => s.weekday === w)) : x.weekdays.length ? x.weekdays : [null] };
}
const dateList = ls => ls.map(l => C.shortDate(l.date) + (l.units === 0.5 ? '(半)' : '')).join('、');
function importForm(list) {
  const fams = R.familyHints(list);
  const order = [1, 2, 3, 4, 5, 6, 0, null].filter(w => list.some(x => x.weekday === w));
  const row = (x, i) => {
    const { ex, add, wds } = importPlan(x), skip = x.lessons.length - add.length;
    const lessons = !x.lessons.length ? '沒有未結算的課' : ex ? (add.length ? `要加入 ${C.unitText(C.sumUnits(add))}：${dateList(add)}` : '未結算的課都已在 App 中') + (skip && add.length ? `（另有 ${skip} 堂已在 App 中，略過）` : '')
      : `未結算 ${C.unitText(C.sumUnits(add))}：${dateList(add)}`;
    return `<div class="imp" data-i="${i}">
    <label class="check"><input type="checkbox" name="on" value="${i}" checked><span class="grow"><strong>${esc(x.name)}</strong>${x.enName ? ` <span class="sub">${esc(x.enName)}</span>` : ''}
      ${ex ? `<span class="tag good">更新${ex.archived ? '（已結束的學生）' : ''}</span>` : '<span class="tag mute">新增</span>'}${x.weekdays.length > 1 ? ` <span class="sub">${x.weekdays.map(w => '週' + C.WEEK[w]).join('、')}</span>` : ''}</span></label>
    <p class="sub">${[!ex && x.birthday && `生日 ${x.birthday.replaceAll('-', '/')}`, lessons].filter(Boolean).join('　')}</p>
    ${wds.length ? `<fieldset class="imp-set"><legend>${ex ? '新增固定上課時段' : '固定上課時段'}</legend>${wds.map(w => `<div class="slot imp-t"><select data-wd aria-label="星期"><option value="">不排</option>${[1, 2, 3, 4, 5, 6, 0].map(v => `<option value="${v}" ${v === w ? 'selected' : ''}>週${C.WEEK[v]}</option>`).join('')}</select>${timeField('', true)}</div>`).join('')}</fieldset>` : ''}
    ${ex ? `<p class="sub imp-set">${wds.length ? '' : '固定上課時段、'}收費方式和價錢保留 App 裡的設定。</p>`
      : `<div class="cols imp-set"><label>收費方式<select name="bill-${i}"><option value="per" ${x.billing === 'per' ? 'selected' : ''}>按月結算</option><option value="package" ${x.billing === 'package' ? 'selected' : ''}>每期 10 堂</option></select></label>
      <label>每堂價錢（元）<input name="fee-${i}" type="number" inputmode="numeric" min="1" step="1" value="${x.fee ?? ''}"></label></div>`}</div>`;
  };
  const upd = list.filter(sameName).length;
  openSheet('import', `<h1>匯入名冊</h1><p class="gap">讀到 ${list.length} 位學生${upd ? `，其中 ${upd} 位已在 App 中，會更新而不是重複新增` : ''}。請補上課時間和每堂價錢，再按「匯入」。時間不確定可以先選「未定」。</p>
  ${order.map(w => { const g = list.map((x, i) => [x, i]).filter(([x]) => x.weekday === w); return `<fieldset class="card"><legend class="h3">${w === null ? '沒有寫星期' : `週${C.WEEK[w]}`}（${g.length} 位）</legend>
    ${g.map(([x, i]) => row(x, i)).join('')}</fieldset>`; }).join('')}
  ${fams.length ? `<fieldset class="card"><legend class="h3">可能是一家人</legend><p class="sub">勾選後會設為同一家長，學費通知會合併。</p>${fams.map((g, k) => `<label class="check"><input type="checkbox" name="fam" value="${k}">${esc(g.map(i => list[i].name).join('、'))}</label>`).join('')}</fieldset>` : ''}
  <p class="sub">新增的「每期 10 堂」學生是上完再繳，每期學費＝10 × 每堂價錢，匯入後可在學生資料修改。</p>${foot('匯入')}`, { list, fams });
}

// iPhone 的 Safari 要把選檔元件放進頁面裡才會跳出選檔畫面、選完才會通知，所以先放進去，選完再移除
function pickFile(accept, fn) {
  $('#picker')?.remove();
  const i = Object.assign(document.createElement('input'), { type: 'file', accept, id: 'picker' });
  i.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  i.setAttribute('aria-hidden', 'true'); i.tabIndex = -1;
  i.addEventListener('change', () => { const f = i.files[0]; i.remove(); if (f) fn(f); });
  i.addEventListener('cancel', () => i.remove());
  document.body.append(i);
  i.click();
}

// ── 送出 ──
const num = (fd, k) => Math.round(Number(fd.get(k)) || 0);
const forms = {
  settings() {},
  student(fd, d) {
    let s = student(d.id);
    const isNew = !s;
    if (!fd.get('name').trim()) return toast('請填姓名');
    if (isNew) { s = { id: C.uid(), slots: [] }; state.students.push(s); }
    for (const k of ['name', 'enName', 'parentName', 'phone', 'birthday', 'startDate', 'school', 'level', 'notes']) s[k] = fd.get(k).trim();
    s.billing = fd.get('billing'); s.units = Number(fd.get('units'));
    s.fee = num(fd, 'fee');
    if (s.billing === 'per') s.halfFee = fd.get('halfFee') === '' ? null : num(fd, 'halfFee');
    else {
      Object.assign(s, { packageSize: num(fd, 'packageSize'), packageFee: num(fd, 'packageFee'), payWhen: fd.get('payWhen') });
      if (s.payWhen === 'before') s.remindAt = num(fd, 'remindAt');
    }
    s.slots = $$('.slot', sheet).map(r => {
      const weekday = +$('[data-day]', r).value, time = readTime(r), keep = r.dataset.id && +r.dataset.wd === weekday;
      return { id: keep ? r.dataset.id : C.uid(), weekday, time, from: keep ? r.dataset.from : slotFrom(time) };
    });
    if (isNew && s.billing === 'package' && s.payWhen === 'before' && Number(fd.get('opening')) > 0)
      state.purchases.push({ id: C.uid(), studentId: s.id, lessons: Number(fd.get('opening')), amount: 0, date: today(), opening: true });
    const mate = student(fd.get('kin'));
    if (mate) s.familyId = mate.familyId ||= C.uid(); else delete s.familyId;
    for (const x of kin(s)) { x.parentName = s.parentName; x.phone = s.phone; } // 同一家共用聯絡資料
    sheet.close(); save(); toast('已儲存');
  },
  lesson(fd, d) {
    const l = lesson(d.id);
    l.status = fd.get('status'); l.units = Number(fd.get('units'));
    for (const k of ['progress', 'homework', 'nextNote']) l[k] = fd.get(k).trim();
    l.charge = { auto: null, yes: true, no: false }[fd.get('charge')];
    if (fd.has('fee')) l.fee = num(fd, 'fee');
    sheet.close(); save(); toast('已儲存');
  },
  present(fd, d) {
    const l = pickLesson(d, true), units = Number(fd.get('units'));
    if (l.billing === 'per') l.fee = C.refee(student(l.studentId), l, units);
    Object.assign(l, { status: 'present', units });
    sheet.close(); save(); toast('已記錄出席');
  },
  move(fd, d) {
    const date = fd.get('date'), time = readTime($('#at'));
    if (C.dayItems(state, date).some(x => x.student.id === d.sid && x.time === time)) return toast('這個時間已經有課了');
    const n = C.moveLesson(state, pickLesson(d, true), date, time, Number(fd.get('units')), today());
    sheet.close(); save(); toast(`已調到 ${when(n)}`);
  },
  import(fd, d) {
    const on = fd.getAll('on').map(Number);
    if (!on.length) return toast('請至少勾選一位學生');
    const miss = on.filter(i => !sameName(d.list[i]) && !(Number(fd.get('fee-' + i)) > 0));
    if (miss.length) return toast(`請填每堂價錢：${miss.map(i => d.list[i].name).join('、')}`);
    const made = new Map(); let added = 0, updated = 0;
    for (const i of on) {
      const x = d.list[i], { ex, add } = importPlan(x);
      const slots = $$(`.imp[data-i="${i}"] .imp-t`, sheet).map(r => ({ wd: $('[data-wd]', r).value, time: readTime(r) }))
        .filter((r, k, a) => r.wd !== '' && a.findIndex(o => o.wd === r.wd) === k)
        .map(r => ({ id: C.uid(), weekday: +r.wd, time: r.time, from: slotFrom(r.time) }));
      let s = ex;
      if (ex) { ex.slots.push(...slots.filter(n => !ex.slots.some(o => o.weekday === n.weekday))); updated++; }
      else {
        const fee = num(fd, 'fee-' + i);
        s = { id: C.uid(), name: x.name, enName: x.enName, birthday: x.birthday, startDate: x.startDate || today(), notes: x.notes,
          parentName: '', phone: '', school: '', level: '', units: 1, billing: fd.get('bill-' + i), fee, halfFee: null,
          packageSize: 10, packageFee: fee * 10, payWhen: 'after', remindAt: 1, slots };
        state.students.push(s); added++;
      }
      made.set(i, s);
      for (const l of add) state.lessons.push(C.newLesson(s, l.date, s.slots.find(o => o.weekday === C.weekdayOf(l.date))?.time || '', 'present', null, l.units));
    }
    for (const k of fd.getAll('fam')) {
      const ss = d.fams[k].map(i => made.get(i)).filter(Boolean), id = ss.find(s => s.familyId)?.familyId || C.uid();
      if (ss.length > 1) ss.forEach(s => s.familyId = id);
    }
    sheet.close(); view = { ...freshView(), tab: 'students' }; save(); scrollTo(0, 0);
    toast([added && `新增 ${added} 位`, updated && `更新 ${updated} 位`].filter(Boolean).join('、') + '學生');
  },
  review(fd, d) {
    for (const id of d.ids) Object.assign(lesson(id), { status: fd.get('s-' + id), auto: false });
    sheet.close(); save();
    if (d.key && group(d.key)) notifyForm(d.key); else toast('核對完成');
  },
  'add-lesson'(fd) {
    const date = fd.get('date'), future = date > today();
    const want = [{ sid: fd.get('sid'), time: readTime($('#at')), units: Number(fd.get('units')) },
      ...$$('.kin', sheet).filter(k => $('[data-kin]', k).checked).map(k => ({ sid: k.dataset.sid, time: readTime(k), units: Number(fd.get('u-' + k.dataset.sid)) }))];
    const made = [];
    for (const w of want) {
      const same = C.dayItems(state, date).find(x => x.student.id === w.sid && x.time === w.time && x.lesson?.status !== 'moved');
      if (same && (same.lesson || future)) return toast(`${student(w.sid).name} 這個時間已經有課了`);
      made.push(C.newLesson(student(w.sid), date, w.time, future ? 'planned' : 'present', same?.slotId ?? null, w.units));
    }
    state.lessons.push(...made); view.date = date; sheet.close(); save(); toast(`已加入 ${made.length} 堂課`);
  },
  buy(fd, d) {
    state.purchases.push({ id: C.uid(), studentId: d.id, lessons: Number(fd.get('lessons')), amount: num(fd, 'amount'), date: fd.get('date') });
    sheet.close(); save(); toast('已記錄續繳');
  },
  adjust(fd, d) {
    Object.assign(bill(d.id, d.month, 'per'), { adjust: num(fd, 'adjust'), adjustNote: fd.get('adjustNote').trim() });
    save(); toast('已儲存');
    if (d.back && group(d.back)) notifyForm(d.back); else sheet.close(); // 從通知畫面來的，改完回到通知預覽
  },
  collect(fd, d) {
    const picked = fd.getAll('i').map(i => d.items[i]);
    if (!picked.length) return toast('請至少勾選一項');
    for (const x of picked) {
      if (x.type === 'per') Object.assign(bill(x.student, d.month, 'per'), { paid: C.perBill(state, student(x.student), d.month).amount, paidAt: today() });
      else state.purchases.push({ id: C.uid(), studentId: x.student, lessons: x.lessons, amount: x.amount, date: today() });
    }
    sheet.close(); save(); toast('已記錄收款');
  },
  checkins(fd, d) {
    const picked = fd.getAll('i').map(Number);
    K.applyCheckins(state, d.plans, picked, today());
    save(); checkinsDone(d.plans, picked);
  },
  async notify() {
    const files = [notifyFile, ...proofs.files.map(p => p.file)];
    if (!navigator.canShare({ files })) return toast('無法一次分享，請先移除簽到證明，再分別傳送');
    try { await navigator.share({ files }); setProofs(''); markTold(); }
    catch (e) { if (e.name !== 'AbortError') toast('無法分享，請改用下載圖片'); }
  },
};

const acts = {
  tab({ v, month }) { view = { ...freshView(), tab: v, month: month || null }; render(); scrollTo(0, 0); },
  day({ v }) { view.date = v; render(); },
  'back-cal'() { view.tab = 'cal'; render(); scrollTo(0, 0); },
  cal({ v }) { view.cal = v; render(); },
  'cal-view'({ v }) { state.settings.calView = v; save(); },
  'goto-day'({ v }) { if (view.tab !== 'cal') view.cal = null; view.tab = 'today'; view.date = v; render(); scrollTo(0, 0); },
  month({ v }) { view.tab = 'fees'; view.month = v; render(); scrollTo(0, 0); },
  'fee-student'({ id }) { view.feeStudent = id; render(); scrollTo(0, 0); },
  'fee-view'({ v }) { state.settings.feeView = v; const y = scrollY; save(); scrollTo(0, y); },
  mark(d) {
    if (d.v === 'present') return presentForm(d);
    pickLesson(d, true).status = d.v; save(); toast('已記錄' + C.STATUS[d.v]);
  },
  move(d) { moveForm(d); },
  'undo-move'({ id }) {
    if (!confirm('取消這次調課？新時段會刪除，原時段恢復（若已過去，會算曠課）。')) return;
    C.undoMove(state, lesson(id), today()); sheet.close(); save();
  },
  review() { reviewForm(C.toReview(state)); },
  'edit-lesson'({ id }) { lessonForm(lesson(id)); },
  'del-lesson'({ id }) {
    const l = lesson(id);
    if (!confirm(l.slotId && l.date < today() ? '清除後，這堂會算曠課並計費。\n不收費請改選「請假」。確定清除？' : '確定刪除這筆上課紀錄？')) return;
    C.clearLesson(state, l, today()); sheet.close(); save();
  },
  'add-lesson': addLessonForm,
  pick({ id }) { pickStudent(id); },
  'open-student'({ id }) { view.student = id; render(); scrollTo(0, 0); },
  'edit-student'({ id }) { studentForm(id && student(id)); },
  'toggle-archived'() { view.showArchived = !view.showArchived; $('#slist').innerHTML = studentList(); },
  'add-slot'() { $('#slots').insertAdjacentHTML('beforeend', slotRow()); },
  'del-slot'(_, el) { el.closest('.slot').remove(); },
  archive({ id }) {
    const s = student(id); s.archived = !s.archived;
    if (!s.archived) { // 中間停掉的日子不算曠課
      s.slots.forEach(x => x.from = slotFrom(x.time));
      state.lessons = state.lessons.filter(l => l.studentId !== id || l.status !== 'planned' || l.date >= today());
    }
    sheet.close(); save(); toast(s.archived ? '已結束，紀錄仍保留' : '已恢復');
  },
  'del-student'({ id }) {
    if (!confirm(`確定永久刪除「${student(id).name}」和所有上課、學費紀錄？\n刪除後無法復原。若只是不上了，請用「結束上課」。`)) return;
    state.students = state.students.filter(s => s.id !== id);
    state.lessons = state.lessons.filter(l => l.studentId !== id);
    state.purchases = state.purchases.filter(p => p.studentId !== id);
    for (const k of Object.keys(state.bills)) if (k.startsWith(id + '|')) delete state.bills[k];
    view.student = null; sheet.close(); save();
  },
  notify({ key }) {
    const g = group(key), ls = C.toReview(state, g.members.map(m => m.student.id), g.month);
    if (ls.length) reviewForm(ls, key); else notifyForm(key);
  },
  'add-proof'() {
    pickFile('image/*', async f => {
      const url = URL.createObjectURL(f), img = new Image(); img.src = url;
      try { await img.decode(); } catch { URL.revokeObjectURL(url); return toast('這不是圖片，請重新選擇'); }
      proofs.files.push({ file: f, url }); paintProofs();
    });
  },
  'del-proof'({ i }) { setProofs(proofs.key, proofs.files.filter((_, k) => k !== +i)); paintProofs(); },
  'dl-notice'() { download(notifyFile); toast('已下載圖片'); },
  told: markTold,
  async copy() {
    const ta = $('[name=msg]', sheet);
    try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
    toast('已複製');
  },
  collect({ key }) { if (!group(key).items.length) return toast('目前沒有要收的學費'); collectForm(key); },
  unpaid({ id }) { if (!confirm('取消這筆收款紀錄？')) return; Object.assign(bill(id, view.month, 'per'), { paid: 0, paidAt: '' }); save(); },
  adjust({ id, back }) {
    const b = state.bills[C.billKey(id, view.month, 'per')] || {};
    openSheet('adjust', `<h1>調整 ${esc(student(id).name)} 的學費</h1><label>調整金額（折扣填負數，例如 -200）<input name="adjust" type="number" step="1" value="${b.adjust || 0}" required></label>
    <label>說明（會寫在通知裡）<input name="adjustNote" value="${esc(b.adjustNote)}" placeholder="例：教材費、優惠"></label>${back ? `<div class="foot btns"><button type="button" data-act="notify" data-key="${back}">返回</button><button class="primary">儲存</button></div>` : foot('儲存')}`, { id, month: view.month, back });
  },
  buy({ id }) {
    const s = student(id), p = C.packageNotice(state, s, C.monthOf(today()));
    // 上完再繳：預設收已上完、還沒繳的堂數（不滿一期就按比例）
    const n = p.after && p.owed ? p.owed : s.packageSize || '', amt = p.after && p.owed ? Math.round(p.owed / p.size * (s.packageFee || 0)) : s.packageFee || '';
    openSheet('buy', `<h1>${esc(s.name)} ${p.after ? '收學費' : '續繳'}</h1><label>收款日<input name="date" type="date" value="${today()}" required></label>
    <div class="cols"><label>堂數<input name="lessons" type="number" inputmode="decimal" min="0.5" step="0.5" value="${n}" required></label><label>金額（元）<input name="amount" type="number" inputmode="numeric" min="0" step="1" value="${amt}" required></label></div>${foot('記錄')}`, { id });
  },
  'del-buy'({ id }) { if (!confirm('刪除這筆繳費紀錄？已繳堂數會跟著減少。')) return; state.purchases = state.purchases.filter(p => p.id !== id); save(); },
  close() { sheet.close(); },
  theme({ v }) { state.settings.theme = { preset: v }; applyTheme(); const y = scrollY; save(); scrollTo(0, y); },
  auto({ v }) { state.settings.autoExport = v; const y = scrollY; save(); scrollTo(0, y); },
  photo({ v }) {
    pickFile('image/*', async f => {
      try { await setPhoto(v, await shrink(f, v)); const y = scrollY; render(); scrollTo(0, y); toast('照片已更新'); }
      catch { toast('這張照片無法使用，請換一張'); }
    });
  },
  async 'del-photo'({ v }) { if (!confirm('移除這張照片？')) return; try { await setPhoto(v, ''); render(); } catch { toast('移除失敗，請再試一次'); } },
  export: exportFiles,
  scan: scanForm,
  'roster-file': rosterFile,
  'checkin-file'() { stopScan(); pickFile('.json,application/json', readCheckinFile); },
  'kiosk-setup'() { pickFile('.json,application/json', f => Kiosk.setup(f, kioskUI, state.students.length > 0)); },
  import() { pickFile('.xlsx,.csv', readRoster); },
  restore() {
    pickFile('.json,application/json', async f => {
      let s;
      try { s = JSON.parse(await f.text()); if (!C.isState(s)) throw 0; }
      catch { return alert('這不是有效的備份檔，資料沒有變動。'); }
      if (!confirm(`備份裡有 ${s.students.length} 位學生、${s.lessons.length} 筆上課紀錄。\n還原後會取代目前所有資料，確定嗎？`)) return;
      const old = state, pics = s.photos; delete s.photos;
      state = C.upgrade(s);
      state.settings.absentThru = ''; // 備份之後到今天的課不自動算曠課
      C.autoAbsent(state, today());
      if (!persist()) { state = old; return; }
      view = freshView(); applyTheme(); render(); toast('還原完成');
      try { if (pics) { for (const k of Object.keys(photos)) await setPhoto(k, photoOk(pics[k]) ? pics[k] : ''); render(); } }
      catch { toast('資料已還原，但照片沒有還原'); }
    });
  },
};

document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && !el.disabled) acts[el.dataset.act](el.dataset, el); });
document.addEventListener('submit', e => { const f = forms[e.target.dataset.form]; if (!f) return; e.preventDefault(); f(new FormData(e.target), sheet._data || {}); });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.name === 'find') findList(t.value);
  else if (t.name === 'sq') { view.q = t.value; $('#slist').innerHTML = studentList(); }
  else if (t.form?.dataset.form === 'student' && ['fee', 'packageSize', 'packageFee'].includes(t.name)) {
    const pf = t.form.elements.packageFee;
    if (t.name === 'packageFee') delete pf.dataset.auto;
    else if ('auto' in pf.dataset) pf.value = (+t.form.elements.fee.value || 0) * (+t.form.elements.packageSize.value || 0) || '';
  }
  else if (t.matches('[data-color]')) applyTheme({ preset: 'custom', accent: $('[name=accent]').value, bg: $('[name=bg]').value });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.name !== 'find' || e.isComposing) return;
  e.preventDefault(); $('#found [data-act=pick]')?.click();
});
document.addEventListener('change', e => {
  const t = e.target, form = t.closest('form')?.dataset.form;
  if (t.matches('[data-h]')) { const m = $('[data-m]', t.parentNode); if (t.value && !m.value) m.value = '00'; } // 選了小時，分預設 00
  else if (t.matches('[data-m]')) { const x = $('[data-mx]', t.parentNode); x.hidden = x.disabled = t.value !== 'x'; if (!x.hidden) x.focus(); }
  else if (t.name === 'billing' || t.name === 'payWhen') syncBilling();
  else if (form === 'lesson' && t.name === 'units') refee(Number(t.value));
  else if (form === 'move' && t.name === 'date') $('#busy').textContent = t.value ? busy(t.value) : '';
  else if (form === 'add-lesson' && t.name === 'sid') pickStudent(t.value);
  else if (t.matches('[data-kin]')) {
    const body = $('.kin-body', t.closest('.kin')); body.hidden = !t.checked;
    $('.kin-time', body).innerHTML = t.checked ? timeField(readTime($('#at'))) : '';
  } else if (t.name === 'kin' && t.value) {
    const m = student(t.value), f = t.form.elements;
    f.parentName.value = m.parentName || f.parentName.value; f.phone.value = m.phone || f.phone.value;
  } else if (form === 'collect') $('#sum').textContent = C.money($$('[name=i]:checked', sheet).reduce((n, i) => n + +i.dataset.amount, 0));
  else if (form === 'settings') { state.settings[t.name] = t.value.trim(); if (persist()) toast('已儲存'); }
  else if (t.matches('[data-color]')) { state.settings.theme = { preset: 'custom', accent: $('[name=accent]').value, bg: $('[name=bg]').value }; applyTheme(); const y = scrollY; save(); scrollTo(0, y); }
});
addEventListener('storage', e => { if (e.key === KEY && !Kiosk.active()) { state = load(); if (sheet.open) sheet.close(); applyTheme(); render(); } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden || today() === lastToday || Kiosk.active()) return;
  lastToday = today();
  checkAbsent();
  if (!sheet.open) { view = freshView(); render(); weekly(); } // 隔天再開，回到今日
});

const kioskUI = { applyTheme, colors, toast, pickFile, download, esc };
if (Kiosk.active()) Kiosk.start(kioskUI); // 簽到 iPad：只顯示簽到畫面
else {
  applyTheme();
  checkAbsent();
  render();
  loadPhotos().then(() => { if (view.tab === 'today' || view.tab === 'settings') render(); }).catch(() => {}).finally(weekly);
}
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
