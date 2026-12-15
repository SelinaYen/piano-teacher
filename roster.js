// 讀取老師自己的名冊（Excel 或 CSV），轉成要新增的學生。純邏輯，不碰畫面。
// 名冊格式：星期標題列（Mon. / 週一…），下面每列一位學生「中文名/英文名 (生日)」，* 代表按月結算；
// 標題列的 1、2、3…、加課欄是已上完、還沒結算的課（12/3、12/7(半)），沒有標題的欄位填了日期也算；「起始日」欄放開始上課日與備註。

// ── 檔案 ──
export function parseCsv(text) {
  const rows = [[]]; let cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter(r => r.some(x => x.trim()));
}

const u16 = (b, i) => b[i] | b[i + 1] << 8, u32 = (b, i) => (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0;
async function unzip(buf) {
  const b = new Uint8Array(buf), out = {}, dec = new TextDecoder();
  let e = b.length - 22;
  while (e >= 0 && u32(b, e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('不是 Excel 檔');
  for (let n = u16(b, e + 10), p = u32(b, e + 16); n--;) {
    const method = u16(b, p + 10), size = u32(b, p + 20), nl = u16(b, p + 28), name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    const lh = u32(b, p + 42), start = lh + 30 + u16(b, lh + 26) + u16(b, lh + 28), raw = b.subarray(start, start + size);
    out[name] = method === 0 ? raw : method === 8 ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : null;
    p += 46 + nl + u16(b, p + 30) + u16(b, p + 32);
  }
  return out;
}
const unxml = s => s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (_, k, d, h) =>
  d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[k.toLowerCase()]);
const texts = x => [...x.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1])).join('');
const colIdx = ref => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// 回傳所有工作表的列；數字儲存格回傳 { num }（日期在 Excel 裡是數字）
export async function readXlsx(buf) {
  const f = await unzip(buf), dec = new TextDecoder(), str = k => f[k] ? dec.decode(f[k]) : '';
  const shared = [...str('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  const sheets = Object.keys(f).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
  return sheets.flatMap(k => [...str(k).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map(r => {
    const row = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attr = c[1], body = c[2] || '', ref = attr.match(/\br="([A-Z]+)\d+"/), t = attr.match(/\bt="(\w+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const val = t === 's' ? shared[+v] ?? '' : t === 'inlineStr' ? texts(body) : t === 'str' ? unxml(v ?? '') : t === 'b' || t === 'e' ? ''
        : v != null && v !== '' ? { num: +v } : '';
      row[ref ? colIdx(ref[1]) : row.length] = val;
    }
    return Array.from(row, x => x ?? '');
  })).filter(r => r.some(x => typeof x === 'object' || String(x).trim()));
}

// ── 判讀 ──
const pad = n => String(n).padStart(2, '0');
const DAYS = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 0 }, ZH = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
export function weekdayOf(text) {
  const s = text.normalize('NFKC').trim().toLowerCase();
  const en = s.match(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?(?:\s|\(|$)/);
  if (en) return DAYS[en[1]];
  const zh = s.match(/^(?:週|周|星期|禮拜)([一二三四五六日天])(?:\s|\(|$)/);
  return zh ? ZH[zh[1]] : null;
}
const serial = n => { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const ok = (y, m, d) => { const t = new Date(y, m - 1, d); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d; };

// 上課日期：12/3、12/7(半)、2026/12/3；沒寫年份就當今年，晚於今天算去年
export function lessonDate(v, today) {
  if (typeof v === 'object') return v.num > 20000 && v.num < 80000 ? { date: serial(v.num), units: 1 } : null;
  const s = String(v).normalize('NFKC'), half = /半/.test(s);
  let m = s.match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/), y, mo, d;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/(\d{1,2})[/.-](\d{1,2})/))) {
    [mo, d] = [+m[1], +m[2]]; y = +today.slice(0, 4);
    if (`${y}-${pad(mo)}-${pad(d)}` > today) y--;
  } else return null;
  return ok(y, mo, d) ? { date: `${y}-${pad(mo)}-${pad(d)}`, units: half ? 0.5 : 1 } : null;
}

// 「中文名/英文名 (2017/12/24)*」
export function parseName(text) {
  let s = String(text).normalize('NFKC').replace(/\s+/g, ' ').trim();
  const star = /\*/.test(s); s = s.replace(/\*/g, ' ');
  let birthday = '';
  s = s.replace(/\(?\s*(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})\s*\)?/, (all, y, m, d) => {
    if (ok(+y, +m, +d)) birthday = `${y}-${pad(m)}-${pad(d)}`;
    return ' ';
  }).replace(/\(\s*\)/g, ' ');
  const [zh, ...en] = s.split('/');
  return { name: zh.trim(), enName: en.join('/').trim(), birthday, star };
}

// 「起始日」欄：開頭的日期是開始上課日；調整後的價錢取最後一個「調…1300」
export function parseStart(v) {
  if (typeof v === 'object') return { startDate: v.num > 20000 && v.num < 80000 ? serial(v.num) : '', notes: '', fee: null };
  const s = String(v).normalize('NFKC').trim();
  if (!s || /^(true|false)$/i.test(s)) return { startDate: '', notes: '', fee: null };
  const m = s.match(/^(\d{4})[/.-](\d{1,2})(?:[/.-](\d{1,2}))?/);
  const startDate = m && ok(+m[1], +m[2], +(m[3] || 1)) ? `${m[1]}-${pad(m[2])}-${pad(m[3] || 1)}` : '';
  // 價錢：不是年份、不是日期一部分的 3～4 位數，取最後一個
  const fees = [...s.matchAll(/(?<![\d/.-])(\d{3,4})(?![\d/.-]|\s*[年月])/g)].map(x => +x[1]).filter(n => n < 1900 || n > 2100);
  return { startDate, notes: s, fee: fees.length ? fees.at(-1) : null };
}

const dateLike = v => typeof v === 'object' ? v.num > 20000 && v.num < 80000
  : /^(\d{4}[/.-])?\d{1,2}[/.-]\d{1,2}\s*(\(?半\)?)?$/.test(String(v ?? '').normalize('NFKC').trim());
const cellText = v => typeof v === 'object' ? String(v.num) : String(v ?? '').normalize('NFKC').trim();

export function parseRoster(rows, today) {
  let head = -1, dateCols = [], extra = -1, start = -1, total = -1, weekday = null;
  const out = [];
  rows.forEach((r, i) => {
    const t = r.map(cellText);
    // 標題列：有「起始日」或 1、2、3… 欄
    if (head < 0 && (t.includes('起始日') || t.filter(x => /^[1-9]$/.test(x)).length >= 2)) {
      head = i;
      t.forEach((x, c) => {
        const k = x.replace(/\s/g, '');
        if (c && (/^[1-9]\d?$/.test(k) || k === '加課')) dateCols.push(c);
        else if (k === '其他') extra = c;
        else if (k === '起始日') start = c;
        else if (/^(total|總計|合計)$/i.test(k)) total = c;
      });
      return;
    }
    if (!t[0]) return;
    const wd = weekdayOf(t[0]);
    if (wd !== null) { weekday = wd; return; }
    if (/^[\d\s]*$/.test(t[0]) || t[0].replace(/\s/g, '') === '姓名') return;
    const p = parseName(r[0]);
    if (!p.name && !p.enName) return;
    const st = start >= 0 ? parseStart(r[start]) : { startDate: '', notes: '', fee: null };
    // 標題寫 1、2、3… 的欄位一定是上課日期；其他欄位（其他、Total、起始日除外）看起來像日期也算
    const cols = r.map((_, c) => c).filter(c => c && c !== extra && c !== start && c !== total && (dateCols.includes(c) || dateLike(r[c])));
    const lessons = cols.map(c => r[c] === '' || r[c] == null ? null : lessonDate(r[c], today)).filter(Boolean);
    const bad = cols.map(c => cellText(r[c])).filter((x, k) => x && !lessonDate(r[cols[k]], today));
    const other = extra >= 0 ? cellText(r[extra]) : '';
    const notes = [st.notes, other && `其他：${other}`, bad.length && `無法判讀的上課日期：${bad.join('、')}`].filter(Boolean).join('\n');
    out.push({ ...p, name: p.name || p.enName, enName: p.name ? p.enName : '', weekday, billing: p.star ? 'per' : 'package',
      fee: st.fee, startDate: st.startDate, notes, lessons });
  });
  return merge(out);
}

// 同一位學生列在好幾個星期（例如週一、週五各上一次），併成一位；未結算的課依日期排序，同一天只算一次
function merge(list) {
  const map = new Map();
  for (const x of list) {
    const y = map.get(x.name);
    if (!y) { map.set(x.name, { ...x, weekdays: x.weekday === null ? [] : [x.weekday], lessons: [] }); }
    else {
      if (x.weekday !== null && !y.weekdays.includes(x.weekday)) y.weekdays.push(x.weekday);
      y.enName ||= x.enName; y.birthday ||= x.birthday; y.fee ??= x.fee;
      if (x.billing === 'per') y.billing = 'per';
      y.startDate = [y.startDate, x.startDate].filter(Boolean).sort()[0] || '';
      if (x.notes && !y.notes.includes(x.notes)) y.notes = [y.notes, x.notes].filter(Boolean).join('\n');
    }
    const z = map.get(x.name);
    for (const l of x.lessons) if (!z.lessons.some(k => k.date === l.date)) z.lessons.push(l);
  }
  return [...map.values()].map(x => ({ ...x, weekday: x.weekdays[0] ?? null, lessons: x.lessons.sort((a, b) => a.date < b.date ? -1 : 1) }));
}

// 可能是一家人：同姓、生日相同（雙胞胎），或「某某媽媽／爸爸」
const han = s => /^\p{Script=Han}{2,4}$/u.test(s);
export function familyHints(list) {
  const parent = list.map((_, i) => i), find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const join = (a, b) => { parent[find(a)] = find(b); };
  list.forEach((a, i) => list.forEach((b, j) => {
    if (j <= i) return;
    const kid = (x, y) => { const m = x.name.match(/^(.{1,3}?)(媽媽|爸爸|媽|爸)$/); return m && y.name.includes(m[1]); };
    if ((han(a.name) && han(b.name) && a.name[0] === b.name[0])
      || (a.birthday && a.birthday === b.birthday) || kid(a, b) || kid(b, a)) join(i, j);
  }));
  const groups = new Map();
  list.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) || []), i]); });
  return [...groups.values()].filter(g => g.length > 1);
}
