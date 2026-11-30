import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const V86_DIR = path.join(ROOT, 'src', 'v86');
const OS_DIR = path.join(ROOT, 'src', 'os');
const LIVE_ISO = path.join(OS_DIR, 'debian-bookworm-live.iso');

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

async function ensureDebianLiveIso() {
  if (fs.existsSync(LIVE_ISO) && fs.statSync(LIVE_ISO).size >= 20 * 1024 * 1024) {
    console.log(`Cached: ${path.relative(ROOT, LIVE_ISO)} (${(fs.statSync(LIVE_ISO).size / 1024 / 1024).toFixed(2)} MB)`);
    return;
  }

  const tmpLinux4 = '/tmp/pcone-linux4.iso';
  await downloadIfMissing({
    url: 'https://copy.sh/v86/images/linux4.iso',
    dest: tmpLinux4,
    minBytes: 5 * 1024 * 1024,
  });

  const buildRoot = '/tmp/pcone-deb-iso';
  const isoDir = path.join(buildRoot, 'iso');
  const rootfsDir = path.join(buildRoot, 'rootfs');
  fs.rmSync(buildRoot, { recursive: true, force: true });
  fs.mkdirSync(isoDir, { recursive: true });
  fs.mkdirSync(rootfsDir, { recursive: true });

  console.log('Extracting v86-compatible kernel + ISOLINUX 6.03...');
  execSync(`7z x -y -o"${isoDir}" "${tmpLinux4}" boot isolinux`, { stdio: 'inherit' });

  console.log('Exporting real Debian 12 (bookworm) i386 rootfs...');
  execSync('docker pull --platform linux/386 debian:bookworm-slim', { stdio: 'inherit' });
  const cid = execSync('docker create --platform linux/386 debian:bookworm-slim').toString().trim();
  try {
    execSync(`docker export "${cid}" | tar -C "${rootfsDir}" -xf -`, { stdio: 'inherit' });
  } finally {
    execSync(`docker rm "${cid}"`, { stdio: 'ignore' });
  }

  const initScript = `#!/bin/sh
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t devtmpfs devtmpfs /dev 2>/dev/null || true
mkdir -p /dev/pts /dev/shm /run /tmp
mount -t devpts devpts /dev/pts 2>/dev/null || true
mount -t tmpfs tmpfs /run 2>/dev/null || true
mount -t tmpfs tmpfs /tmp 2>/dev/null || true
hostname pcone-debian
export HOME=/root
export TERM=linux
clear
echo "Debian GNU/Linux $(cat /etc/debian_version) (bookworm) — WebUX PCONE x86 Wasm"
echo "Kernel: $(uname -srm)"
echo ""
cd /root
while true; do
  /bin/bash -i </dev/tty1 >/dev/tty1 2>&1
done
`;
  fs.writeFileSync(path.join(rootfsDir, 'init'), initScript, { mode: 0o755 });

  const isolinuxCfg = `DEFAULT debian
PROMPT 0
TIMEOUT 0
LABEL debian
  LINUX /boot/bzImage
  INITRD /boot/initrd.gz
  APPEND root=/dev/ram0 rw console=tty0 acpi=off nokaslr quiet
`;
  fs.writeFileSync(path.join(isoDir, 'isolinux', 'isolinux.cfg'), isolinuxCfg);

  console.log('Packing Debian 12 initrd.gz & building ISO...');
  execSync(
    `cd "${rootfsDir}" && find . -print0 | cpio --null -ov --format=newc 2>/dev/null | gzip -1 > "${path.join(isoDir, 'boot', 'initrd.gz')}"`,
    { shell: '/bin/bash', stdio: 'inherit' }
  );
  execSync(
    `xorriso -as mkisofs -o "${LIVE_ISO}" -b isolinux/isolinux.bin -c isolinux/boot.cat -no-emul-boot -boot-load-size 4 -boot-info-table "${isoDir}"`,
    { stdio: 'inherit' }
  );
  fs.rmSync(buildRoot, { recursive: true, force: true });
  console.log(`Built ${path.relative(ROOT, LIVE_ISO)} (${(fs.statSync(LIVE_ISO).size / 1024 / 1024).toFixed(2)} MB)`);
}

async function main() {
  fs.mkdirSync(V86_DIR, { recursive: true });
  fs.mkdirSync(OS_DIR, { recursive: true });

  fs.copyFileSync(
    path.join(ROOT, 'node_modules', 'v86', 'build', 'v86.wasm'),
    path.join(V86_DIR, 'v86.wasm')
  );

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

  for (const asset of ASSETS) {
    await downloadIfMissing(asset);
  }
  await ensureDebianLiveIso();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
