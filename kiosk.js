// 簽到 iPad：學生點名字、手寫簽名。其他功能要輸入老師密碼（和 iPad 開機密碼分開）。
// 這台只存名字、上課時間、簽到紀錄與簽名，沒有學費和家長資料。
import * as C from './core.js';
import * as K from './checkin.js';
import qrcode from './vendor/qrcode.js';
import { drawProof } from './proof-image.js';

const KEY = 'piano-checkin', IDLE = 3 * 60e3;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const today = () => C.ymd(new Date());
const nowHM = () => new Date().toTimeString().slice(0, 5);
const dayName = d => `${C.shortDate(d)}（${C.WEEK[C.weekdayOf(d)]}）`;
const BY = { student: '學生本人', parent: '家長代簽' };

let ui, ks, view = 'main', open = false, idleTimer, qrTimer, qrState = { sig: '', svgs: [], i: 0 }, proofFile = null, proofUrl = '';
const main = () => $('#main'), sheet = () => $('#sheet');
export const active = () => !!read();
function read() { try { const s = JSON.parse(localStorage.getItem(KEY)); return s?.v === 1 && K.isRoster(s.roster) && s.pass?.hash ? s : null; } catch { return null; } }
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(ks)); return true; }
  catch { alert('儲存失敗，這次的簽到沒有存下來。'); return false; }
}

// ── 簽名存在這台 iPad 的 IndexedDB ──
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('piano-signs', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('signs');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction('signs', mode), req = fn(tx.objectStore('signs'));
    tx.oncomplete = () => { d.close(); ok(req?.result); };
    tx.onerror = tx.onabort = () => { d.close(); no(tx.error); };
  });
}
const getSign = id => run('readonly', s => s.get(id));
const putSign = (id, v) => run('readwrite', s => s.put(v, id));
const delSign = id => run('readwrite', s => s.delete(id));
const signOk = v => typeof v === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v);

// 超過保留期限的簽到和簽名刪掉
async function purge() {
  const cut = C.addDays(today(), -Math.round((ks.keep || 12) * 30.44)), old = ks.recs.filter(r => r.date < cut);
  if (!old.length) return;
  ks.recs = ks.recs.filter(r => r.date >= cut); persist();
  for (const r of old) await delSign(r.id).catch(() => {});
}

// ── 設定成簽到 iPad（在一般畫面的「設定」按） ──
export async function setup(f, helpers, hasData) {
  if (hasData) return alert('這台已經有學生的學費資料，看起來是老師的 iPhone，不能設成簽到 iPad。\n請在要給學生簽到用的 iPad 上操作。');
  const r = await readRoster(f); if (!r) return;
  ui = helpers; bind();
  passForm('setup', r);
}
async function readRoster(f) {
  try { const r = JSON.parse(await f.text()); if (K.isRoster(r)) return r; } catch {}
  alert('這不是簽到名單檔。請在老師 iPhone 的「設定 → 簽到 iPad」按「產生簽到名單」，再用 AirDrop 傳過來。');
  return null;
}

export function start(helpers) {
  ui = helpers; ks = read();
  document.body.dataset.tab = 'kiosk'; $('#nav').innerHTML = '';
  ui.applyTheme(ks.roster.theme); bind();
  if (!started) {
    started = true;
    for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, poke, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) lock(); else render(); });
    setInterval(() => { if (view === 'main' && !sheet().open) render(); }, 60e3); // 換日、更新時間
  }
  purge().finally(render);
}
let bound = false, started = false;
function bind() { if (bound) return; bound = true; document.addEventListener('click', onClick); document.addEventListener('submit', onSubmit); }

// ── 鎖定 ──
function poke() { clearTimeout(idleTimer); if (open) idleTimer = setTimeout(lock, IDLE); }
function lock() {
  const was = open; open = false; view = 'main'; clearTimeout(idleTimer);
  if (sheet().open && (was || sheet().querySelector('[data-kform=sign]') === null)) sheet().close();
  render();
}
function unlock() { open = true; ks.fails = 0; ks.until = 0; persist(); poke(); view = 'teacher'; sheet().close(); render(); scrollTo(0, 0); }
const waitText = () => { const s = Math.ceil(((ks.until || 0) - Date.now()) / 1000); return s > 0 ? `輸入錯誤太多次，請 ${s >= 60 ? Math.ceil(s / 60) + ' 分鐘' : s + ' 秒'}後再試` : ''; };
function failed() { ks.fails = (ks.fails || 0) + 1; ks.until = Date.now() + K.lockMs(ks.fails); persist(); }

// ── 畫面 ──
function openSheet(name, html) { const s = sheet(); s.innerHTML = `<form data-kform="${name}">${html}</form>`; if (!s.open) s.showModal(); s.scrollTop = 0; }
const foot = (ok, extra = '') => `<div class="foot btns"><button type="button" data-k="close">取消</button>${extra}<button class="primary">${ok}</button></div>`;
const esc = v => ui.esc(v);
const student = id => ks.roster.students.find(s => s.id === id);
const nameOf = s => s ? s.name + (s.enName ? ` ${s.enName}` : '') : '（已不在名單）';

function render() {
  if (!ks) return;
  main().innerHTML = view === 'teacher' && open ? vTeacher() : view === 'all' ? vAll() : vMain();
  if (view !== 'teacher') showQR();
}
function signedCount(sid, d = today()) { return ks.recs.filter(r => r.sid === sid && r.date === d).length; }
function vMain() {
  const d = today(), items = K.rosterDay(ks.roster, d), seen = {};
  const card = x => {
    const k = seen[x.student.id] = (seen[x.student.id] || 0) + 1, done = signedCount(x.student.id) >= k;
    const last = done ? ks.recs.filter(r => r.sid === x.student.id && r.date === d)[k - 1] : null;
    return `<button class="kname ${done ? 'done' : ''}" data-k="sign" data-id="${x.student.id}"><span class="num sub">${esc(C.timeText(x.time, 1))}</span><strong>${esc(nameOf(x.student))}</strong>${done ? `<span class="tag good">✓ ${last.at} 已簽到</span>` : ''}</button>`;
  };
  return `<header class="khead"><div><p class="sub">${esc(ks.roster.studio || '鋼琴教室')}</p><h1>今天 ${dayName(d)}</h1></div><span class="big num">${nowHM()}</span></header>
  <p class="gap">請點自己的名字簽到</p>
  <div class="kgrid">${items.map(card).join('') || '<div class="empty">今天沒有排課</div>'}</div>
  <button class="wide top" data-k="all">名單上沒有我</button>
  ${qrBox()}`;
}
function vAll() {
  const list = [...ks.roster.students].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  return `<button class="link" data-k="home">‹ 回今天的名單</button><h1>所有學生</h1><p class="gap">請點自己的名字簽到</p>
  <div class="kgrid">${list.map(s => `<button class="kname" data-k="sign" data-id="${s.id}"><strong>${esc(nameOf(s))}</strong></button>`).join('')}</div>${qrBox()}`;
}
const qrBox = () => `<div class="kfoot"><button type="button" class="kqr" data-k="qr-big" aria-label="老師同步用的 QR code，點一下放大"><span id="qr"></span><span class="sub" id="qrn">老師同步用</span></button>
  <button type="button" class="kteach" data-k="teacher">老師</button></div>`;

// QR code：最近的簽到加密後放進去；資料多時分成幾張輪流顯示
async function showQR() {
  const recs = ks.recs, sig = `${today()}|${recs.length}|${recs.at(-1)?.id || ''}|${ks.roster.rid}`;
  if (qrState.sig !== sig) {
    const parts = await K.qrParts(ks.roster.key, K.packRecs(ks.roster, recs, today()));
    qrState = { sig, i: 0, svgs: parts.map(svgOf) };
  }
  clearInterval(qrTimer);
  const paint = () => {
    const el = $('#qr'); if (!el) return clearInterval(qrTimer);
    const n = qrState.svgs.length; el.innerHTML = qrState.svgs[qrState.i % n];
    $('#qrn').textContent = n > 1 ? `老師同步用 ${qrState.i % n + 1}/${n}` : '老師同步用';
    qrState.i++;
  };
  paint(); if (qrState.svgs.length > 1) qrTimer = setInterval(paint, 1300);
}
function svgOf(bytes) {
  const q = qrcode(0, 'M'); q.addData(String.fromCharCode(...bytes), 'Byte'); q.make();
  const n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// ── 學生簽名 ──
function signForm(id) {
  const s = student(id), n = signedCount(id);
  openSheet('sign', `<h1>${esc(nameOf(s))} 簽到</h1>${n ? `<p class="notice">今天已經簽到過 ${n} 次了。是同一堂課的話，請按取消。</p>` : ''}
  <fieldset><legend>誰來簽名？</legend><div class="seg">${radio('by', 'student', '學生本人', 'student')}${radio('by', 'parent', '家長代簽', 'student')}</div></fieldset>
  <div class="row between"><legend>請在下面簽名</legend><button type="button" class="link" data-k="clear-sign">重寫</button></div>
  <canvas class="pad" aria-label="簽名區"></canvas>
  ${foot('完成簽到')}`);
  sheet()._sid = id; pad($('canvas.pad', sheet()));
}
const radio = (name, v, t, cur) => `<label><input type="radio" name="${name}" value="${v}" ${v === cur ? 'checked' : ''}><span>${t}</span></label>`;
function pad(cv) {
  const r = cv.getBoundingClientRect(), k = devicePixelRatio || 1;
  cv.width = Math.round(r.width * k); cv.height = Math.round(r.height * k);
  const g = cv.getContext('2d');
  g.scale(k, k); g.lineWidth = 3.2; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#1a1a1a';
  cv._ink = 0; let last = null;
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); last = [e.offsetX, e.offsetY]; g.beginPath(); g.arc(last[0], last[1], 1.4, 0, 7); g.fillStyle = '#1a1a1a'; g.fill(); cv._ink += 1; };
  cv.onpointermove = e => {
    if (!last) return;
    g.beginPath(); g.moveTo(...last); g.lineTo(e.offsetX, e.offsetY); g.stroke();
    cv._ink += Math.hypot(e.offsetX - last[0], e.offsetY - last[1]); last = [e.offsetX, e.offsetY];
  };
  cv.onpointerup = cv.onpointercancel = () => { last = null; };
}
// 存成白底 PNG，最寬 600 像素
function signData(cv) {
  const k = Math.min(1, 600 / cv.width), o = document.createElement('canvas');
  o.width = Math.round(cv.width * k); o.height = Math.round(cv.height * k);
  const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); g.drawImage(cv, 0, 0, o.width, o.height);
  return o.toDataURL('image/png');
}

// ── 老師密碼 ──
function passForm(mode, roster) {
  const set = mode === 'setup' || mode === 'change' || mode === 'reset';
  const pw = (n, t) => `<label>${t}<input name="${n}" type="password" autocomplete="new-password" minlength="6" required></label>`;
  if (mode === 'setup') ui.applyTheme(roster.theme);
  openSheet(mode === 'unlock' ? 'unlock' : 'pass', `<h1>${{ setup: '設定老師密碼', change: '更改老師密碼', reset: '重設老師密碼', unlock: '老師密碼' }[mode]}</h1>
  ${set ? `<p class="gap">除了學生簽到，其他功能都要輸入這個密碼。<strong>請不要和 iPad 開機密碼一樣</strong>，至少 6 個字，可以用數字或英文。</p>` : ''}
  ${mode === 'reset' ? '<label>重設碼（在老師 iPhone 的「設定 → 簽到 iPad」）<input name="code" inputmode="numeric" autocomplete="off" required></label>' : ''}
  ${mode === 'unlock' ? `<p class="due" id="wait">${waitText()}</p><label>密碼<input name="pass" type="password" autocomplete="current-password" required></label>
    <button type="button" class="link" data-k="forgot">忘記密碼</button>` : pw('p1', '新密碼') + pw('p2', '再輸入一次')}
  ${mode === 'setup' ? `<p class="sub">設定完成後，這台 iPad 會變成簽到專用。名單裡有 ${roster.students.length} 位學生。</p>` : ''}
  ${foot(mode === 'unlock' ? '進入' : '儲存')}`);
  sheet()._mode = mode; sheet()._roster = roster;
}
async function savePass(fd) {
  const s = sheet(), mode = s._mode, p1 = fd.get('p1');
  if (p1 !== fd.get('p2')) return ui.toast('兩次輸入的密碼不一樣');
  if (p1.length < 6) return ui.toast('密碼至少 6 個字');
  if (/^(\d)\1+$|^(012345|123456|234567|345678|456789|654321)/.test(p1)) return ui.toast('密碼太容易猜，請換一個');
  if (mode === 'reset') {
    if (waitText()) return ui.toast(waitText());
    if (fd.get('code').trim() !== await K.resetCode(ks.roster.key)) { failed(); return ui.toast('重設碼不對'); }
  }
  const pass = await K.hashPass(p1);
  if (mode === 'setup') {
    ks = { v: 1, roster: s._roster, pass, fails: 0, until: 0, keep: 12, recs: [] };
    if (!persist()) return;
    s.close(); start(ui); ui.toast('已設成簽到 iPad');
  } else { ks.pass = pass; persist(); ui.toast('密碼已更新'); if (mode === 'reset') unlock(); else s.close(); }
}

// ── 老師畫面 ──
function vTeacher() {
  const r = ks.roster, d = today(), from = C.addDays(d, -30), recent = ks.recs.filter(x => x.date >= from).sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  const lm = C.addMonths(C.monthOf(d), -1), opts = [...r.students].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  let day = '';
  return `<div class="row between"><h1>老師</h1><button class="primary" data-k="lock">鎖定，回到簽到畫面</button></div>
  <p class="sub gap">${esc(r.studio)}　名單更新於 ${r.made.replaceAll('-', '/')}，${r.students.length} 位學生。${IDLE / 60e3} 分鐘沒有操作會自動鎖定。</p>
  <h2>簽到證明</h2>
  <form class="card" data-kform="proof">
    <label>學生<select name="sid" required><option value="">請選擇</option>${opts.map(s => `<option value="${s.id}">${esc(nameOf(s))}</option>`).join('')}</select></label>
    <div class="btns gap"><button type="button" data-k="range" data-v="${lm}">上個月</button><button type="button" data-k="range" data-v="${C.monthOf(d)}">這個月</button></div>
    <div class="cols"><label>從<input type="date" name="from" value="${lm}-01" required></label><label>到<input type="date" name="to" value="${C.monthEnd(lm)}" required></label></div>
    <div id="noproof" role="status"></div>
    <button class="wide primary">產生簽到證明</button>
    <p class="sub top">產生後按「分享」選 AirDrop，傳到老師的 iPhone，再和學費通知一起傳給家長。</p></form>
  <h2>最近 30 天的簽到</h2>
  ${recent.map(x => { const h = x.date !== day ? `<p class="sub top">${dayName(x.date)}</p>` : ''; day = x.date;
    return `${h}<div class="card row between"><span class="grow"><strong>${esc(nameOf(student(x.sid)))}</strong>　<span class="num">${x.at}</span>　<span class="sub">${BY[x.by]}</span><br><img class="ksig" data-sign="${x.id}" alt="簽名"></span>
    <button class="link danger" data-k="del-rec" data-id="${x.id}">刪除</button></div>`; }).join('') || '<p class="sub">還沒有簽到紀錄</p>'}
  <h2>簽名保留多久</h2>
  <div class="card"><div class="seg" role="group">${[6, 12, 24].map(m => `<button data-k="keep" data-v="${m}" aria-pressed="${(ks.keep || 12) === m}">${m} 個月</button>`).join('')}</div>
    <p class="sub top">超過期限的簽到和簽名會自動刪除。</p></div>
  <h2>備份簽名</h2>
  <div class="card"><p>簽名只存在這台 iPad。iPad 壞掉或清除資料，簽名就沒了，請定期備份。</p>
    <p class="sub">備份檔有加密，只有配對的 iPhone 和 iPad 打得開。</p>
    <div class="btns top"><button data-k="backup">備份簽名</button><button data-k="restore">從備份還原</button></div></div>
  <h2>更新名單</h2>
  <div class="card"><p>新增學生、改上課時間或調課後，在 iPhone 按「產生簽到名單」，用 AirDrop 傳過來，再按這裡匯入。</p>
    <button class="wide top" data-k="roster">匯入簽到名單</button></div>
  <h2>其他</h2>
  <div class="card"><p class="sub">建議打開 iPad 的「引導使用模式」（設定 → 輔助使用），學生就沒辦法離開簽到畫面或刪除 App。引導使用模式的密碼也不要和開機密碼一樣。</p>
    <div class="btns top"><button data-k="change-pass">更改老師密碼</button><button class="danger" data-k="leave">停用簽到 iPad</button></div></div>`;
}
async function loadSigns() {
  for (const img of $$('img[data-sign]')) { const v = await getSign(img.dataset.sign).catch(() => ''); if (signOk(v)) img.src = v; else img.replaceWith(Object.assign(document.createElement('span'), { className: 'sub', textContent: '（沒有簽名）' })); }
}

async function makeProof(fd) {
  const sid = fd.get('sid'), from = fd.get('from'), to = fd.get('to'), s = student(sid);
  if (from > to) return ui.toast('開始日期要在結束日期之前');
  const recs = ks.recs.filter(x => x.sid === sid && x.date >= from && x.date <= to).sort((a, b) => (a.date + a.at).localeCompare(b.date + b.at));
  const none = $('#noproof'); none.innerHTML = '';
  if (!recs.length) {
    const last = ks.recs.filter(x => x.sid === sid).map(x => x.date).sort().at(-1), m = last?.slice(0, 7);
    none.innerHTML = `<div class="notice row between"><span>${esc(nameOf(s))} 在 ${from.replaceAll('-', '/')}～${to.replaceAll('-', '/')} 沒有簽到紀錄。${last ? `<br>最近一次簽到是 ${last.replaceAll('-', '/')}。` : '這位學生還沒有簽到過。'}</span>${last ? `<button type="button" class="link" data-k="range" data-v="${m}">改選 ${+m.slice(5)} 月</button>` : ''}</div>`;
    return;
  }
  const rows = [];
  for (const x of recs) {
    const v = await getSign(x.id).catch(() => ''); let img = null;
    if (signOk(v)) { img = new Image(); img.src = v; await img.decode().catch(() => { img = null; }); }
    rows.push({ date: x.date.replaceAll('-', '/'), week: '星期' + C.WEEK[C.weekdayOf(x.date)], at: x.at, by: BY[x.by], img });
  }
  const cv = drawProof({ studio: ks.roster.studio, teacher: ks.roster.teacher, name: nameOf(s), from, to, made: today(), rows }, ui.colors(ks.roster.theme));
  const blob = await new Promise(ok => cv.toBlob(ok, 'image/png'));
  if (!blob) return ui.toast('圖片產生失敗，請再試一次');
  if (!open) return; // 產生途中已鎖定，不要把簽名顯示給學生看
  proofFile = new File([blob], `簽到紀錄-${s.name.replace(/[\\/:*?"<>|]/g, '')}-${from}-${to}.png`, { type: 'image/png' });
  URL.revokeObjectURL(proofUrl); proofUrl = URL.createObjectURL(blob);
  const can = !!navigator.canShare?.({ files: [proofFile] });
  openSheet('proof-done', `<h1>簽到證明</h1><p class="sub gap">${esc(nameOf(s))}，${recs.length} 次簽到</p><img class="preview" src="${proofUrl}" alt="簽到證明圖片">
  <div class="foot btns"><button type="button" data-k="close">關閉</button>${can ? '<button type="button" data-k="dl-proof">下載</button><button type="button" class="primary" data-k="share-proof">分享（AirDrop）</button>' : '<button type="button" class="primary" data-k="dl-proof">下載圖片</button>'}</div>`);
}

async function share(file) {
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return true; }
    ui.download(file); return true;
  } catch (e) { if (e.name !== 'AbortError') ui.toast('無法分享，請改用下載'); return false; }
}
async function backup() {
  const signs = {};
  for (const r of ks.recs) { const v = await getSign(r.id).catch(() => ''); if (signOk(v)) signs[r.id] = v; }
  const data = await K.sealText(ks.roster.key, JSON.stringify({ recs: ks.recs, signs }));
  const file = new File([JSON.stringify({ kind: 'piano-sign-backup', v: 1, made: today(), count: ks.recs.length, data })], `簽名備份-${today()}.json`, { type: 'application/json' });
  if (await share(file)) ui.toast('備份完成');
}
async function restore(f) {
  let b;
  try { const o = JSON.parse(await f.text()); if (o.kind !== 'piano-sign-backup') throw 0; b = JSON.parse(await K.unsealText(ks.roster.key, o.data)); }
  catch { return alert('這個備份檔打不開。只能還原同一組 iPhone 和 iPad 配對時做的備份。'); }
  const ok = r => r && typeof r.id === 'string' && student(r.sid) !== undefined && /^\d{4}-\d\d-\d\d$/.test(r.date) && /^\d\d:\d\d$/.test(r.at) && r.by in BY;
  const add = (b.recs || []).filter(r => ok(r) && !ks.recs.some(x => x.id === r.id));
  if (!confirm(`備份裡有 ${b.recs?.length || 0} 筆簽到，其中 ${add.length} 筆這台沒有，要加回來嗎？`)) return;
  for (const r of add) if (signOk(b.signs?.[r.id])) await putSign(r.id, b.signs[r.id]);
  ks.recs.push(...add); persist(); render(); loadSigns(); ui.toast(`已還原 ${add.length} 筆`);
}

// ── 操作 ──
const acts = {
  close() { sheet().close(); },
  home() { view = 'main'; render(); scrollTo(0, 0); },
  all() { view = 'all'; render(); scrollTo(0, 0); },
  sign({ id }) { signForm(id); },
  'clear-sign'() { pad($('canvas.pad', sheet())); },
  'qr-big'(_, el) { el.classList.toggle('big'); },
  teacher() { if (open) { view = 'teacher'; render(); loadSigns(); scrollTo(0, 0); } else passForm('unlock'); },
  forgot() {
    if (!confirm('忘記密碼時，可以用老師 iPhone 上的重設碼設定新密碼，簽到紀錄和簽名都會保留。\n\n重設碼在 iPhone 的鋼琴課 App：設定 → 簽到 iPad → iPad 忘記老師密碼。要現在重設嗎？')) return;
    passForm('reset');
  },
  lock,
  range({ v }) { const f = $('[data-kform=proof]'); f.elements.from.value = v + '-01'; f.elements.to.value = C.monthEnd(v) < today() ? C.monthEnd(v) : today(); $('#noproof').innerHTML = ''; },
  'dl-proof'() { ui.download(proofFile); ui.toast('已下載圖片'); },
  async 'share-proof'() { if (await share(proofFile)) sheet().close(); },
  async 'del-rec'({ id }) {
    const r = ks.recs.find(x => x.id === id);
    if (!confirm(`刪除 ${nameOf(student(r.sid))} ${dayName(r.date)} ${r.at} 的簽到和簽名？\n刪除後無法復原。若 iPhone 已經讀取過，iPhone 上的出席紀錄不會跟著改。`)) return;
    ks.recs = ks.recs.filter(x => x !== r); persist(); await delSign(id).catch(() => {}); const y = scrollY; render(); loadSigns(); scrollTo(0, y);
  },
  keep({ v }) { ks.keep = +v; persist(); purge().finally(() => { const y = scrollY; render(); loadSigns(); scrollTo(0, y); }); ui.toast(`簽名保留 ${v} 個月`); },
  backup,
  restore() { ui.pickFile('.json,application/json', restore); },
  roster() {
    ui.pickFile('.json,application/json', async f => {
      const r = await readRoster(f); if (!r) return;
      if (r.made < ks.roster.made && !confirm('這份名單比目前用的還舊，確定要換嗎？')) return;
      ks.roster = r; persist(); ui.applyTheme(r.theme); render(); loadSigns(); ui.toast(`名單已更新，${r.students.length} 位學生`);
    });
  },
  'change-pass'() { passForm('change'); },
  async leave() {
    if (!confirm('停用後，這台 iPad 上的名單、簽到紀錄和所有簽名都會刪除，無法復原。\n請先用 iPhone 讀取簽到，並備份簽名。確定停用嗎？')) return;
    if (prompt('請輸入「停用」兩個字確認') !== '停用') return;
    localStorage.removeItem(KEY);
    await new Promise(ok => { const r = indexedDB.deleteDatabase('piano-signs'); r.onsuccess = r.onerror = r.onblocked = ok; });
    location.reload();
  },
};
function onClick(e) {
  const el = e.target.closest('[data-k]');
  if (!el || el.disabled) return;
  // 學生能用的只有簽到、看全部名單、放大 QR code、輸入老師密碼
  if (!open && !['close', 'home', 'all', 'sign', 'clear-sign', 'qr-big', 'teacher', 'forgot'].includes(el.dataset.k)) return;
  acts[el.dataset.k](el.dataset, el);
}
async function onSubmit(e) {
  const f = e.target, name = f.dataset.kform; if (!name) return;
  e.preventDefault();
  if (!open && !(name === 'sign' || name === 'unlock' || name === 'pass' && ['setup', 'reset'].includes(sheet()._mode))) return;
  const fd = new FormData(f), btn = $('button.primary:not([type=button])', f) || $('button:not([type=button])', f);
  if (btn) btn.disabled = true;
  try { await forms[name](fd); } finally { if (btn) btn.disabled = false; }
}
const forms = {
  async sign(fd) {
    const cv = $('canvas.pad', sheet()), sid = sheet()._sid;
    if ((cv._ink || 0) < 25) return ui.toast('請先在框框裡簽名');
    const rec = { id: C.uid(), sid, date: today(), at: nowHM(), by: fd.get('by') };
    try { await putSign(rec.id, signData(cv)); } catch { return alert('簽名存不下來，請再試一次。'); }
    ks.recs.push(rec);
    if (!persist()) { ks.recs.pop(); delSign(rec.id).catch(() => {}); return; }
    sheet().close(); view = 'main'; render(); scrollTo(0, 0);
    ui.toast(`${student(sid).name} 簽到完成，謝謝！`);
  },
  async unlock(fd) {
    if (waitText()) { $('#wait').textContent = waitText(); return; }
    if (await K.checkPass(fd.get('pass'), ks.pass)) { unlock(); loadSigns(); }
    else { failed(); $('#wait').textContent = waitText() || '密碼不對'; $('[name=pass]', sheet()).value = ''; }
  },
  pass: savePass,
  proof: makeProof,
  'proof-done'() {},
};
