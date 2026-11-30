import { CpuManager } from './cpu-manager.js';
import { VirtualFS } from './vfs.js';
import { DebianTerminal } from './debian-terminal.js';
import { GamesHub } from './games-hub.js';
import { SystemMonitor } from './system-monitor.js';
import { FilesApp } from './files-app.js';
import { GnomeWM } from './gnome-wm.js';

async function boot() {
  const workspaceEl = document.getElementById('gnome-workspace');
  const dockEl = document.getElementById('gnome-dock');
  const clockEl = document.getElementById('topbar-clock');
  const statusEl = document.getElementById('topbar-hw-status');
  const activitiesBtn = document.getElementById('btn-activities');
  const gameModeBtn = document.getElementById('btn-gamemode');
  const fullscreenBtn = document.getElementById('btn-fullscreen');

  // Update GNOME top bar clock
  const updateClock = () => {
    const now = new Date();
    clockEl.textContent = now.toLocaleTimeString([], {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };
  updateClock();
  setInterval(updateClock, 15000);

  // Boot Multi-Core Wasm CPU + SharedArrayBuffer
  const cpu = new CpuManager();
  await cpu.init();

  const vfs = new VirtualFS();
  const wm = new GnomeWM(workspaceEl, dockEl);

  // Responsive initial window placement
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const termW = Math.min(540, Math.floor(vw * 0.44));
  const gameW = Math.min(680, Math.floor(vw * 0.50));
  const winH = Math.min(480, vh - 128);

  let gamesHub = null;
  let terminal = null;
  let filesApp = null;

  // 1. Gaming Hub Window (WebGPU + Multi-Core Wasm 60 FPS)
  const gameBody = wm.createWindow({
    id: 'games',
    title: 'PCONE Gaming — WebGPU + Multi-Core Wasm (60 FPS)',
    x: Math.max(16, vw - gameW - 20),
    y: 20,
    width: gameW,
    height: winH,
    open: true,
    onToggleVisible: (vis) => {
      if (!gamesHub) return;
      if (vis) gamesHub.start();
      else gamesHub.stop();
    },
  });
  gamesHub = new GamesHub(gameBody, { cpu });
  const gpuBackend = await gamesHub.init();

  // 2. Debian 12 Terminal Window
  const termBody = wm.createWindow({
    id: 'terminal',
    title: 'user@pcone: ~ — Debian 12 Terminal',
    x: 20,
    y: 20,
    width: termW,
    height: winH,
    open: true,
    onFocus: () => terminal && terminal.focus(),
  });
  terminal = new DebianTerminal(termBody, {
    vfs,
    cpu,
    getGpuBackend: () => gpuBackend,
    onLaunchGame: (gameId) => {
      wm.show('games');
      gamesHub.selectGame(gameId);
    },
    onFsChange: () => filesApp && filesApp.render(),
  });

  // 3. System Monitor Window (minimized initially, click dock to open)
  const sysBody = wm.createWindow({
    id: 'sysmon',
    title: 'System Monitor — Wasm Cores & SharedArrayBuffer',
    x: 110,
    y: 72,
    width: 520,
    height: 360,
    open: false,
  });
  new SystemMonitor(sysBody, { cpu, getGpuBackend: () => gpuBackend });

  // 4. Files (Nautilus) Window (minimized initially, click dock to open)
  const filesBody = wm.createWindow({
    id: 'files',
    title: 'Files — Debian VFS',
    x: 150,
    y: 96,
    width: 560,
    height: 380,
    open: false,
  });
  filesApp = new FilesApp(filesBody, {
    vfs,
    onOpenInTerminal: (cmd) => {
      wm.show('terminal');
      terminal.runCommand(cmd);
    },
  });

  // Hardware status indicator in GNOME Top Bar
  const tel = cpu.getTelemetry();
  statusEl.textContent = `${tel.coreCount}C Wasm · ${tel.isShared ? 'SAB' : '1T'} · ${gpuBackend}`;

  // Dock icon bindings
  for (const btn of dockEl.querySelectorAll('[data-app]')) {
    btn.addEventListener('click', () => wm.toggle(btn.dataset.app));
  }

  // Top bar buttons
  activitiesBtn.addEventListener('click', () => {
    wm.setOverview(!wm.overviewActive);
    activitiesBtn.classList.toggle('active', wm.overviewActive);
  });

  let gameMode = true;
  gameModeBtn.classList.add('active');
  gameModeBtn.addEventListener('click', () => {
    gameMode = !gameMode;
    gameModeBtn.classList.toggle('active', gameMode);
    gameModeBtn.textContent = gameMode ? 'Game Mode: ON' : 'Game Mode: OFF';
    document.body.classList.toggle('gamemode-perf', gameMode);
  });

  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  // Global keyboard shortcuts (Alt+T = Terminal, Alt+G = Games, Alt+A = Activities)
  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.key.toLowerCase() === 't') {
      e.preventDefault();
      wm.show('terminal');
    } else if (e.altKey && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      wm.show('games');
    } else if (e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      wm.setOverview(!wm.overviewActive);
      activitiesBtn.classList.toggle('active', wm.overviewActive);
    }
  });

  wm.focus('terminal');
}

boot().catch((err) => {
  console.error('WebUX PCONE boot error:', err);
  const el = document.getElementById('topbar-hw-status');
  if (el) el.textContent = 'Boot Error: ' + err.message;
});
