import {
  VRAM_WIDTH,
  VRAM_HEIGHT,
  VRAM_PIXELS,
  CTRL_OFFSET,
  PARAMS_OFFSET,
  ENTITY_OFFSET,
  VRAM_OFFSET,
  TOTAL_SHM_BYTES,
  CTRL_JOB_SEQ,
  CTRL_JOB_TYPE,
  CTRL_DONE_COUNT,
  CTRL_NUM_CORES,
  CTRL_TIME_MS,
  CTRL_EXTRA_0,
  CTRL_EXTRA_1,
  CTRL_CORE_CYCLES_BASE,
  CTRL_CORE_LOAD_BASE,
  JOB_DOOM3D,
  JOB_BREAKOUT,
  JOB_STARFIGHTER,
  JOB_BENCHMARK,
} from './memory-layout.js';

/**
 * Multi-Core Wasm CPU Manager
 * Uses SharedArrayBuffer + Atomics across N Web Worker cores when crossOriginIsolated
 * (automatic in .swbn Isolated Web Apps and dev server), with transparent single-core
 * Wasm fallback so it works on the very first try everywhere.
 */
export class CpuManager {
  constructor() {
    this.isShared = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated === true;
    this.coreCount = this.isShared
      ? Math.max(2, Math.min(navigator.hardwareConcurrency || 4, 8))
      : 1;

    this.shm = this.isShared
      ? new SharedArrayBuffer(TOTAL_SHM_BYTES)
      : new ArrayBuffer(TOTAL_SHM_BYTES);

    this.ctrl = new Int32Array(this.shm, CTRL_OFFSET, 64);
    this.paramsF32 = new Float32Array(this.shm, PARAMS_OFFSET, 64);
    this.entityU8 = new Uint8Array(this.shm, ENTITY_OFFSET, 2048);
    this.vramU8 = new Uint8Array(this.shm, VRAM_OFFSET, VRAM_PIXELS * 4);
    this.vramU32 = new Uint32Array(this.shm, VRAM_OFFSET, VRAM_PIXELS);

    this.workers = [];
    this.mainWasm = null;
    this.mainWasmMem = null;
    this.ready = false;
    this.lastFrameTimeUs = 0;
    this.totalJobs = 0;
  }

  async init() {
    const resp = await fetch('./wasm/cpu.wasm');
    const bytes = await resp.arrayBuffer();
    const wasmModule = await WebAssembly.compile(bytes);

    // Always keep a local Wasm instance on main thread for instant RISC assembly execution & fallback
    const inst = await WebAssembly.instantiate(wasmModule);
    this.mainWasm = inst.exports;
    this.mainWasmMem = this.mainWasm.memory;
    this.mainWasm.cpu_reset();

    if (this.isShared) {
      Atomics.store(this.ctrl, CTRL_NUM_CORES, this.coreCount);
      const readyPromises = [];
      for (let i = 0; i < this.coreCount; i++) {
        const workerHref = new URL('./cpu-worker.js', import.meta.url).href;
        const workerUrl = globalThis.__pconeScriptUrl ? globalThis.__pconeScriptUrl(workerHref) : workerHref;
        const w = new Worker(workerUrl, { type: 'module' });
        readyPromises.push(
          new Promise((resolve) => {
            w.onmessage = (ev) => {
              if (ev.data && ev.data.type === 'ready') resolve();
            };
          })
        );
        w.postMessage({ type: 'init', coreId: i, shm: this.shm, wasmModule });
        this.workers.push(w);
      }
      await Promise.all(readyPromises);
    }

    this.ready = true;
  }

  /**
   * Dispatch a parallel multi-core job and wait for all cores to finish.
   * Uses Atomics.notify to wake all worker cores simultaneously.
   */
  dispatchSync(jobType, timeMs, extra0 = 0, extra1 = 0) {
    const t0 = performance.now();
    this.totalJobs++;

    if (!this.isShared) {
      this._runSingleCore(jobType, timeMs, extra0, extra1);
      this.lastFrameTimeUs = Math.round((performance.now() - t0) * 1000);
      this.ctrl[CTRL_CORE_CYCLES_BASE] = this.lastFrameTimeUs;
      this.ctrl[CTRL_CORE_LOAD_BASE] = Math.min(100, Math.round((this.lastFrameTimeUs / 16667) * 100));
      return;
    }

    Atomics.store(this.ctrl, CTRL_JOB_TYPE, jobType);
    Atomics.store(this.ctrl, CTRL_TIME_MS, timeMs | 0);
    Atomics.store(this.ctrl, CTRL_EXTRA_0, extra0 | 0);
    Atomics.store(this.ctrl, CTRL_EXTRA_1, extra1 | 0);
    Atomics.store(this.ctrl, CTRL_DONE_COUNT, 0);

    // Wake all worker cores simultaneously
    Atomics.add(this.ctrl, CTRL_JOB_SEQ, 1);
    Atomics.notify(this.ctrl, CTRL_JOB_SEQ, this.coreCount);

    // Brief spin-wait (usually < 1.2ms for 640x360 across 4-8 Wasm cores)
    const deadline = performance.now() + 30;
    while (Atomics.load(this.ctrl, CTRL_DONE_COUNT) < this.coreCount) {
      if (performance.now() > deadline) break;
    }

    this.lastFrameTimeUs = Math.round((performance.now() - t0) * 1000);
  }

  _runSingleCore(jobType, timeMs, extra0, extra1) {
    const w = this.mainWasm;
    const vramPtr = w.get_vram_ptr();
    const ramPtr = w.get_ram_ptr();

    if (jobType === JOB_DOOM3D) {
      w.render_doom3d_slice(
        VRAM_WIDTH, VRAM_HEIGHT, 0, VRAM_HEIGHT,
        this.paramsF32[0], this.paramsF32[1],
        this.paramsF32[2], this.paramsF32[3],
        this.paramsF32[4], this.paramsF32[5],
        timeMs, extra0,
        this.paramsF32[6], this.paramsF32[7], extra1
      );
      this.vramU32.set(new Uint32Array(this.mainWasmMem.buffer, vramPtr, VRAM_PIXELS));
    } else if (jobType === JOB_BREAKOUT) {
      w.render_breakout_slice(
        VRAM_WIDTH, VRAM_HEIGHT, 0, VRAM_HEIGHT,
        this.paramsF32[0], this.paramsF32[1], this.paramsF32[2],
        extra0 >>> 0, extra1 >>> 0, timeMs
      );
      this.vramU32.set(new Uint32Array(this.mainWasmMem.buffer, vramPtr, VRAM_PIXELS));
    } else if (jobType === JOB_STARFIGHTER) {
      new Uint8Array(this.mainWasmMem.buffer, ramPtr, 256).set(this.entityU8.subarray(0, 256));
      w.render_starfighter_slice(
        VRAM_WIDTH, VRAM_HEIGHT, 0, VRAM_HEIGHT,
        this.paramsF32[0], this.paramsF32[1],
        timeMs, extra0, extra1
      );
      this.vramU32.set(new Uint32Array(this.mainWasmMem.buffer, vramPtr, VRAM_PIXELS));
    } else if (jobType === JOB_BENCHMARK) {
      w.cpu_benchmark(extra0 >>> 0, 0x1337);
    }
  }

  /**
   * Execute compiled PCONE-32 32-bit RISC bytecode on the Wasm CPU emulator.
   */
  executeProgram(bytecodeU8, maxCycles = 200000) {
    const w = this.mainWasm;
    w.cpu_reset();
    const ramPtr = w.get_ram_ptr();
    const regsPtr = w.get_regs_ptr();
    const stdoutPtr = w.get_stdout_ptr();
    const vramPtr = w.get_vram_ptr();

    const ram = new Uint8Array(this.mainWasmMem.buffer, ramPtr, 65536);
    ram.fill(0);
    ram.set(bytecodeU8.subarray(0, Math.min(bytecodeU8.length, 65536)));

    const t0 = performance.now();
    const status = w.cpu_step(maxCycles);
    const elapsedMs = performance.now() - t0;

    const regs = new Int32Array(this.mainWasmMem.buffer, regsPtr, 24);
    const outLen = Math.max(0, Math.min(4096, regs[20]));
    const stdoutBytes = new Uint8Array(this.mainWasmMem.buffer, stdoutPtr, outLen);
    const stdout = new TextDecoder().decode(stdoutBytes);

    // Sync VRAM in case program used PLOT / CLEAR opcodes
    this.vramU32.set(new Uint32Array(this.mainWasmMem.buffer, vramPtr, VRAM_PIXELS));

    return {
      status, // 0=running, 1=halted, 2=fault
      cycles: regs[19],
      elapsedMs,
      stdout,
      regs: Array.from(regs.subarray(0, 16)),
      pc: regs[16],
      sp: regs[17],
    };
  }

  /**
   * Run parallel multi-core Wasm CPU benchmark across all cores.
   */
  runBenchmark(iterationsPerCore = 8_000_000) {
    const t0 = performance.now();
    this.dispatchSync(JOB_BENCHMARK, 0, iterationsPerCore, 0);
    const elapsedMs = Math.max(0.1, performance.now() - t0);
    // Each loop iteration executes ~5 integer ALU/rotate ops
    const totalOps = iterationsPerCore * 5 * this.coreCount;
    const mips = (totalOps / (elapsedMs / 1000)) / 1_000_000;
    return {
      cores: this.coreCount,
      sharedMemory: this.isShared,
      elapsedMs,
      totalOps,
      mips,
    };
  }

  getTelemetry() {
    const coreLoads = [];
    const coreUs = [];
    for (let i = 0; i < this.coreCount; i++) {
      coreLoads.push(this.isShared ? Atomics.load(this.ctrl, CTRL_CORE_LOAD_BASE + i) : this.ctrl[CTRL_CORE_LOAD_BASE + i]);
      coreUs.push(this.isShared ? Atomics.load(this.ctrl, CTRL_CORE_CYCLES_BASE + i) : this.ctrl[CTRL_CORE_CYCLES_BASE + i]);
    }
    return {
      isShared: this.isShared,
      coreCount: this.coreCount,
      lastFrameTimeUs: this.lastFrameTimeUs,
      coreLoads,
      coreUs,
      shmBytes: TOTAL_SHM_BYTES,
    };
  }
}
