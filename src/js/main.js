import { CpuManager } from './cpu-manager.js';
import { VirtualFS } from './vfs.js';
import { DebianVM } from './debian-vm.js';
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

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const vmW = Math.min(760, Math.floor(vw * 0.56));
  const gameW = Math.min(540, Math.floor(vw * 0.40));
  const winH = Math.min(520, vh - 124);

  let debianVm = null;
  let gamesHub = null;
  let terminal = null;
  let filesApp = null;

  // 1. Real Debian 12 Linux ISO Virtual Machine (v86 x86 Wasm)
  const vmBody = wm.createWindow({
    id: 'debian-vm',
    title: 'Debian GNU/Linux 12 (Bookworm) — Real ISO x86 VM',
    x: 16,
    y: 16,
    width: vmW,
    height: winH,
    open: true,
    onFocus: () => debianVm && debianVm.setKeyboardActive(true),
  });
  debianVm = new DebianVM(vmBody);
  debianVm.boot();

  // 2. Gaming Hub Window (WebGPU + Multi-Core Wasm 60 FPS)
  const gameBody = wm.createWindow({
    id: 'games',
    title: 'PCONE Gaming — WebGPU + Multi-Core Wasm (60 FPS)',
    x: Math.max(16, vw - gameW - 16),
    y: 16,
    width: gameW,
    height: winH,
    open: true,
    onFocus: () => debianVm && debianVm.setKeyboardActive(false),
    onToggleVisible: (vis) => {
      if (!gamesHub) return;
      if (vis) gamesHub.start();
      else gamesHub.stop();
    },
  });
  gamesHub = new GamesHub(gameBody, { cpu });
  const gpuBackend = await gamesHub.init();

  // 3. Fast PCONE-32 Terminal Window (click Dock -> Terminal to open)
  const termBody = wm.createWindow({
    id: 'terminal',
    title: 'PCONE-32 Fast Terminal (Wasm RISC Shell)',
    x: 80,
    y: 52,
    width: 560,
    height: 400,
    open: false,
    onFocus: () => {
      if (debianVm) debianVm.setKeyboardActive(false);
      if (terminal) terminal.focus();
    },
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

  // 4. System Monitor Window
  const sysBody = wm.createWindow({
    id: 'sysmon',
    title: 'System Monitor — Wasm Cores & SharedArrayBuffer',
    x: 120,
    y: 76,
    width: 520,
    height: 360,
    open: false,
    onFocus: () => debianVm && debianVm.setKeyboardActive(false),
  });
  new SystemMonitor(sysBody, { cpu, getGpuBackend: () => gpuBackend });

  // 5. Files (Nautilus) Window
  const filesBody = wm.createWindow({
    id: 'files',
    title: 'Files — PCONE VFS',
    x: 160,
    y: 100,
    width: 560,
    height: 380,
    open: false,
    onFocus: () => debianVm && debianVm.setKeyboardActive(false),
  });
  filesApp = new FilesApp(filesBody, {
    vfs,
    onOpenInTerminal: (cmd) => {
      wm.show('terminal');
      terminal.runCommand(cmd);
    },
  });

  const tel = cpu.getTelemetry();
  statusEl.textContent = `Debian 12 ISO · ${tel.coreCount}C Wasm · ${tel.isShared ? 'SAB' : '1T'} · ${gpuBackend}`;

  for (const btn of dockEl.querySelectorAll('[data-app]')) {
    btn.addEventListener('click', () => wm.toggle(btn.dataset.app));
  }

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

  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      wm.show('debian-vm');
    } else if (e.altKey && e.key.toLowerCase() === 't') {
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

  wm.focus('debian-vm');
}

boot().catch((err) => {
  console.error('WebUX PCONE boot error:', err);
  const el = document.getElementById('topbar-hw-status');
  if (el) el.textContent = 'Boot Error: ' + err.message;
});
