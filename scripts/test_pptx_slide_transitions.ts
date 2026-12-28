/**
 * Native PowerPoint Slide Transitions — Verification Suite
 *
 * Generates real `.pptx` files via `buildPptxFromPlan()` and inspects every
 * `ppt/slides/slideN.xml` inside the archive for:
 * 1. Default Fade (0.7s = 700ms, advClick="1") across all slides
 * 2. Push (1.0s = 1000ms, advClick="1")
 * 3. Morph (0.7s = 700ms, p159:morph + Fade fallback)
 * 4. None (zero <p:transition> tags)
 * 5. Zero object-level animations (<p:timing> absent)
 * 6. Editable native <a:t> slide text preserved
 */
import fs from 'node:fs';
import JSZip from 'jszip';
import { buildPptxFromPlan } from '../src/ai/presentation/pptxExporter';
import type { PresentationPlan } from '../src/ai/presentation/types';

let pass = 0;
let fail = 0;
function assert(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const samplePlan: PresentationPlan = {
  title: 'Q1 Executive Strategy Review',
  subtitle: 'Native Slide Transition Verification',
  objective: 'Verify native OOXML slide transitions without object animations',
  audience: 'Leadership Team',
  language: 'en',
  mainNarrative: 'Clean executive presentation with smooth Fade transitions.',
  slides: [
    {
      slideNumber: 1,
      title: 'Q1 Executive Strategy Review',
      subtitle: 'Prepared for Management',
      layout: 'title',
      bullets: ['Focus on core growth channels'],
      speakerNotes: '',
    },
    {
      slideNumber: 2,
      title: 'Key Performance Highlights',
      layout: 'kpi_cards',
      bullets: ['Revenue grew 18% QoQ'],
      kpis: [
        { label: 'Revenue Growth', value: '+18%', note: 'QoQ verified' },
        { label: 'Retention Rate', value: '84%', note: 'Above target' },
      ],
      speakerNotes: '',
    },
    {
      slideNumber: 3,
      title: 'Action Plan & Next Steps',
      layout: 'bullets',
      bullets: [
        'Finalize Q2 creative production schedule',
        'Align channel budgets with verified KPI targets',
        'Review monthly progress in Monitoring',
      ],
      speakerNotes: '',
    },
  ],
  missingInformation: [],
  sourceReferences: ['Internal Test Fixture'],
};

async function inspectSlides(base64: string) {
  const zip = await JSZip.loadAsync(base64, { base64: true });
  const paths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort();
  const xmls: string[] = [];
  for (const p of paths) {
    xmls.push(await zip.file(p)!.async('string'));
  }
  return xmls;
}

async function main() {
  // 1. Default (Fade, 0.7s = 700ms, On Click)
  const defOut = await buildPptxFromPlan(samplePlan);
  const defSlides = await inspectSlides(defOut.base64);
  assert('Default: 3 slides generated', defSlides.length === 3);
  assert(
    'Default: every slide has Fade + p14:dur="700" + advClick="1"',
    defSlides.every((x) => x.includes('<p:fade/>') && x.includes('p14:dur="700"') && x.includes('advClick="1"')),
  );
  assert('Default: zero object animations (<p:timing> absent)', defSlides.every((x) => !x.includes('<p:timing')));
  assert(
    'Default: editable <a:t> text preserved on all slides',
    defSlides.every((x) => /<a:t>[^<]+<\/a:t>/.test(x)),
  );
  fs.writeFileSync('/tmp/cw_transition_fade.pptx', Buffer.from(defOut.base64, 'base64'));

  // 2. Push (1.0s = 1000ms, On Click)
  const pushOut = await buildPptxFromPlan(samplePlan, {
    transition: { type: 'push', durationSec: 1.0, advanceOnClick: true },
  });
  const pushSlides = await inspectSlides(pushOut.base64);
  assert(
    'Push: every slide has <p:push dir="l"/> + p14:dur="1000" + advClick="1"',
    pushSlides.every((x) => x.includes('<p:push dir="l"/>') && x.includes('p14:dur="1000"') && x.includes('advClick="1"')),
  );
  assert('Push: zero object animations', pushSlides.every((x) => !x.includes('<p:timing')));
  fs.writeFileSync('/tmp/cw_transition_push.pptx', Buffer.from(pushOut.base64, 'base64'));

  // 3. Morph (0.7s = 700ms, p159:morph + Fade fallback)
  const morphOut = await buildPptxFromPlan(samplePlan, {
    transition: { type: 'morph', durationSec: 0.7, advanceOnClick: true },
  });
  const morphSlides = await inspectSlides(morphOut.base64);
  assert(
    'Morph: every slide has p159:morph + Fade fallback + p14:dur="700"',
    morphSlides.every((x) => x.includes('<p159:morph option="byObject"/>') && x.includes('<p:fade/>') && x.includes('p14:dur="700"')),
  );
  assert('Morph: zero object animations', morphSlides.every((x) => !x.includes('<p:timing')));

  // 4. None (Disabled)
  const noneOut = await buildPptxFromPlan(samplePlan, {
    transition: { type: 'none', durationSec: 0.7, advanceOnClick: true },
  });
  const noneSlides = await inspectSlides(noneOut.base64);
  assert(
    'None: zero <p:transition> tags across all slides',
    noneSlides.every((x) => !x.includes('<p:transition')),
  );
  assert('None: zero object animations', noneSlides.every((x) => !x.includes('<p:timing')));

  console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
