import {
  VRAM_WIDTH,
  VRAM_HEIGHT,
  JOB_DOOM3D,
  JOB_BREAKOUT,
  JOB_STARFIGHTER,
} from './memory-layout.js';
import { WebGPURenderer } from './webgpu-renderer.js';

const MAP_W = 16;
const MAP_H = 16;
const WORLD_MAP = [
  1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
  1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,
  1,0,2,2,0,0,3,3,3,0,0,4,0,0,0,1,
  1,0,2,0,0,0,0,0,3,0,0,4,0,2,0,1,
  1,0,0,0,0,0,0,0,0,0,0,0,0,2,0,1,
  1,0,0,0,3,0,0,0,0,0,4,4,0,0,0,1,
  1,0,2,0,3,0,0,0,0,0,0,4,0,0,0,1,
  1,0,2,0,0,0,0,0,0,0,0,0,0,3,0,1,
  1,0,0,0,0,0,2,2,0,0,0,0,0,3,0,1,
  1,0,0,4,0,0,2,0,0,0,3,0,0,0,0,1,
  1,0,0,4,0,0,0,0,0,0,3,0,2,2,0,1,
  1,0,0,0,0,0,0,0,0,0,0,0,2,0,0,1,
  1,0,3,3,0,0,4,0,0,2,0,0,0,0,0,1,
  1,0,0,0,0,0,4,0,0,2,0,0,0,0,0,1,
  1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,
  1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
];

/**
 * 60 FPS Gaming Hub powered by Multi-Core Wasm CPU + SharedArrayBuffer + WebGPU
 */
export class GamesHub {
  constructor(container, { cpu }) {
    this.container = container;
    this.cpu = cpu;
    this.activeGame = 'doom3d';
    this.running = false;
    this.rafId = 0;
    this.keys = new Set();

    // Performance tracking
    this.fps = 60;
    this.frameCount = 0;
    this.fpsLastTime = performance.now();
    this.lastStepTime = performance.now();

    this._initGameStates();
    this._buildUI();
  }

  _initGameStates() {
    this.doom = {
      posX: 2.5,
      posY: 2.5,
      dirX: 1.0,
      dirY: 0.0,
      planeX: 0.0,
      planeY: 0.66,
      muzzle: 0,
      score: 0,
      enemyX: 6.5,
      enemyY: 4.5,
      enemyAlive: 1,
      respawnTimer: 0,
    };

    this.breakout = {
      paddleX: VRAM_WIDTH / 2,
      ballX: VRAM_WIDTH / 2,
      ballY: VRAM_HEIGHT - 60,
      vx: 220,
      vy: -240,
      bricksLo: 0xFFFFFFFF >>> 0,
      bricksHi: 0x0FFFFFFF >>> 0, // 60 bricks total (32 + 28)
      score: 0,
    };

    this.star = {
      shipX: VRAM_WIDTH / 2,
      shipY: VRAM_HEIGHT - 44,
      bullets: [],
      enemies: [
        { x: 120, y: 50, vx: 70 },
        { x: 240, y: 80, vx: -85 },
        { x: 380, y: 45, vx: 95 },
        { x: 510, y: 90, vx: -75 },
      ],
      fireCooldown: 0,
      score: 0,
    };
  }

  _buildUI() {
    this.container.classList.add('games-hub');
    this.container.replaceChildren();

    // Top Game Selector Bar
    const bar = document.createElement('div');
    bar.className = 'games-toolbar';

    this.tabs = {};
    for (const [id, label] of [
      ['doom3d', 'DOOM-Lite 3D'],
      ['breakout', 'Neon Breakout'],
      ['starfighter', 'Starfighter 60'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'game-tab' + (id === this.activeGame ? ' active' : '');
      btn.textContent = label;
      btn.addEventListener('click', () => this.selectGame(id));
      bar.appendChild(btn);
      this.tabs[id] = btn;
    }

    const spacer = document.createElement('div');
    spacer.className = 'toolbar-spacer';
    bar.appendChild(spacer);

    this.crtBtn = document.createElement('button');
    this.crtBtn.type = 'button';
    this.crtBtn.className = 'game-toggle';
    this.crtBtn.textContent = 'CRT: Off';
    this.crtBtn.addEventListener('click', () => {
      const next = !this.renderer.crtEnabled;
      this.renderer.setCrt(next);
      this.crtBtn.textContent = next ? 'CRT: On' : 'CRT: Off';
      this.crtBtn.classList.toggle('active', next);
    });
    bar.appendChild(this.crtBtn);

    // Viewport
    const stage = document.createElement('div');
    stage.className = 'games-stage';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'games-canvas';
    this.canvas.tabIndex = 0;

    this.hudEl = document.createElement('div');
    this.hudEl.className = 'games-hud';
    this.hudEl.textContent = 'Initializing WebGPU...';

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'games-hint';

    stage.append(this.canvas, this.hudEl, this.hintEl);
    this.container.append(bar, stage);

    this.renderer = new WebGPURenderer(this.canvas);

    // Input handlers
    window.addEventListener('keydown', (e) => {
      if (!this.running) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      this.keys.add(e.code);
      if (e.code === 'Space' && this.activeGame === 'doom3d') {
        e.preventDefault();
        this._fireDoom();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.canvas.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * VRAM_WIDTH;
      if (this.activeGame === 'breakout') {
        this.breakout.paddleX = Math.max(52, Math.min(VRAM_WIDTH - 52, nx));
      } else if (this.activeGame === 'starfighter') {
        this.star.shipX = Math.max(24, Math.min(VRAM_WIDTH - 24, nx));
      }
    });

    this.canvas.addEventListener('mousedown', () => {
      this.canvas.focus();
      if (this.activeGame === 'doom3d') this._fireDoom();
    });

    this._updateHint();
  }

  async init() {
    await this.renderer.init();
    this.start();
    return this.renderer.backend;
  }

  getGpuBackend() {
    return this.renderer ? this.renderer.backend : 'Initializing';
  }

  selectGame(id) {
    this.activeGame = id;
    Object.entries(this.tabs).forEach(([k, btn]) => btn.classList.toggle('active', k === id));
    this._updateHint();
    this.canvas.focus();
  }

  _updateHint() {
    if (this.activeGame === 'doom3d') {
      this.hintEl.textContent = 'WASD / Arrows: Move & Turn   |   Click / Space: Fire';
    } else if (this.activeGame === 'breakout') {
      this.hintEl.textContent = 'Mouse or A/D / Left/Right: Move Paddle';
    } else {
      this.hintEl.textContent = 'Mouse or WASD / Arrows: Fly   |   Auto-Fire Active';
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastStepTime = performance.now();
    this.fpsLastTime = this.lastStepTime;
    const loop = (now) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - this.lastStepTime) / 1000);
      this.lastStepTime = now;

      this._stepAndRender(dt, now);

      this.frameCount++;
      if (now - this.fpsLastTime >= 500) {
        this.fps = Math.round((this.frameCount * 1000) / (now - this.fpsLastTime));
        this.frameCount = 0;
        this.fpsLastTime = now;
        const tel = this.cpu.getTelemetry();
        const score =
          this.activeGame === 'doom3d'
            ? this.doom.score
            : this.activeGame === 'breakout'
              ? this.breakout.score
              : this.star.score;
        this.hudEl.textContent =
          `${this.fps} FPS | ${this.renderer.backend} | ${tel.coreCount}x Wasm (${(tel.lastFrameTimeUs / 1000).toFixed(2)} ms) | Score: ${score}`;
      }

      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
  }

  _fireDoom() {
    this.doom.muzzle = 6;
    if (this.doom.enemyAlive) {
      const dx = this.doom.enemyX - this.doom.posX;
      const dy = this.doom.enemyY - this.doom.posY;
      const dist = Math.hypot(dx, dy);
      const dot = (dx * this.doom.dirX + dy * this.doom.dirY) / Math.max(0.001, dist);
      if (dot > 0.94 && dist < 10) {
        this.doom.enemyAlive = 0;
        this.doom.respawnTimer = 1.6;
        this.doom.score += 100;
      }
    }
  }

  _isWalkable(x, y) {
    const mx = Math.floor(x);
    const my = Math.floor(y);
    if (mx < 0 || mx >= MAP_W || my < 0 || my >= MAP_H) return false;
    return WORLD_MAP[my * MAP_W + mx] === 0;
  }

  _stepAndRender(dt, now) {
    if (!this.cpu.ready) return;

    if (this.activeGame === 'doom3d') {
      const d = this.doom;
      const moveSpeed = 3.6 * dt;
      const rotSpeed = 2.4 * dt;

      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
        const nx = d.posX + d.dirX * moveSpeed;
        const ny = d.posY + d.dirY * moveSpeed;
        if (this._isWalkable(nx, d.posY)) d.posX = nx;
        if (this._isWalkable(d.posX, ny)) d.posY = ny;
      }
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
        const nx = d.posX - d.dirX * moveSpeed;
        const ny = d.posY - d.dirY * moveSpeed;
        if (this._isWalkable(nx, d.posY)) d.posX = nx;
        if (this._isWalkable(d.posX, ny)) d.posY = ny;
      }
      const rot = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
                  (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      if (rot !== 0) {
        const ang = rot * rotSpeed;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const oldDirX = d.dirX;
        d.dirX = d.dirX * cos - d.dirY * sin;
        d.dirY = oldDirX * sin + d.dirY * cos;
        const oldPlaneX = d.planeX;
        d.planeX = d.planeX * cos - d.planeY * sin;
        d.planeY = oldPlaneX * sin + d.planeY * cos;
      }

      if (d.muzzle > 0) d.muzzle--;
      if (!d.enemyAlive) {
        d.respawnTimer -= dt;
        if (d.respawnTimer <= 0) {
          const spawns = [[6.5, 4.5], [9.5, 6.5], [4.5, 10.5], [11.5, 11.5], [7.5, 13.5]];
          const pick = spawns[Math.floor(Math.random() * spawns.length)];
          d.enemyX = pick[0];
          d.enemyY = pick[1];
          d.enemyAlive = 1;
        }
      } else {
        // Gentle patrol orbit
        d.enemyX += Math.sin(now * 0.0018) * 0.35 * dt;
        d.enemyY += Math.cos(now * 0.0015) * 0.35 * dt;
      }

      this.cpu.paramsF32[0] = d.posX;
      this.cpu.paramsF32[1] = d.posY;
      this.cpu.paramsF32[2] = d.dirX;
      this.cpu.paramsF32[3] = d.dirY;
      this.cpu.paramsF32[4] = d.planeX;
      this.cpu.paramsF32[5] = d.planeY;
      this.cpu.paramsF32[6] = d.enemyX;
      this.cpu.paramsF32[7] = d.enemyY;
      this.cpu.dispatchSync(JOB_DOOM3D, now | 0, d.muzzle, d.enemyAlive);
    } else if (this.activeGame === 'breakout') {
      const b = this.breakout;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) b.paddleX -= 420 * dt;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) b.paddleX += 420 * dt;
      b.paddleX = Math.max(52, Math.min(VRAM_WIDTH - 52, b.paddleX));

      b.ballX += b.vx * dt;
      b.ballY += b.vy * dt;

      if (b.ballX < 8) { b.ballX = 8; b.vx = Math.abs(b.vx); }
      if (b.ballX > VRAM_WIDTH - 8) { b.ballX = VRAM_WIDTH - 8; b.vx = -Math.abs(b.vx); }
      if (b.ballY < 8) { b.ballY = 8; b.vy = Math.abs(b.vy); }

      // Paddle bounce
      const padY = VRAM_HEIGHT - 30;
      if (b.vy > 0 && b.ballY >= padY - 6 && b.ballY <= padY + 10 && Math.abs(b.ballX - b.paddleX) <= 52) {
        const hitPos = (b.ballX - b.paddleX) / 52;
        b.vx = hitPos * 320;
        b.vy = -Math.min(380, Math.abs(b.vy) * 1.02 + 4);
      }

      // Brick collision
      const marginX = 40;
      const topY = 36;
      const brickW = (VRAM_WIDTH - marginX * 2) / 10;
      const brickH = 20;
      if (b.ballX >= marginX && b.ballX < VRAM_WIDTH - marginX && b.ballY >= topY && b.ballY < topY + 6 * brickH) {
        const bc = Math.floor((b.ballX - marginX) / brickW);
        const br = Math.floor((b.ballY - topY) / brickH);
        const idx = br * 10 + bc;
        const isAlive = idx < 32 ? ((b.bricksLo >>> idx) & 1) : ((b.bricksHi >>> (idx - 32)) & 1);
        if (isAlive) {
          if (idx < 32) b.bricksLo = (b.bricksLo & ~(1 << idx)) >>> 0;
          else b.bricksHi = (b.bricksHi & ~(1 << (idx - 32))) >>> 0;
          b.vy = -b.vy;
          b.score += 25;
          if (b.bricksLo === 0 && b.bricksHi === 0) {
            b.bricksLo = 0xFFFFFFFF >>> 0;
            b.bricksHi = 0x0FFFFFFF >>> 0;
          }
        }
      }

      if (b.ballY > VRAM_HEIGHT + 12) {
        b.ballX = b.paddleX;
        b.ballY = padY - 24;
        b.vx = 200;
        b.vy = -240;
      }

      this.cpu.paramsF32[0] = b.paddleX;
      this.cpu.paramsF32[1] = b.ballX;
      this.cpu.paramsF32[2] = b.ballY;
      this.cpu.dispatchSync(JOB_BREAKOUT, now | 0, b.bricksLo, b.bricksHi);
    } else {
      const s = this.star;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) s.shipX -= 340 * dt;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) s.shipX += 340 * dt;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) s.shipY -= 260 * dt;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) s.shipY += 260 * dt;
      s.shipX = Math.max(24, Math.min(VRAM_WIDTH - 24, s.shipX));
      s.shipY = Math.max(120, Math.min(VRAM_HEIGHT - 28, s.shipY));

      s.fireCooldown -= dt;
      if (s.fireCooldown <= 0) {
        s.fireCooldown = 0.16;
        if (s.bullets.length < 16) {
          s.bullets.push({ x: s.shipX, y: s.shipY - 14 });
        }
      }

      for (let i = s.bullets.length - 1; i >= 0; i--) {
        s.bullets[i].y -= 480 * dt;
        if (s.bullets[i].y < -10) s.bullets.splice(i, 1);
      }

      for (const en of s.enemies) {
        en.x += en.vx * dt;
        en.y += 28 * dt;
        if (en.x < 24 || en.x > VRAM_WIDTH - 24) en.vx = -en.vx;
        if (en.y > VRAM_HEIGHT + 16) {
          en.y = -12;
          en.x = 40 + Math.random() * (VRAM_WIDTH - 80);
        }
        for (let i = s.bullets.length - 1; i >= 0; i--) {
          if (Math.abs(s.bullets[i].x - en.x) < 16 && Math.abs(s.bullets[i].y - en.y) < 16) {
            s.bullets.splice(i, 1);
            en.y = -18;
            en.x = 40 + Math.random() * (VRAM_WIDTH - 80);
            s.score += 50;
            break;
          }
        }
      }

      // Pack bullets & enemies into SharedArrayBuffer entity buffer
      const dv = new DataView(this.cpu.entityU8.buffer, this.cpu.entityU8.byteOffset, 256);
      for (let i = 0; i < Math.min(16, s.bullets.length); i++) {
        dv.setInt16(i * 4, s.bullets[i].x | 0, true);
        dv.setInt16(i * 4 + 2, s.bullets[i].y | 0, true);
      }
      for (let i = 0; i < Math.min(16, s.enemies.length); i++) {
        dv.setInt16(64 + i * 4, s.enemies[i].x | 0, true);
        dv.setInt16(64 + i * 4 + 2, s.enemies[i].y | 0, true);
      }

      this.cpu.paramsF32[0] = s.shipX;
      this.cpu.paramsF32[1] = s.shipY;
      this.cpu.dispatchSync(JOB_STARFIGHTER, now | 0, s.bullets.length, s.enemies.length);
    }

    // Upload SharedArrayBuffer VRAM -> WebGPU texture & present at 60 FPS
    this.renderer.present(this.cpu.vramU8);
  }
}
