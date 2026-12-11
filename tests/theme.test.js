import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, colors, contrast } from '../theme.js';

const check = (t, label) => {
  const c = colors(t);
  for (const k of ['ink', 'sub', 'accent-text', 'good', 'warn', 'due']) for (const b of ['bg', 'card'])
    assert.ok(contrast(c[k], c[b]) >= 4.5, `${label} ${k}/${b} ${contrast(c[k], c[b])}`);
  assert.ok(contrast(c.accent, c['on-accent']) >= 4.5, `${label} 按鈕`);
};
test('六組預設配色文字清楚，按鈕用白字', () => {
  for (const k of Object.keys(PRESETS)) { check({ preset: k }, k); assert.equal(colors({ preset: k })['on-accent'], '#ffffff', k); }
});
test('任意自訂顏色文字都清楚', () => {
  const v = ['00', '55', '77', 'aa', 'ff'], all = v.flatMap(r => v.flatMap(g => v.map(b => `#${r}${g}${b}`)));
  for (const bg of all) for (const accent of all) check({ preset: 'custom', accent, bg }, `${accent} on ${bg}`);
});
test('不合法的主題退回預設', () => assert.equal(colors({ preset: 'custom', accent: 'red', bg: 'x' }).accent, PRESETS.mist.accent));
