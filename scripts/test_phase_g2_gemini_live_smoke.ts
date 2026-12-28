/**
 * Phase G2 — Isolated Gemini 2.5 Flash Live API Smoke Test
 *
 * Security Rules:
 * - Reads API key ONLY from staging environment variables (`STAGING_GEMINI_API_KEY` or `GEMINI_API_KEY`).
 * - NEVER reads production userData or IndexedDB.
 * - NEVER prints, logs, or persists the API key.
 * - Uses isolated synthetic fixture projects only.
 * - If no staging API key is set, reports `LIVE_GEMINI_STATUS: BLOCKED` explicitly
 *   (NEVER fakes a live PASS using mocks) while still validating offline fallback & draft safety.
 */
import type { Project, ProjectCore } from '../src/types';
import { newProject } from '../src/store';
import { proposalTotal } from '../src/calc';
import {
  applyAgentProposalToProject,
  stageAgentProposal,
} from '../src/ai/agent/agentProposalEngine';
import { generateAgentProposalWithGeminiOrFallback } from '../src/ai/agent/agentProposalGenerator';

function makeFixture(): Project {
  const core: ProjectCore = {
    origin: 'self',
    name: 'Synthetic Q3 Packaging Refresh',
    department: 'Creative',
    owner: 'Staging Tester',
    description: 'Isolated synthetic fixture project for Gemini 2.5 Flash proposal validation.',
    priority: 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
  const p = newProject(core);
  p.companyId = 'co-staging-synthetic';
  return p;
}

async function run(): Promise<void> {
  console.log('\n=== Phase G2: Isolated Gemini 2.5 Flash Live Smoke Test ===\n');

  const apiKey = (process.env.STAGING_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  const hasKey = apiKey.length > 0;

  // Always verify offline fallback & draft lifecycle isolation deterministically
  const pOffline = makeFixture();
  const snapBefore = JSON.stringify(pOffline);
  const offlineRes = await generateAgentProposalWithGeminiOrFallback({
    project: pOffline,
    component: 'budget',
    aiSettings: { provider: 'gemini', geminiApiKey: '', geminiModel: 'gemini-2.5-flash' },
    lang: 'en',
    useGemini: true,
  });
  if (!offlineRes.ok || offlineRes.input.modelProvenance?.provider !== 'deterministic_fallback') {
    throw new Error('Offline fallback did not return deterministic_fallback provenance');
  }
  if (JSON.stringify(pOffline) !== snapBefore) {
    throw new Error('Offline proposal generation mutated authoritative project data');
  }
  console.log('  PASS  G2-Offline: Deterministic fallback, provenance, and zero-mutation verified');

  if (!hasKey) {
    console.log('  BLOCKED  G2-Live: No isolated staging API key in STAGING_GEMINI_API_KEY / GEMINI_API_KEY.');
    console.log('  LIVE_GEMINI_STATUS: BLOCKED');
    return;
  }

  // Live API execution path (only when staging env key is explicitly supplied)
  const pLive = makeFixture();
  const snapLiveBefore = JSON.stringify(pLive);
  const t0 = Date.now();
  const liveRes = await generateAgentProposalWithGeminiOrFallback({
    project: pLive,
    component: 'budget',
    aiSettings: {
      provider: 'gemini',
      geminiApiKey: apiKey,
      geminiModel: 'gemini-2.5-flash',
    },
    lang: 'en',
    useGemini: true,
  });
  const latencyMs = Date.now() - t0;

  if (!liveRes.ok) {
    throw new Error(`Live Gemini proposal generation failed: ${liveRes.error}`);
  }
  if (liveRes.input.modelProvenance?.provider !== 'gemini') {
    throw new Error(
      `Expected live Gemini provenance ("gemini"), got "${liveRes.input.modelProvenance?.provider || 'unknown'}" (fell back instead of live success)`,
    );
  }
  if (JSON.stringify(pLive) !== snapLiveBefore) {
    throw new Error('Live Gemini generation mutated authoritative project data before acceptance');
  }

  const staged = stageAgentProposal(pLive, liveRes.input);
  if (!staged.ok || staged.proposal.lifecycle !== 'draft' || staged.proposal.label !== 'Agent Proposed') {
    throw new Error('Live Gemini proposal failed staging or draft lifecycle invariant');
  }
  pLive.agentProposals = staged.nextProposals;
  if (proposalTotal(pLive.proposal) !== 0) {
    throw new Error('Unaccepted live Gemini draft affected authoritative proposalTotal');
  }

  const applied = applyAgentProposalToProject(pLive, staged.proposal.id, { actor: 'Staging Tester' });
  if (!applied.ok) {
    throw new Error(`Explicit acceptance of live Gemini proposal failed: ${applied.errors.join('; ')}`);
  }

  console.log(`  PASS  G2-Live: Gemini 2.5 Flash responded in ${latencyMs}ms, validated, staged as draft, and applied only on explicit acceptance`);
  console.log('  LIVE_GEMINI_STATUS: PASS');
}

run().catch((err) => {
  console.error('G2 FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
