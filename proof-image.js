// 簽到證明圖片：日期、時間、誰簽的、手寫簽名。
const FONT = 'system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif';

export function drawProof(p, c) {
  const W = 1080, M = 48, T = W - M * 2, RH = 150, SW = 560;
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  const head = 46 + (p.studio ? 46 : 0) + 68 + 50 + 30, H = head + 66 + Math.max(1, p.rows.length) * RH + 140;
  cv.width = W; cv.height = H;
  const font = (size, bold) => { g.font = `${bold ? 700 : 400} ${size}px ${FONT}`; };
  const text = (s, x, y, color, align = 'left') => { g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
  g.fillStyle = c.bg; g.fillRect(0, 0, W, H);
  let y = M;
  if (p.studio) { font(30); text(p.studio, M, y + 30, c.sub); y += 46; }
  font(50, true); text(`${p.name} 簽到紀錄`, M, y + 50, c.ink); y += 68;
  font(32); text(`${p.from.replaceAll('-', '/')} ～ ${p.to.replaceAll('-', '/')}　共 ${p.rows.length} 次`, M, y + 34, c.ink); y += 50 + 30;
  g.fillStyle = c.accent; g.fillRect(M, y, T, 66); font(30, true);
  text('日期', M + 22, y + 44, c['on-accent']); text('簽到時間', M + 250, y + 44, c['on-accent']); text('簽名', M + T - 22, y + 44, c['on-accent'], 'right');
  y += 66;
  if (!p.rows.length) { g.fillStyle = c.card; g.fillRect(M, y, T, RH); font(32); text('這段期間沒有簽到紀錄', M + 22, y + 84, c.sub); y += RH; }
  for (const r of p.rows) {
    g.fillStyle = c.card; g.fillRect(M, y, T, RH); g.fillStyle = c.line; g.fillRect(M, y + RH - 2, T, 2);
    font(34, true); text(r.date, M + 22, y + 66, c.ink);
    font(28); text(r.week, M + 22, y + 108, c.sub);
    font(34); text(r.at, M + 250, y + 66, c.ink);
    font(28); text(r.by, M + 250, y + 108, c.sub);
    const bx = M + T - SW - 16, by = y + 10, bh = RH - 22;
    g.fillStyle = '#ffffff'; g.fillRect(bx, by, SW, bh); g.strokeStyle = c.line; g.lineWidth = 2; g.strokeRect(bx, by, SW, bh);
    if (r.img) { const k = Math.min(SW / r.img.width, bh / r.img.height), w = r.img.width * k, h = r.img.height * k; g.drawImage(r.img, bx + (SW - w) / 2, by + (bh - h) / 2, w, h); }
    else { font(26); text('（簽名已刪除）', bx + SW / 2, by + bh / 2 + 10, c.sub, 'center'); }
    y += RH;
  }
  y += 50; font(28); text(`由簽到 iPad 產生於 ${p.made.replaceAll('-', '/')}`, M, y, c.sub);
  if (p.teacher) text(p.teacher, M + T, y, c.sub, 'right');
  return cv;
}
