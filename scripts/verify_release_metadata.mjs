/**
 * Phase G1 — Release Version & Packaging Metadata Verification Script
 *
 * Verifies deterministic version consistency (`1.0.0`) across:
 * - package.json
 * - package-lock.json
 * - Packaged macOS .app Info.plist (CFBundleShortVersionString, CFBundleVersion, CFBundleIdentifier, CFBundleIconFile)
 * - Packaged Contents/Resources/app/package.json
 * - Packaged Contents/Resources/app/release-metadata.json (appVersion separated from electronRuntimeVersion)
 * - Valid ad-hoc code signature on the bundle
 */
import assert from 'assert';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const APP_NAME = process.argv[2] || 'Creative Workflow.app';
const APP_BUNDLE = path.join(ROOT, 'build-mac', APP_NAME);
const INFO_PLIST = path.join(APP_BUNDLE, 'Contents', 'Info.plist');
const APP_PKG = path.join(APP_BUNDLE, 'Contents', 'Resources', 'app', 'package.json');
const REL_META = path.join(APP_BUNDLE, 'Contents', 'Resources', 'app', 'release-metadata.json');

let passed = 0;
function check(label, cond) {
  assert.ok(cond, `FAIL: ${label}`);
  passed++;
  console.log(`  PASS  ${label}`);
}

function plistGet(key) {
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, INFO_PLIST], { encoding: 'utf8' }).trim();
}

console.log(`\n=== Phase G1: Release Metadata Verification (${APP_NAME}) ===\n`);

const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lockPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const expectedVersion = '1.0.0';
const expectedElectron = String(rootPkg.devDependencies?.electron || '').replace(/^[^0-9]*/, '');

check('G1-01: package.json version is 1.0.0', rootPkg.version === expectedVersion);
check('G1-02: package-lock.json version is 1.0.0', lockPkg.version === expectedVersion && lockPkg.packages?.['']?.version === expectedVersion);
check('G1-03: Electron runtime version preserved in devDependencies (41.x)', expectedElectron.startsWith('41.'));
check('G1-04: Packaged bundle exists', fs.existsSync(APP_BUNDLE) && fs.existsSync(INFO_PLIST));

const shortVer = plistGet('CFBundleShortVersionString');
const buildVer = plistGet('CFBundleVersion');
const bundleId = plistGet('CFBundleIdentifier');
const displayName = plistGet('CFBundleDisplayName');
const iconFile = plistGet('CFBundleIconFile');

check(`G1-05: Info.plist CFBundleShortVersionString === ${expectedVersion} (got ${shortVer})`, shortVer === expectedVersion);
check(`G1-06: Info.plist CFBundleVersion === ${expectedVersion} (got ${buildVer})`, buildVer === expectedVersion);
check(`G1-07: Info.plist CFBundleIdentifier preserved (${bundleId})`, bundleId === 'com.gressandhy.creativeworkflow');
check(`G1-08: Info.plist CFBundleDisplayName set (${displayName})`, displayName === 'Creative Workflow by Gressandhy');
check(`G1-09: Icon file exists (${iconFile})`, fs.existsSync(path.join(APP_BUNDLE, 'Contents', 'Resources', iconFile)));

const appPkg = JSON.parse(fs.readFileSync(APP_PKG, 'utf8'));
check('G1-10: Resources/app/package.json version is 1.0.0', appPkg.version === expectedVersion);

const relMeta = JSON.parse(fs.readFileSync(REL_META, 'utf8'));
check('G1-11: release-metadata.json appVersion is 1.0.0', relMeta.appVersion === expectedVersion);
check('G1-12: release-metadata.json keeps electronRuntimeVersion separate from appVersion', relMeta.electronRuntimeVersion === expectedElectron && relMeta.electronRuntimeVersion !== relMeta.appVersion);
check('G1-13: release-metadata.json arch is arm64', relMeta.arch === 'arm64');

let sigOk = false;
try {
  execFileSync('codesign', ['--verify', '--deep', '--strict', APP_BUNDLE], { stdio: 'pipe' });
  sigOk = true;
} catch {
  sigOk = false;
}
check('G1-14: macOS bundle code signature verifies cleanly', sigOk);

console.log(`\n=== Phase G1 Summary: ${passed} passed, 0 failed ===\n`);
