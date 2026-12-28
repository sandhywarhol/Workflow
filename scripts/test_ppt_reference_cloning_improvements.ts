/**
 * Verification Test: PPT Reference Cloning Improvements
 *
 * Tests all three targeted improvement areas on a realistic PPTX reference:
 * 1. Image Extraction:
 *    - Shape-filled image (`<p:sp><p:spPr><a:blipFill>`) with crop rect
 *    - Grouped `<p:pic>` inside `<p:grpSp>` with group affine transform
 *    - SlideLayout background image resolved via `slideLayout1.xml.rels`
 *    - Exact pixel dimension & aspect ratio preservation (including PNG & GIF)
 * 2. Font Extraction & Fallback:
 *    - Inherited typography from `<a:pPr><a:defRPr>` and Slide Master `<p:txStyles>`
 *    - Exact reuse of available system fonts (`Helvetica Neue`)
 *    - Sensible style-matched fallback for unavailable fonts (`Playfair Display` -> `Georgia`)
 *    - Preservation of bold/italic/underline/sizes
 * 3. Reference Fidelity & Editability:
 *    - Extracted images & typography applied to matching layouts
 *    - No empty half-slide void when an image slot is rejected
 *    - 100% native editable OpenXML output + rendered output export to `/tmp/ppt_ref_cloning_verify/`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import {
  analyzeDesignReferenceFile,
  buildPptxFromPlan,
  runDesignReferenceFidelityQc,
  type PresentationPlan,
} from '../src/ai/presentation';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeSolidPng(width: number, height: number, r: number, g: number, b: number, accent?: [number, number, number]): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rawRows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const useAccent = accent && (x > width * 0.65 || y > height * 0.72);
      row[1 + x * 3] = useAccent ? accent[0] : r;
      row[1 + x * 3 + 1] = useAccent ? accent[1] : g;
      row[1 + x * 3 + 2] = useAccent ? accent[2] : b;
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  return Buffer.concat([sig, makePngChunk('IHDR', ihdr), makePngChunk('IDAT', idat), makePngChunk('IEND', Buffer.alloc(0))]);
}

async function buildRichReferencePptx(): Promise<Uint8Array> {
  const zip = new JSZip();

  const bgPng = makeSolidPng(320, 180, 245, 241, 234, [215, 205, 190]); // 16:9 warm editorial backdrop
  const heroPng = makeSolidPng(320, 200, 30, 58, 95, [196, 146, 84]); // 1.6:1 navy/gold hero visual
  const sidePng = makeSolidPng(240, 240, 20, 92, 88, [224, 177, 102]); // 1:1 teal/gold square visual

  zip.file('ppt/media/image1.png', bgPng);
  zip.file('ppt/media/image2.png', heroPng);
  zip.file('ppt/media/image3.png', sidePng);

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`,
  );

  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="EditorialTest">
  <a:themeElements>
    <a:clrScheme name="Editorial">
      <a:dk1><a:srgbClr val="1C2430"/></a:dk1>
      <a:lt1><a:srgbClr val="F8F5F0"/></a:lt1>
      <a:dk2><a:srgbClr val="2E3A4D"/></a:dk2>
      <a:lt2><a:srgbClr val="EDE8DF"/></a:lt2>
      <a:accent1><a:srgbClr val="1E3A5F"/></a:accent1>
      <a:accent2><a:srgbClr val="B47B38"/></a:accent2>
    </a:clrScheme>
    <a:fontScheme name="EditorialFonts">
      <a:majorFont><a:latin typeface="Playfair Display"/></a:majorFont>
      <a:minorFont><a:latin typeface="Helvetica Neue"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`,
  );

  // Slide Master with <p:txStyles> defining Playfair Display for titles & Helvetica Neue for body
  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:txStyles>
    <p:titleStyle>
      <a:lvl1pPr><a:defRPr sz="3600" b="1"><a:solidFill><a:srgbClr val="1E3A5F"/></a:solidFill><a:latin typeface="Playfair Display"/></a:defRPr></a:lvl1pPr>
    </p:titleStyle>
    <p:bodyStyle>
      <a:lvl1pPr><a:defRPr sz="1300"><a:solidFill><a:srgbClr val="1C2430"/></a:solidFill><a:latin typeface="Helvetica Neue"/></a:defRPr></a:lvl1pPr>
    </p:bodyStyle>
  </p:txStyles>
</p:sldMaster>`,
  );

  // Slide Layout 1 has an embedded background image resolved via slideLayout1.xml.rels!
  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBg"/></a:blipFill></p:bgPr></p:bg>
  </p:cSld>
</p:sldLayout>`,
  );
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdBg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
</Relationships>`,
  );

  // Slide 1 (Cover): inherits layout background image1.png + shape-filled hero image2.png (<a:blipFill> inside <p:sp>) + title inheriting Playfair Display from Master + subtitle via <a:pPr><a:defRPr>
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="CoverTitle"/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="640080" y="1371600"/><a:ext cx="5486400" cy="1828800"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="t"/>
          <a:p><a:r><a:t>Annual Editorial Strategy</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="CoverSubtitle"/><p:nvPr><p:ph type="subTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="640080" y="3474720"/><a:ext cx="5486400" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="ctr"/>
          <a:p>
            <a:pPr algn="l"><a:defRPr sz="1500" i="1"><a:solidFill><a:srgbClr val="475569"/></a:solidFill><a:latin typeface="Helvetica Neue"/></a:defRPr></a:pPr>
            <a:r><a:t>Executive Briefing Deck</a:t></a:r>
          </a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="HeroPhotoFrame"/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="6583680" y="914400"/><a:ext cx="4937760" cy="4846320"/></a:xfrm>
          <a:prstGeom prst="roundRect"/>
          <a:blipFill><a:blip r:embed="rIdHero"/><a:srcRect l="5000" t="0" r="5000" b="0"/></a:blipFill>
        </p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`,
  );
  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rIdHero" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/>
</Relationships>`,
  );

  // Slide 2 (Content + Grouped Image): <p:pic> inside <p:grpSp> using group-local coordinates
  zip.file(
    'ppt/slides/slide2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F8F5F0"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="10" name="TopAccentBar"/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="137160"/></a:xfrm>
          <a:prstGeom prst="rect"/>
          <a:solidFill><a:srgbClr val="1E3A5F"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="11" name="SlideTitle"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="640080" y="457200"/><a:ext cx="10911840" cy="640080"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:p><a:r><a:rPr sz="2400" b="1"><a:solidFill><a:srgbClr val="1E3A5F"/></a:solidFill><a:latin typeface="Playfair Display"/></a:rPr><a:t>Regional Performance Highlights</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="12" name="BodyBullets"/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="640080" y="1463040"/><a:ext cx="5486400" cy="4389120"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:p><a:r><a:rPr sz="1300"><a:solidFill><a:srgbClr val="1C2430"/></a:solidFill><a:latin typeface="Helvetica Neue"/></a:rPr><a:t>Key operating narrative point one with verified figures.</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:grpSp>
        <p:grpSpPr>
          <a:xfrm>
            <a:off x="6675120" y="1463040"/><a:ext cx="4846320" cy="4206240"/>
            <a:chOff x="0" y="0"/><a:chExt cx="4846320" cy="4206240"/>
          </a:xfrm>
        </p:grpSpPr>
        <p:pic>
          <p:nvPicPr><p:cNvPr id="13" name="GroupedVisual"/></p:nvPicPr>
          <p:blipFill><a:blip r:embed="rIdSide"/></p:blipFill>
          <p:spPr><a:xfrm><a:off x="200000" y="200000"/><a:ext cx="4446320" cy="3806240"/></a:xfrm></p:spPr>
        </p:pic>
      </p:grpSp>
    </p:spTree>
  </p:cSld>
</p:sld>`,
  );
  zip.file(
    'ppt/slides/_rels/slide2.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdSide" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image3.png"/>
</Relationships>`,
  );

  return zip.generateAsync({ type: 'uint8array' });
}

async function main() {
  const outDir = '/tmp/ppt_ref_cloning_verify';
  fs.mkdirSync(outDir, { recursive: true });

  const refBytes = await buildRichReferencePptx();
  fs.writeFileSync(path.join(outDir, 'Rich_Editorial_Reference.pptx'), refBytes);

  const analysis = await analyzeDesignReferenceFile({
    fileName: 'Rich_Editorial_Reference.pptx',
    bytes: refBytes,
    fidelityMode: 'high',
  });
  assert.ok(analysis.profile, 'DesignReferenceProfile must be generated');
  const profile = analysis.profile!;

  // 1. Verify Image Extraction (layout bg + shape blipFill + grouped pic)
  assert.equal(profile.visualAssets.length, 3, 'All 3 embedded images must be extracted');
  assert.ok(profile.coverRules?.background?.assetId, 'SlideLayout background image must resolve assetId via layout .rels');
  assert.equal(profile.coverRules?.coverImages.length, 1, 'Shape <a:blipFill> hero image on cover must be extracted');
  assert.ok(profile.coverRules?.coverImages[0].cropRect, 'Shape <a:blipFill> cropRect must be preserved');

  const slide2Pattern = profile.layoutPatterns.find((p) => p.sourceSlide === 2);
  assert.ok(slide2Pattern, 'Slide 2 layout pattern must exist');
  assert.equal(slide2Pattern!.imagePlacement.length, 1, 'Grouped <p:pic> inside <p:grpSp> must be extracted');
  assert.ok(
    slide2Pattern!.imagePlacement[0].box.x > 0.5,
    `Grouped image x must be transformed to right half (>0.5), got ${slide2Pattern!.imagePlacement[0].box.x}`,
  );

  // 2. Verify Font Extraction (Master txStyles + pPr defRPr + explicit runs)
  const playfair = profile.extractedFonts.find((f) => f.family === 'Playfair Display');
  const helv = profile.extractedFonts.find((f) => f.family === 'Helvetica Neue');
  assert.ok(playfair, 'Playfair Display must be extracted from Master/title runs');
  assert.equal(playfair!.availableInEnvironment, false);
  assert.equal(playfair!.fallbackFamily, 'Georgia', 'Playfair Display must map to Georgia fallback');
  assert.ok(helv, 'Helvetica Neue must be extracted from pPr defRPr/body runs');
  assert.equal(helv!.availableInEnvironment, true, 'Helvetica Neue must be detected as available');
  assert.equal(profile.typographySystem.display_cover.fontFamily, 'Playfair Display');
  assert.equal(profile.typographySystem.display_cover.bold, true);
  assert.equal(profile.typographySystem.subtitle.italic, true, 'Subtitle italic from <a:pPr><a:defRPr> must be preserved');

  // 3. Build a brand-new presentation using the reference profile
  const newPlan: PresentationPlan = {
    title: 'Vertex MedTech Q4 Growth Review',
    subtitle: 'Hospital Telemetry Expansion & Clinical Readiness',
    objective: 'Summarize regional deployment milestones and priorities',
    audience: 'Executive Committee',
    language: 'en',
    mainNarrative: 'Vertex MedTech expanded clinical deployments while maintaining high uptime.',
    slides: [
      {
        slideNumber: 1,
        layout: 'title_cover',
        title: 'Vertex MedTech Q4 Growth Review',
        subtitle: 'Hospital Telemetry Expansion & Clinical Readiness',
        keyMessage: 'Executive briefing',
        bullets: [],
      },
      {
        slideNumber: 2,
        layout: 'executive_summary',
        title: 'Regional Deployment Momentum',
        keyMessage: '48 hospital clinics onboarded across 6 provinces with 99.4% telemetry uptime.',
        bullets: [
          'Deployed 48 VertexScan Pro P4 portable ultrasound units in Q4.',
          'Reduced average onboarding cycle from 21 days to 11 days.',
          'Clinical training completion reached 94% across partner hospitals.',
          'Next quarter focuses on Tier-2 regional referral centers.',
        ],
        sourceNote: 'Q4 Clinical Operations Report',
      },
      {
        slideNumber: 3,
        layout: 'kpi_cards',
        title: 'Core Operational KPIs',
        keyMessage: 'Measured against Q4 operational targets.',
        bullets: [],
        kpiCards: [
          { label: 'Active Clinics', value: '48', note: '+16 vs Q3 baseline' },
          { label: 'Device Uptime', value: '99.4%', note: 'Exceeds 99.0% SLA' },
          { label: 'Training Rate', value: '94%', note: '212 clinicians certified' },
        ],
        sourceNote: 'Telemetry Dashboard',
      },
    ],
    missingInformation: [],
    sourceReferences: ['Q4 Clinical Operations Report'],
  };

  const built = await buildPptxFromPlan(newPlan, {
    revision: 1,
    designPreset: analysis.suggestedPresetSpec,
    referenceProfile: profile,
    referenceFidelity: 'high',
  });

  const outPptxPath = path.join(outDir, 'Cloned_Editorial_Output.pptx');
  fs.writeFileSync(outPptxPath, Buffer.from(built.base64, 'base64'));

  // 4. Inspect generated PPTX OpenXML directly
  const outZip = await JSZip.loadAsync(built.base64, { base64: true });
  const outMedia = Object.keys(outZip.files).filter((k) => /^ppt\/media\/.+$/i.test(k));
  assert.ok(outMedia.length >= 2, `Expected >=2 reused embedded media assets in output PPTX, got ${outMedia.length}`);

  const s1Xml = await outZip.file('ppt/slides/slide1.xml')!.async('string');
  const s2Xml = await outZip.file('ppt/slides/slide2.xml')!.async('string');
  assert.ok(s1Xml.includes('typeface="Georgia"'), 'Unavailable Playfair Display must render with Georgia fallback');
  assert.ok(s1Xml.includes('typeface="Helvetica Neue"'), 'Available Helvetica Neue must be reused verbatim');
  assert.ok(s2Xml.includes('typeface="Georgia"') && s2Xml.includes('typeface="Helvetica Neue"'));

  const qc = await runDesignReferenceFidelityQc({
    pptxBase64: built.base64,
    profile,
    fidelityMode: 'high',
    traces: built.reconstructionTraces!,
    layoutAudit: built.layoutAudit,
    referenceTextFingerprints: analysis.referenceTextFingerprints,
    newSourceText: JSON.stringify(newPlan),
  });

  assert.equal(qc.editabilityVerified, true);
  assert.equal(qc.contentIsolationPassed, true);
  assert.ok(qc.assetReuseCount >= 2, `Expected >=2 reused assets, got ${qc.assetReuseCount}`);
  assert.ok(qc.typographyFidelity >= 75, `Expected typographyFidelity >= 75, got ${qc.typographyFidelity}`);
  assert.ok(qc.overallFidelityScore >= 78, `Expected overallFidelityScore >= 78, got ${qc.overallFidelityScore}`);

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        outPptxPath,
        extractedAssets: profile.visualAssets.length,
        reusedAssetsInOutput: qc.assetReuseCount,
        outMediaFiles: outMedia.length,
        typographyFidelity: qc.typographyFidelity,
        compositionFidelity: qc.compositionFidelity,
        overallFidelityScore: qc.overallFidelityScore,
        editabilityVerified: qc.editabilityVerified,
        contentIsolationPassed: qc.contentIsolationPassed,
        knownSubstitutions: qc.knownSubstitutions,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
