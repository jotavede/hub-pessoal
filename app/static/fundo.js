// Papel de parede ASCII. Os dias com evento "acendem" o fundo atrás deles.
(() => {
  const canvas = document.getElementById('fundo'), ctx = canvas.getContext('2d');
  const RAMP = ' .:-=+*#%@', GREEN_FROM = 7, FPS = 24;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let GREEN = '#5fd2a7', GRAY = '#4a5450', cols, rows, cw, lh, t = 40, last = 0, raf = 0, mx = 0, my = 0, calor = 0, focos = [], brasa = new Float32Array(0);

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight, f = w < 700 ? 12 : 15;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `${f}px ui-monospace, Menlo, Consolas, monospace`; ctx.textBaseline = 'top';
    cw = ctx.measureText('M'.repeat(50)).width / 50; lh = Math.round(f * 1.2);
    cols = Math.ceil(w / cw); rows = Math.ceil(h / lh);
    aquecer();
  }
  function aquecer() {
    brasa = new Float32Array(cols * rows);
    for (const f of focos) {
      const x1 = Math.max(0, Math.floor((f.x - f.w) / cw)), x2 = Math.min(cols, Math.ceil((f.x + f.w) / cw));
      const y1 = Math.max(0, Math.floor((f.y - f.h) / lh)), y2 = Math.min(rows, Math.ceil((f.y + f.h) / lh));
      for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) {
        const dx = (x * cw - f.x) / f.w, dy = (y * lh - f.y) / f.h;
        brasa[y * cols + x] += Math.exp(-(dx * dx + dy * dy) * 4) * f.forca;
      }
    }
  }
  function field(x, y) {
    const nx = x * cw / 130, ny = y * lh / 130;
    let v = Math.sin(nx * 1.3 + t * 0.5) + Math.sin(ny * 1.6 - t * 0.4) + Math.sin((nx + ny) * 0.9 + t * 0.3)
      + Math.sin(Math.hypot(nx - 3 + Math.sin(t * 0.2) * 2, ny - 2) * 2.2 - t * 0.9);
    v = (v + 4) / 8 + brasa[y * cols + x];
    if (calor > 0) {
      const dx = (x * cw - mx) / 160, dy = (y * lh - my) / 160, d = dx * dx + dy * dy;
      if (d < 4) v += Math.exp(-d * 1.5) * 0.45 * calor * (0.6 + 0.4 * Math.sin(d * 6 - t * 5));
    }
    return v;
  }
  function draw() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const n = RAMP.length - 1;
    for (let y = 0; y < rows; y++) {
      let gray = '', green = '';
      for (let x = 0; x < cols; x++) {
        let v = Math.min(1, Math.max(0, (field(x, y) - 0.2) / 0.75));
        v = v * v * (3 - 2 * v);
        const i = Math.floor(v * n);
        if (i >= GREEN_FROM) { gray += ' '; green += RAMP[i]; } else { gray += RAMP[i]; green += ' '; }
      }
      ctx.fillStyle = GRAY; ctx.fillText(gray, 0, y * lh);
      ctx.fillStyle = GREEN; ctx.fillText(green, 0, y * lh);
    }
  }
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (now - last < 1000 / FPS) return;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now; t += dt; calor = Math.max(0, calor - dt * 0.6);
    draw();
  }
  function ligar() {
    cancelAnimationFrame(raf);
    if (document.hidden) return;
    if (calm.matches) { calor = 0; draw(); } else { last = performance.now(); raf = requestAnimationFrame(loop); }
  }
  addEventListener('resize', () => { resize(); if (calm.matches) draw(); });
  addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; if (!calm.matches) calor = 1; });
  document.addEventListener('visibilitychange', ligar);
  calm.addEventListener('change', ligar);
  window.fundo = {
    cor(c) {                                                // o cinza também puxa um pouco para a cor
      GREEN = c; const m = i => Math.round(parseInt(c.slice(i, i + 2), 16) * .3 + 48); GRAY = `rgb(${m(1)},${m(3)},${m(5)})`;
      if (calm.matches) draw();
    },
    focos(f) { focos = f; aquecer(); if (calm.matches) draw(); } };
  resize(); ligar();
})();
