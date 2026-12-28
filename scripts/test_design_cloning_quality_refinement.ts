/**
 * Design Cloning Quality Refinement — P1 Generalized Regression Suite
 *
 * Tests (zero hardcoding for any specific reference presentation):
 * 1. Multiple typography-led composition variants & repeated layout prevention
 * 2. Decorative asset selection vs off-topic photography rejection vs brand/logo protection
 * 3. Image crop preservation (`<a:srcRect>`) without distortion
 * 4. 3-tier Fidelity Scoring (Structural, Composition, Visual) & honest visual-not-evaluated label
 */
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import {
  analyzeDesignReferenceFile,
  buildPptxFromPlan,
  decideAssetReuse,
  planReferenceMatches,
  runDesignReferenceFidelityQc,
} from '../src/ai/presentation';
import type { ReferenceAsset } from '../src/ai/presentation/designReferenceTypes';
import type { PresentationPlan } from '../src/ai/presentation/types';

function makePngDataUrl(w: number, h: number, r: number, g: number, b: number): string {
  const zlib = require('node:zlib') as typeof import('node:zlib');
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const p = y * (w * 3 + 1) + 1 + x * 3;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function buildMultiVariantReference(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'W16x9';

  // S1: Cover
  const s1 = pptx.addSlide();
  s1.background = { color: '14213D' };
  s1.addText('ARCHITECTURE SYMPOSIUM 2026', { x: 0.9, y: 1.8, w: 10, h: 2.0, fontFace: 'Georgia', fontSize: 38, bold: true, color: 'FFFFFF' });

  // S2: Centered title + text
  const s2 = pptx.addSlide();
  s2.background = { color: 'F8F9FA' };
  s2.addText('CENTERED STATEMENT', { x: 1.5, y: 1.2, w: 10.3, h: 0.8, fontFace: 'Georgia', fontSize: 26, bold: true, color: '14213D', align: 'center' });
  s2.addText('Minimal centered statement thesis.', { x: 2.0, y: 2.5, w: 9.3, h: 1.5, fontFace: 'Calibri', fontSize: 15, color: '334155', align: 'center' });

  // S3: Left-aligned editorial
  const s3 = pptx.addSlide();
  s3.background = { color: 'F8F9FA' };
  s3.addShape(pptx.ShapeType.rect, { x: 0.5, y: 0.6, w: 0.08, h: 6.2, fill: { color: 'FCA311' } });
  s3.addText('LEFT EDITORIAL NARRATIVE', { x: 0.85, y: 0.6, w: 11, h: 0.7, fontFace: 'Georgia', fontSize: 23, bold: true, color: '14213D', align: 'left' });
  s3.addText('Longer left-aligned narrative paragraph explaining structural design principles across urban districts.', { x: 0.85, y: 1.6, w: 11, h: 4.0, fontFace: 'Calibri', fontSize: 13, color: '1E293B', align: 'left' });

  // S4: Two-column split text
  const s4 = pptx.addSlide();
  s4.background = { color: 'F8F9FA' };
  s4.addText('TWO COLUMN COMPARISON', { x: 0.6, y: 0.5, w: 12, h: 0.6, fontFace: 'Georgia', fontSize: 22, bold: true, color: '14213D' });
  s4.addText('Left column details', { x: 0.6, y: 1.6, w: 5.7, h: 4.2, fontFace: 'Calibri', fontSize: 12, color: '1E293B' });
  s4.addText('Right column details', { x: 6.8, y: 1.6, w: 5.7, h: 4.2, fontFace: 'Calibri', fontSize: 12, color: '1E293B' });

  // S5: Multi-column 3-card
  const s5 = pptx.addSlide();
  s5.background = { color: 'F8F9FA' };
  s5.addText('THREE PILLARS', { x: 0.6, y: 0.5, w: 12, h: 0.6, fontFace: 'Georgia', fontSize: 22, bold: true, color: '14213D' });
  s5.addText('Pillar 1', { x: 0.6, y: 1.8, w: 3.7, h: 3.8, fontFace: 'Calibri', fontSize: 12, color: '1E293B' });
  s5.addText('Pillar 2', { x: 4.7, y: 1.8, w: 3.7, h: 3.8, fontFace: 'Calibri', fontSize: 12, color: '1E293B' });
  s5.addText('Pillar 3', { x: 8.8, y: 1.8, w: 3.7, h: 3.8, fontFace: 'Calibri', fontSize: 12, color: '1E293B' });

  // S6: Image + crop
  const s6 = pptx.addSlide();
  s6.background = { color: 'F8F9FA' };
  s6.addText('VISUAL SHOWCASE', { x: 0.6, y: 0.5, w: 6.0, h: 0.6, fontFace: 'Georgia', fontSize: 22, bold: true, color: '14213D' });
  s6.addImage({
    data: makePngDataUrl(120, 80, 40, 120, 160),
    x: 7.0,
    y: 1.2,
    w: 5.6,
    h: 4.8,
    sizing: { type: 'crop', x: 1.0, y: 0.4, w: 4.2, h: 3.6 },
  });

  const b64 = (await pptx.write({ outputType: 'base64' })) as string;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

async function main() {
  console.log('=== DESIGN CLONING QUALITY REFINEMENT — P1 REGRESSION TESTS ===');

  const refBytes = await buildMultiVariantReference();
  const analysis = await analyzeDesignReferenceFile({
    fileName: 'Urban_Architecture_Ref.pptx',
    bytes: refBytes,
    fidelityMode: 'high',
  });
  const prof = analysis.profile!;

  await check('1. Composition-level matching prevents repetitive single-slide default & diversifies content slides', () => {
    const plan: PresentationPlan = {
      title: 'B2B Cloud Reliability 2027',
      objective: 'Review uptime and expansion',
      audience: 'Board',
      language: 'en',
      mainNarrative: 'Scaling multi-region reliability.',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Cover', keyMessage: 'Intro' },
        { slideNumber: 2, layout: 'executive_summary', title: 'Executive Narrative', keyMessage: 'Longer narrative summary', bullets: ['Point 1'.repeat(20), 'Point 2'.repeat(20), 'Point 3'.repeat(20)] },
        { slideNumber: 3, layout: 'two_column', title: 'Option Comparison', keyMessage: 'Compare A vs B', leftColumn: { heading: 'A', items: ['A1'] }, rightColumn: { heading: 'B', items: ['B1'] } },
        { slideNumber: 4, layout: 'info_cards', title: 'Three Core Pillars', keyMessage: 'Three pillars', infoCards: [{ heading: 'P1', description: 'D1' }, { heading: 'P2', description: 'D2' }, { heading: 'P3', description: 'D3' }] },
        { slideNumber: 5, layout: 'split_visual', title: 'Platform Topology', keyMessage: 'Visual split', bullets: ['Cluster A', 'Cluster B'] },
        { slideNumber: 6, layout: 'minimal_statement', title: 'Board Decision', keyMessage: 'Approve multi-region failover budget.' },
      ],
      missingInformation: [],
      sourceReferences: [],
    };
    const matches = planReferenceMatches(plan, prof, { imageAssetAvailable: true });
    const uniqueRefSlides = new Set(matches.map((m) => m.pattern?.sourceSlide));
    assert.ok(
      uniqueRefSlides.size >= 4,
      `Expected >=4 distinct reference slides across 5 content slides, got ${Array.from(uniqueRefSlides).join(', ')}`,
    );
  });

  await check('2. Decorative Asset Intelligence enforces logo protection, off-topic rejection, and neutral motif reuse', () => {
    const sampleData = makePngDataUrl(80, 80, 50, 90, 140);
    const makeAsset = (id: string, fileName: string, category: ReferenceAsset['assetCategory']): ReferenceAsset => ({
      assetId: id,
      referenceId: prof.referenceId,
      originalFilename: fileName,
      mediaType: 'image/png',
      dimensions: { widthPx: 80, heightPx: 80, aspectRatio: 1 },
      fileSizeBytes: 500,
      sourceSlide: 2,
      usedOnSlides: [2],
      assetCategory: category,
      dataUrl: sampleData,
      originalAssetPath: `ppt/media/${fileName}`,
      attribution: { sourceReferenceName: 'Ref.pptx', licensingNote: 'Test', reusableByDefault: true },
      extractionMetadata: { extractedAt: new Date().toISOString() },
    });

    const bizPlan: PresentationPlan = {
      title: 'Q4 Financial Audit',
      objective: 'Audit corporate revenue',
      audience: 'CFO',
      language: 'en',
      mainNarrative: 'Quarterly fiscal review.',
      slides: [{ slideNumber: 1, layout: 'title', title: 'Q4 Financial Audit', keyMessage: 'Fiscal' }],
      missingInformation: [],
      sourceReferences: [],
    };

    // Logo must ALWAYS be protected
    const logoDec = decideAssetReuse({
      asset: makeAsset('a1', 'brand_logo.png', 'logo'),
      profile: prof,
      plan: bizPlan,
      role: 'edge_motif',
    });
    assert.equal(logoDec.decision, 'rejected');
    assert.equal(logoDec.brandLogoProtected, true);

    // Off-topic seasonal photo must be rejected
    const holidayProf = { ...prof, originalFilename: 'Merry Christmas Holiday.pptx', name: 'Christmas Style' };
    const photoDec = decideAssetReuse({
      asset: makeAsset('a2', 'family_tree.jpg', 'photography'),
      profile: holidayProf,
      plan: bizPlan,
      role: 'content_image',
    });
    assert.equal(photoDec.decision, 'rejected');
    assert.equal(photoDec.semanticRelevance, 'unrelated');

    // Neutral decorative graphic on compatible reference is allowed
    const motifDec = decideAssetReuse({
      asset: makeAsset('a3', 'corner_motif.png', 'decorative_graphic'),
      profile: prof,
      plan: bizPlan,
      role: 'edge_motif',
    });
    assert.equal(motifDec.decision, 'reused');
    assert.equal(motifDec.semanticRelevance, 'neutral_motif');
  });

  await check('3. Crop preservation & 3-tier Structural / Composition / Visual Fidelity reporting', async () => {
    const plan: PresentationPlan = {
      title: 'Enterprise Storage Strategy',
      objective: 'Align engineering',
      audience: 'CTO',
      language: 'en',
      mainNarrative: 'Distributed storage modernization.',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Enterprise Storage Strategy', keyMessage: 'Overview' },
        { slideNumber: 2, layout: 'split_visual', title: 'Architecture Overview', keyMessage: 'Edge caching', bullets: ['Node A', 'Node B'] },
        { slideNumber: 3, layout: 'two_column', title: 'Latency Trade-offs', keyMessage: 'Hot vs cold tiers', leftColumn: { heading: 'Hot', items: ['<5ms'] }, rightColumn: { heading: 'Cold', items: ['<80ms'] } },
        { slideNumber: 4, layout: 'minimal_statement', title: 'Decision', keyMessage: 'Approve Phase 1 rollout.' },
      ],
      missingInformation: [],
      sourceReferences: [],
    };
    const built = await buildPptxFromPlan(plan, {
      revision: 1,
      designPreset: analysis.suggestedPresetSpec,
      referenceProfile: prof,
      referenceFidelity: 'high',
    });

    // Verify native <a:srcRect> exists in generated slide XML where cropped asset was reused
    const zip = await JSZip.loadAsync(built.base64, { base64: true });
    const s2Xml = (await zip.file('ppt/slides/slide2.xml')?.async('string')) || '';
    assert.match(s2Xml, /<a:srcRect\b/, 'Expected preserved <a:srcRect> crop/fit XML in generated slide');

    const fid = await runDesignReferenceFidelityQc({
      pptxBase64: built.base64,
      profile: prof,
      fidelityMode: 'high',
      traces: built.reconstructionTraces || [],
      layoutAudit: built.layoutAudit,
      referenceTextFingerprints: analysis.referenceTextFingerprints,
      newSourceText: JSON.stringify(plan),
    });

    assert.ok(typeof fid.structuralFidelity === 'number' && fid.structuralFidelity > 0);
    assert.ok(typeof fid.compositionFidelity === 'number' && fid.compositionFidelity > 0);
    assert.equal(fid.visualFidelity.score, null, 'Visual fidelity must NOT be fabricated from OpenXML metadata');
    assert.equal(fid.visualFidelity.method, 'not_evaluated_requires_rendered_inspection');
    assert.ok(fid.layoutDiversityRatio >= 0.65, `Expected high layout diversity, got ${fid.layoutDiversityRatio}`);
    assert.ok(fid.scoreFormulaNote.includes('50% Structural'));
    assert.equal(fid.contentIsolationPassed, true);
  });

  console.log(`\nALL P1 QUALITY REFINEMENT REGRESSION TESTS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('P1 REFINEMENT TEST FAILED:', err);
  process.exit(1);
});
