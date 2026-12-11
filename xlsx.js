// 產生 Excel 檔（不依賴外部套件）。儲存格可放文字、數字、{date:'YYYY-MM-DD'} 或空值。
import * as C from './core.js';

const enc = new TextEncoder();
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = b => { let c = ~0; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
// 去掉 XML 不允許的控制字元
const x = s => String(s).replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function zip(files) {
  const parts = [], dir = []; let off = 0;
  for (const [name, str] of files) {
    const n = enc.encode(name), d = enc.encode(str);
    const head = new DataView(new ArrayBuffer(26));
    head.setUint16(0, 20, true); head.setUint16(2, 0x800, true); head.setUint16(8, 0x21, true);
    head.setUint32(10, crc32(d), true); head.setUint32(14, d.length, true); head.setUint32(18, d.length, true); head.setUint16(22, n.length, true);
    const h = new Uint8Array(head.buffer);
    parts.push(Uint8Array.of(0x50, 0x4B, 3, 4), h, n, d);
    const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, off, true);
    dir.push(Uint8Array.of(0x50, 0x4B, 1, 2, 20, 0), h, new Uint8Array(tail.buffer), n);
    off += 30 + n.length + d.length;
  }
  const size = dir.reduce((s, p) => s + p.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, off, true);
  const all = [...parts, ...dir, new Uint8Array(end.buffer)], out = new Uint8Array(off + size + 22);
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

const colName = i => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
function cell(v, r, c) {
  const ref = colName(c) + (r + 1);
  if (v === null || v === undefined || v === '') return '';
  if (r > 0 && v.date) { const [y, m, d] = v.date.split('-').map(Number); return `<c r="${ref}" s="2"><v>${Date.UTC(y, m - 1, d) / 864e5 + 25569}</v></c>`; }
  if (typeof v === 'number') return `<c r="${ref}" s="${Number.isInteger(v) ? 3 : 0}"><v>${v}</v></c>`;
  return `<c r="${ref}" s="${r ? 4 : 1}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
}
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PK = 'http://schemas.openxmlformats.org/package/2006';

export function workbook(sheets) {
  const ss = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${PK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ss}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${ss}styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ss}worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PK}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${XML}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy/mm/dd"/><numFmt numFmtId="165" formatCode="#,##0"/></numFmts><fonts count="2"><font><sz val="12"/><name val="Arial"/></font><font><b/><sz val="12"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3E8EB"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${XML}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.rows[0].map((h, c) => `<col min="${c + 1}" max="${c + 1}" width="${s.widths?.[h] || 13}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, c) => cell(v, ri, c)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ]);
}

const day = d => d ? { date: d } : '';

export function sheets(state) {
  const by = id => state.students.find(s => s.id === id);
  const students = state.students.map(s => [s.name, s.enName, s.parentName, s.phone,
    C.family(state, s.id).filter(f => f !== s).map(f => f.name).join('、'), day(s.birthday), day(s.startDate), s.school, s.level,
    s.slots.map(t => `週${C.WEEK[t.weekday]} ${t.time}`).join('、'), C.unitText(s.units ?? 1), s.billing === 'per' ? '按堂' : '預繳',
    s.billing === 'per' ? s.fee : '', s.billing === 'per' ? C.feeFor(s, 0.5) : '', s.billing === 'package' ? s.packageSize : '', s.billing === 'package' ? s.packageFee : '',
    s.billing === 'package' ? C.remaining(state, s.id) : '', s.archived ? '已結束' : '上課中', s.notes]);
  const lessons = state.lessons.filter(l => by(l.studentId)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(l => [
    day(l.date), C.WEEK[C.weekdayOf(l.date)], l.time, by(l.studentId).name, C.STATUS[l.status], C.unitText(l.units ?? 1),
    l.billing === 'per' ? '按堂' : '預繳', C.isCharged(l) ? '是' : '否', l.billing === 'per' ? (C.isCharged(l) ? l.fee : 0) : '', l.progress, l.homework, l.nextNote]);
  const months = [...new Set([...state.lessons.map(l => C.monthOf(l.date)), ...state.purchases.map(p => C.monthOf(p.date)), ...Object.keys(state.bills).map(k => k.split('|')[1])])].sort();
  const fees = months.flatMap(m => {
    const t = C.settle(state, m);
    return [
      ...t.per.map(b => [m, b.student.name, '按堂', C.sumUnits(b.charged), b.amount - b.adjust, b.adjust, b.bill.adjustNote, b.amount, b.paid, b.due, day(b.bill.notifiedAt), b.paid ? day(b.bill.paidAt) : '']),
      ...t.pkg.filter(p => p.charged.length).map(p => [m, p.student.name, '預繳扣堂', C.sumUnits(p.charged), '', '', '', '', '', '', day(p.bill.notifiedAt), '']),
      ...state.purchases.filter(p => by(p.studentId) && C.monthOf(p.date) === m).map(p => [m, by(p.studentId).name, p.opening ? '期初剩餘' : '預繳續繳', p.lessons, p.amount, '', '', p.amount, p.amount, 0, '', day(p.date)]),
    ];
  });
  const widths = { 備註: 30, 學習狀況: 36, 作業: 26, 下次提醒: 30, 固定時段: 22, 家人: 18, 星期: 6, 時間: 8, 調整說明: 16 };
  return [
    { name: '學生資料', widths, rows: [['姓名', '英文名', '家長', '電話', '家人', '生日', '開始上課', '學校年級', '程度教材', '固定時段', '預設時長', '收費方式', '每堂費用', '半堂費用', '每期堂數', '每期費用', '剩餘堂數', '狀態', '備註'], ...students] },
    { name: '上課紀錄', widths, rows: [['日期', '星期', '時間', '學生', '出缺席', '時長', '收費方式', '是否計費', '費用', '學習狀況', '作業', '下次提醒'], ...lessons] },
    { name: '每月學費', widths, rows: [['月份', '學生', '項目', '堂數', '課程金額', '調整', '調整說明', '應收', '已收', '未收', '通知日', '收款日'], ...fees] },
  ];
}
