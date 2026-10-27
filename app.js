/**
 * Native WebAssembly Linux Engine & Serial Terminal Bridge
 * Uses v86 to boot a real Linux kernel (with glibc support) inside xterm.js
 */

let emulator = null;
let term = null;
let fitAddon = null;

// Initialize xterm.js and v86 Hardware Virtual Machine
window.addEventListener('load', () => {
  initTerminal();
  bootLinuxKernel();
});

/**
 * Setup xterm.js frontend
 */
function initTerminal() {
  term = new Terminal({
    fontFamily: 'Menlo, Monaco, "Courier New", monospace',
    fontSize: 14,
    cursorBlink: true,
    cursorStyle: 'block',
    theme: {
      background: '#000000',
      foreground: '#f8fafc',
      cursor: '#38bdf8',
      selectionBackground: '#1e3a8a'
    }
  });

  fitAddon = new FitAddon.FitAddon();
  term.loadAddon(fitAddon);

  const container = document.getElementById('terminal-container');
  term.open(container);
  fitAddon.fit();

  window.addEventListener('resize', () => {
    if (fitAddon) fitAddon.fit();
  });

  term.writeln('\x1b[33m[IWA Engine]\x1b[0m Initializing WebAssembly x86_64 Virtual Machine...');
  term.writeln('\x1b[33m[IWA Engine]\x1b[0m Loading Linux Kernel (vmlinuz) & RootFS with GNU C Library (glibc)...\r\n');
}

/**
 * Boot Linux kernel with v86 engine
 */
function bootLinuxKernel() {
  const statusIndicator = document.getElementById('status-indicator');
  const statusText = document.getElementById('status-text');

  try {
    // Configured for v86 lightweight Linux environment
    emulator = new V86Starter({
      wasm_path: "https://cdn.jsdelivr.net/npm/v86@latest/build/v86.wasm",
      memory_size: 128 * 1024 * 1024, // 128MB RAM
      vga_memory_size: 2 * 1024 * 1024,
      bios: { url: "https://cdn.jsdelivr.net/npm/v86@latest/bios/seabios.bin" },
      vga_bios: { url: "https://cdn.jsdelivr.net/npm/v86@latest/bios/vgabios.bin" },
      bzimage: { url: "https://copy.sh/v86/images/vmlinuz" },
      initrd: { url: "https://copy.sh/v86/images/rootfs.cpio.gz" },
      cmdline: "console=ttyS0 root=/dev/ram0 rw quiet",
      autostart: true,
    });

    // Send Linux serial output (ttyS0) directly to xterm.js
    emulator.add_listener("serial0-output-byte", (byte) => {
      term.write(String.fromCharCode(byte));
    });

    // Send xterm.js keystrokes into Linux serial input
    term.onData((data) => {
      for (let i = 0; i < data.length; i++) {
        emulator.serial0_send_char(data.charCodeAt(i));
      }
    });

    emulator.add_listener("emulator-ready", () => {
      statusIndicator.className = "w-2.5 h-2.5 rounded-full bg-emerald-400";
      statusText.innerText = "Kernel Active";
    });

  } catch (error) {
    console.error("VM Engine Error:", error);
    term.writeln('\r\n\x1b[31m[Error] Failed to initialize WebAssembly VM: ' + error.message + '\x1b[0m');
    statusIndicator.className = "w-2.5 h-2.5 rounded-full bg-red-500";
    statusText.innerText = "Initialization Failed";
  }
}

/**
 * Reboot the Linux virtual machine
 */
function restartVM() {
  if (emulator) {
    emulator.destroy();
  }
  term.clear();
  term.writeln('\x1b[33m[IWA Engine]\x1b[0m Rebooting VM...\r\n');
  bootLinuxKernel();
}