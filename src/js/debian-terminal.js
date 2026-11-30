import { assemble } from './assembler.js';

const MAX_LINES = 600;

function span(text, cls = '') {
  const el = document.createElement('span');
  if (cls) el.className = cls;
  el.textContent = text;
  return el;
}

/**
 * Ultra-Fast Debian 12 (Bookworm) Terminal
 * Direct DOM ring-buffered output, zero-latency input, tab-completion,
 * command history, inline nano editor, real PCONE-32 Wasm assembly execution.
 * 100% Trusted Types-compliant (zero innerHTML).
 */
export class DebianTerminal {
  constructor(container, { vfs, cpu, getGpuBackend, onLaunchGame, onFsChange }) {
    this.container = container;
    this.vfs = vfs;
    this.cpu = cpu;
    this.getGpuBackend = getGpuBackend;
    this.onLaunchGame = onLaunchGame;
    this.onFsChange = onFsChange;

    this.cwd = '/home/user';
    this.history = [];
    this.historyIdx = -1;
    this.installedPkgs = new Set(['bash', 'coreutils', 'pcone-asm', 'webgpu-mesa', 'gnome-shell-lite']);
    this.bootTime = Date.now();
    this.nanoTarget = null;

    this._buildUI();
    this._printBanner();
  }

  _buildUI() {
    this.container.classList.add('debian-term');
    this.container.replaceChildren();

    this.outputEl = document.createElement('div');
    this.outputEl.className = 'term-output';

    this.inputRow = document.createElement('div');
    this.inputRow.className = 'term-input-row';

    this.promptEl = document.createElement('span');
    this.promptEl.className = 'term-prompt';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'term-input';
    this.inputEl.spellcheck = false;
    this.inputEl.autocomplete = 'off';
    this.inputEl.autocapitalize = 'off';
    this.inputEl.setAttribute('aria-label', 'Debian terminal command input');

    this.inputRow.append(this.promptEl, this.inputEl);

    // Inline lightweight nano editor overlay (hidden unless `nano <file>` is active)
    this.nanoWrap = document.createElement('div');
    this.nanoWrap.className = 'term-nano hidden';
    this.nanoHeader = document.createElement('div');
    this.nanoHeader.className = 'term-nano-header';
    this.nanoArea = document.createElement('textarea');
    this.nanoArea.className = 'term-nano-area';
    this.nanoArea.spellcheck = false;
    this.nanoFooter = document.createElement('div');
    this.nanoFooter.className = 'term-nano-footer';
    this.nanoFooter.textContent = 'Ctrl+S: Save   |   Esc: Exit nano';
    this.nanoWrap.append(this.nanoHeader, this.nanoArea, this.nanoFooter);

    this.container.append(this.outputEl, this.inputRow, this.nanoWrap);
    this._updatePrompt();

    this.container.addEventListener('mousedown', (e) => {
      if (this.nanoTarget) return;
      if (e.target !== this.inputEl) {
        requestAnimationFrame(() => this.inputEl.focus());
      }
    });

    this.inputEl.addEventListener('keydown', (e) => this._onKeyDown(e));
    this.nanoArea.addEventListener('keydown', (e) => this._onNanoKey(e));
  }

  focus() {
    if (this.nanoTarget) this.nanoArea.focus();
    else this.inputEl.focus();
  }

  _shortCwd() {
    return this.cwd.replace(/^\/home\/user/, '~');
  }

  _updatePrompt() {
    this.promptEl.replaceChildren(
      span('user@pcone', 't-green'),
      document.createTextNode(':'),
      span(this._shortCwd(), 't-blue'),
      document.createTextNode('$ ')
    );
  }

  println(text = '', cls = '') {
    const line = document.createElement('div');
    line.className = cls ? `term-line ${cls}` : 'term-line';
    line.textContent = text;
    this.outputEl.appendChild(line);
    this._trimAndScroll();
  }

  printNodes(nodes, cls = '') {
    const line = document.createElement('div');
    line.className = cls ? `term-line ${cls}` : 'term-line';
    for (const n of nodes) {
      line.appendChild(typeof n === 'string' ? document.createTextNode(n) : n);
    }
    this.outputEl.appendChild(line);
    this._trimAndScroll();
  }

  _printPromptEcho(text) {
    this.printNodes([
      span('user@pcone', 't-green'),
      ':',
      span(this._shortCwd(), 't-blue'),
      '$ ',
      text,
    ]);
  }

  _trimAndScroll() {
    while (this.outputEl.childNodes.length > MAX_LINES) {
      this.outputEl.removeChild(this.outputEl.firstChild);
    }
    this.outputEl.scrollTop = this.outputEl.scrollHeight;
  }

  _printBanner() {
    const tel = this.cpu.getTelemetry();
    const sabLabel = tel.isShared ? `SharedArrayBuffer (${tel.coreCount} cores)` : 'Single-Core Fallback';
    this.printNodes([
      span('Debian GNU/Linux 12 (bookworm)', 't-bold t-cyan'),
      ' — WebUX PCONE .swbn',
    ]);
    this.printNodes([
      span('CPU:', 't-dim'),
      ` PCONE-32 Wasm (${sabLabel})  `,
      span('GPU:', 't-dim'),
      ` ${this.getGpuBackend()}`,
    ]);
    this.println('Type "help", "neofetch", "bench", "run fib.s", or "play doom3d".', 't-dim');
    this.println('');
  }

  _onKeyDown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      const raw = this.inputEl.value;
      this.inputEl.value = '';
      this.runCommand(raw);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.history.length > 0) {
        this.historyIdx = Math.max(0, this.historyIdx === -1 ? this.history.length - 1 : this.historyIdx - 1);
        this.inputEl.value = this.history[this.historyIdx];
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (this.historyIdx !== -1) {
        this.historyIdx++;
        if (this.historyIdx >= this.history.length) {
          this.historyIdx = -1;
          this.inputEl.value = '';
        } else {
          this.inputEl.value = this.history[this.historyIdx];
        }
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      this._autocomplete();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      this.outputEl.replaceChildren();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      this._printPromptEcho(`${this.inputEl.value}^C`);
      this.inputEl.value = '';
    }
  }

  _autocomplete() {
    const val = this.inputEl.value;
    const parts = val.split(' ');
    const last = parts[parts.length - 1];
    if (parts.length === 1) {
      const cmds = [
        'help', 'clear', 'ls', 'll', 'cd', 'pwd', 'cat', 'echo', 'touch', 'mkdir',
        'rm', 'nano', 'uname', 'neofetch', 'lscpu', 'free', 'top', 'uptime',
        'whoami', 'hostname', 'date', 'history', 'apt', 'run', 'asm', 'bench', 'play',
      ];
      const hit = cmds.find((c) => c.startsWith(last));
      if (hit) this.inputEl.value = hit + ' ';
    } else {
      const entries = this.vfs.listDir(this.cwd) || [];
      const hit = entries.find((e) => e.name.startsWith(last));
      if (hit) {
        parts[parts.length - 1] = hit.name + (hit.type === 'dir' ? '/' : '');
        this.inputEl.value = parts.join(' ');
      }
    }
  }

  _onNanoKey(e) {
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.vfs.writeFile(this.nanoTarget, this.nanoArea.value);
      this.nanoFooter.textContent = `Saved ${this.nanoTarget}   |   Esc: Exit nano`;
      if (this.onFsChange) this.onFsChange();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.nanoWrap.classList.add('hidden');
      this.nanoTarget = null;
      this.inputEl.focus();
    }
  }

  runCommand(raw) {
    const line = raw.trim();
    this._printPromptEcho(raw);
    if (!line) return;

    this.history.push(line);
    this.historyIdx = -1;

    const tokens = line.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
    const cmd = tokens[0];
    const args = tokens.slice(1).map((a) => a.replace(/^"|"$/g, ''));

    switch (cmd) {
      case 'help':
        this.println('Files & Shell:  ls, ll, cd, pwd, cat, echo, touch, mkdir, rm, nano, clear');
        this.println('Debian System:  neofetch, uname, lscpu, free, top, uptime, whoami, date, apt');
        this.println('Wasm CPU & GPU: run <file.s>, bench, play <doom3d|breakout|starfighter>');
        break;

      case 'clear':
        this.outputEl.replaceChildren();
        break;

      case 'pwd':
        this.println(this.cwd);
        break;

      case 'whoami':
        this.println('user');
        break;

      case 'hostname':
        this.println('pcone-debian');
        break;

      case 'date':
        this.println(new Date().toString());
        break;

      case 'uptime': {
        const secs = Math.floor((Date.now() - this.bootTime) / 1000);
        const mins = Math.floor(secs / 60);
        this.println(`up ${mins}m ${secs % 60}s,  1 user,  load average: 0.12, 0.08, 0.05`);
        break;
      }

      case 'uname':
        this.println('Linux pcone-debian 6.6.0-pcone-wasm #1 SMP PREEMPT WebAssembly pcone32 GNU/Linux');
        break;

      case 'ls':
      case 'll': {
        const target = args[0] ? this.vfs.resolvePath(this.cwd, args[0]) : this.cwd;
        const list = this.vfs.listDir(target);
        if (!list) {
          this.println(`ls: cannot access '${args[0] || target}': No such file or directory`, 't-red');
          break;
        }
        if (cmd === 'll' || args.includes('-l') || args.includes('-la')) {
          for (const item of list) {
            const perm = item.type === 'dir' ? 'drwxr-xr-x' : '-rw-r--r--';
            const cls = item.type === 'dir' ? 't-blue t-bold' : '';
            this.printNodes([
              span(`${perm} 1 user user ${String(item.size).padStart(5, ' ')} `, 't-dim'),
              span(item.name, cls),
            ]);
          }
        } else if (list.length === 0) {
          this.printNodes([span('(empty)', 't-dim')]);
        } else {
          const nodes = [];
          list.forEach((it, idx) => {
            if (idx > 0) nodes.push('   ');
            nodes.push(
              it.type === 'dir'
                ? span(`${it.name}/`, 't-blue t-bold')
                : span(it.name)
            );
          });
          this.printNodes(nodes);
        }
        break;
      }

      case 'cd': {
        const dest = this.vfs.resolvePath(this.cwd, args[0] || '~');
        const node = this.vfs.getNode(dest);
        if (!node || node.type !== 'dir') {
          this.println(`bash: cd: ${args[0]}: No such directory`, 't-red');
        } else {
          this.cwd = dest;
          this._updatePrompt();
        }
        break;
      }

      case 'cat': {
        if (!args[0]) {
          this.println('usage: cat <file>', 't-yellow');
          break;
        }
        const path = this.vfs.resolvePath(this.cwd, args[0]);
        const node = this.vfs.getNode(path);
        if (!node || node.type !== 'file') {
          this.println(`cat: ${args[0]}: No such file`, 't-red');
        } else {
          node.content.split('\n').forEach((l) => this.println(l));
        }
        break;
      }

      case 'echo':
        this.println(args.join(' '));
        break;

      case 'touch': {
        if (!args[0]) break;
        const path = this.vfs.resolvePath(this.cwd, args[0]);
        if (!this.vfs.getNode(path)) {
          this.vfs.writeFile(path, '');
          if (this.onFsChange) this.onFsChange();
        }
        break;
      }

      case 'mkdir': {
        if (!args[0]) break;
        const path = this.vfs.resolvePath(this.cwd, args[0]);
        if (!this.vfs.mkdir(path)) {
          this.println(`mkdir: cannot create directory '${args[0]}'`, 't-red');
        } else if (this.onFsChange) {
          this.onFsChange();
        }
        break;
      }

      case 'rm': {
        if (!args[0]) break;
        const path = this.vfs.resolvePath(this.cwd, args[0]);
        if (!this.vfs.rm(path)) {
          this.println(`rm: cannot remove '${args[0]}'`, 't-red');
        } else if (this.onFsChange) {
          this.onFsChange();
        }
        break;
      }

      case 'nano': {
        if (!args[0]) {
          this.println('usage: nano <filename>', 't-yellow');
          break;
        }
        const path = this.vfs.resolvePath(this.cwd, args[0]);
        const node = this.vfs.getNode(path);
        this.nanoTarget = path;
        this.nanoHeader.textContent = `GNU nano 7.2 — ${path}`;
        this.nanoArea.value = node && node.type === 'file' ? node.content : '';
        this.nanoFooter.textContent = 'Ctrl+S: Save   |   Esc: Exit nano';
        this.nanoWrap.classList.remove('hidden');
        this.nanoArea.focus();
        break;
      }

      case 'history':
        this.history.forEach((h, i) => this.println(`${String(i + 1).padStart(4, ' ')}  ${h}`));
        break;

      case 'neofetch': {
        const tel = this.cpu.getTelemetry();
        const gpu = this.getGpuBackend();
        const rows = [
          ['   _,met$$$$$gg.      ', 'user@pcone-debian', 't-green t-bold'],
          [' ,g$$$$$$$$$$$$$$$P.  ', '-----------------', ''],
          [' ,g$$P"     """Y$$.". ', `OS: Debian GNU/Linux 12 (bookworm) .swbn`, 't-cyan'],
          [' $$P\'              `$$$', 'DE: GNOME 46 Lightweight Shell', 't-cyan'],
          [' $$P       ,ggs.     `$', `CPU: PCONE-32 Wasm (${tel.coreCount} cores)`, 't-cyan'],
          [' d$$\'     ,$P"\'   .    ', `IPC: ${tel.isShared ? 'SharedArrayBuffer + Atomics' : 'ArrayBuffer'}`, 't-cyan'],
          [' $$P      d$\'     ,    ', `GPU: ${gpu} High-Performance`, 't-cyan'],
          [' $$:      $$.   -    , ', 'VRAM: 640x360 RGBA32 (60 FPS Target)', 't-cyan'],
          ['  `$$.                 ', `Memory: ${(tel.shmBytes / 1024).toFixed(0)} KB Shared + 64 KB/core RAM`, 't-cyan'],
        ];
        rows.forEach(([art, info, cls]) => {
          this.printNodes([span(art, 't-red t-bold'), ' ', span(info, cls)]);
        });
        break;
      }

      case 'lscpu': {
        const tel = this.cpu.getTelemetry();
        this.println('Architecture:            pcone32 (WebAssembly)');
        this.println(`CPU(s):                  ${tel.coreCount}`);
        this.println(`SharedArrayBuffer:       ${tel.isShared ? 'Enabled (Cross-Origin Isolated)' : 'Disabled'}`);
        this.println('Word size:               32-bit RISC (16 GPRs)');
        this.println(`Last frame compute:      ${(tel.lastFrameTimeUs / 1000).toFixed(2)} ms`);
        break;
      }

      case 'free': {
        const tel = this.cpu.getTelemetry();
        this.println('               total        used        free      shared');
        this.println(`Mem:          64000K       4096K      59904K       ${Math.round(tel.shmBytes / 1024)}K`);
        break;
      }

      case 'top': {
        const tel = this.cpu.getTelemetry();
        this.println(`PCONE-32 Multi-Core Wasm Telemetry (${tel.coreCount} cores):`, 't-cyan');
        tel.coreLoads.forEach((load, i) => {
          const bars = '#'.repeat(Math.round(load / 5)).padEnd(20, '.');
          this.println(`  Core ${i}: [${bars}] ${String(load).padStart(3, ' ')}%  (${tel.coreUs[i]} us/frame)`);
        });
        break;
      }

      case 'apt': {
        const sub = args[0];
        if (sub === 'update') {
          this.println('Hit:1 https://deb.debian.org/debian bookworm InRelease');
          this.println('Reading package lists... Done');
        } else if (sub === 'list') {
          this.println('Installed packages: ' + Array.from(this.installedPkgs).join(', '));
        } else if (sub === 'install' && args[1]) {
          this.installedPkgs.add(args[1]);
          this.println(`Setting up ${args[1]} (1.0-pcone) ... Done`, 't-green');
        } else {
          this.println('usage: apt [update | list | install <pkg>]');
        }
        break;
      }

      case 'bench': {
        this.println('Running multi-core Wasm CPU benchmark across all cores...', 't-yellow');
        const res = this.cpu.runBenchmark(10_000_000);
        this.printNodes([
          span('Result:', 't-green t-bold'),
          ` ${res.mips.toFixed(1)} MIPS across ${res.cores} Wasm core(s) in ${res.elapsedMs.toFixed(1)} ms (${res.sharedMemory ? 'SharedArrayBuffer' : 'Single-Core'})`,
        ]);
        break;
      }

      case 'asm':
      case 'run': {
        if (!args[0]) {
          this.println('usage: run <file.s>   (try: run fib.s or run sum.s)', 't-yellow');
          break;
        }
        const path = this.vfs.resolvePath(this.cwd, args[0]);
        const node = this.vfs.getNode(path);
        if (!node || node.type !== 'file') {
          this.println(`run: ${args[0]}: No such file`, 't-red');
          break;
        }
        try {
          const code = assemble(node.content);
          const res = this.cpu.executeProgram(code);
          if (res.stdout) {
            res.stdout.replace(/\n$/, '').split('\n').forEach((l) => this.println(l, 't-green'));
          }
          this.println(
            `[PCONE-32] ${res.status === 1 ? 'HALT' : res.status === 2 ? 'FAULT' : 'LIMIT'} | ${res.cycles} cycles in ${res.elapsedMs.toFixed(3)} ms | R0=${res.regs[0]} R1=${res.regs[1]} R2=${res.regs[2]}`,
            't-dim'
          );
        } catch (err) {
          this.println(`Assembler error: ${err.message}`, 't-red');
        }
        break;
      }

      case 'play': {
        const game = (args[0] || 'doom3d').toLowerCase();
        if (!['doom3d', 'breakout', 'starfighter'].includes(game)) {
          this.println('Available 60 FPS games: doom3d, breakout, starfighter', 't-yellow');
          break;
        }
        this.println(`Launching ${game} on Multi-Core Wasm CPU + ${this.getGpuBackend()}...`, 't-cyan');
        if (this.onLaunchGame) this.onLaunchGame(game);
        break;
      }

      default:
        this.println(`bash: ${cmd}: command not found (type "help")`, 't-red');
    }
  }
}
