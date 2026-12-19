/**
 * Document Branding & Editable Footer Settings — Automated Test Suite
 *
 * Covers all required test scenarios:
 *  1. Zero mandatory hardcoded "By Gressandhy" in neutral default branding
 *  2. Global footer configured (Company Name, Footer Text, Center Notice, Website, Email, Phone, Copyright, Logo)
 *  3. Global footer changed dynamically
 *  4. Global footer disabled (Option E: No footer identity; page numbering & date remain independent)
 *  5. Custom footer override applied to Proposal (does NOT modify global settings)
 *  6. Custom footer override applied to Progress Report (does NOT modify global settings)
 *  7. Custom footer override applied to Final Report (does NOT modify global settings)
 *  8. Global branding changes do NOT retroactively modify historical document revisions (frozenSnapshot)
 *  9. Revert document back to global branding cleanly
 * 10. Page numbering remains independent of branding toggles (EN & ID + Electron printToPDF footerTemplate)
 * 11. Long footer text safely constrained/clamped without overflow
 * 12. Missing optional fields never create empty labels or dangling separators ("· ·")
 * 13. Backward compatibility for existing projects/documents with undefined branding fields
 */
import * as fs from 'fs';
import {
  DEFAULT_DOCUMENT_BRANDING,
  buildElectronPdfFooterTemplate,
  buildFooterSegments,
  freezeBrandingForArchive,
  normalizeBrandingConfig,
  resolveDocumentBranding,
} from '../src/documentBranding';
import type { DocumentBrandingConfig, DocumentBrandingOverride } from '../src/types';

let passed = 0;
let failed = 0;

function check(id: string, name: string, cond: boolean, detail: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id}: ${name} — ${detail}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${id}: ${name} — ${detail}`);
  }
}

function main() {
  console.log('\n=== DOCUMENT BRANDING & EDITABLE FOOTER TEST SUITE ===\n');

  // 1. Source check: no hardcoded "Creative Workflow by Gressandhy" in document footer renderers
  const docsSrc = fs.readFileSync('src/Docs.tsx', 'utf8');
  const sbSrc = fs.readFileSync('src/pages/Storyboard.tsx', 'utf8');
  check(
    'SRC-01',
    'No hardcoded "by Gressandhy" remains in Docs.tsx or Storyboard.tsx footers',
    !/by\s+gressandhy/i.test(docsSrc) && !/by\s+gressandhy/i.test(sbSrc),
    'Docs.tsx=clean, Storyboard.tsx=clean',
  );

  // 2. Neutral defaults contain no hardcoded Gressandhy
  const defRes = resolveDocumentBranding(undefined, undefined);
  const defSeg = buildFooterSegments(defRes, { generatedDateText: 'Generated Dec 19, 2026', lang: 'en', pageNumber: 1, totalPages: 4 });
  check(
    'DEF-01',
    'Default unconfigured branding has no mandatory Gressandhy identity & keeps page numbering',
    !defSeg.hasIdentity &&
      !defSeg.leftPrimary &&
      defSeg.rightDate === 'Generated Dec 19, 2026' &&
      defSeg.pageLabel === 'Page 1 of 4',
    JSON.stringify(defSeg),
  );

  // 3. Global footer configured
  const globalV1: DocumentBrandingConfig = normalizeBrandingConfig({
    companyName: 'Barakaya',
    footerText: 'Prepared for Barakaya Management',
    centerText: 'Confidential — Internal Use Only',
    website: 'www.barakaya.example.com',
    email: 'ops@barakaya.example.com',
    copyrightText: '© 2026 Barakaya',
    showCompanyName: true,
    showFooterText: true,
    showCenterText: true,
    showContactInfo: true,
    showCopyright: true,
  });
  const resGlobal = resolveDocumentBranding(globalV1, undefined);
  const segGlobal = buildFooterSegments(resGlobal, { generatedDateText: 'Generated Dec 19, 2026', lang: 'en', pageNumber: 2, totalPages: 8 });
  check(
    'GLB-01',
    'Global branding renders Left / Center / Right cleanly without duplicating company name',
    resGlobal.source === 'global' &&
      segGlobal.hasIdentity &&
      segGlobal.leftPrimary === 'Prepared for Barakaya Management' &&
      segGlobal.leftSecondary === 'www.barakaya.example.com · ops@barakaya.example.com' &&
      segGlobal.center === 'Confidential — Internal Use Only · © 2026 Barakaya' &&
      segGlobal.pageLabel === 'Page 2 of 8',
    `${segGlobal.leftPrimary} | ${segGlobal.center} | ${segGlobal.pageLabel}`,
  );

  // 4. Global footer changed dynamically
  const globalV2: DocumentBrandingConfig = normalizeBrandingConfig({
    companyName: 'Nusantara Studio',
    footerText: 'Prepared by Nusantara Creative',
    copyrightText: '© 2026 Nusantara Studio',
  });
  const resGlobal2 = resolveDocumentBranding(globalV2, undefined);
  const segGlobal2 = buildFooterSegments(resGlobal2, { generatedDateText: 'Dibuat 19 Des 2026', lang: 'id', pageNumber: 1, totalPages: 5 });
  check(
    'GLB-02',
    'Changing global branding updates un-overridden live documents immediately',
    segGlobal2.leftPrimary.includes('Prepared by Nusantara Creative') &&
      segGlobal2.leftPrimary.includes('Nusantara Studio') &&
      segGlobal2.pageLabel === 'Halaman 1 dari 5',
    segGlobal2.leftPrimary,
  );

  // 5. Global footer disabled (Option E)
  const globalDisabled: DocumentBrandingConfig = normalizeBrandingConfig({
    ...globalV1,
    disableFooterIdentity: true,
  });
  const segDisabled = buildFooterSegments(resolveDocumentBranding(globalDisabled, undefined), {
    generatedDateText: 'Generated Dec 19, 2026',
    lang: 'en',
    pageNumber: 3,
    totalPages: 8,
  });
  check(
    'GLB-03',
    'Disabling global footer hides all identity while preserving independent page numbering & date',
    !segDisabled.hasIdentity &&
      segDisabled.leftPrimary === '' &&
      segDisabled.center === '' &&
      segDisabled.rightDate === 'Generated Dec 19, 2026' &&
      segDisabled.pageLabel === 'Page 3 of 8',
    JSON.stringify(segDisabled),
  );

  // 6. Per-document override on Proposal, Progress Report, and Final Report (global stays untouched)
  const proposalOverride: DocumentBrandingOverride = {
    mode: 'custom',
    custom: normalizeBrandingConfig({
      footerText: 'Proposal Khusus Klien Jasmine Eatery',
      centerText: 'Draft Proposal',
      copyrightText: '© 2026 Jasmine Group',
    }),
  };
  const progressOverride: DocumentBrandingOverride = {
    mode: 'custom',
    custom: normalizeBrandingConfig({
      footerText: 'Weekly Progress — Execution Team',
      website: 'status.barakaya.example.com',
    }),
  };
  const finalOverride: DocumentBrandingOverride = {
    mode: 'none',
  };

  const pSeg = buildFooterSegments(resolveDocumentBranding(globalV1, proposalOverride), { generatedDateText: 'Dibuat 19 Des 2026', lang: 'id' });
  const mSeg = buildFooterSegments(resolveDocumentBranding(globalV1, progressOverride), { generatedDateText: 'Generated Dec 19, 2026', lang: 'en' });
  const fSeg = buildFooterSegments(resolveDocumentBranding(globalV1, finalOverride), { generatedDateText: 'Generated Dec 19, 2026', lang: 'en', pageNumber: 4, totalPages: 4 });

  check('OVR-01', 'Proposal custom override applies only to Proposal', pSeg.leftPrimary === 'Proposal Khusus Klien Jasmine Eatery' && globalV1.footerText === 'Prepared for Barakaya Management', pSeg.leftPrimary);
  check('OVR-02', 'Progress Report custom override applies only to Progress Report', mSeg.leftPrimary === 'Weekly Progress — Execution Team' && mSeg.leftSecondary === 'status.barakaya.example.com', `${mSeg.leftPrimary} · ${mSeg.leftSecondary}`);
  check('OVR-03', 'Final Report disable override hides identity while keeping page count', !fSeg.hasIdentity && fSeg.pageLabel === 'Page 4 of 4', JSON.stringify(fSeg));

  // 7. Historical revision immutability: freeze under globalV1, then change global to globalV2 -> historical revision keeps globalV1!
  const archivedV1 = freezeBrandingForArchive(globalV1, undefined);
  const histResolved = resolveDocumentBranding(globalV2, archivedV1);
  const histSeg = buildFooterSegments(histResolved, { generatedDateText: 'Generated Dec 10, 2026', lang: 'en' });
  check(
    'HIST-01',
    'Global branding change does NOT retroactively alter historical archived revision',
    histResolved.source === 'frozen_snapshot' &&
      histSeg.leftPrimary === 'Prepared for Barakaya Management' &&
      !histSeg.leftPrimary.includes('Nusantara'),
    `source=${histResolved.source}, left=${histSeg.leftPrimary}`,
  );

  // 8. Revert document back to global branding (undefined override)
  const revertedSeg = buildFooterSegments(resolveDocumentBranding(globalV2, undefined), { generatedDateText: 'Generated Dec 19, 2026', lang: 'en' });
  check('REV-01', 'Clearing override reverts document to current global branding', revertedSeg.leftPrimary.includes('Prepared by Nusantara Creative'), revertedSeg.leftPrimary);

  // 9. Long footer text constrained safely without overflowing
  const longCfg = normalizeBrandingConfig({
    footerText: 'A'.repeat(260),
    centerText: 'B'.repeat(200),
    website: 'https://very-long-domain.example.com/' + 'x'.repeat(120),
  });
  const longSeg = buildFooterSegments(resolveDocumentBranding(longCfg, undefined), { generatedDateText: 'Generated Dec 19, 2026', lang: 'en' });
  check(
    'EDGE-01',
    'Overly long footer strings are safely clamped with ellipsis',
    longSeg.leftPrimary.length <= 120 && longSeg.center.length <= 90 && longSeg.leftSecondary.length <= 65 && longSeg.leftPrimary.endsWith('…'),
    `left=${longSeg.leftPrimary.length}, center=${longSeg.center.length}, sec=${longSeg.leftSecondary.length}`,
  );

  // 10. Missing optional fields never create empty labels or dangling separators
  const sparseCfg = normalizeBrandingConfig({
    companyName: 'Barakaya',
    footerText: '',
    centerText: '',
    website: '',
    email: 'hello@barakaya.id',
    phone: '',
    copyrightText: '',
  });
  const sparseSeg = buildFooterSegments(resolveDocumentBranding(sparseCfg, undefined), { generatedDateText: 'Dibuat 19 Des 2026', lang: 'id' });
  check(
    'EDGE-02',
    'Missing optional fields produce zero dangling separators or empty labels',
    sparseSeg.leftPrimary === 'Barakaya' &&
      sparseSeg.leftSecondary === 'hello@barakaya.id' &&
      sparseSeg.center === '' &&
      !sparseSeg.leftPrimary.includes('·') &&
      !sparseSeg.leftSecondary.includes('·'),
    JSON.stringify(sparseSeg),
  );

  // 11. Individual toggles selectively hide elements
  const toggledCfg = normalizeBrandingConfig({
    ...globalV1,
    showContactInfo: false,
    showCopyright: false,
  });
  const toggledSeg = buildFooterSegments(resolveDocumentBranding(toggledCfg, undefined), { generatedDateText: 'Generated Dec 19, 2026', lang: 'en' });
  check(
    'TOG-01',
    'Individual display toggles hide contact info & copyright while keeping footer text & center notice',
    toggledSeg.leftPrimary === 'Prepared for Barakaya Management' &&
      toggledSeg.leftSecondary === '' &&
      toggledSeg.center === 'Confidential — Internal Use Only',
    JSON.stringify(toggledSeg),
  );

  // 12. Electron printToPDF footer template includes native pageNumber/totalPages independently of branding
  const tplGlobal = buildElectronPdfFooterTemplate(resGlobal, { generatedDateText: 'Generated Dec 19, 2026', lang: 'en' });
  const tplDisabled = buildElectronPdfFooterTemplate(resolveDocumentBranding(globalDisabled, undefined), { generatedDateText: 'Dibuat 19 Des 2026', lang: 'id' });
  check(
    'PDF-01',
    'Electron PDF footerTemplate renders global branding + independent pageNumber/totalPages',
    tplGlobal.includes('Prepared for Barakaya Management') &&
      tplGlobal.includes('Confidential — Internal Use Only') &&
      tplGlobal.includes('class="pageNumber"') &&
      tplGlobal.includes('class="totalPages"'),
    'global template valid',
  );
  check(
    'PDF-02',
    'Electron PDF footerTemplate with disabled identity still renders independent Indonesian page numbering',
    !tplDisabled.includes('Barakaya') &&
      tplDisabled.includes('Halaman <span class="pageNumber"></span> dari <span class="totalPages"></span>'),
    'disabled identity template valid',
  );

  console.log(`\n=== DOCUMENT BRANDING SUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed}) ===\n`);
  if (failed > 0) process.exit(1);
}

main();
