/**
 * Phase D — Visual Assets & Authenticity Guardrails Verification
 */
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  addVisualAssetToWorkspace,
  attachWorkspaceVisualAssetsToPlan,
  buildPptxFromPlan,
  createPresentationWorkspace,
  removeVisualAssetFromWorkspace,
  validateVisualAssetAuthenticity,
} from '../src/ai/presentation';
import type { PresentationPlan, PresentationStoreState } from '../src/ai/presentation/types';

// 1x1 valid PNG data URL
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let passed = 0;
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  [PASS] ${name}`);
    });
}

async function main() {
  console.log('=== Presentation Generator Phase D: Visual Assets & Authenticity Tests ===');

  await check('1. Authenticity guardrail blocks conceptual/AI substitution for brand logos & product photos', () => {
    const blockedLogo = validateVisualAssetAuthenticity({
      sourceKind: 'conceptual_svg',
      category: 'brand_logo',
      dataUrl: SAMPLE_PNG_DATA_URL,
    });
    assert.equal(blockedLogo.allowed, false);
    assert.match(blockedLogo.reason || '', /Authenticity guardrail blocked/);

    const blockedProduct = validateVisualAssetAuthenticity({
      sourceKind: 'conceptual_svg',
      category: 'product_photo',
      dataUrl: SAMPLE_PNG_DATA_URL,
    });
    assert.equal(blockedProduct.allowed, false);

    const allowedReal = validateVisualAssetAuthenticity({
      sourceKind: 'user_uploaded',
      category: 'brand_logo',
      dataUrl: SAMPLE_PNG_DATA_URL,
    });
    assert.equal(allowedReal.allowed, true);
  });

  await check('2. Visual assets are strictly isolated per workspace and removable', () => {
    const wsA = createPresentationWorkspace({ title: 'Deck A', language: 'en' });
    const wsB = createPresentationWorkspace({ title: 'Deck B', language: 'en' });
    let store: PresentationStoreState = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      presentations: [],
      workspaces: [wsA, wsB],
    };

    const added = addVisualAssetToWorkspace(store, wsA.presentationId, {
      fileName: 'hero_product.png',
      mimeType: 'image/png',
      dataUrl: SAMPLE_PNG_DATA_URL,
      category: 'product_photo',
      caption: 'Actual Product Photo',
    });
    assert.equal(added.ok, true);
    assert.equal(added.asset?.authenticityVerified, true);
    store = added.state;

    const updatedA = store.workspaces!.find((w) => w.presentationId === wsA.presentationId)!;
    const updatedB = store.workspaces!.find((w) => w.presentationId === wsB.presentationId)!;
    assert.equal(updatedA.visualAssets?.length, 1);
    assert.equal(updatedB.visualAssets?.length ?? 0, 0);

    // Cross-workspace guard in attachWorkspaceVisualAssetsToPlan
    const plan: PresentationPlan = {
      title: 'Deck B',
      objective: 'Test',
      audience: 'Exec',
      language: 'en',
      mainNarrative: 'Test',
      coverArchetype: 'photography_dominant',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Cover', keyMessage: 'Intro' },
        { slideNumber: 2, layout: 'split_visual', title: 'Product Showcase', keyMessage: 'Real photo', bullets: ['Verified photo'] },
      ],
      missingInformation: [],
      sourceReferences: [],
    };
    const crossCheck = attachWorkspaceVisualAssetsToPlan(plan, updatedA.visualAssets, wsB.presentationId);
    assert.equal(crossCheck.attachedCount, 0, 'Assets from Workspace A must NEVER attach to Workspace B');
    assert.ok(crossCheck.warnings.length >= 1);

    store = removeVisualAssetFromWorkspace(store, wsA.presentationId, added.asset!.id);
    assert.equal(store.workspaces!.find((w) => w.presentationId === wsA.presentationId)?.visualAssets?.length, 0);
  });

  await check('3. Verified visual asset embeds as independent editable ppt/media/* image in PPTX (zero rasterization)', async () => {
    const ws = createPresentationWorkspace({ title: 'Product Launch', language: 'en' });
    const store: PresentationStoreState = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      presentations: [],
      workspaces: [ws],
    };
    const added = addVisualAssetToWorkspace(store, ws.presentationId, {
      fileName: 'product_showcase.png',
      mimeType: 'image/png',
      dataUrl: SAMPLE_PNG_DATA_URL,
      category: 'product_photo',
      caption: 'Verified Product Photography',
    });
    const assets = added.state.workspaces!.find((w) => w.presentationId === ws.presentationId)!.visualAssets!;
    const plan: PresentationPlan = {
      title: 'Product Launch 2027',
      objective: 'Launch',
      audience: 'Retail Buyers',
      language: 'en',
      mainNarrative: 'Launch narrative',
      coverArchetype: 'editorial_asymmetric',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Product Launch 2027', keyMessage: 'Launch' },
        { slideNumber: 2, layout: 'split_visual', title: 'Hardware Overview', keyMessage: 'Modular enclosure', bullets: ['Anodized aluminum body'] },
      ],
      missingInformation: [],
      sourceReferences: [],
    };

    const attached = attachWorkspaceVisualAssetsToPlan(plan, assets, ws.presentationId);
    assert.equal(attached.attachedCount, 1);
    const built = await buildPptxFromPlan(attached.plan, { revision: 1 });
    assert.equal(built.layoutAudit.passed, true);

    const zip = await JSZip.loadAsync(Buffer.from(built.base64, 'base64'));
    const mediaFiles = Object.keys(zip.files).filter((k) => /^ppt\/media\/.+\.(png|jpg|jpeg)$/i.test(k));
    const slide2Xml = await zip.file('ppt/slides/slide2.xml')?.async('string');
    assert.ok(mediaFiles.length >= 1, 'Expected independent embedded media image in ppt/media/');
    assert.ok(slide2Xml && slide2Xml.includes('Anodized aluminum body'), 'Text must remain native editable XML alongside image');
  });

  console.log(`\nALL PHASE D VISUAL ASSETS CHECKS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('PHASE D TEST FAILED:', err);
  process.exit(1);
});
