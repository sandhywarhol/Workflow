/**
 * High-Fidelity Design Reference Cloning Engine — Generalized 4-Reference Acceptance Test
 *
 * Tests 4 unrelated PPTX references with radically different visual identities:
 * - Test A: Photography-driven design (16:9, embedded hero photo, dark cover, Georgia display)
 * - Test B: Editorial minimalist (16:9, Playfair Display unavailable-font preservation + substitution, warm alabaster, asymmetric terracotta bar)
 * - Test C: Corporate 4:3 presentation (10"x7.5" non-16:9 aspect ratio, navy/teal, native table & chart)
 * - Test D: Illustration-driven presentation (16:9, embedded illustration + geometric motifs, indigo/coral, Trebuchet MS)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';
import {
  analyzeDesignReferenceFile,
  buildPptxFromPlan,
  runDesignReferenceFidelityQc,
} from '../src/ai/presentation';
import type { PresentationPlan } from '../src/ai/presentation/types';

// Generate a real, clean multi-pixel PNG (64x40 solid/banded image) without external deps
function makeSamplePngDataUrl(r: number, g: number, b: number): string {
  // Minimal valid 2x2 PNG with custom RGB color via zlib deflate
  const zlib = require('node:zlib') as typeof import('node:zlib');
  const w = 64;
  const h = 40;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (w * 3 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const p = rowStart + 1 + x * 3;
      const shade = Math.round(((x + y) / (w + h)) * 45);
      raw[p] = Math.min(255, r + shade);
      raw[p + 1] = Math.min(255, g + shade);
      raw[p + 2] = Math.min(255, b + shade);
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function buildReferenceA_Photography(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'W16x9';
  const photoUrl = makeSamplePngDataUrl(24, 58, 74);

  // Slide 1: Dark photography-led cover
  const s1 = pptx.addSlide();
  s1.background = { color: '0F172A' };
  s1.addImage({ data: photoUrl, x: 7.2, y: 0.6, w: 5.5, h: 6.3 });
  s1.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.1, w: 1.1, h: 0.08, fill: { color: 'F59E0B' } });
  s1.addText('ALPS WINTER EXPEDITION MONOGRAPH', { x: 0.7, y: 1.4, w: 6.1, h: 2.4, fontFace: 'Georgia', fontSize: 38, bold: true, color: 'F8FAFC' });
  s1.addText('Alpine glacier photography archive 2024', { x: 0.7, y: 4.1, w: 6.0, h: 1.0, fontFace: 'Calibri', fontSize: 15, color: 'CBD5E1' });

  // Slide 2: Image + Text Split
  const s2 = pptx.addSlide();
  s2.background = { color: '111827' };
  s2.addImage({ data: photoUrl, x: 7.4, y: 1.2, w: 5.2, h: 5.2 });
  s2.addText('GLACIER FIELD OBSERVATIONS', { x: 0.7, y: 0.6, w: 6.2, h: 0.7, fontFace: 'Georgia', fontSize: 24, bold: true, color: 'F8FAFC' });
  s2.addText('Snowpack density measurements across 14 elevation ridges.', { x: 0.7, y: 1.6, w: 6.2, h: 3.5, fontFace: 'Calibri', fontSize: 13, color: 'E2E8F0' });

  const b64 = (await pptx.write({ outputType: 'base64' })) as string;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

async function buildReferenceB_EditorialMinimalist(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'W16x9';

  const s1 = pptx.addSlide();
  s1.background = { color: 'F9F6F0' };
  s1.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.28, h: 7.5, fill: { color: '9A3412' } });
  s1.addText('KYOTO CERAMIC ARCHITECTURE EXHIBITION', { x: 0.9, y: 1.5, w: 8.2, h: 2.5, fontFace: 'Playfair Display', fontSize: 40, bold: true, color: '1C1917' });
  s1.addText('Curatorial catalogue and spatial study', { x: 0.9, y: 4.3, w: 7.5, h: 0.9, fontFace: 'Helvetica Neue', fontSize: 14, color: '78716C' });

  const s2 = pptx.addSlide();
  s2.background = { color: 'F9F6F0' };
  s2.addShape(pptx.ShapeType.rect, { x: 0.7, y: 0.55, w: 0.08, h: 6.1, fill: { color: '9A3412' } });
  s2.addText('MINIMALIST SPATIAL RHYTHM', { x: 1.05, y: 0.55, w: 10.5, h: 0.65, fontFace: 'Playfair Display', fontSize: 25, bold: true, color: '1C1917' });
  s2.addText('Generous negative space frames every ceramic artifact with calm balance.', { x: 1.05, y: 1.5, w: 10.2, h: 3.5, fontFace: 'Helvetica Neue', fontSize: 13, color: '292524' });

  const b64 = (await pptx.write({ outputType: 'base64' })) as string;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

async function buildReferenceC_Corporate4x3(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'STD_4x3', width: 10, height: 7.5 });
  pptx.layout = 'STD_4x3';

  const s1 = pptx.addSlide();
  s1.background = { color: '0F2942' };
  s1.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.18, fill: { color: '0D9488' } });
  s1.addText('MERIDIAN LOGISTICS ANNUAL REPORT', { x: 0.7, y: 1.8, w: 8.6, h: 2.0, fontFace: 'Calibri', fontSize: 34, bold: true, color: 'FFFFFF' });
  s1.addText('Maritime freight audit 2025', { x: 0.7, y: 4.0, w: 8.0, h: 0.8, fontFace: 'Calibri', fontSize: 15, color: 'CBD5E1' });

  const s2 = pptx.addSlide();
  s2.background = { color: 'F4F7FB' };
  s2.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.1, fill: { color: '0F2942' } });
  s2.addText('PORT THROUGHPUT MATRIX', { x: 0.55, y: 0.4, w: 8.8, h: 0.6, fontFace: 'Calibri', fontSize: 22, bold: true, color: '0F2942' });
  s2.addTable(
    [
      [{ text: 'Port' }, { text: 'TEU Volume' }],
      [{ text: 'Rotterdam' }, { text: '14,200' }],
    ],
    { x: 0.55, y: 1.4, w: 8.9, border: { type: 'solid', pt: 0.75, color: 'CBD5E1' } },
  );

  const b64 = (await pptx.write({ outputType: 'base64' })) as string;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

async function buildReferenceD_Illustration(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'W16x9';
  const illusUrl = makeSamplePngDataUrl(185, 45, 92);

  const s1 = pptx.addSlide();
  s1.background = { color: '1E1B4B' };
  s1.addShape(pptx.ShapeType.ellipse, { x: 9.2, y: 0.7, w: 3.4, h: 3.4, fill: { color: 'F43F5E' } });
  s1.addImage({ data: illusUrl, x: 8.6, y: 2.2, w: 3.8, h: 3.8 });
  s1.addText('BOTANICAL ILLUSTRATION STUDIO GUIDE', { x: 0.8, y: 1.5, w: 7.2, h: 2.5, fontFace: 'Trebuchet MS', fontSize: 36, bold: true, color: 'FFFFFF' });
  s1.addText('Hand-drawn flora sketchbook collection', { x: 0.8, y: 4.3, w: 7.0, h: 0.9, fontFace: 'Arial', fontSize: 14, color: 'C7D2FE' });

  const s2 = pptx.addSlide();
  s2.background = { color: 'FFFFFF' };
  s2.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 0.12, fill: { color: 'F43F5E' } });
  s2.addImage({ data: illusUrl, x: 0.7, y: 1.4, w: 4.8, h: 4.6 });
  s2.addText('STUDIO VISUAL MOTIFS', { x: 5.9, y: 0.6, w: 6.7, h: 0.65, fontFace: 'Trebuchet MS', fontSize: 23, bold: true, color: '1E1B4B' });
  s2.addText('Organic shapes paired with vibrant coral accents.', { x: 5.9, y: 1.6, w: 6.7, h: 3.8, fontFace: 'Arial', fontSize: 13, color: '1E293B' });

  const b64 = (await pptx.write({ outputType: 'base64' })) as string;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

function makeUnrelatedNewPlan(title: string): PresentationPlan {
  return {
    title,
    subtitle: 'Independent Q4 Strategy & Operational Execution Review',
    objective: 'Align leadership on commercial priorities',
    audience: 'Executive Committee',
    language: 'en',
    mainNarrative: 'Delivering measurable margin expansion across core digital products.',
    slides: [
      {
        slideNumber: 1,
        layout: 'title',
        title,
        subtitle: 'Independent Q4 Strategy & Operational Execution Review',
        keyMessage: 'Focused execution across three high-margin revenue streams',
      },
      {
        slideNumber: 2,
        layout: 'split_visual',
        title: 'Commercial Growth Drivers',
        keyMessage: 'Recurring enterprise subscriptions grew 31% YoY to $6.4M',
        bullets: [
          'Enterprise retention reached 116% across 42 multi-year contracts.',
          'Self-serve onboarding reduced activation time from 18 days to 9 days.',
          'Partner channel contributed 24% of net-new pipeline in Q4.',
        ],
        sourceNote: 'Q4_Commercial_Ledger.xlsx',
      },
      {
        slideNumber: 3,
        layout: 'table',
        title: 'Regional Budget Allocation',
        keyMessage: 'Capital allocation prioritizes highest-ROI customer segments',
        table: {
          headers: ['Region', 'Proposed Budget', 'Target Revenue', 'Status'],
          rows: [
            ['APAC Core', '$420,000', '$2,800,000', 'Proposed'],
            ['EMEA Enterprise', '$310,000', '$2,100,000', 'Proposed'],
            ['North America', '$270,000', '$1,500,000', 'Needs Confirmation'],
          ],
        },
        sourceNote: 'Q4_Commercial_Ledger.xlsx',
      },
      {
        slideNumber: 4,
        layout: 'kpi_cards',
        title: 'Key Financial Metrics',
        keyMessage: 'Strong unit economics support disciplined Q1 expansion',
        kpiCards: [
          { label: 'Annual Recurring Revenue', value: '$6.4M', note: '+31% YoY actual' },
          { label: 'Gross Margin', value: '74%', note: '+4 pts improvement' },
          { label: 'Net Retention', value: '116%', note: 'Enterprise cohort' },
        ],
        sourceNote: 'Q4_Commercial_Ledger.xlsx',
      },
    ],
    missingInformation: ['Q1 paid acquisition CAC benchmark needs confirmation'],
    sourceReferences: ['Q4_Commercial_Ledger.xlsx'],
  };
}

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

async function main() {
  console.log('=== HIGH-FIDELITY DESIGN REFERENCE CLONING — 4-REFERENCE ACCEPTANCE ===');
  const visualOutDir = '/tmp/cw_ref_clone_visual';
  fs.mkdirSync(visualOutDir, { recursive: true });

  const cases = [
    {
      key: 'A_Photography',
      refFile: 'Ref_A_Photography.pptx',
      buildRef: buildReferenceA_Photography,
      newTitle: 'SolarGrid Clean Energy Expansion 2027',
      expectedAspect: '16:9',
      expectedFont: 'Georgia',
      expectAssets: true,
      expectFontWarning: false,
    },
    {
      key: 'B_EditorialMinimalist',
      refFile: 'Ref_B_Editorial_Minimalist.pptx',
      buildRef: buildReferenceB_EditorialMinimalist,
      newTitle: 'FinTech Treasury Operations Review',
      expectedAspect: '16:9',
      expectedFont: 'Playfair Display',
      expectAssets: false,
      expectFontWarning: true,
    },
    {
      key: 'C_Corporate4x3',
      refFile: 'Ref_C_Corporate_4x3.pptx',
      buildRef: buildReferenceC_Corporate4x3,
      newTitle: 'MedSupply Hospital Logistics Plan',
      expectedAspect: '4:3',
      expectedFont: 'Calibri',
      expectAssets: false,
      expectFontWarning: false,
    },
    {
      key: 'D_Illustration',
      refFile: 'Ref_D_Illustration.pptx',
      buildRef: buildReferenceD_Illustration,
      newTitle: 'CloudRetail Customer Loyalty Roadmap',
      expectedAspect: '16:9',
      expectedFont: 'Trebuchet MS',
      expectAssets: true,
      expectFontWarning: false,
    },
  ];

  for (const c of cases) {
    await check(`Test ${c.key}: Deep extract, clone, verify editability, isolation & fidelity`, async () => {
      const refBytes = await c.buildRef();
      fs.writeFileSync(path.join(visualOutDir, c.refFile), refBytes);

      const analysis = await analyzeDesignReferenceFile({
        fileName: c.refFile,
        bytes: refBytes,
        fidelityMode: 'high',
      });
      assert.equal(analysis.strictlyDesignOnly, true);
      assert.equal(analysis.optInAsContentSource, false);
      assert.ok(analysis.profile, 'Expected full DesignReferenceProfile');
      const profile = analysis.profile!;

      assert.equal(profile.slideDimensions.aspectRatioLabel, c.expectedAspect);
      assert.ok(
        profile.extractedFonts.some((f) => f.family === c.expectedFont),
        `Expected exact font "${c.expectedFont}" in extractedFonts: ${profile.extractedFonts.map((f) => f.family).join(', ')}`,
      );
      if (c.expectFontWarning) {
        assert.ok(
          profile.extractionWarnings.some((w) => w.includes(c.expectedFont)),
          `Expected font availability/fallback warning for "${c.expectedFont}"`,
        );
      }
      if (c.expectAssets) {
        assert.ok(profile.visualAssets.length >= 1, `Expected extracted embedded assets for ${c.key}`);
        assert.ok(profile.visualAssets[0].dimensions?.widthPx === 64, 'Expected exact PNG pixel dimensions');
      }

      const newPlan = makeUnrelatedNewPlan(c.newTitle);
      const built = await buildPptxFromPlan(newPlan, {
        revision: 1,
        designPreset: analysis.suggestedPresetSpec,
        referenceProfile: profile,
        referenceFidelity: 'high',
      });
      assert.ok(built.reconstructionTraces && built.reconstructionTraces.length === 4);

      const outName = `Cloned_${c.key}.pptx`;
      fs.writeFileSync(path.join(visualOutDir, outName), Buffer.from(built.base64, 'base64'));

      const fidelity = await runDesignReferenceFidelityQc({
        pptxBase64: built.base64,
        profile,
        fidelityMode: 'high',
        traces: built.reconstructionTraces!,
        layoutAudit: built.layoutAudit,
        referenceTextFingerprints: analysis.referenceTextFingerprints,
        newSourceText: JSON.stringify(newPlan),
      });

      assert.equal(fidelity.contentIsolationPassed, true, `${c.key} must have ZERO leaked reference content`);
      assert.equal(fidelity.editabilityVerified, true, `${c.key} must remain 100% editable native OpenXML`);
      assert.equal(fidelity.visualFidelity.score, null, `${c.key} visual fidelity must not be fabricated from OpenXML`);
      assert.ok(fidelity.overallFidelityScore >= 70, `${c.key} fidelity score too low: ${fidelity.overallFidelityScore}`);
      if (c.expectAssets) {
        assert.ok(fidelity.assetReuseCount >= 1, `${c.key} should reuse extracted reference visual asset`);
      }
      if (c.expectFontWarning) {
        assert.ok(fidelity.knownSubstitutions.length >= 1, `${c.key} must report known font substitution honestly`);
        assert.ok(fidelity.overallFidelityScore <= 95, `${c.key} must not claim misleading 100% fidelity when font substitution exists`);
      }
      console.log(
        `         -> ${c.key}: Fidelity=${fidelity.overallFidelityScore}/100 | Typo=${fidelity.typographyFidelity}% | Color=${fidelity.colorFidelity}% | Layout=${fidelity.layoutFidelity}% | Comp=${fidelity.compositionFidelity}% | AssetsReused=${fidelity.assetReuseCount} | Isolation=${fidelity.contentIsolationPassed}`,
      );
    });
  }

  console.log(`\nALL 4-REFERENCE HIGH-FIDELITY CLONING TESTS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('4-REFERENCE CLONING TEST FAILED:', err);
  process.exit(1);
});
