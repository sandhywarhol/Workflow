/**
 * Deterministic macOS Workspace App Packager (`build-mac/Creative Workflow.app`)
 *
 * Syncs the freshly built Vite renderer (`dist/`) into `Contents/Resources/app/web/`
 * (matching `win.loadFile(path.join(__dirname, 'web', 'index.html'))` in `electron/main.js`)
 * and syncs `electron/main.js` + `electron/preload.js` into `Contents/Resources/app/`.
 *
 * Removes stale duplicate directories (`dist/`, `electron/`) inside `Contents/Resources/app/`
 * and asserts 100% SHA-256 parity on the main JS bundle, main.js, and preload.js.
 *
 * NEVER modifies `/Applications/Creative Workflow.app` or production userData.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const ELECTRON_DIR = path.join(ROOT, 'electron');
const APP_RESOURCES_DIR = path.join(
  ROOT,
  'build-mac',
  'Creative Workflow.app',
  'Contents',
  'Resources',
  'app',
);
const TARGET_WEB_DIR = path.join(APP_RESOURCES_DIR, 'web');

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function assertExists(p, label) {
  if (!fs.existsSync(p)) {
    throw new Error(`Missing required ${label}: ${p}`);
  }
}

assertExists(path.join(DIST_DIR, 'index.html'), 'built renderer dist/index.html');
assertExists(path.join(ELECTRON_DIR, 'main.js'), 'electron/main.js');
assertExists(path.join(ELECTRON_DIR, 'preload.js'), 'electron/preload.js');
assertExists(APP_RESOURCES_DIR, 'workspace Electron app bundle Contents/Resources/app');

// 1. Remove any stray duplicate folders from prior ad-hoc copies
for (const stray of ['dist', 'electron']) {
  const strayPath = path.join(APP_RESOURCES_DIR, stray);
  if (fs.existsSync(strayPath)) {
    fs.rmSync(strayPath, { recursive: true, force: true });
  }
}

// 2. Replace Contents/Resources/app/web cleanly from dist/ (zero stale hashed assets)
fs.rmSync(TARGET_WEB_DIR, { recursive: true, force: true });
fs.cpSync(DIST_DIR, TARGET_WEB_DIR, { recursive: true });

// 3. Copy Electron entry points to exact locations referenced by package.json ("main": "main.js")
fs.copyFileSync(path.join(ELECTRON_DIR, 'main.js'), path.join(APP_RESOURCES_DIR, 'main.js'));
fs.copyFileSync(path.join(ELECTRON_DIR, 'preload.js'), path.join(APP_RESOURCES_DIR, 'preload.js'));

// 4. Verify 100% SHA-256 parity
const distAssets = fs.readdirSync(path.join(DIST_DIR, 'assets'));
const mainJsName = distAssets.find((f) => /^index-[^.]+\.js$/.test(f));
if (!mainJsName) {
  throw new Error('Could not locate built renderer index-*.js in dist/assets');
}

const checks = [
  {
    label: `renderer (${mainJsName})`,
    src: path.join(DIST_DIR, 'assets', mainJsName),
    dst: path.join(TARGET_WEB_DIR, 'assets', mainJsName),
  },
  {
    label: 'index.html',
    src: path.join(DIST_DIR, 'index.html'),
    dst: path.join(TARGET_WEB_DIR, 'index.html'),
  },
  {
    label: 'main.js',
    src: path.join(ELECTRON_DIR, 'main.js'),
    dst: path.join(APP_RESOURCES_DIR, 'main.js'),
  },
  {
    label: 'preload.js',
    src: path.join(ELECTRON_DIR, 'preload.js'),
    dst: path.join(APP_RESOURCES_DIR, 'preload.js'),
  },
];

for (const c of checks) {
  const hSrc = sha256(c.src);
  const hDst = sha256(c.dst);
  if (hSrc !== hDst) {
    throw new Error(`SHA-256 mismatch for ${c.label}: ${hSrc} !== ${hDst}`);
  }
  console.log(`PARITY OK [${c.label}]: ${hDst}`);
}

// Verify zero stale index-*.js bundles remain in web/assets
const webIndexBundles = fs.readdirSync(path.join(TARGET_WEB_DIR, 'assets')).filter((f) => /^index-[^.]+\.js$/.test(f));
if (webIndexBundles.length !== 1 || webIndexBundles[0] !== mainJsName) {
  throw new Error(`Unexpected renderer bundles in web/assets: ${webIndexBundles.join(', ')}`);
}
console.log('Workspace macOS app packaged cleanly at build-mac/Creative Workflow.app');
