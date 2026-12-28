/**
 * Company Branding & Logo Management — Comprehensive Deterministic Test Suite
 *
 * Covers all 14 required test scenarios:
 * 1. PNG / JPEG / WebP validation
 * 2. SVG rasterization & unsafe SVG rejection
 * 3. MIME spoofing & corrupt image rejection
 * 4. Maximum file size (> 2 MB rejection)
 * 5. Aspect ratio preservation (horizontal, vertical, square)
 * 6. Blob & metadata consistency under simulated failures
 * 7. Multi-company isolation
 * 8. Rapid company switching & async race conditions
 * 9. Object URL cleanup (revokeObjectURL tracking)
 * 10. Replace and remove operations
 * 11. Company deletion & orphan cleanup (including repeated safe cleanup)
 * 12. Backup / restore roundtrip
 * 13. Legacy backup compatibility (without `companyLogos`)
 * 14. Integrity repair for orphaned/missing records
 */
import assert from 'assert';
import type { Company, CompanyLogoMeta } from '../src/types';
import {
  MAX_LOGO_DIMENSION,
  MAX_LOGO_RAW_BYTES,
  computeScaledDimensions,
  detectImageSignature,
  setLogoRasterizerAdapterForTesting,
  validateAndNormalizeLogoBlob,
  validateRawLogoBytes,
  validateSafeSvgMarkup,
  type DetectedImageFormat,
  type NormalizedLogoMimeType,
} from '../src/companyLogos/logoProcessor';
import {
  commitRestoredCompanyLogos,
  exportCompanyLogosForBackup,
  loadCompanyLogoRecord,
  loadCompanyLogoStore,
  purgeCompanyLogo,
  purgeOrphanCompanyLogos,
  removeCompanyLogoTransaction,
  repairCompanyLogoIntegrity,
  saveCompanyLogoTransaction,
  setLogoStoreAdapterForTesting,
  validateBackupLogosForRestore,
  type CompanyLogoStoreMap,
} from '../src/companyLogos/logoStorage';
import { createCompanyLogoController } from '../src/companyLogos/useCompanyLogo';
import { companyInitials } from '../src/components/CompanyLogo';

// Valid minimal magic-byte payloads for deterministic Node testing
const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const WEBP_MAGIC = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const SAFE_SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#1e3a5f"/></svg>');

function makeInMemoryStore(opts?: { failNextSet?: boolean }) {
  let backing: CompanyLogoStoreMap = {};
  let failNextSet = Boolean(opts?.failNextSet);
  const adapter = {
    async get() {
      return { ...backing };
    },
    async set(_key: string, value: CompanyLogoStoreMap) {
      if (failNextSet) {
        failNextSet = false;
        throw new Error('Simulated IndexedDB write failure');
      }
      backing = { ...value };
    },
  };
  return {
    adapter,
    setFailNextSet(v: boolean) {
      failNextSet = v;
    },
    getBacking() {
      return backing;
    },
  };
}

let passed = 0;
function check(label: string, cond: unknown) {
  assert.ok(cond, `Assertion failed: ${label}`);
  passed++;
}

async function run() {
  // Deterministic rasterizer adapter for Node tests
  let nextMockDims = { w: 400, h: 200 };
  let failNextDecode = false;
  setLogoRasterizerAdapterForTesting({
    async decodeAndNormalize(bytes: Uint8Array, fmt: Exclude<DetectedImageFormat, 'unknown'>, maxDim: number) {
      if (failNextDecode) {
        failNextDecode = false;
        throw new Error('Corrupt image decode failure');
      }
      const scaled = computeScaledDimensions(nextMockDims.w, nextMockDims.h, maxDim);
      const outMime: NormalizedLogoMimeType =
        fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
      // For SVG, output valid PNG magic bytes to simulate canvas PNG rasterization
      const outBytes = fmt === 'svg' ? PNG_MAGIC : bytes;
      const copy = new Uint8Array(outBytes.byteLength);
      copy.set(outBytes);
      return {
        blob: new Blob([copy.buffer], { type: outMime }),
        mimeType: outMime,
        width: scaled.width,
        height: scaled.height,
      };
    },
  });

  // 1. PNG / JPEG / WebP validation
  check('detect PNG signature', detectImageSignature(PNG_MAGIC) === 'png');
  check('detect JPEG signature', detectImageSignature(JPEG_MAGIC) === 'jpeg');
  check('detect WebP signature', detectImageSignature(WEBP_MAGIC) === 'webp');
  check('validate raw PNG', validateRawLogoBytes(PNG_MAGIC, 'image/png').ok === true);
  check('validate raw JPEG', validateRawLogoBytes(JPEG_MAGIC, 'image/jpeg').ok === true);
  check('validate raw WebP', validateRawLogoBytes(WEBP_MAGIC, 'image/webp').ok === true);

  // 2. SVG rasterization & unsafe SVG rejection
  check('detect safe SVG', detectImageSignature(SAFE_SVG_BYTES) === 'svg');
  check('safe SVG passes markup check', validateSafeSvgMarkup('<svg viewBox="0 0 10 10"><circle r="4"/></svg>').safe === true);
  check('unsafe SVG <script> rejected', validateSafeSvgMarkup('<svg><script>alert(1)</script></svg>').safe === false);
  check('unsafe SVG onload rejected', validateSafeSvgMarkup('<svg onload="alert(1)"></svg>').safe === false);
  check('unsafe SVG foreignObject rejected', validateSafeSvgMarkup('<svg><foreignObject><div>x</div></foreignObject></svg>').safe === false);
  check('unsafe SVG external href rejected', validateSafeSvgMarkup('<svg><image href="https://evil.test/x.png"/></svg>').safe === false);
  const svgNorm = await validateAndNormalizeLogoBlob(new Blob([SAFE_SVG_BYTES], { type: 'image/svg+xml' }));
  check('safe SVG rasterizes to PNG', svgNorm.ok && svgNorm.mimeType === 'image/png');
  const unsafeSvgRes = await validateAndNormalizeLogoBlob(
    new Blob([new TextEncoder().encode('<svg><script>evil()</script></svg>')], { type: 'image/svg+xml' }),
  );
  check('unsafe SVG fails validation with UNSAFE_SVG', !unsafeSvgRes.ok && unsafeSvgRes.code === 'UNSAFE_SVG');

  // 3. MIME spoofing & corrupt image rejection
  const txtBytes = new TextEncoder().encode('not an image at all');
  const spoof1 = validateRawLogoBytes(txtBytes, 'image/png');
  check('text spoofed as image/png rejected', !spoof1.ok && spoof1.code === 'MIME_SPOOF_DETECTED');
  const spoof2 = validateRawLogoBytes(JPEG_MAGIC, 'image/png');
  check('JPEG bytes declared as image/png rejected', !spoof2.ok && spoof2.code === 'MIME_SPOOF_DETECTED');
  const nonImg = validateRawLogoBytes(txtBytes, 'text/plain');
  check('plain text rejected as UNSUPPORTED_FORMAT', !nonImg.ok && nonImg.code === 'UNSUPPORTED_FORMAT');
  failNextDecode = true;
  const corruptRes = await validateAndNormalizeLogoBlob(new Blob([PNG_MAGIC], { type: 'image/png' }));
  check('corrupt image rejected as CORRUPT_IMAGE', !corruptRes.ok && corruptRes.code === 'CORRUPT_IMAGE');

  // 4. Maximum file size (> 2 MB)
  const oversized = new Uint8Array(MAX_LOGO_RAW_BYTES + 16);
  oversized.set(PNG_MAGIC, 0);
  const sizeCheck = validateRawLogoBytes(oversized, 'image/png');
  check('oversized > 2MB rejected with FILE_TOO_LARGE', !sizeCheck.ok && sizeCheck.code === 'FILE_TOO_LARGE');

  // 5. Aspect ratio preservation (horizontal, vertical, square)
  const horiz = computeScaledDimensions(1200, 300, MAX_LOGO_DIMENSION);
  check('horizontal 1200x300 -> 512x128', horiz.width === 512 && horiz.height === 128);
  check('horizontal aspect ratio preserved', Math.abs(horiz.width / horiz.height - 4) < 0.01);
  const vert = computeScaledDimensions(300, 1200, MAX_LOGO_DIMENSION);
  check('vertical 300x1200 -> 128x512', vert.width === 128 && vert.height === 512);
  check('vertical aspect ratio preserved', Math.abs(vert.width / vert.height - 0.25) < 0.01);
  const sq = computeScaledDimensions(1024, 1024, MAX_LOGO_DIMENSION);
  check('square 1024x1024 -> 512x512', sq.width === 512 && sq.height === 512);
  const small = computeScaledDimensions(200, 80, MAX_LOGO_DIMENSION);
  check('small 200x80 not upscaled', small.width === 200 && small.height === 80);

  // 6. Blob & metadata consistency under simulated failures
  const mem = makeInMemoryStore();
  setLogoStoreAdapterForTesting(mem.adapter);
  const companyMetaMap: Record<string, CompanyLogoMeta | undefined> = {};

  const failMetaSave = await saveCompanyLogoTransaction({
    companyId: 'co-a',
    file: new Blob([PNG_MAGIC], { type: 'image/png' }),
    commitMetadata: () => {
      throw new Error('Simulated metadata commit failure');
    },
  });
  check('failed metadata commit returns ok:false', !failMetaSave.ok && failMetaSave.code === 'METADATA_COMMIT_FAILED');
  check('newly written Blob cleaned up after metadata failure', (await loadCompanyLogoRecord('co-a')) === null);

  // Save valid logo for co-a first
  nextMockDims = { w: 400, h: 160 };
  const okSaveA = await saveCompanyLogoTransaction({
    companyId: 'co-a',
    file: new Blob([PNG_MAGIC], { type: 'image/png' }),
    commitMetadata: (m) => {
      companyMetaMap['co-a'] = m;
    },
  });
  check('co-a initial logo saved', okSaveA.ok && companyMetaMap['co-a']?.hasLogo === true);
  const prevShaA = okSaveA.ok ? okSaveA.meta.sha256 : '';

  // Attempt replacement where metadata commit fails -> previous valid Blob MUST remain intact
  const failReplaceA = await saveCompanyLogoTransaction({
    companyId: 'co-a',
    file: new Blob([JPEG_MAGIC], { type: 'image/jpeg' }),
    commitMetadata: () => {
      throw new Error('Simulated replacement metadata failure');
    },
  });
  check('failed replacement returns ok:false', !failReplaceA.ok);
  const restoredRecA = await loadCompanyLogoRecord('co-a');
  check('previous valid logo preserved after failed replacement', restoredRecA !== null && restoredRecA.sha256 === prevShaA);

  // 7. Multi-company isolation
  const okSaveB = await saveCompanyLogoTransaction({
    companyId: 'co-b',
    file: new Blob([WEBP_MAGIC], { type: 'image/webp' }),
    commitMetadata: (m) => {
      companyMetaMap['co-b'] = m;
    },
  });
  check('co-b logo saved independently', okSaveB.ok);
  const recA = await loadCompanyLogoRecord('co-a');
  const recB = await loadCompanyLogoRecord('co-b');
  check('co-a and co-b have distinct Blobs/hashes', Boolean(recA && recB && recA.sha256 !== recB.sha256));
  check('unknown company returns null', (await loadCompanyLogoRecord('co-nonexistent')) === null);

  // 8 & 9. Rapid company switching, async race protection & Object URL cleanup
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let urlCounter = 0;
  let resolveSlowA!: (v: Awaited<ReturnType<typeof loadCompanyLogoRecord>>) => void;
  const slowAPromise = new Promise<Awaited<ReturnType<typeof loadCompanyLogoRecord>>>((r) => {
    resolveSlowA = r;
  });

  const observedStates: Array<{ companyId: string; objectUrl: string | null }> = [];
  const ctrl = createCompanyLogoController({
    loader: async (cid) => {
      if (cid === 'co-a') return slowAPromise;
      return loadCompanyLogoRecord(cid);
    },
    urlOps: {
      createObjectURL: () => {
        const u = `blob:mock-${++urlCounter}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: (u) => {
        revokedUrls.push(u);
      },
    },
    onStateChange: (s) => observedStates.push({ companyId: s.companyId, objectUrl: s.objectUrl }),
  });

  // Start slow load for co-a, then immediately switch to co-b
  const pA = ctrl.load('co-a', 't1');
  const pB = ctrl.load('co-b', 't1');
  await pB;
  check('after switching to co-b, active state is co-b with URL', ctrl.getState().companyId === 'co-b' && ctrl.getState().objectUrl === 'blob:mock-1');
  // Now resolve stale slow load for co-a -> MUST NOT overwrite co-b!
  resolveSlowA(recA);
  await pA;
  check('stale co-a async load did NOT leak into co-b', ctrl.getState().companyId === 'co-b' && ctrl.getState().objectUrl === 'blob:mock-1');

  // Switch to co-c (no logo) -> previous URL MUST be revoked immediately
  await ctrl.load('co-c');
  check('switching to company without logo clears URL and revokes previous', ctrl.getState().objectUrl === null && revokedUrls.includes('blob:mock-1'));

  // Dispose revokes any active URL
  await ctrl.load('co-b', 't2');
  ctrl.dispose();
  check('dispose revokes active object URL', revokedUrls.length === createdUrls.length);

  // 10. Replace and remove operations (including rollback on Blob delete failure)
  const okReplaceA = await saveCompanyLogoTransaction({
    companyId: 'co-a',
    file: new Blob([JPEG_MAGIC], { type: 'image/jpeg' }),
    commitMetadata: (m) => {
      companyMetaMap['co-a'] = m;
    },
  });
  check('replace co-a logo succeeds with new mimeType', okReplaceA.ok && okReplaceA.meta.mimeType === 'image/jpeg');

  mem.setFailNextSet(true);
  const failRemoveA = await removeCompanyLogoTransaction({
    companyId: 'co-a',
    previousMeta: companyMetaMap['co-a'],
    clearMetadata: () => {
      companyMetaMap['co-a'] = undefined;
    },
    restoreMetadata: (prev) => {
      companyMetaMap['co-a'] = prev;
    },
  });
  check('failed Blob removal rolls back metadata', !failRemoveA.ok && companyMetaMap['co-a']?.hasLogo === true);

  const okRemoveA = await removeCompanyLogoTransaction({
    companyId: 'co-a',
    previousMeta: companyMetaMap['co-a'],
    clearMetadata: () => {
      companyMetaMap['co-a'] = undefined;
    },
    restoreMetadata: (prev) => {
      companyMetaMap['co-a'] = prev;
    },
  });
  check('remove co-a logo succeeds and deletes Blob', okRemoveA.ok && companyMetaMap['co-a'] === undefined && (await loadCompanyLogoRecord('co-a')) === null);
  check('removing co-a did not affect co-b', (await loadCompanyLogoRecord('co-b')) !== null);

  // 11. Company deletion & orphan cleanup (including repeated safe cleanup)
  await saveCompanyLogoTransaction({
    companyId: 'co-orphan',
    file: new Blob([PNG_MAGIC], { type: 'image/png' }),
    commitMetadata: () => {},
  });
  const delB = await purgeCompanyLogo('co-b');
  check('purgeCompanyLogo removes co-b only', delB.removedCount === 1 && (await loadCompanyLogoRecord('co-b')) === null);
  await saveCompanyLogoTransaction({
    companyId: 'co-valid',
    file: new Blob([PNG_MAGIC], { type: 'image/png' }),
    commitMetadata: () => {},
  });
  const orphan1 = await purgeOrphanCompanyLogos(['co-valid']);
  check('orphan cleanup removes co-orphan and keeps co-valid', orphan1.removedCount === 1 && (await loadCompanyLogoRecord('co-valid')) !== null);
  const orphan2 = await purgeOrphanCompanyLogos(['co-valid']);
  check('repeated orphan cleanup is idempotent and preserves co-valid', orphan2.removedCount === 0 && (await loadCompanyLogoRecord('co-valid')) !== null);

  // 12 & 13. Backup / restore roundtrip + legacy backup compatibility
  const companies: Company[] = [
    { id: 'co-valid', name: 'PT Mantra Aji Logistik', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'co-empty', name: 'PT Kedua', createdAt: '2026-01-01T00:00:00Z' },
  ];
  const exported = await exportCompanyLogosForBackup(companies.map((c) => c.id));
  check('backup exports valid company logo as DataURL envelope', Boolean(exported['co-valid']?.dataUrl.startsWith('data:image/png;base64,')));
  check('backup omits company without logo', exported['co-empty'] === undefined);

  const validatedRestore = await validateBackupLogosForRestore(exported, companies);
  check('restore validates exported logo envelope', validatedRestore.ok && Boolean(validatedRestore.records['co-valid']));

  // Tampered checksum rejected without touching store
  const tampered = {
    'co-valid': { ...exported['co-valid'], sha256: '0000000000000000000000000000000000000000000000000000000000000000' },
  };
  const tamperedRes = await validateBackupLogosForRestore(tampered, companies);
  check('tampered backup logo rejected cleanly', !tamperedRes.ok && tamperedRes.errors.length > 0);

  // Legacy backup without companyLogos succeeds cleanly
  const legacyRes = await validateBackupLogosForRestore(undefined, companies);
  check('legacy backup without companyLogos accepted', legacyRes.ok && Object.keys(legacyRes.records).length === 0);

  // Commit valid restored logos into fresh store
  const commitRes = await commitRestoredCompanyLogos(validatedRestore.ok ? validatedRestore.records : {});
  check('commitRestoredCompanyLogos persists restored Blob', commitRes.ok && (await loadCompanyLogoRecord('co-valid')) !== null);

  // 14. Integrity repair for orphaned/missing records
  const danglingCleared: string[] = [];
  const repairRes = await repairCompanyLogoIntegrity(
    [
      { id: 'co-valid', name: 'PT Mantra Aji Logistik', createdAt: '2026-01-01T00:00:00Z', logo: validatedRestore.ok ? validatedRestore.metaByCompanyId['co-valid'] : undefined },
      {
        id: 'co-dangling',
        name: 'Dangling Co',
        createdAt: '2026-01-01T00:00:00Z',
        logo: { hasLogo: true, assetKey: 'co-dangling', mimeType: 'image/png', width: 64, height: 64, byteSize: 16, sha256: 'abc', updatedAt: '2026-01-01T00:00:00Z' },
      },
    ],
    (ids) => {
      danglingCleared.push(...ids);
    },
  );
  check('repair clears dangling metadata without affecting valid company', repairRes.danglingMetaCleared.includes('co-dangling') && !repairRes.danglingMetaCleared.includes('co-valid'));
  check('monogram skips PT legal prefix', companyInitials('PT Mantra Aji Logistik') === 'MA');
  check('monogram handles single word', companyInitials('Gisara') === 'GI');
  check('store map remains clean', Object.keys(await loadCompanyLogoStore()).length === 1);

  setLogoStoreAdapterForTesting(null);
  setLogoRasterizerAdapterForTesting(null);

  console.log(`ALL ${passed} COMPANY BRANDING & LOGO ASSERTIONS PASSED`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
