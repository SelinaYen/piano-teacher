import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../roster.js';
import { workbook } from '../xlsx.js';

// 名字都是虛構的
const CSV = `,1,2,3,4,5,加課,其他,Total,起始日
Ｍon.  (上課日期),1,2,3,4,5,加  課,其  他,總  計,
王小明/Ming Wang（2017/04/14） *,12/7,12/11,,,,,,,2023/02/19
林大華 / Hua (2018/06/07),12/4,12/6,12/8,12/12,,,,,2023/10/30   2025調整1300
陳小安/      (2019/01/29),12/7,,,,,,,,2024/2/25    2025 年底調整1300
Tue.  (上課日期),,,,,,,,,FALSE
,,,,,,,,,
Thur.  (上課日期),,,,,,,,,FALSE
張一/ Amy (2020/08/11),12/3,12/6,,,,,,,"2025/03半堂課，暑假開始一堂  2026 10月 1300"
張二/ Ben (2020/08/11),12/3,13/40,,,,,,,2025/03 2026 10月 1300
Fri.  (上課日期),,,,,,,,,FALSE
小明媽媽/Mom (1980/11/08)  * ,12/7(半),,,,,,,,
黃同學,12/20,,,,,,教材 300,,
`;

test('名冊：星期、姓名、生日、月結、未結算的課、備註、價錢', () => {
  const r = R.parseRoster(R.parseCsv(CSV), '2026-12-15');
  assert.deepEqual(r.map(x => [x.name, x.enName, x.weekday, x.billing]), [
    ['王小明', 'Ming Wang', 1, 'per'], ['林大華', 'Hua', 1, 'package'], ['陳小安', '', 1, 'package'],
    ['張一', 'Amy', 4, 'package'], ['張二', 'Ben', 4, 'package'], ['小明媽媽', 'Mom', 5, 'per'], ['黃同學', '', 5, 'package']]);
  assert.equal(r[0].birthday, '2017-04-14'); assert.equal(r[6].birthday, '');
  assert.deepEqual(r[1].lessons.map(l => l.date), ['2026-12-04', '2026-12-06', '2026-12-08', '2026-12-12']);
  assert.deepEqual(r[5].lessons, [{ date: '2026-12-07', units: 0.5 }]);
  assert.deepEqual(r[6].lessons, [{ date: '2025-12-20', units: 1 }]); // 晚於今天算去年
  assert.equal(r[4].lessons.length, 1); assert.match(r[4].notes, /無法判讀的上課日期：13\/40/);
  assert.match(r[6].notes, /其他：教材 300/);
  assert.deepEqual(r.map(x => x.fee), [null, 1300, 1300, 1300, 1300, null, null]);
  assert.deepEqual(r.map(x => x.startDate), ['2023-02-19', '2023-10-30', '2024-02-25', '2025-03-01', '2025-03-01', '', '']);
  assert.ok(r[3].notes.startsWith('2025/03半堂課'));
});

test('名冊：可能的家人', () => {
  const r = R.parseRoster(R.parseCsv(CSV), '2026-12-15');
  const g = R.familyHints(r).map(x => x.map(i => r[i].name).sort());
  assert.deepEqual(g.sort(), [['小明媽媽', '王小明'], ['張一', '張二']]);
});

test('名冊：Excel 檔（含日期是數字的儲存格）', async () => {
  const buf = workbook([{ name: '名冊', rows: [['', '1', '2', '起始日'], ['週三', '', '', ''], ['測試生/Test (2015/01/02)*', 46359, '12/9(半)', { date: '2024-05-06' }]] }]);
  const rows = await R.readXlsx(buf.buffer ?? buf);
  const r = R.parseRoster(rows, '2026-12-15');
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].lessons, [{ date: '2026-12-03', units: 1 }, { date: '2026-12-09', units: 0.5 }]);
  assert.equal(r[0].weekday, 3); assert.equal(r[0].startDate, '2024-05-06');
});

test('名冊：超過 5 堂、日期填到沒有標題的欄位', () => {
  const csv = `姓名,1,2,3,4,5,加課,其他,Total,起始日
週二,,,,,,,,,
測試甲,11/4,11/11,11/18,11/25,12/2,12/9,教材 300,6,2024/1/1,12/16,12/23(半)
`;
  const [x] = R.parseRoster(R.parseCsv(csv), '2026-12-28');
  assert.deepEqual(x.lessons.map(l => l.date.slice(5) + (l.units === 0.5 ? '半' : '')), ['11-04', '11-11', '11-18', '11-25', '12-02', '12-09', '12-16', '12-23半']);
  assert.match(x.notes, /其他：教材 300/); assert.equal(x.startDate, '2024-01-01'); assert.equal(x.weekday, 2);
});

test('名冊：同一位學生列在兩個星期會合併；日期排序、同一天只算一次', () => {
  const csv = `姓名,1,2,3,起始日
週一,,,,
測試乙/Bo,12/8,12/1,1/5,2024/1/1
週五,,,,
測試乙/Bo *,12/5,12/1,,教材費另計
`;
  const r = R.parseRoster(R.parseCsv(csv), '2027-01-10');
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].weekdays, [1, 5]); assert.equal(r[0].billing, 'per');
  assert.deepEqual(r[0].lessons.map(l => l.date), ['2026-12-01', '2026-12-05', '2026-12-08', '2027-01-05']);
  assert.match(r[0].notes, /2024\/1\/1\n教材費另計/);
});

test('CSV：引號、換行、BOM', () => {
  assert.deepEqual(R.parseCsv('﻿a,"b,""c"""\r\n"多\n行",x\n'), [['a', 'b,"c"'], ['多\n行', 'x']]);
});
