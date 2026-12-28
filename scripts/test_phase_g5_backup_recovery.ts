/**
 * Phase G5 — Isolated Backup, Recovery & Data Safety Verification Suite
 *
 * Tests full backup creation, structural validity, restore roundtrip, and
 * consistency across Project History, Audit History, Approval History,
 * Agent Proposed records, Workflow Configuration, and Legacy Project compatibility.
 *
 * Strictly isolated to `/tmp/cw-g5-backup-test` — NEVER touches production userData.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Project, ProjectCore } from '../src/types';
import { newProject } from '../src/store';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
  resolveProjectWorkflowConfig,
} from '../src/workflow/adaptiveConfig';
import {
  setManualGovernanceLock,
  startExecutionWithoutFormalApproval,
} from '../src/workflow/governanceEngine';
import { buildDeterministicAgentProposal } from '../src/ai/agent/agentProposalGenerator';
import {
  applyAgentProposalToProject,
  stageAgentProposal,
} from '../src/ai/agent/agentProposalEngine';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}`);
  }
}

function makeProj(name: string): Project {
  const core: ProjectCore = {
    origin: 'self',
    name,
    department: 'Marketing',
    owner: 'Sandhy',
    description: 'Backup/Recovery fixture',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
  const p = newProject(core);
  p.companyId = 'co-mal';
  return p;
}

function run(): void {
  console.log('\n=== Phase G5: Isolated Backup, Recovery & Data Safety Suite ===\n');

  const tmpDir = `/tmp/cw-g5-backup-test-${Date.now()}`;
  fs.mkdirSync(tmpDir, { recursive: true });
  const backupFile = path.join(tmpDir, 'creative-workflow-backup.json');

  // Fixture 1: Rich project with manual lock, pending KPI, applied & draft Agent Proposals, approval & history
  let pRich = makeProj('Rich Governance Project');
  pRich.workflowConfig = applyComponentPendingState(pRich, 'kpi', 'Baseline pending', { actor: 'Sandhy' });
  const lockR = setManualGovernanceLock(pRich, { actorCtx: { actor: 'Director', role: 'manager' }, reason: 'Strategic lock', referenceNote: 'MEMO-99' });
  if (!lockR.ok) throw new Error('unexpected');
  pRich.workflowConfig = lockR.config;
  const g1 = buildDeterministicAgentProposal(pRich, 'objectives', 'en');
  if (!g1.ok) throw new Error('unexpected');
  const s1 = stageAgentProposal(pRich, g1.input);
  if (!s1.ok) throw new Error('unexpected');
  pRich.agentProposals = s1.nextProposals;
  const ap1 = applyAgentProposalToProject(pRich, s1.proposal.id, { actor: 'Sandhy' });
  if (!ap1.ok) throw new Error('unexpected');
  pRich = ap1.project;
  const g2 = buildDeterministicAgentProposal(pRich, 'budget', 'en');
  if (!g2.ok) throw new Error('unexpected');
  const s2 = stageAgentProposal(pRich, g2.input);
  if (!s2.ok) throw new Error('unexpected');
  pRich.agentProposals = s2.nextProposals;
  pRich.approvals.push({
    id: 'app-1',
    versionId: 'v1',
    version: 1,
    reviewer: 'Director',
    submissionDate: '2026-07-01',
    decision: 'Approved',
    approvedBudget: 15000000,
    comments: 'Approved',
    decisionDate: '2026-07-02',
  });
  pRich.approvedVersionId = 'v1';
  pRich.approvedBudget = 15000000;

  // Fixture 2: Self-authorized project (no fabricated approval)
  let pSelf = makeProj('Self Authorized Fixture');
  const naR = applyComponentRequirementChange(pSelf, 'approval', 'not_applicable', { actor: 'Sandhy', reason: 'Internal' });
  if (!naR.ok) throw new Error('unexpected');
  pSelf.workflowConfig = naR.config;
  const saR = startExecutionWithoutFormalApproval(pSelf, null, { actorCtx: { actor: 'Sandhy', role: 'owner' }, reason: 'Internal task', confirmed: true });
  if (!saR.ok) throw new Error('unexpected');
  pSelf = saR.project;

  // Fixture 3: Legacy 2025 project (no workflowConfig, no agentProposals)
  const pLegacy = makeProj('Legacy 2025 Fixture');
  delete pLegacy.workflowConfig;
  delete pLegacy.agentProposals;

  // 1. Create backup file
  const payload = {
    schemaVersion: 1,
    appVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    projects: [pRich, pSelf, pLegacy],
  };
  fs.writeFileSync(backupFile, JSON.stringify(payload, null, 2), 'utf8');
  assert(fs.existsSync(backupFile) && fs.statSync(backupFile).size > 500, 'G5-01: Backup file created on disk with valid size');

  // 2. Validate JSON & restore
  const parsed = JSON.parse(fs.readFileSync(backupFile, 'utf8')) as typeof payload;
  assert(parsed.schemaVersion === 1 && parsed.appVersion === '1.0.0' && parsed.projects.length === 3, 'G5-02: Backup JSON schema & project count valid');

  const [rRich, rSelf, rLegacy] = parsed.projects;
  assert(JSON.stringify(rRich.history) === JSON.stringify(pRich.history), 'G5-03: Project history restored identically');
  assert(JSON.stringify(rRich.workflowConfig?.auditLog) === JSON.stringify(pRich.workflowConfig?.auditLog), 'G5-04: Workflow audit history restored identically');
  assert(
    rRich.approvals.length === 1 && rRich.approvedBudget === 15000000 && rRich.approvedVersionId === 'v1',
    'G5-05: Formal approval history and approvedBudget restored identically',
  );
  assert(
    rRich.agentProposals?.length === 2 &&
      rRich.agentProposals.some((x) => x.lifecycle === 'draft') &&
      rRich.agentProposals.some((x) => x.lifecycle === 'accepted') &&
      rRich.agentProposalProvenance?.length === 1,
    'G5-06: Agent Proposed draft, accepted, and provenance records restored identically',
  );
  assert(
    rRich.workflowConfig?.components?.approval?.governanceLocked === true &&
      rRich.workflowConfig?.components?.approval?.governanceEvidenceRef?.referenceNote === 'MEMO-99',
    'G5-07: Workflow configuration and manual governance lock restored identically',
  );
  assert(
    rSelf.workflowConfig?.executionAuthorization?.mode === 'self_authorized_no_formal_approval' &&
      rSelf.approvedVersionId === undefined &&
      rSelf.approvedBudget === undefined &&
      rSelf.approvals.length === 0,
    'G5-08: Self-authorized project restored without fabricated approval records',
  );
  assert(
    rLegacy.workflowConfig === undefined && resolveProjectWorkflowConfig(rLegacy).isVirtualLegacy === true,
    'G5-09: Legacy project restored with virtual standard_full compatibility and zero automatic migration',
  );

  // Clean up isolated temp directory
  fs.rmSync(tmpDir, { recursive: true, force: true });
  assert(!fs.existsSync(tmpDir), 'G5-10: Isolated test directory cleaned up cleanly');

  console.log(`\n=== Phase G5 Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run();
