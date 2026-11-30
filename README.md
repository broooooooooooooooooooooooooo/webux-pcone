# WebUX PCONE (.swbn Isolated Web App)

Lightweight **Debian 12 Terminal** and **GNOME 46 Desktop Environment** packaged as a self-contained **`.swbn` Isolated Web App**, powered by a **multi-core Rust-to-Wasm CPU emulator**, **`SharedArrayBuffer`**, and **WebGPU** for 60 FPS gaming.

## Highlights

- **Multi-Core Wasm CPU Emulator (`wasm-cpu/`)**: `#![no_std]` Rust compiled to a 7.2 KB `cpu.wasm` implementing the PCONE-32 32-bit RISC ISA and parallel multi-core gaming tile renderers.
- **True `SharedArrayBuffer` Multi-Core**: Spawns `N` Web Worker cores synchronized via `Atomics.wait` / `Atomics.notify` over a shared VRAM + control buffer (with automatic single-core fallback if opened without COOP/COEP).
- **WebGPU 60 FPS Gaming Engine**: High-performance WebGPU WGSL framebuffer presenter (with automatic Canvas2D fallback) running **DOOM-Lite 3D**, **Neon Breakout**, and **Starfighter 60**.
- **Fast Debian 12 Terminal & Lightweight GNOME Shell**: Instant virtual filesystem, `neofetch`, `lscpu`, `top`, `bench`, `nano`, `apt`, and `run <file.s>` to assemble and execute PCONE-32 assembly on `cpu.wasm`.
- **Automatic Updates**: Includes `update_manifest.json` and `.github/workflows/release-swbn.yml` for GitHub Pages `.swbn` deployment.

## Quick Start

```bash
npm install
npm run build   # Builds src/wasm/cpu.wasm and dist/webux-pcone.swbn
npm run dev     # Starts local server with COOP/COEP headers for SharedArrayBuffer
```

## Automatic Updates (`update_manifest.json`)

1. Enable **GitHub Pages** (Source: **GitHub Actions**) in repository settings.
2. Add your persistent Ed25519 private key PEM as the `IWA_SIGNING_KEY` repository secret so Chrome recognizes updates from the same Web Bundle ID.
3. Point Chrome's IWA installer / update policy to:
   `https://broooooooooooooooooooooooooo.github.io/webux-pcone/update_manifest.json`