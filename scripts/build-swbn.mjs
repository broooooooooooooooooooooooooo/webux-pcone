import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as wbn from 'wbn';
import * as wbnSign from 'wbn-sign';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');
const KEY_PATH = path.join(ROOT, 'iwa-dev-key.pem');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const IWA_CSP =
  "base-uri 'none'; default-src 'self'; object-src 'none'; frame-src 'self' https: blob: data:; connect-src 'self' https: wss: blob: data:; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' https: blob: data:; media-src 'self' https: blob: data:; font-src 'self' blob: data:; style-src 'self' 'unsafe-inline';";

function loadOrCreateSigningKey() {
  if (process.env.IWA_SIGNING_KEY) {
    return crypto.createPrivateKey(process.env.IWA_SIGNING_KEY);
  }
  if (fs.existsSync(KEY_PATH)) {
    return crypto.createPrivateKey(fs.readFileSync(KEY_PATH, 'utf8'));
  }
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  fs.writeFileSync(KEY_PATH, pem, { mode: 0o600 });
  console.log(`Generated local Ed25519 dev signing key at ${path.basename(KEY_PATH)} (gitignored)`);
  return privateKey;
}

function walkFiles(dir, base = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, rel));
    } else {
      results.push({ rel, full });
    }
  }
  return results;
}

async function buildSwbn() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const privateKey = loadOrCreateSigningKey();
  const bundleIdObj = new wbnSign.WebBundleId(privateKey);
  const webBundleId = bundleIdObj.serialize();
  const iwaOrigin = bundleIdObj.serializeWithIsolatedWebAppOrigin();

  const builder = new wbn.BundleBuilder();
  const files = walkFiles(SRC_DIR);

  for (const { rel, full } of files) {
    const ext = path.extname(rel).toLowerCase();
    const content = fs.readFileSync(full);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': IWA_CSP,
    };

    const url = `${iwaOrigin}${rel}`;
    builder.addExchange(url, 200, headers, content);
    if (rel === 'index.html') {
      builder.addExchange(iwaOrigin, 200, headers, content);
    }
    if (rel === 'manifest.webmanifest') {
      builder.addExchange(`${iwaOrigin}.well-known/manifest.webmanifest`, 200, headers, content);
    }
  }

  const unsignedBundle = builder.createBundle();
  const strategy = new wbnSign.NodeCryptoSigningStrategy(privateKey);
  const { signedWebBundle } = await new wbnSign.IntegrityBlockSigner(
    unsignedBundle,
    webBundleId,
    [strategy]
  ).sign();

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const outFile = path.join(DIST_DIR, 'webux-pcone.swbn');
  fs.writeFileSync(outFile, signedWebBundle);

  // Keep update_manifest.json in sync with package.json version
  const manifestPath = path.join(ROOT, 'update_manifest.json');
  const updateManifest = {
    versions: [
      {
        version: pkg.version,
        src: 'https://github.com/broooooooooooooooooooooooooo/webux-pcone/releases/download/latest/webux-pcone.swbn',
      },
    ],
  };
  fs.writeFileSync(manifestPath, JSON.stringify(updateManifest, null, 2) + '\n');

  console.log(`Built signed IWA bundle: dist/webux-pcone.swbn (${(signedWebBundle.length / 1024).toFixed(1)} KB)`);
  console.log(`Isolated Web App Origin: ${webBundleId}`);
  console.log(`Synced update_manifest.json -> v${pkg.version}`);
}

buildSwbn().catch((err) => {
  console.error('Failed to build .swbn:', err);
  process.exit(1);
});
