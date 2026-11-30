import {
  VRAM_WIDTH,
  VRAM_HEIGHT,
  CTRL_OFFSET,
  PARAMS_OFFSET,
  ENTITY_OFFSET,
  VRAM_OFFSET,
  CTRL_JOB_SEQ,
  CTRL_JOB_TYPE,
  CTRL_DONE_COUNT,
  CTRL_NUM_CORES,
  CTRL_TIME_MS,
  CTRL_EXTRA_0,
  CTRL_EXTRA_1,
  CTRL_EXTRA_2,
  CTRL_CORE_CYCLES_BASE,
  CTRL_CORE_LOAD_BASE,
  CTRL_BENCH_BASE,
  JOB_DOOM3D,
  JOB_BREAKOUT,
  JOB_STARFIGHTER,
  JOB_BENCHMARK,
} from './memory-layout.js';

let wasm = null;
let wasmMem = null;
let wasmVramPtr = 0;
let wasmRamPtr = 0;

let ctrl = null;
let paramsF32 = null;
let entityU8 = null;
let sharedVramU32 = null;
let coreId = 0;

function executeJob() {
  const t0 = performance.now();
  const jobType = Atomics.load(ctrl, CTRL_JOB_TYPE);
  const numCores = Math.max(1, Atomics.load(ctrl, CTRL_NUM_CORES));
  const timeMs = Atomics.load(ctrl, CTRL_TIME_MS);

  const sliceH = Math.ceil(VRAM_HEIGHT / numCores);
  const yStart = Math.min(VRAM_HEIGHT, coreId * sliceH);
  const yEnd = Math.min(VRAM_HEIGHT, yStart + sliceH);

  if (jobType === JOB_DOOM3D) {
    wasm.render_doom3d_slice(
      VRAM_WIDTH,
      VRAM_HEIGHT,
      yStart,
      yEnd,
      paramsF32[0], // posX
      paramsF32[1], // posY
      paramsF32[2], // dirX
      paramsF32[3], // dirY
      paramsF32[4], // planeX
      paramsF32[5], // planeY
      timeMs,
      Atomics.load(ctrl, CTRL_EXTRA_0), // muzzleFlash
      paramsF32[6], // enemyX
      paramsF32[7], // enemyY
      Atomics.load(ctrl, CTRL_EXTRA_1)  // enemyAlive
    );
    copySliceToSharedVram(yStart, yEnd);
  } else if (jobType === JOB_BREAKOUT) {
    wasm.render_breakout_slice(
      VRAM_WIDTH,
      VRAM_HEIGHT,
      yStart,
      yEnd,
      paramsF32[0], // paddleX
      paramsF32[1], // ballX
      paramsF32[2], // ballY
      Atomics.load(ctrl, CTRL_EXTRA_0) >>> 0, // bricksLo
      Atomics.load(ctrl, CTRL_EXTRA_1) >>> 0, // bricksHi
      timeMs
    );
    copySliceToSharedVram(yStart, yEnd);
  } else if (jobType === JOB_STARFIGHTER) {
    const wasmRam = new Uint8Array(wasmMem.buffer, wasmRamPtr, 256);
    wasmRam.set(entityU8.subarray(0, 256));
    wasm.render_starfighter_slice(
      VRAM_WIDTH,
      VRAM_HEIGHT,
      yStart,
      yEnd,
      paramsF32[0], // shipX
      paramsF32[1], // shipY
      timeMs,
      Atomics.load(ctrl, CTRL_EXTRA_0), // numBullets
      Atomics.load(ctrl, CTRL_EXTRA_1)  // numEnemies
    );
    copySliceToSharedVram(yStart, yEnd);
  } else if (jobType === JOB_BENCHMARK) {
    const iters = Atomics.load(ctrl, CTRL_EXTRA_0) >>> 0;
    const checksum = wasm.cpu_benchmark(iters, (coreId + 1) * 0x1337);
    Atomics.store(ctrl, CTRL_BENCH_BASE + coreId, checksum | 0);
  }

  const dtUs = Math.max(1, Math.round((performance.now() - t0) * 1000));
  Atomics.store(ctrl, CTRL_CORE_CYCLES_BASE + coreId, dtUs);
  // Load estimate relative to 16.6ms 60fps frame budget
  const loadPct = Math.min(100, Math.round((dtUs / 16667) * 100));
  Atomics.store(ctrl, CTRL_CORE_LOAD_BASE + coreId, loadPct);

  const done = Atomics.add(ctrl, CTRL_DONE_COUNT, 1) + 1;
  if (done >= numCores) {
    Atomics.notify(ctrl, CTRL_DONE_COUNT);
  }
}

function copySliceToSharedVram(yStart, yEnd) {
  if (yStart >= yEnd) return;
  const pixelStart = yStart * VRAM_WIDTH;
  const pixelCount = (yEnd - yStart) * VRAM_WIDTH;
  const localSlice = new Uint32Array(
    wasmMem.buffer,
    wasmVramPtr + pixelStart * 4,
    pixelCount
  );
  sharedVramU32.set(localSlice, pixelStart);
}

function spinWaitLoop() {
  let lastSeq = Atomics.load(ctrl, CTRL_JOB_SEQ);
  while (true) {
    Atomics.wait(ctrl, CTRL_JOB_SEQ, lastSeq);
    const nextSeq = Atomics.load(ctrl, CTRL_JOB_SEQ);
    if (nextSeq !== lastSeq) {
      lastSeq = nextSeq;
      executeJob();
    }
  }
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    coreId = msg.coreId;
    const shm = msg.shm;
    ctrl = new Int32Array(shm, CTRL_OFFSET, 64);
    paramsF32 = new Float32Array(shm, PARAMS_OFFSET, 64);
    entityU8 = new Uint8Array(shm, ENTITY_OFFSET, 2048);
    sharedVramU32 = new Uint32Array(shm, VRAM_OFFSET, VRAM_WIDTH * VRAM_HEIGHT);

    const instance = await WebAssembly.instantiate(msg.wasmModule);
    wasm = instance.exports;
    wasmMem = wasm.memory;
    wasmVramPtr = wasm.get_vram_ptr();
    wasmRamPtr = wasm.get_ram_ptr();
    wasm.cpu_reset();

    self.postMessage({ type: 'ready', coreId });
    // Enter Atomics.wait loop for zero-postMessage-overhead multi-core dispatch
    spinWaitLoop();
  }
};
