// 把家長通知畫成表格圖片。
const FONT = 'system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif';

export function drawNotice(n, c) {
  const W = 1080, M = 48, T = W - M * 2, PAD = 22;
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  const font = (size, bold) => { g.font = `${bold ? 700 : 400} ${size}px ${FONT}`; };
  font(34, true); // 學費欄依最長的金額加寬
  const FW = Math.min(320, Math.max(205, ...n.rows.map(r => g.measureText(r.feeText).width + PAD * 2 + 4))), col = [M, M + 250, M + T - FW];
  // 依寬度換行；sep 有值時只在分隔處斷行
  const wrap = (text, w, sep) => text.split('\n').flatMap(line => {
    const parts = sep ? line.split(sep).map((x, i, a) => x + (i < a.length - 1 ? sep : '')) : [...line];
    const out = []; let cur = '';
    for (const p of parts) {
      if (cur && g.measureText(cur + p).width > w) { out.push(cur); cur = ''; }
      if (g.measureText(p).width > w) for (const ch of p) { if (cur && g.measureText(cur + ch).width > w) { out.push(cur); cur = ''; } cur += ch; }
      else cur += p;
    }
    return [...out, cur];
  });
  const draw = paint => {
    let y = M;
    const fill = (x, yy, w, h, color) => { if (paint) { g.fillStyle = color; g.fillRect(x, yy, w, h); } };
    const text = (s, x, yy, color, align = 'left') => { if (paint) { g.fillStyle = color; g.textAlign = align; g.fillText(s, x, yy); } };
    const block = (s, size, bold, color, lh) => { font(size, bold); for (const l of wrap(s, T)) { text(l, M, y + size, color); y += lh; } };
    if (n.studio) block(n.studio, 30, false, c.sub, 46);
    block(n.title, 50, true, c.ink, 68);
    y += 4; block(n.greet, 34, false, c.ink, 50); y += 18;

    const right = M + T - PAD;
    fill(M, y, T, 66, c.accent); font(32, true);
    text('學生', col[0] + PAD, y + 45, c['on-accent']); text('上課日期', col[1] + PAD, y + 45, c['on-accent']); text('學費', right, y + 45, c['on-accent'], 'right');
    y += 66;
    for (const r of n.rows) {
      font(34, true);
      const names = wrap(r.name, 250 - PAD * 2 + 10), fees = wrap(r.feeText, FW - PAD);
      font(34); const ds = wrap(r.dates.join('、') || r.empty || '本月沒有上課', col[2] - col[1] - PAD, '、');
      // 「已上滿 N 堂，請繳交…」是要提醒家長的話，放大、用醒目的顏色
      const notes = r.notes.flatMap(x => { const hot = /^已上滿/.test(x); font(hot ? 32 : 27, hot); return wrap(x, M + T - col[1] - PAD * 2).map(s => ({ s, hot, lh: hot ? 46 : 38 })); });
      const nh = notes.reduce((a, n) => a + n.lh, 0);
      const mid = Math.max(names.length, ds.length, fees.length) * 48;
      const h = Math.max(mid, names.length * 48) + (notes.length ? nh + 8 : 0) + PAD * 2;
      fill(M, y, T, h, c.card); fill(M, y, 250, h, c.tint); fill(M, y + h - 2, T, 2, c.line);
      const top = y + PAD + 36;
      font(34, true);
      names.forEach((s, i) => text(s, col[0] + PAD, top + i * 48, c.ink));
      fees.forEach((s, i) => text(s, right, top + i * 48, c.ink, 'right'));
      font(34); ds.forEach((s, i) => text(s, col[1] + PAD, top + i * 48, c.ink));
      let ny = y + PAD + mid + 30;
      for (const n of notes) { font(n.hot ? 32 : 27, n.hot); text(n.s, col[1] + PAD, ny + (n.hot ? 4 : 0), n.hot ? c.due : c.sub); ny += n.lh; }
      y += h;
    }
    fill(M, y, T, 86, c.tint); font(38, true);
    text('應繳合計', col[0] + PAD, y + 57, c.ink); text(n.totalText, right, y + 57, c.due, 'right');
    y += 86 + 34;
    if (n.pay) { block(n.pay, 32, false, c.ink, 48); y += 18; }
    if (n.closing) block(n.closing, 32, false, c.sub, 48);
    return y + M - 10;
  };
  const H = Math.ceil(draw(false));
  cv.width = W; cv.height = H;
  g.fillStyle = c.bg; g.fillRect(0, 0, W, H);
  draw(true);
  return cv;
}
