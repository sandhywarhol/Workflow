/**
 * Phase B — Design System, Design Reference Analyzer & Custom Preset Library Verification
 */
import assert from 'node:assert/strict';
import PptxGenJS from 'pptxgenjs';
import {
  analyzeDesignReferenceFile,
  archiveCustomDesignPreset,
  assemblePresentationSourceManifest,
  BUILTIN_DESIGN_PRESETS,
  createCustomDesignPreset,
  createEmptyDesignPresetStore,
  createPresentationWorkspace,
  deleteCustomDesignPreset,
  DESIGN_PRESETS_STORAGE_KEY,
  duplicateCustomDesignPreset,
  renameCustomDesignPreset,
  resolveActiveDesignPreset,
  updateCustomDesignPreset,
} from '../src/ai/presentation';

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
  console.log('=== Presentation Generator Phase B: Design System Tests ===');

  await check('1. Six built-in design presets exist with genuinely distinct visual identities', () => {
    assert.equal(BUILTIN_DESIGN_PRESETS.length, 6);
    const ids = BUILTIN_DESIGN_PRESETS.map((p) => p.id);
    assert.deepEqual(ids, [
      'editorial_minimalist',
      'modern_corporate',
      'creative_agency',
      'luxury_minimal',
      'swiss_editorial',
      'data_driven_pro',
    ]);
    const uniqueAccents = new Set(BUILTIN_DESIGN_PRESETS.map((p) => p.palette.accent));
    const uniqueCoverBgs = new Set(BUILTIN_DESIGN_PRESETS.map((p) => p.palette.coverBg));
    assert.equal(uniqueAccents.size, 6, 'All 6 presets must have distinct accent colors');
    assert.ok(uniqueCoverBgs.size >= 5, 'Presets must have distinct cover backgrounds');
  });

  await check('2. Design Reference Analyzer parses .pptx as strictly design-only', async () => {
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    const s = pptx.addSlide();
    s.addText('CONFIDENTIAL REFERENCE DECK TEXT THAT MUST NOT LEAK', { x: 1, y: 1, w: 8, h: 1 });
    const base64 = (await pptx.write({ outputType: 'base64' })) as string;
    const bytes = Uint8Array.from(Buffer.from(base64, 'base64'));

    const ref = await analyzeDesignReferenceFile({ fileName: 'Brand_Style_Ref.pptx', bytes });
    assert.equal(ref.format, 'pptx');
    assert.equal(ref.strictlyDesignOnly, true);
    assert.equal(ref.optInAsContentSource, false);
    assert.ok(ref.suggestedPresetSpec.palette.primary.length === 6);
    assert.ok(ref.suggestedPresetSpec.typography.headingFont.length > 0);

    // Strict separation check: attaching designReference to workspace MUST NOT leak into content manifest
    const ws = createPresentationWorkspace({
      title: 'Actual Client Deck',
      language: 'en',
    });
    ws.designReference = ref;
    const bundle = await assemblePresentationSourceManifest({
      instruction: 'Create actual client deck',
      workspace: ws,
      professionalDocs: [],
      professionalChunks: [],
      aiSettings: { provider: 'gemini', geminiApiKey: 'test', geminiModel: 'gemini-2.5-flash' } as never,
    });
    assert.equal(
      bundle.promptContextBlock.includes('CONFIDENTIAL REFERENCE DECK TEXT'),
      false,
      'Design reference text must NEVER leak into Content Sources',
    );
    assert.equal(
      bundle.manifest.some((m) => m.sourceName === 'Brand_Style_Ref.pptx'),
      false,
      'Design reference file must NOT appear in content manifest',
    );
  });

  await check('3. Design Reference Analyzer extracts RGB colors & fonts from .pdf stream', async () => {
    const fakePdf = '%PDF-1.4\n1 0 obj << /BaseFont /Georgia-Bold >> endobj\n0.70 0.32 0.04 rg\n0.11 0.10 0.09 RG\n%%EOF';
    const bytes = new TextEncoder().encode(fakePdf);
    const ref = await analyzeDesignReferenceFile({ fileName: 'Editorial_Lookbook.pdf', bytes });
    assert.equal(ref.format, 'pdf');
    assert.equal(ref.strictlyDesignOnly, true);
    assert.equal(ref.suggestedPresetSpec.typography.headingFont, 'Georgia');
    assert.ok(ref.extractedColors.length >= 2, 'Expected extracted PDF RGB colors');
  });

  await check('4. Custom Design Preset Library lifecycle & independent storage namespace', () => {
    assert.equal(DESIGN_PRESETS_STORAGE_KEY, 'creative-workflow-design-presets-v1');
    assert.notEqual(DESIGN_PRESETS_STORAGE_KEY, 'creative-workflow-company-knowledge-v1');

    let store = createEmptyDesignPresetStore();
    const base = BUILTIN_DESIGN_PRESETS[0];
    const created = createCustomDesignPreset(store, {
      ...base,
      name: 'Studio Warm Editorial',
      category: 'custom',
    });
    store = created.state;
    assert.equal(store.presets.length, 1);
    assert.equal(created.preset.isBuiltIn, false);

    store = renameCustomDesignPreset(store, created.preset.id, 'Studio Editorial v2');
    assert.equal(store.presets[0].name, 'Studio Editorial v2');

    store = updateCustomDesignPreset(store, created.preset.id, {
      notes: 'Used for quarterly agency reviews',
    });
    assert.equal(store.presets[0].notes, 'Used for quarterly agency reviews');

    const dup = duplicateCustomDesignPreset(store, created.preset.id);
    store = dup.state;
    assert.equal(store.presets.length, 2);
    assert.match(dup.duplicate!.name, /\(Copy\)$/);

    store = archiveCustomDesignPreset(store, dup.duplicate!.id, true);
    assert.equal(store.presets.find((p) => p.id === dup.duplicate!.id)?.archived, true);

    store = deleteCustomDesignPreset(store, dup.duplicate!.id);
    assert.equal(store.presets.length, 1);
  });

  await check('5. Precedence resolver: Design Reference > Custom Preset > Built-in Preset', async () => {
    let store = createEmptyDesignPresetStore();
    const created = createCustomDesignPreset(store, {
      ...BUILTIN_DESIGN_PRESETS[3], // luxury_minimal
      name: 'My Luxury Brand',
      category: 'custom',
    });
    store = created.state;

    const rCustom = resolveActiveDesignPreset({
      designPresetId: 'modern_corporate',
      customPresetId: created.preset.id,
      customPresets: store.presets,
    });
    assert.equal(rCustom.preset.name, 'My Luxury Brand');

    const fakePdf = '%PDF-1.4\n/BaseFont /Helvetica-Bold\n0.86 0.15 0.15 rg\n0.07 0.09 0.15 RG\n%%EOF';
    const ref = await analyzeDesignReferenceFile({
      fileName: 'Swiss_Ref.pdf',
      bytes: new TextEncoder().encode(fakePdf),
    });
    const rRef = resolveActiveDesignPreset({
      designPresetId: 'modern_corporate',
      customPresetId: created.preset.id,
      customPresets: store.presets,
      designReference: ref,
    });
    assert.match(rRef.precedenceNote, /Swiss_Ref\.pdf/);
    assert.equal(rRef.preset.typography.headingFont, 'Arial');
    assert.equal(rRef.preset.sourceReferenceName, 'Swiss_Ref.pdf');
  });

  console.log(`\nALL PHASE B DESIGN SYSTEM CHECKS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('PHASE B TEST FAILED:', err);
  process.exit(1);
});
