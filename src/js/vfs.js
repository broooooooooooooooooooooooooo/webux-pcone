/**
 * Lightweight In-Memory Debian 12 (Bookworm) Virtual Filesystem
 * Zero-latency synchronous operations for instant terminal responsiveness.
 */

const DEFAULT_FIB_ASM = `; PCONE-32 Fibonacci Sequence (prints first 12 Fibonacci numbers)
MOVI R1, 0        ; a = 0
MOVI R2, 1        ; b = 1
MOVI R3, 12       ; count = 12
LOOP:
MOV R0, R1
SYSCALL 1         ; print_int(R0)
MOVI R0, 32       ; space char
SYSCALL 2         ; print_char(R0)
MOV R4, R1
ADD R4, R2        ; next = a + b
MOV R1, R2
MOV R2, R4
ADDI R3, -1
CMPI R3, 0
JNZ LOOP
MOVI R0, 10       ; newline
SYSCALL 2
HALT
`;

const DEFAULT_SUM_ASM = `; PCONE-32 Sum 1..1000 Benchmark
MOVI R0, 0        ; sum = 0
MOVI R1, 1        ; i = 1
MOVI R2, 1000     ; limit = 1000
LOOP:
ADD R0, R1
ADDI R1, 1
CMP R1, R2
JL LOOP
ADD R0, R2
SYSCALL 1         ; print_int(500500)
MOVI R0, 10
SYSCALL 2
HALT
`;

export class VirtualFS {
  constructor() {
    this.root = {
      type: 'dir',
      children: {
        etc: {
          type: 'dir',
          children: {
            'os-release': {
              type: 'file',
              content: [
                'PRETTY_NAME="Debian GNU/Linux 12 (bookworm) — WebUX PCONE"',
                'NAME="Debian GNU/Linux"',
                'VERSION_ID="12"',
                'VERSION="12 (bookworm)"',
                'ID=debian',
                'HOME_URL="https://github.com/broooooooooooooooooooooooooo/webux-pcone"',
              ].join('\n'),
            },
            hostname: { type: 'file', content: 'pcone-debian\n' },
          },
        },
        home: {
          type: 'dir',
          children: {
            user: {
              type: 'dir',
              children: {
                'README.txt': {
                  type: 'file',
                  content: [
                    'Welcome to Debian 12 (WebUX PCONE) — Isolated Web App (.swbn)',
                    '',
                    'Quick commands:',
                    '  neofetch        System & Wasm/WebGPU hardware summary',
                    '  bench           Multi-core SharedArrayBuffer Wasm CPU benchmark',
                    '  run fib.s       Assemble & execute PCONE-32 RISC assembly on cpu.wasm',
                    '  play doom3d     Launch 60 FPS Multi-Core 3D Raycaster (WebGPU)',
                    '  play breakout   Launch 60 FPS Neon Breakout (WebGPU)',
                    '  play starfighter Launch 60 FPS Starfighter (WebGPU)',
                    '  help            Show all available commands',
                  ].join('\n'),
                },
                'fib.s': { type: 'file', content: DEFAULT_FIB_ASM },
                'sum.s': { type: 'file', content: DEFAULT_SUM_ASM },
                Desktop: { type: 'dir', children: {} },
                Documents: {
                  type: 'dir',
                  children: {
                    'notes.md': {
                      type: 'file',
                      content: '# PCONE Gaming Notes\n- WebGPU high-performance adapter enabled\n- Multi-core SharedArrayBuffer active in .swbn IWA\n',
                    },
                  },
                },
                Games: {
                  type: 'dir',
                  children: {
                    'doom3d.desktop': { type: 'file', content: 'Name=DOOM-Lite 3D\nExec=play doom3d\n' },
                    'breakout.desktop': { type: 'file', content: 'Name=Neon Breakout\nExec=play breakout\n' },
                    'starfighter.desktop': { type: 'file', content: 'Name=Starfighter 60\nExec=play starfighter\n' },
                  },
                },
              },
            },
          },
        },
        usr: {
          type: 'dir',
          children: {
            bin: {
              type: 'dir',
              children: {
                bash: { type: 'file', content: '[Wasm ELF builtin]' },
                apt: { type: 'file', content: '[Debian APT wrapper]' },
                pcone_asm: { type: 'file', content: '[PCONE-32 Assembler]' },
              },
            },
          },
        },
        tmp: { type: 'dir', children: {} },
      },
    };
  }

  resolvePath(cwd, target) {
    if (!target || target === '~') return '/home/user';
    let path = target.startsWith('~/')
      ? '/home/user/' + target.slice(2)
      : target.startsWith('/')
        ? target
        : (cwd === '/' ? '' : cwd) + '/' + target;

    const parts = path.split('/').filter(Boolean);
    const stack = [];
    for (const p of parts) {
      if (p === '.') continue;
      if (p === '..') stack.pop();
      else stack.push(p);
    }
    return '/' + stack.join('/');
  }

  getNode(absPath) {
    if (absPath === '/') return this.root;
    const parts = absPath.split('/').filter(Boolean);
    let cur = this.root;
    for (const p of parts) {
      if (!cur || cur.type !== 'dir' || !cur.children[p]) return null;
      cur = cur.children[p];
    }
    return cur;
  }

  getParentAndName(absPath) {
    const parts = absPath.split('/').filter(Boolean);
    if (parts.length === 0) return { parent: null, name: '' };
    const name = parts.pop();
    const parent = this.getNode('/' + parts.join('/'));
    return { parent, name };
  }

  writeFile(absPath, content) {
    const { parent, name } = this.getParentAndName(absPath);
    if (!parent || parent.type !== 'dir') return false;
    parent.children[name] = { type: 'file', content };
    return true;
  }

  mkdir(absPath) {
    const { parent, name } = this.getParentAndName(absPath);
    if (!parent || parent.type !== 'dir' || parent.children[name]) return false;
    parent.children[name] = { type: 'dir', children: {} };
    return true;
  }

  rm(absPath) {
    const { parent, name } = this.getParentAndName(absPath);
    if (!parent || parent.type !== 'dir' || !parent.children[name]) return false;
    delete parent.children[name];
    return true;
  }

  listDir(absPath) {
    const node = this.getNode(absPath);
    if (!node || node.type !== 'dir') return null;
    return Object.entries(node.children)
      .map(([name, item]) => ({
        name,
        type: item.type,
        size: item.type === 'file' ? item.content.length : Object.keys(item.children).length,
      }))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  }
}
