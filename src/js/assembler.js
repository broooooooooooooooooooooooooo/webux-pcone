/**
 * PCONE-32 Assembler
 * Compiles human-readable 32-bit RISC assembly into machine code for cpu.wasm.
 */

const OPCODES = {
  NOP: 0x00,
  MOVI: 0x01,
  MOV: 0x02,
  ADD: 0x03,
  ADDI: 0x04,
  SUB: 0x05,
  MUL: 0x06,
  DIV: 0x07,
  AND: 0x08,
  OR: 0x09,
  XOR: 0x0A,
  SHL: 0x0B,
  SHR: 0x0C,
  CMP: 0x0D,
  CMPI: 0x0E,
  JMP: 0x0F,
  JZ: 0x10,
  JNZ: 0x11,
  JL: 0x12,
  JG: 0x13,
  LOAD: 0x14,
  STORE: 0x15,
  CALL: 0x16,
  RET: 0x17,
  PLOT: 0x18,
  CLEAR: 0x19,
  SYSCALL: 0x1E,
  HALT: 0x1F,
};

function parseReg(tok) {
  const m = /^R(\d+)$/i.exec(tok.trim());
  if (!m) throw new Error(`Invalid register: "${tok}"`);
  const n = parseInt(m[1], 10);
  if (n < 0 || n > 15) throw new Error(`Register out of range: "${tok}"`);
  return n;
}

function parseImm(tok, labels) {
  const s = tok.trim();
  if (labels.has(s)) return labels.get(s);
  const val = s.startsWith('0x') || s.startsWith('0X') ? parseInt(s, 16) : parseInt(s, 10);
  if (Number.isNaN(val)) throw new Error(`Invalid immediate or unknown label: "${s}"`);
  return val;
}

export function assemble(source) {
  const rawLines = source.split(/\r?\n/);
  const labels = new Map();
  const instructions = [];

  // Pass 1: collect labels & normalized lines
  let pc = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const clean = rawLines[i].replace(/;.*$/, '').trim();
    if (!clean) continue;

    if (clean.endsWith(':')) {
      labels.set(clean.slice(0, -1).trim(), pc);
      continue;
    }
    const colonIdx = clean.indexOf(':');
    let rest = clean;
    if (colonIdx !== -1) {
      labels.set(clean.slice(0, colonIdx).trim(), pc);
      rest = clean.slice(colonIdx + 1).trim();
      if (!rest) continue;
    }

    instructions.push({ line: i + 1, text: rest, pc });
    pc += 4;
  }

  // Pass 2: encode 32-bit little-endian words
  const out = new Uint8Array(instructions.length * 4);
  const view = new DataView(out.buffer);

  for (let i = 0; i < instructions.length; i++) {
    const { line, text } = instructions[i];
    const parts = text.split(/[\s,]+/).filter(Boolean);
    const mnem = parts[0].toUpperCase();
    const op = OPCODES[mnem];
    if (op === undefined) {
      throw new Error(`Line ${line}: unknown instruction "${mnem}"`);
    }

    let rd = 0;
    let rs = 0;
    let imm = 0;

    try {
      switch (mnem) {
        case 'NOP':
        case 'RET':
        case 'PLOT':
        case 'HALT':
          break;
        case 'CLEAR':
          rd = parseReg(parts[1]);
          break;
        case 'JMP':
        case 'JZ':
        case 'JNZ':
        case 'JL':
        case 'JG':
        case 'CALL':
        case 'SYSCALL':
          imm = parseImm(parts[1], labels);
          break;
        case 'MOVI':
        case 'ADDI':
        case 'SHL':
        case 'SHR':
        case 'CMPI':
          rd = parseReg(parts[1]);
          imm = parseImm(parts[2], labels);
          break;
        case 'MOV':
        case 'ADD':
        case 'SUB':
        case 'MUL':
        case 'DIV':
        case 'AND':
        case 'OR':
        case 'XOR':
        case 'CMP':
          rd = parseReg(parts[1]);
          rs = parseReg(parts[2]);
          break;
        case 'LOAD':
        case 'STORE':
          rd = parseReg(parts[1]);
          rs = parseReg(parts[2]);
          imm = parts[3] ? parseImm(parts[3], labels) : 0;
          break;
      }
    } catch (err) {
      throw new Error(`Line ${line} (${text}): ${err.message}`);
    }

    const word = ((op & 0xFF) << 24) | ((rd & 0x0F) << 20) | ((rs & 0x0F) << 16) | (imm & 0xFFFF);
    view.setUint32(i * 4, word >>> 0, true);
  }

  return out;
}
