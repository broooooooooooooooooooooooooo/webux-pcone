/**
 * SharedArrayBuffer Memory Layout for WebUX PCONE Multi-Core Wasm CPU
 *
 * Partitioned into 4 aligned regions:
 *   0x000000 .. 0x0003FF : Control & Atomics (Int32Array, 256 slots)
 *   0x000400 .. 0x0007FF : Frame Parameters (Float32Array / Int32Array, 256 slots)
 *   0x000800 .. 0x000FFF : Entity Buffer (2 KB, bullets/enemies synced to Wasm RAM)
 *   0x001000 .. 0x0E2000 : VRAM Framebuffer (640 * 360 * 4 = 921,600 bytes)
 */

export const VRAM_WIDTH = 640;
export const VRAM_HEIGHT = 360;
export const VRAM_PIXELS = VRAM_WIDTH * VRAM_HEIGHT;
export const VRAM_BYTES = VRAM_PIXELS * 4;

export const CTRL_OFFSET = 0;
export const PARAMS_OFFSET = 1024;
export const ENTITY_OFFSET = 2048;
export const VRAM_OFFSET = 4096;
export const TOTAL_SHM_BYTES = VRAM_OFFSET + VRAM_BYTES;

// Int32 indices in Control region
export const CTRL_JOB_SEQ = 0;       // Incremented by main thread to wake workers
export const CTRL_JOB_TYPE = 1;      // 1=doom3d, 2=breakout, 3=starfighter, 4=benchmark
export const CTRL_DONE_COUNT = 2;    // Atomically incremented by each worker on finish
export const CTRL_NUM_CORES = 3;     // Total active worker cores
export const CTRL_TIME_MS = 4;       // Frame timestamp ms
export const CTRL_EXTRA_0 = 5;       // Mode-specific integer param 0
export const CTRL_EXTRA_1 = 6;       // Mode-specific integer param 1
export const CTRL_EXTRA_2 = 7;       // Mode-specific integer param 2
export const CTRL_CORE_CYCLES_BASE = 16; // [16..31] per-core frame work microseconds
export const CTRL_CORE_LOAD_BASE = 32;   // [32..47] per-core load percentage (0..100)
export const CTRL_BENCH_BASE = 48;       // [48..63] per-core benchmark checksum

export const JOB_NONE = 0;
export const JOB_DOOM3D = 1;
export const JOB_BREAKOUT = 2;
export const JOB_STARFIGHTER = 3;
export const JOB_BENCHMARK = 4;
