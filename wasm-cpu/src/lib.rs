#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

// ---------------------------------------------------------------------------
// Hardware Constants & Static Memory Regions
// ---------------------------------------------------------------------------
const RAM_SIZE: usize = 65536; // 64 KB per-core scratch/program RAM
const VRAM_WIDTH: usize = 640;
const VRAM_HEIGHT: usize = 360;
const VRAM_PIXELS: usize = VRAM_WIDTH * VRAM_HEIGHT;
const STDOUT_SIZE: usize = 4096;

// Register file layout (24 x i32):
// [0..15]  R0..R15 general-purpose 32-bit registers
// [16]     PC (program counter, byte address in RAM)
// [17]     SP (stack pointer)
// [18]     FLAGS (bit 0 = ZERO, bit 1 = NEG, bit 2 = CARRY)
// [19]     CYCLES (executed instruction count)
// [20]     STDOUT_LEN (bytes written to stdout buffer)
// [21]     HALTED (0 = running, 1 = halted, 2 = fault)
const REG_PC: usize = 16;
const REG_SP: usize = 17;
const REG_FLAGS: usize = 18;
const REG_CYCLES: usize = 19;
const REG_STDOUT_LEN: usize = 20;
const REG_HALTED: usize = 21;

static mut RAM: [u8; RAM_SIZE] = [0; RAM_SIZE];
static mut VRAM: [u32; VRAM_PIXELS] = [0; VRAM_PIXELS];
static mut REGS: [i32; 24] = [0; 24];
static mut STDOUT: [u8; STDOUT_SIZE] = [0; STDOUT_SIZE];

// ---------------------------------------------------------------------------
// Exported Memory Accessors
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn get_ram_ptr() -> *mut u8 {
    core::ptr::addr_of_mut!(RAM) as *mut u8
}

#[no_mangle]
pub extern "C" fn get_vram_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(VRAM) as *mut u32
}

#[no_mangle]
pub extern "C" fn get_regs_ptr() -> *mut i32 {
    core::ptr::addr_of_mut!(REGS) as *mut i32
}

#[no_mangle]
pub extern "C" fn get_stdout_ptr() -> *mut u8 {
    core::ptr::addr_of_mut!(STDOUT) as *mut u8
}

// ---------------------------------------------------------------------------
// PCONE-32 32-bit RISC CPU Emulator
// Fixed 32-bit instruction word (little-endian):
//   bits [31..24] opcode (u8)
//   bits [23..20] rd     (4-bit reg 0..15)
//   bits [19..16] rs     (4-bit reg 0..15)
//   bits [15..0]  imm16  (signed 16-bit immediate)
// ---------------------------------------------------------------------------
const OP_NOP: u8 = 0x00;
const OP_MOVI: u8 = 0x01; // rd = imm16
const OP_MOV: u8 = 0x02;  // rd = rs
const OP_ADD: u8 = 0x03;  // rd = rd + rs
const OP_ADDI: u8 = 0x04; // rd = rd + imm16
const OP_SUB: u8 = 0x05;  // rd = rd - rs
const OP_MUL: u8 = 0x06;  // rd = rd * rs
const OP_DIV: u8 = 0x07;  // rd = rd / rs
const OP_AND: u8 = 0x08;  // rd = rd & rs
const OP_OR: u8 = 0x09;   // rd = rd | rs
const OP_XOR: u8 = 0x0A;  // rd = rd ^ rs
const OP_SHL: u8 = 0x0B;  // rd = rd << (imm16 & 31)
const OP_SHR: u8 = 0x0C;  // rd = (rd as u32 >> (imm16 & 31)) as i32
const OP_CMP: u8 = 0x0D;  // flags = cmp(rd, rs)
const OP_CMPI: u8 = 0x0E; // flags = cmp(rd, imm16)
const OP_JMP: u8 = 0x0F;  // pc = imm16 as u16
const OP_JZ: u8 = 0x10;   // if ZERO: pc = imm16 as u16
const OP_JNZ: u8 = 0x11;  // if !ZERO: pc = imm16 as u16
const OP_JL: u8 = 0x12;   // if NEG: pc = imm16 as u16
const OP_JG: u8 = 0x13;   // if !ZERO && !NEG: pc = imm16 as u16
const OP_LOAD: u8 = 0x14; // rd = mem32[rs + imm16]
const OP_STORE: u8 = 0x15;// mem32[rd + imm16] = rs
const OP_CALL: u8 = 0x16; // push pc; pc = imm16 as u16
const OP_RET: u8 = 0x17;  // pop pc
const OP_PLOT: u8 = 0x18; // vram[R1 * 640 + R0] = R2 (RGBA)
const OP_CLEAR: u8 = 0x19;// clear vram with color in rd
const OP_SYSCALL: u8 = 0x1E; // 1=print_int(R0), 2=print_char(R0), 3=print_str(R0)
const OP_HALT: u8 = 0x1F;

#[inline(always)]
fn read_u32_ram(ram: &[u8; RAM_SIZE], addr: usize) -> u32 {
    if addr + 4 > RAM_SIZE {
        return 0;
    }
    u32::from_le_bytes([ram[addr], ram[addr + 1], ram[addr + 2], ram[addr + 3]])
}

#[inline(always)]
fn write_u32_ram(ram: &mut [u8; RAM_SIZE], addr: usize, val: u32) {
    if addr + 4 <= RAM_SIZE {
        let b = val.to_le_bytes();
        ram[addr] = b[0];
        ram[addr + 1] = b[1];
        ram[addr + 2] = b[2];
        ram[addr + 3] = b[3];
    }
}

#[inline(always)]
fn push_stdout_byte(stdout: &mut [u8; STDOUT_SIZE], regs: &mut [i32; 24], byte: u8) {
    let len = regs[REG_STDOUT_LEN] as usize;
    if len < STDOUT_SIZE {
        stdout[len] = byte;
        regs[REG_STDOUT_LEN] = (len + 1) as i32;
    }
}

fn push_stdout_int(stdout: &mut [u8; STDOUT_SIZE], regs: &mut [i32; 24], mut val: i32) {
    if val == 0 {
        push_stdout_byte(stdout, regs, b'0');
        return;
    }
    let mut buf = [0u8; 12];
    let mut idx = 0usize;
    let neg = val < 0;
    let mut u: u32 = if neg {
        val.wrapping_neg() as u32
    } else {
        val as u32
    };
    while u > 0 {
        buf[idx] = b'0' + (u % 10) as u8;
        u /= 10;
        idx += 1;
    }
    if neg {
        push_stdout_byte(stdout, regs, b'-');
    }
    while idx > 0 {
        idx -= 1;
        push_stdout_byte(stdout, regs, buf[idx]);
    }
    let _ = &mut val;
}

#[no_mangle]
pub extern "C" fn cpu_reset() {
    unsafe {
        let regs = &mut *core::ptr::addr_of_mut!(REGS);
        for r in regs.iter_mut() {
            *r = 0;
        }
        regs[REG_SP] = (RAM_SIZE - 16) as i32;
    }
}

#[no_mangle]
pub extern "C" fn cpu_step(max_cycles: u32) -> u32 {
    unsafe {
        let ram = &mut *core::ptr::addr_of_mut!(RAM);
        let vram = &mut *core::ptr::addr_of_mut!(VRAM);
        let regs = &mut *core::ptr::addr_of_mut!(REGS);
        let stdout = &mut *core::ptr::addr_of_mut!(STDOUT);

        if regs[REG_HALTED] != 0 {
            return regs[REG_HALTED] as u32;
        }

        let mut cycles = 0u32;
        while cycles < max_cycles {
            let pc = regs[REG_PC] as usize;
            if pc + 4 > RAM_SIZE {
                regs[REG_HALTED] = 2; // fault
                break;
            }
            let instr = read_u32_ram(ram, pc);
            regs[REG_PC] = (pc + 4) as i32;
            cycles += 1;

            let op = ((instr >> 24) & 0xFF) as u8;
            let rd = ((instr >> 20) & 0x0F) as usize;
            let rs = ((instr >> 16) & 0x0F) as usize;
            let imm16 = (instr & 0xFFFF) as i16 as i32;
            let uimm16 = (instr & 0xFFFF) as i32;

            match op {
                OP_NOP => {}
                OP_MOVI => regs[rd] = imm16,
                OP_MOV => regs[rd] = regs[rs],
                OP_ADD => regs[rd] = regs[rd].wrapping_add(regs[rs]),
                OP_ADDI => regs[rd] = regs[rd].wrapping_add(imm16),
                OP_SUB => regs[rd] = regs[rd].wrapping_sub(regs[rs]),
                OP_MUL => regs[rd] = regs[rd].wrapping_mul(regs[rs]),
                OP_DIV => {
                    if regs[rs] != 0 {
                        regs[rd] = regs[rd].wrapping_div(regs[rs]);
                    } else {
                        regs[REG_HALTED] = 2;
                        break;
                    }
                }
                OP_AND => regs[rd] &= regs[rs],
                OP_OR => regs[rd] |= regs[rs],
                OP_XOR => regs[rd] ^= regs[rs],
                OP_SHL => regs[rd] = regs[rd].wrapping_shl((imm16 & 31) as u32),
                OP_SHR => regs[rd] = ((regs[rd] as u32).wrapping_shr((imm16 & 31) as u32)) as i32,
                OP_CMP => {
                    let diff = regs[rd].wrapping_sub(regs[rs]);
                    let mut f = 0;
                    if diff == 0 { f |= 1; }
                    if diff < 0 { f |= 2; }
                    regs[REG_FLAGS] = f;
                }
                OP_CMPI => {
                    let diff = regs[rd].wrapping_sub(imm16);
                    let mut f = 0;
                    if diff == 0 { f |= 1; }
                    if diff < 0 { f |= 2; }
                    regs[REG_FLAGS] = f;
                }
                OP_JMP => regs[REG_PC] = uimm16,
                OP_JZ => {
                    if (regs[REG_FLAGS] & 1) != 0 {
                        regs[REG_PC] = uimm16;
                    }
                }
                OP_JNZ => {
                    if (regs[REG_FLAGS] & 1) == 0 {
                        regs[REG_PC] = uimm16;
                    }
                }
                OP_JL => {
                    if (regs[REG_FLAGS] & 2) != 0 {
                        regs[REG_PC] = uimm16;
                    }
                }
                OP_JG => {
                    if (regs[REG_FLAGS] & 3) == 0 {
                        regs[REG_PC] = uimm16;
                    }
                }
                OP_LOAD => {
                    let addr = (regs[rs].wrapping_add(imm16) as u32) as usize;
                    regs[rd] = read_u32_ram(ram, addr) as i32;
                }
                OP_STORE => {
                    let addr = (regs[rd].wrapping_add(imm16) as u32) as usize;
                    write_u32_ram(ram, addr, regs[rs] as u32);
                }
                OP_CALL => {
                    let sp = (regs[REG_SP] - 4) as usize;
                    write_u32_ram(ram, sp, regs[REG_PC] as u32);
                    regs[REG_SP] = sp as i32;
                    regs[REG_PC] = uimm16;
                }
                OP_RET => {
                    let sp = regs[REG_SP] as usize;
                    regs[REG_PC] = read_u32_ram(ram, sp) as i32;
                    regs[REG_SP] = (sp + 4) as i32;
                }
                OP_PLOT => {
                    let x = regs[0] as usize;
                    let y = regs[1] as usize;
                    if x < VRAM_WIDTH && y < VRAM_HEIGHT {
                        vram[y * VRAM_WIDTH + x] = regs[2] as u32;
                    }
                }
                OP_CLEAR => {
                    let col = regs[rd] as u32;
                    for px in vram.iter_mut() {
                        *px = col;
                    }
                }
                OP_SYSCALL => {
                    match uimm16 {
                        1 => push_stdout_int(stdout, regs, regs[0]),
                        2 => push_stdout_byte(stdout, regs, (regs[0] & 0xFF) as u8),
                        3 => {
                            let mut addr = regs[0] as usize;
                            let mut limit = 256;
                            while addr < RAM_SIZE && limit > 0 {
                                let ch = ram[addr];
                                if ch == 0 {
                                    break;
                                }
                                push_stdout_byte(stdout, regs, ch);
                                addr += 1;
                                limit -= 1;
                            }
                        }
                        _ => {}
                    }
                }
                OP_HALT => {
                    regs[REG_HALTED] = 1;
                    break;
                }
                _ => {
                    regs[REG_HALTED] = 2;
                    break;
                }
            }
        }

        regs[REG_CYCLES] = regs[REG_CYCLES].wrapping_add(cycles as i32);
        regs[REG_HALTED] as u32
    }
}

/// Multi-core Wasm ALU benchmark (runs tight PCONE-32-equivalent integer ops)
#[no_mangle]
pub extern "C" fn cpu_benchmark(iterations: u32, seed: u32) -> u32 {
    let mut a: u32 = seed ^ 0x9E37_79B9;
    let mut b: u32 = 0x85EB_CA6B;
    let mut i = 0u32;
    while i < iterations {
        a = a.wrapping_mul(1664525).wrapping_add(1013904223);
        b ^= a.rotate_left(13);
        a = a.wrapping_add(b >> 7);
        i += 1;
    }
    a ^ b
}

// ---------------------------------------------------------------------------
// Fast RGBA Helper (little-endian ABGR u32 for WebGPU rgba8unorm)
// ---------------------------------------------------------------------------
#[inline(always)]
fn rgba(r: u32, g: u32, b: u32) -> u32 {
    0xFF00_0000 | ((b & 0xFF) << 16) | ((g & 0xFF) << 8) | (r & 0xFF)
}

#[inline(always)]
fn abs_f32(x: f32) -> f32 {
    if x < 0.0 { -x } else { x }
}

// ---------------------------------------------------------------------------
// GAME 1: DOOM-Lite 3D Raycaster (Multi-Core Horizontal Tile Renderer)
// ---------------------------------------------------------------------------
const MAP_W: usize = 16;
const MAP_H: usize = 16;
static WORLD_MAP: [u8; MAP_W * MAP_H] = [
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

#[no_mangle]
pub extern "C" fn render_doom3d_slice(
    width: u32,
    height: u32,
    y_start: u32,
    y_end: u32,
    pos_x: f32,
    pos_y: f32,
    dir_x: f32,
    dir_y: f32,
    plane_x: f32,
    plane_y: f32,
    time_ms: u32,
    muzzle_flash: u32,
    enemy_x: f32,
    enemy_y: f32,
    enemy_alive: u32,
) {
    let w = (width as usize).min(VRAM_WIDTH);
    let h = (height as usize).min(VRAM_HEIGHT);
    let ys = (y_start as usize).min(h);
    let ye = (y_end as usize).min(h);
    if ys >= ye || w == 0 || h == 0 {
        return;
    }

    let half_h = (h / 2) as i32;
    let flash_boost = if muzzle_flash > 0 { 42i32 } else { 0 };

    // Precompute enemy screen projection
    let mut sprite_screen_x: i32 = -9999;
    let mut sprite_size: i32 = 0;
    let mut sprite_depth: f32 = 9999.0;
    if enemy_alive != 0 {
        let sx = enemy_x - pos_x;
        let sy = enemy_y - pos_y;
        let inv_det = 1.0 / (plane_x * dir_y - dir_x * plane_y);
        let tx = inv_det * (dir_y * sx - dir_x * sy);
        let ty = inv_det * (-plane_y * sx + plane_x * sy);
        if ty > 0.25 {
            sprite_depth = ty;
            sprite_screen_x = ((w as f32 / 2.0) * (1.0 + tx / ty)) as i32;
            sprite_size = abs_f32((h as f32) / ty) as i32;
        }
    }

    unsafe {
        let vram = &mut *core::ptr::addr_of_mut!(VRAM);

        // Cast one ray per column and fill only rows in [ys..ye)
        for x in 0..w {
            let camera_x = 2.0 * (x as f32) / (w as f32) - 1.0;
            let ray_dir_x = dir_x + plane_x * camera_x;
            let ray_dir_y = dir_y + plane_y * camera_x;

            let mut map_x = pos_x as i32;
            let mut map_y = pos_y as i32;

            let delta_dist_x = if ray_dir_x == 0.0 { 1e30 } else { abs_f32(1.0 / ray_dir_x) };
            let delta_dist_y = if ray_dir_y == 0.0 { 1e30 } else { abs_f32(1.0 / ray_dir_y) };

            let step_x: i32;
            let mut side_dist_x: f32;
            if ray_dir_x < 0.0 {
                step_x = -1;
                side_dist_x = (pos_x - map_x as f32) * delta_dist_x;
            } else {
                step_x = 1;
                side_dist_x = (map_x as f32 + 1.0 - pos_x) * delta_dist_x;
            }

            let step_y: i32;
            let mut side_dist_y: f32;
            if ray_dir_y < 0.0 {
                step_y = -1;
                side_dist_y = (pos_y - map_y as f32) * delta_dist_y;
            } else {
                step_y = 1;
                side_dist_y = (map_y as f32 + 1.0 - pos_y) * delta_dist_y;
            }

            let mut hit: u8 = 0;
            let mut side: u8 = 0;
            let mut steps = 0;
            while hit == 0 && steps < 48 {
                if side_dist_x < side_dist_y {
                    side_dist_x += delta_dist_x;
                    map_x += step_x;
                    side = 0;
                } else {
                    side_dist_y += delta_dist_y;
                    map_y += step_y;
                    side = 1;
                }
                if map_x >= 0 && map_x < MAP_W as i32 && map_y >= 0 && map_y < MAP_H as i32 {
                    hit = WORLD_MAP[(map_y as usize) * MAP_W + (map_x as usize)];
                } else {
                    hit = 1;
                }
                steps += 1;
            }

            let perp_dist = if side == 0 {
                (side_dist_x - delta_dist_x).max(0.05)
            } else {
                (side_dist_y - delta_dist_y).max(0.05)
            };

            let line_h = ((h as f32) / perp_dist) as i32;
            let draw_start = (-line_h / 2 + half_h).max(0);
            let draw_end = (line_h / 2 + half_h).min(h as i32 - 1);

            let wall_x = if side == 0 {
                pos_y + perp_dist * ray_dir_y
            } else {
                pos_x + perp_dist * ray_dir_x
            };
            let tex_u = ((wall_x - (wall_x as i32 as f32)).abs() * 64.0) as u32 & 63;

            // Fog factor [0.15 .. 1.0]
            let fog = (1.0 - perp_dist * 0.075).clamp(0.16, 1.0);
            let side_mul = if side == 1 { 0.72 } else { 1.0 };
            let shade = fog * side_mul;

            // Base wall RGB by tile type
            let (br, bg, bb): (f32, f32, f32) = match hit {
                1 => (95.0, 108.0, 122.0),  // Steel slate perimeter
                2 => (188.0, 76.0, 58.0),   // Industrial brick
                3 => (48.0, 148.0, 132.0),  // Cyber teal tech panel
                _ => (196.0, 148.0, 54.0),  // Hazard amber alloy
            };

            let in_sprite_x = enemy_alive != 0
                && sprite_depth < perp_dist
                && (x as i32) >= (sprite_screen_x - sprite_size / 3)
                && (x as i32) <= (sprite_screen_x + sprite_size / 3);

            for y in ys..ye {
                let yi = y as i32;
                let mut color: u32;

                if yi < draw_start {
                    // Ceiling gradient
                    let t = (half_h - yi).max(0) as u32;
                    let c = (16 + (t * 24 / (half_h.max(1) as u32))).min(46);
                    color = rgba(c, c + 4, c + 12);
                } else if yi > draw_end {
                    // Floor gradient with subtle distance grid
                    let dy = (yi - half_h).max(1) as u32;
                    let f = (18 + (dy * 42 / (half_h.max(1) as u32))).min(68);
                    color = rgba(f, f + 2, f + 4);
                } else {
                    // Procedural wall texture
                    let d = yi - (half_h - line_h / 2);
                    let tex_v = ((d * 64) / line_h.max(1)) as u32 & 63;
                    let mut pat = 1.0f32;
                    if hit == 2 {
                        // Brick mortar lines
                        let row = tex_v / 16;
                        let off = if (row & 1) == 1 { 16 } else { 0 };
                        if (tex_v % 16) < 2 || ((tex_u + off) % 32) < 2 {
                            pat = 0.45;
                        }
                    } else if hit == 3 {
                        // Tech panel glowing horizontal conduit
                        if tex_v == 30 || tex_v == 31 || tex_v == 32 {
                            pat = 1.45;
                        } else if tex_u < 3 || tex_u > 60 || tex_v < 3 || tex_v > 60 {
                            pat = 0.55;
                        }
                    } else if hit == 4 {
                        // Hazard stripes
                        if ((tex_u + tex_v) & 15) < 7 {
                            pat = 0.52;
                        }
                    } else {
                        // Steel rivets/seams
                        if (tex_u & 31) == 0 || (tex_v & 31) == 0 {
                            pat = 0.65;
                        }
                    }

                    let r = ((br * shade * pat) as i32 + flash_boost).clamp(0, 255) as u32;
                    let g = ((bg * shade * pat) as i32 + flash_boost).clamp(0, 255) as u32;
                    let b = ((bb * shade * pat) as i32 + flash_boost / 2).clamp(0, 255) as u32;
                    color = rgba(r, g, b);
                }

                // Enemy drone billboard
                if in_sprite_x {
                    let sy_top = half_h - sprite_size / 3;
                    let sy_bot = half_h + sprite_size / 2;
                    if yi >= sy_top && yi <= sy_bot {
                        let dx = (x as i32 - sprite_screen_x) as f32 / (sprite_size.max(1) as f32 / 3.0);
                        let dy = (yi - (sy_top + sy_bot) / 2) as f32 / ((sy_bot - sy_top).max(1) as f32 / 2.0);
                        let r2 = dx * dx + dy * dy;
                        if r2 < 0.85 {
                            let pulse = (((time_ms / 8) & 63) as i32 - 32).abs() as u32;
                            if r2 < 0.16 {
                                color = rgba(255, 60 + pulse * 3, 40);
                            } else {
                                let efog = (1.0 - sprite_depth * 0.06).clamp(0.3, 1.0);
                                color = rgba(
                                    (210.0 * efog) as u32,
                                    (48.0 * efog) as u32,
                                    (52.0 * efog) as u32,
                                );
                            }
                        }
                    }
                }

                // Center crosshair
                let cx = w / 2;
                let cy = h / 2;
                let dx_c = if x > cx { x - cx } else { cx - x };
                let dy_c = if y > cy { y - cy } else { cy - y };
                if (dx_c == 0 && dy_c >= 3 && dy_c <= 8) || (dy_c == 0 && dx_c >= 3 && dx_c <= 8) {
                    color = rgba(72, 245, 168);
                }

                // Weapon barrel at bottom center
                if y > h - 68 {
                    let wx = (x as i32 - cx as i32).abs();
                    let barrel_w = if y > h - 26 { 34 } else { 18 };
                    if wx < barrel_w {
                        let m = if muzzle_flash > 0 && y < h - 48 && wx < 14 {
                            rgba(255, 224, 110)
                        } else if wx < 6 {
                            rgba(68, 76, 86)
                        } else {
                            rgba(38, 42, 48)
                        };
                        color = m;
                    }
                }

                vram[y * w + x] = color;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// GAME 2: Neon Breakout 60 FPS (Multi-Core Horizontal Tile Renderer)
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn render_breakout_slice(
    width: u32,
    height: u32,
    y_start: u32,
    y_end: u32,
    paddle_x: f32,
    ball_x: f32,
    ball_y: f32,
    bricks_lo: u32,
    bricks_hi: u32,
    _time_ms: u32,
) {
    let w = (width as usize).min(VRAM_WIDTH);
    let h = (height as usize).min(VRAM_HEIGHT);
    let ys = (y_start as usize).min(h);
    let ye = (y_end as usize).min(h);
    let bits: u64 = (bricks_lo as u64) | ((bricks_hi as u64) << 32);

    let cols = 10usize;
    let rows = 6usize;
    let margin_x = 40usize;
    let top_y = 36usize;
    let brick_w = (w - margin_x * 2) / cols;
    let brick_h = 20usize;

    let pad_y = h - 30;
    let pad_hw = 48.0f32;

    unsafe {
        let vram = &mut *core::ptr::addr_of_mut!(VRAM);
        for y in ys..ye {
            let bg = rgba(14, 17, 22);
            let row_off = y * w;
            for x in 0..w {
                let mut col = bg;

                // Bricks region (6 rows x 10 cols = 60 bricks in 64-bit mask)
                if y >= top_y && y < top_y + rows * brick_h && x >= margin_x && x < w - margin_x {
                    let br = (y - top_y) / brick_h;
                    let bc = (x - margin_x) / brick_w;
                    let lx = (x - margin_x) % brick_w;
                    let ly = (y - top_y) % brick_h;
                    if br < rows && bc < cols && lx >= 2 && lx < brick_w - 2 && ly >= 2 && ly < brick_h - 2 {
                        let idx = br * cols + bc;
                        if ((bits >> idx) & 1) != 0 {
                            let (r, g, b) = match br {
                                0 => (235, 78, 72),
                                1 => (238, 138, 56),
                                2 => (232, 196, 62),
                                3 => (68, 206, 128),
                                4 => (58, 176, 224),
                                _ => (116, 152, 232),
                            };
                            let hi = if ly < 5 { 24 } else { 0 };
                            col = rgba((r + hi).min(255), (g + hi).min(255), (b + hi).min(255));
                        }
                    }
                }

                // Paddle
                if y >= pad_y && y < pad_y + 11 {
                    let dx = (x as f32 - paddle_x).abs();
                    if dx <= pad_hw {
                        col = if y < pad_y + 3 {
                            rgba(165, 238, 255)
                        } else {
                            rgba(54, 172, 228)
                        };
                    }
                }

                // Ball
                let bdx = x as f32 - ball_x;
                let bdy = y as f32 - ball_y;
                if bdx * bdx + bdy * bdy <= 42.0 {
                    col = rgba(248, 250, 252);
                }

                vram[row_off + x] = col;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// GAME 3: Starfighter 60 FPS (Multi-Core Horizontal Tile Renderer)
// Reads entity coordinates from RAM[0..256] (8 bullets + 8 enemies, x/y i16)
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn render_starfighter_slice(
    width: u32,
    height: u32,
    y_start: u32,
    y_end: u32,
    ship_x: f32,
    ship_y: f32,
    time_ms: u32,
    num_bullets: u32,
    num_enemies: u32,
) {
    let w = (width as usize).min(VRAM_WIDTH);
    let h = (height as usize).min(VRAM_HEIGHT);
    let ys = (y_start as usize).min(h);
    let ye = (y_end as usize).min(h);
    let nb = (num_bullets as usize).min(16);
    let ne = (num_enemies as usize).min(16);

    unsafe {
        let vram = &mut *core::ptr::addr_of_mut!(VRAM);
        let ram = &*core::ptr::addr_of!(RAM);

        for y in ys..ye {
            let row_off = y * w;
            for x in 0..w {
                // Deep space background + deterministic scrolling parallax stars
                let mut col = rgba(8, 11, 18);
                let sy1 = (y + (time_ms as usize / 18)) & 511;
                let hash1 = (x.wrapping_mul(374761393) ^ sy1.wrapping_mul(668265263)) & 4095;
                if hash1 == 7 {
                    col = rgba(190, 210, 235);
                } else {
                    let sy2 = (y + (time_ms as usize / 9)) & 511;
                    let hash2 = (x.wrapping_mul(1274126177) ^ sy2.wrapping_mul(2246822519)) & 8191;
                    if hash2 == 13 {
                        col = rgba(96, 130, 175);
                    }
                }

                // Bullets from RAM[0..64] (each 4 bytes: i16 x, i16 y)
                for i in 0..nb {
                    let bx = i16::from_le_bytes([ram[i * 4], ram[i * 4 + 1]]) as i32;
                    let by = i16::from_le_bytes([ram[i * 4 + 2], ram[i * 4 + 3]]) as i32;
                    if (x as i32 - bx).abs() <= 2 && (y as i32 - by).abs() <= 6 {
                        col = rgba(82, 245, 178);
                    }
                }

                // Enemies from RAM[64..128]
                for i in 0..ne {
                    let off = 64 + i * 4;
                    let ex = i16::from_le_bytes([ram[off], ram[off + 1]]) as i32;
                    let ey = i16::from_le_bytes([ram[off + 2], ram[off + 3]]) as i32;
                    let dx = (x as i32 - ex).abs();
                    let dy = (y as i32 - ey).abs();
                    if dx + dy < 14 {
                        col = if dx < 4 && dy < 4 {
                            rgba(255, 224, 96)
                        } else {
                            rgba(226, 68, 72)
                        };
                    }
                }

                // Player starfighter triangle
                let sdx = (x as f32 - ship_x).abs();
                let sdy = y as f32 - ship_y;
                if sdy >= -14.0 && sdy <= 12.0 {
                    let half_w = (sdy + 14.0) * 0.65;
                    if sdx <= half_w {
                        col = if sdx < 3.5 {
                            rgba(168, 232, 255)
                        } else {
                            rgba(58, 162, 228)
                        };
                    }
                }
                // Thruster flame
                if sdy > 12.0 && sdy < 20.0 + ((time_ms / 40) & 3) as f32 && sdx < 4.0 {
                    col = rgba(255, 164, 52);
                }

                vram[row_off + x] = col;
            }
        }
    }
}
