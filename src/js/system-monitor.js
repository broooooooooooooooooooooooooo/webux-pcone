/**
 * Lightweight GNOME System Monitor
 * Live Multi-Core Wasm CPU, SharedArrayBuffer, and WebGPU Telemetry.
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
    this.container.innerHTML = '';

    this.summaryEl = document.createElement('div');
    this.summaryEl.className = 'sysmon-summary';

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
    this.summaryEl.innerHTML = `
      <div class="sysmon-stat"><span class="sysmon-label">Architecture</span><strong>PCONE-32 Wasm</strong></div>
      <div class="sysmon-stat"><span class="sysmon-label">Shared Memory</span><strong>${tel.isShared ? 'SharedArrayBuffer' : 'ArrayBuffer'}</strong></div>
      <div class="sysmon-stat"><span class="sysmon-label">Graphics API</span><strong>${this.getGpuBackend()}</strong></div>
      <div class="sysmon-stat"><span class="sysmon-label">Frame Compute</span><strong>${(tel.lastFrameTimeUs / 1000).toFixed(2)} ms</strong></div>
    `;

    if (this.coresEl.children.length !== tel.coreCount) {
      this.coresEl.innerHTML = '';
      for (let i = 0; i < tel.coreCount; i++) {
        const row = document.createElement('div');
        row.className = 'core-row';
        row.innerHTML = `
          <span class="core-name">Core ${i}</span>
          <div class="core-track"><div class="core-fill"></div></div>
          <span class="core-val">0%</span>
        `;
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
