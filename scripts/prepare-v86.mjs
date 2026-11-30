import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const V86_DIR = path.join(ROOT, 'src', 'v86');
const OS_DIR = path.join(ROOT, 'src', 'os');

const ASSETS = [
  {
    url: 'https://raw.githubusercontent.com/copy/v86/master/bios/seabios.bin',
    dest: path.join(V86_DIR, 'seabios.bin'),
    minBytes: 64 * 1024,
  },
  {
    url: 'https://raw.githubusercontent.com/copy/v86/master/bios/vgabios.bin',
    dest: path.join(V86_DIR, 'vgabios.bin'),
    minBytes: 16 * 1024,
  },
  {
    url: 'https://deb.debian.org/debian/dists/bookworm/main/installer-i386/current/images/netboot/mini.iso',
    dest: path.join(OS_DIR, 'debian-bookworm-i386-mini.iso'),
    minBytes: 10 * 1024 * 1024,
  },
];

async function downloadIfMissing({ url, dest, minBytes }) {
  if (fs.existsSync(dest) && fs.statSync(dest).size >= minBytes) {
    console.log(`Cached: ${path.relative(ROOT, dest)} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(2)} MB)`);
    return;
  }
  console.log(`Downloading ${url} ...`);
  const resp = await fetch(url, { redirect: 'follow' });
  if (!resp.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${resp.status}`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length < minBytes) {
    throw new Error(`Downloaded file ${dest} is unexpectedly small (${buf.length} bytes)`);
  }
  fs.writeFileSync(dest, buf);
  console.log(`Saved: ${path.relative(ROOT, dest)} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
}

async function main() {
  fs.mkdirSync(V86_DIR, { recursive: true });
  fs.mkdirSync(OS_DIR, { recursive: true });

  // 1. Copy v86.wasm
  fs.copyFileSync(
    path.join(ROOT, 'node_modules', 'v86', 'build', 'v86.wasm'),
    path.join(V86_DIR, 'v86.wasm')
  );

  // 2. Write IWA-compliant static yield worker (replaces blob: worker blocked by IWA CSP)
  const yieldWorker = `let timer;
globalThis.onmessage = function (ev) {
  const delay = ev.data.t;
  if (timer) clearTimeout(timer);
  if (delay < 1) {
    postMessage(ev.data.tick);
  } else {
    timer = setTimeout(() => postMessage(ev.data.tick), delay);
  }
};
`;
  fs.writeFileSync(path.join(V86_DIR, 'yield-worker.js'), yieldWorker);

  // 3. Patch libv86.mjs to use static 'self' yield-worker.js + TrustedScriptURL helper
  const rawLib = fs.readFileSync(
    path.join(ROOT, 'node_modules', 'v86', 'build', 'libv86.mjs'),
    'utf8'
  );
  const target =
    'G.prototype.register_yield=\nfunction(){const b=URL.createObjectURL(new Blob(["("+a.toString()+")()"],{type:"text/javascript"}));this.worker=new Worker(b);this.worker.onmessage=c=>this.yield_callback(c.data);URL.revokeObjectURL(b)};';
  const replacement =
    'G.prototype.register_yield=\nfunction(){const u=new URL("./yield-worker.js",import.meta.url).href;const p=globalThis.__pconeScriptUrl?globalThis.__pconeScriptUrl(u):u;this.worker=new Worker(p);this.worker.onmessage=c=>this.yield_callback(c.data)};';

  if (!rawLib.includes(target)) {
    throw new Error('Could not find register_yield blob worker pattern in libv86.mjs to patch for IWA CSP');
  }
  fs.writeFileSync(path.join(V86_DIR, 'libv86.mjs'), rawLib.replace(target, replacement));
  console.log('Patched src/v86/libv86.mjs for IWA strict CSP & Trusted Types');

  // 4. Download SeaBIOS, VGABIOS, and official Debian 12 Bookworm i386 mini.iso
  for (const asset of ASSETS) {
    await downloadIfMissing(asset);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
