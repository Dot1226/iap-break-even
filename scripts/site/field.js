// Each subscription stream converges on a separate modeled result.
function flowField(canvas, compact = false) {
  const ctx = canvas.getContext('2d'),
    reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const style = getComputedStyle(document.documentElement);
  const palette = [1, 2, 3, 4].map((n) => style.getPropertyValue('--color-glyph-' + n).trim());
  palette.push(style.getPropertyValue('--color-accent').trim());
  let w,
    h,
    px = -2000,
    py = -2000,
    last = 0,
    raf = 0,
    paused = false,
    onScreen = false;
  function paint(time) {
    const small = w < 760,
      axis = Math.round((w * (small ? 0.25 : 0.604)) / 8) * 8;
    const gap = compact ? 32 : small ? 44 : Math.min(80, Math.floor(h / 64) * 8);
    const lanes = compact ? 3 : 5,
      start = (h - (lanes - 1) * gap) / 2,
      t = time / 1250;
    ctx.clearRect(0, 0, w, h);
    ctx.font = '13px "JetBrains Mono",monospace';
    ctx.textBaseline = 'middle';
    for (let x = 0; x < (compact ? w : axis); x += 8) {
      const d = (x - axis) / axis;
      const lens = Math.exp(-(((x - px) / 95) ** 2));
      for (let row = 0; row < lanes; row++) {
        const r = row - (lanes - 1) / 2,
          theta = x / 157 + r * 1.6 - t * 0.65;
        const y0 = start + row * gap;
        const offset = compact
          ? Math.sin(theta) * 16
          : r * Math.sin(Math.min(1, -d) * 1.8) * h * 0.075 + Math.sin(theta) * 28;
        const center = y0 + offset * Math.min(1, Math.abs(d) * 2.8);
        const spread = (compact ? 13 : 15) + (1 + Math.sin(theta * 1.7)) * Math.abs(d) * 19;
        const band = 0.38 + 0.62 * Math.pow(Math.cos(x / 131 - r * 1.2 - t), 2);
        for (let j = -5; j <= 5; j++) {
          const y = Math.round(center / 16) * 16 + j * 16;
          if (y < 0 || y > h) continue;
          const flow = Math.exp(-(((y - center) / spread) ** 2));
          const amp =
            flow *
            (band * (0.77 + 0.23 * Math.cos(x * 0.033 + y * 0.2 - t * 1.6)) +
              lens * Math.exp(-(((y - py) / 95) ** 2)) * 0.56);
          if (amp < 0.06) continue;
          ctx.fillStyle = palette[Math.min(4, Math.floor(amp * 5))];
          ctx.fillText('  ..:-=+*#%@'[Math.min(11, 2 + Math.floor(amp * 11))], x, y);
        }
      }
    }
    if (compact) return;
    ctx.fillStyle = palette[3];
    ctx.fillRect(axis + 0.5, start - gap * 0.38, 1, (lanes - 0.24) * gap);
    for (let row = 0; row < lanes; row++) {
      const y = start + row * gap;
      ctx.fillStyle = palette[4];
      ctx.fillRect(axis - 3, y - 1, 7, 2);
      for (let x = axis + 8; x < w; x += 8) {
        const z = (x - axis + row * 32 - time * 0.04 + 20000) % 192;
        ctx.fillStyle = palette[z < 24 ? 2 : z < 80 ? 1 : 0];
        ctx.fillText(z < 20 ? '━' : z < 40 ? '─' : '┊', x, y);
      }
    }
  }
  const frame = (time) => {
    if (time - last >= 33) {
      paint(time);
      last = time;
    }
    raf = requestAnimationFrame(frame);
  };
  const sync = () => {
    cancelAnimationFrame(raf);
    if (reduce.matches || paused || !onScreen || document.hidden) paint(last);
    else raf = requestAnimationFrame(frame);
  };
  const size = () => {
    const dpr = Math.min(devicePixelRatio, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(last);
  };
  new ResizeObserver(size).observe(canvas);
  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    sync();
  }).observe(canvas);
  const box = canvas.parentElement;
  box.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    px = e.clientX - rect.left;
    py = e.clientY - rect.top;
  });
  box.addEventListener('pointerleave', () => {
    px = -2000;
  });
  reduce.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  size();
  document.fonts.ready.then(() => paint(last));
  return (stop) => {
    paused = stop;
    sync();
  };
}
