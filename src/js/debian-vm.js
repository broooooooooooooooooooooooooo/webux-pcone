import { V86 } from '../v86/libv86.mjs';

// Register Trusted Types script URL policy for IWA-safe Web Workers
if (typeof trustedTypes !== 'undefined' && !globalThis.__pconeScriptUrl) {
  try {
    const policy = trustedTypes.createPolicy('pcone-iwa-worker', {
      createScriptURL: (url) => {
        const parsed = new URL(url, globalThis.location.href);
        if (parsed.origin !== globalThis.location.origin) {
          throw new TypeError(`Blocked cross-origin worker URL: ${url}`);
        }
        return parsed.href;
      },
    });
    globalThis.__pconeScriptUrl = (u) => policy.createScriptURL(u);
  } catch {
    // Policy already created or unsupported
  }
}

const DEFAULT_ISO_URL = './os/debian-bookworm-i386-mini.iso';
const DEFAULT_ISO_NAME = 'debian-bookworm-i386-mini.iso (Official Debian 12 i386)';

/**
 * Real Debian 12 Linux ISO Virtual Machine (x86 Wasm via v86)
 * 100% self-contained inside the .swbn Isolated Web App (zero external CDN, zero innerHTML).
 */
export class DebianVM {
  constructor(container) {
    this.container = container;
    this.emulator = null;
    this.currentIsoBuffer = null;
    this.currentIsoName = DEFAULT_ISO_NAME;
    this.ramMb = 256;
    this._buildUI();
  }

  _buildUI() {
    this.container.classList.add('debian-vm');
    this.container.replaceChildren();

    // Toolbar
    const bar = document.createElement('div');
    bar.className = 'vm-toolbar';

    this.statusDot = document.createElement('span');
    this.statusDot.className = 'vm-dot booting';

    this.statusLabel = document.createElement('span');
    this.statusLabel.className = 'vm-status';
    this.statusLabel.textContent = 'Booting real Debian 12 ISO...';

    const spacer = document.createElement('div');
    spacer.className = 'toolbar-spacer';

    // Boot custom .iso from local computer
    this.isoInput = document.createElement('input');
    this.isoInput.type = 'file';
    this.isoInput.accept = '.iso,.img';
    this.isoInput.className = 'hidden';
    this.isoInput.addEventListener('change', async () => {
      const file = this.isoInput.files && this.isoInput.files[0];
      if (!file) return;
      this.statusLabel.textContent = `Loading ${file.name}...`;
      this.currentIsoBuffer = await file.arrayBuffer();
      this.currentIsoName = file.name;
      this.boot();
      this.isoInput.value = '';
    });

    const loadIsoBtn = document.createElement('button');
    loadIsoBtn.type = 'button';
    loadIsoBtn.className = 'vm-btn';
    loadIsoBtn.textContent = 'Load Custom .ISO';
    loadIsoBtn.addEventListener('click', () => this.isoInput.click());

    const cadBtn = document.createElement('button');
    cadBtn.type = 'button';
    cadBtn.className = 'vm-btn';
    cadBtn.textContent = 'Ctrl+Alt+Del';
    cadBtn.addEventListener('click', () => {
      if (this.emulator) {
        // Send Ctrl + Alt + Del scancodes
        this.emulator.keyboard_send_scancodes([0x1d, 0x38, 0x53, 0xd3, 0xb8, 0x9d]);
      }
    });

    const rebootBtn = document.createElement('button');
    rebootBtn.type = 'button';
    rebootBtn.className = 'vm-btn';
    rebootBtn.textContent = 'Reboot';
    rebootBtn.addEventListener('click', () => this.boot());

    bar.append(this.statusDot, this.statusLabel, spacer, this.isoInput, loadIsoBtn, cadBtn, rebootBtn);

    // v86 VGA Screen Container (must contain one text div + one graphics canvas)
    const stage = document.createElement('div');
    stage.className = 'vm-stage';

    this.screenContainer = document.createElement('div');
    this.screenContainer.className = 'vm-screen-container';
    this.screenContainer.tabIndex = 0;

    this.textScreen = document.createElement('div');
    this.textScreen.className = 'vm-text-screen';

    this.gfxCanvas = document.createElement('canvas');
    this.gfxCanvas.className = 'vm-gfx-canvas';

    this.screenContainer.append(this.textScreen, this.gfxCanvas);
    stage.appendChild(this.screenContainer);

    // Footer bar
    const footer = document.createElement('div');
    footer.className = 'vm-footer';
    this.isoLabel = document.createElement('span');
    this.isoLabel.textContent = `ISO: ${this.currentIsoName} · ${this.ramMb} MB RAM · v86 x86 Wasm`;
    const hint = document.createElement('span');
    hint.textContent = 'Click display to type into Debian';
    footer.append(this.isoLabel, hint);

    this.container.append(bar, stage, footer);

    this.screenContainer.addEventListener('mousedown', () => {
      this.screenContainer.focus();
      if (this.emulator) {
        this.emulator.keyboard_set_status(true);
      }
    });
  }

  setKeyboardActive(active) {
    if (this.emulator) {
      this.emulator.keyboard_set_status(Boolean(active));
    }
  }

  boot() {
    if (this.emulator) {
      try {
        this.emulator.destroy();
      } catch {
        // ignore cleanup errors
      }
      this.emulator = null;
    }

    this.statusDot.className = 'vm-dot booting';
    this.statusLabel.textContent = `Booting ${this.currentIsoName}...`;
    this.isoLabel.textContent = `ISO: ${this.currentIsoName} · ${this.ramMb} MB RAM · v86 x86 Wasm`;

    const cdromConfig = this.currentIsoBuffer
      ? { buffer: this.currentIsoBuffer }
      : { url: DEFAULT_ISO_URL, async: false };

    try {
      this.emulator = new V86({
        wasm_path: './v86/v86.wasm',
        memory_size: this.ramMb * 1024 * 1024,
        vga_memory_size: 8 * 1024 * 1024,
        bios: { url: './v86/seabios.bin' },
        vga_bios: { url: './v86/vgabios.bin' },
        cdrom: cdromConfig,
        boot_order: 0x123,
        screen_container: this.screenContainer,
        autostart: true,
        disable_keyboard: false,
        disable_mouse: false,
      });

      this.emulator.add_listener('emulator-ready', () => {
        this.statusDot.className = 'vm-dot running';
        this.statusLabel.textContent = 'Debian 12 x86 Wasm Running';
      });
    } catch (err) {
      this.statusDot.className = 'vm-dot error';
      this.statusLabel.textContent = `VM Boot Error: ${err.message}`;
      console.error('DebianVM boot error:', err);
    }
  }
}
