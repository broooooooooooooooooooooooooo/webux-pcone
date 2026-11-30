/**
 * Lightweight GNOME System Monitor
 * Live Multi-Core Wasm CPU, SharedArrayBuffer, and WebGPU Telemetry.
 * Built with Trusted Types-safe DOM APIs (zero innerHTML).
 */
export class SystemMonitor {
  constructor(container, { cpu, getGpuBackend }) {
    this.container = container;
    this.cpu = cpu;
    this.getGpuBackend = getGpuBackend;
    this._buildUI();
    this.timer = setInterval(() => this.refresh(), 400);
  }

  _buildUI() {
    this.container.classList.add('sysmon');
    this.container.replaceChildren();

    this.summaryEl = document.createElement('div');
    this.summaryEl.className = 'sysmon-summary';

    this.statValues = {};
    for (const [key, label] of [
      ['arch', 'Architecture'],
      ['shm', 'Shared Memory'],
      ['gpu', 'Graphics API'],
      ['frame', 'Frame Compute'],
    ]) {
      const card = document.createElement('div');
      card.className = 'sysmon-stat';
      const lbl = document.createElement('span');
      lbl.className = 'sysmon-label';
      lbl.textContent = label;
      const val = document.createElement('strong');
      val.textContent = '—';
      card.append(lbl, val);
      this.summaryEl.appendChild(card);
      this.statValues[key] = val;
    }

    this.coresEl = document.createElement('div');
    this.coresEl.className = 'sysmon-cores';

    const actions = document.createElement('div');
    actions.className = 'sysmon-actions';

    const benchBtn = document.createElement('button');
    benchBtn.type = 'button';
    benchBtn.className = 'gnome-btn';
    benchBtn.textContent = 'Run Multi-Core Wasm Benchmark';
    benchBtn.addEventListener('click', () => {
      const res = this.cpu.runBenchmark(10_000_000);
      this.benchOut.textContent =
        `${res.mips.toFixed(1)} MIPS across ${res.cores} core(s) (${res.elapsedMs.toFixed(1)} ms)`;
    });

    this.benchOut = document.createElement('span');
    this.benchOut.className = 'sysmon-bench-out';
    this.benchOut.textContent = 'Ready';

    actions.append(benchBtn, this.benchOut);
    this.container.append(this.summaryEl, this.coresEl, actions);
    this.refresh();
  }

  refresh() {
    if (!this.cpu.ready) return;
    const tel = this.cpu.getTelemetry();
    this.statValues.arch.textContent = 'PCONE-32 Wasm';
    this.statValues.shm.textContent = tel.isShared ? 'SharedArrayBuffer' : 'ArrayBuffer';
    this.statValues.gpu.textContent = this.getGpuBackend();
    this.statValues.frame.textContent = `${(tel.lastFrameTimeUs / 1000).toFixed(2)} ms`;

    if (this.coresEl.children.length !== tel.coreCount) {
      this.coresEl.replaceChildren();
      for (let i = 0; i < tel.coreCount; i++) {
        const row = document.createElement('div');
        row.className = 'core-row';

        const name = document.createElement('span');
        name.className = 'core-name';
        name.textContent = `Core ${i}`;

        const track = document.createElement('div');
        track.className = 'core-track';
        const fill = document.createElement('div');
        fill.className = 'core-fill';
        track.appendChild(fill);

        const val = document.createElement('span');
        val.className = 'core-val';
        val.textContent = '0%';

        row.append(name, track, val);
        this.coresEl.appendChild(row);
      }
    }

    for (let i = 0; i < tel.coreCount; i++) {
      const row = this.coresEl.children[i];
      const pct = tel.coreLoads[i];
      row.querySelector('.core-fill').style.width = `${Math.max(4, pct)}%`;
      row.querySelector('.core-val').textContent = `${pct}% (${tel.coreUs[i]}µs)`;
    }
  }
}
