// 佈景主題：由主色與背景色推算其餘顏色，並確保文字看得清楚。
export const PRESETS = {
  rose: { name: '乾燥玫瑰', group: '暖色', accent: '#96636a', bg: '#f6f0ec' },
  milktea: { name: '奶茶', group: '暖色', accent: '#86694f', bg: '#f4efe6' },
  clay: { name: '陶土', group: '暖色', accent: '#9c624b', bg: '#f8f1ea' },
  mist: { name: '霧藍', group: '冷色', accent: '#5d7588', bg: '#f0f2f3' },
  sage: { name: '鼠尾草', group: '冷色', accent: '#637358', bg: '#f1f3ea' },
  lavender: { name: '薰衣草灰', group: '冷色', accent: '#766c8a', bg: '#f2f1f4' },
};
const HEX = /^#[0-9a-f]{6}$/i;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hex = a => '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = h => { const [r, g, b] = rgb(h).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };

export function colors(theme) {
  const p = theme?.preset === 'custom' && HEX.test(theme.accent) && HEX.test(theme.bg) ? theme : PRESETS[theme?.preset] || PRESETS.mist;
  const { accent, bg } = p;
  const dark = contrast(bg, '#ffffff') > contrast(bg, '#000000');
  let card = mix(bg, '#ffffff', dark ? .08 : .7);
  if (dark && contrast(card, '#ffffff') < 4.5) card = mix(bg, '#000000', .15); // 中間色調：卡片改深一點
  const min = (c, n) => Math.min(contrast(c, bg), contrast(c, card)) >= n;
  let ink = dark ? '#f5f2ee' : '#2b2826';
  if (!min(ink, 4.5)) ink = dark ? '#ffffff' : '#000000';
  // 看不清楚就往文字色靠，直到夠清楚
  const safe = c => { for (let t = 0; t < 1; t += .1) { const x = mix(c, ink, t); if (min(x, 4.5)) return x; } return ink; };
  const on = contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : contrast(accent, '#000000') > contrast(accent, '#ffffff') ? '#000000' : '#ffffff';
  return { dark, bg, card, ink, accent, 'on-accent': on, 'accent-text': safe(accent), sub: safe(mix(ink, bg, .4)), line: mix(ink, bg, .84),
    tint: mix(card, accent, .12), good: safe('#4a7358'), warn: safe('#8a6220'), due: safe('#a04848') };
}
