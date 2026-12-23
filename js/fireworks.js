// The win celebration: fireworks on a canvas laid over the board.
// Runs until stop() is called (the page calls it on a click or a key).

const COLORS = ['#ff4d4d', '#ffd93d', '#6bff6b', '#4dd2ff', '#c77dff', '#ffffff', '#ff9f43'];
const GRAVITY = 260; // pixels per second squared
const ROCKET_TRAIL = 10; // points kept behind a rocket
const SPARK_TRAIL = 6; // points kept behind a spark

export class Fireworks {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.running = false;
    this.rockets = [];
    this.sparks = [];
    this.lines = [];
    this.frame = this.frame.bind(this);
  }

  /** Start the show. lines are shown in the middle of the screen. */
  start(lines) {
    this.lines = lines;
    this.rockets = [];
    this.sparks = [];
    this.nextLaunch = 0;
    this.last = performance.now();
    this.running = true;
    this.canvas.hidden = false;
    this.resize();
    requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    this.canvas.hidden = true;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.w = w;
    this.h = h;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.running) this.draw(); // resizing clears the canvas
  }

  launch() {
    const x = this.w * (0.15 + Math.random() * 0.7);
    const apex = this.h * (0.12 + Math.random() * 0.3);
    // Speed needed to rise from the bottom to the apex under gravity.
    const vy = -Math.sqrt(2 * GRAVITY * (this.h - apex));
    this.rockets.push({ x, y: this.h, vx: (Math.random() - 0.5) * 60, vy, color: pick(COLORS), trail: [] });
  }

  explode(r) {
    const n = 80 + Math.floor(Math.random() * 60);
    const speed = 150 + Math.random() * 110;
    const color = r.color;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
      const v = speed * (0.4 + Math.random() * 0.6);
      this.sparks.push({
        x: r.x,
        y: r.y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 1.4 + Math.random() * 0.8,
        age: 0,
        color: Math.random() < 0.15 ? '#ffffff' : color,
        trail: [],
      });
    }
  }

  frame(now) {
    if (!this.running) return;
    const dt = Math.max(0, Math.min(0.05, (now - this.last) / 1000));
    this.last = now;

    if (now >= this.nextLaunch) {
      this.launch();
      this.nextLaunch = now + 300 + Math.random() * 500;
    }

    for (const r of this.rockets) {
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > ROCKET_TRAIL) r.trail.shift();
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.vy += GRAVITY * dt;
      if (r.vy >= 0) {
        r.done = true;
        this.explode(r);
      }
    }
    this.rockets = this.rockets.filter((r) => !r.done);

    for (const s of this.sparks) {
      s.trail.push({ x: s.x, y: s.y });
      if (s.trail.length > SPARK_TRAIL) s.trail.shift();
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += GRAVITY * 0.5 * dt;
      s.vx *= 1 - 0.8 * dt;
      s.vy *= 1 - 0.8 * dt;
      s.age += dt;
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);

    this.draw();
    requestAnimationFrame(this.frame);
  }

  draw() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.fillStyle = 'rgba(0, 0, 20, 0.55)';
    ctx.fillRect(0, 0, this.w, this.h);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of this.rockets) {
      this.drawTrail(r, 1, 2.5);
      ctx.fillStyle = '#fff8d0';
      ctx.beginPath();
      ctx.arc(r.x, r.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const s of this.sparks) {
      this.drawTrail(s, Math.max(0, 1 - s.age / s.life), 2);
    }
    ctx.globalAlpha = 1;

    // The message.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'white';
    const size = Math.max(22, Math.min(56, this.w / 14));
    this.lines.forEach((text, i) => {
      ctx.font = i === 0 ? `bold ${size}px sans-serif` : `${Math.round(size * 0.4)}px sans-serif`;
      const y = this.h / 2 + (i === 0 ? -size * 0.6 : size * 0.2 + (i - 1) * size * 0.55);
      ctx.fillText(text, this.w / 2, y);
    });
  }
  /** A fading line through the points a rocket or spark has passed. */
  drawTrail(p, alpha, width) {
    const ctx = this.ctx;
    const pts = [...p.trail, { x: p.x, y: p.y }];
    ctx.strokeStyle = p.color;
    ctx.lineWidth = width;
    for (let i = 1; i < pts.length; i++) {
      ctx.globalAlpha = alpha * (i / (pts.length - 1));
      ctx.beginPath();
      ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
      ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}
