/**
 * Presentation Generator v1 — Source Manifest Assembly
 *
 * Gathers relevant source materials across:
 *   1. Uploaded Company Knowledge documents & extracted sections
 *   2. Company Portfolio Context & Company Knowledge records (strictly company-isolated)
 *   3. Active Project canonical data (assessment, proposal, budget, KPIs, monitoring, final report)
 *   4. Professional Knowledge Library v2.0 (via centralized assembleKnowledgeContext)
 *
 * Never mixes unrelated companies/brands, never promotes proposed/needs_review to verified,
 * and surfaces missing information transparently.
 */
import type { AiSettings, KnowledgeChunk, KnowledgeDoc, Project } from '../../types';
import { budgetOf } from '../../calc';
import {
  assembleKnowledgeContext,
  formatCompanyKnowledgePromptBlock,
  getCompanyScopedKnowledge,
  type CompanyKnowledgeState,
} from '../companyKnowledge';
import type { PresentationSourceManifestItem, PresentationWorkspace } from './types';
import { detectSourceManifestConflicts, getIsolatedWorkspaceDocuments } from './workspaceService';

export interface AssemblePresentationSourcesParams {
  instruction: string;
  companyId?: string;
  activeProject?: Project | null;
  companyKnowledge?: CompanyKnowledgeState;
  professionalDocs: KnowledgeDoc[];
  professionalChunks: KnowledgeChunk[];
  aiSettings: AiSettings;
  extraUploadedTexts?: Array<{ name: string; text: string }>;
  /** Optional Presentation Workspace enforcing strict per-presentation document & source isolation */
  workspace?: PresentationWorkspace;
}

export interface PresentationSourceBundle {
  manifest: PresentationSourceManifestItem[];
  promptContextBlock: string;
  missingInformation: string[];
  conflicts?: string[];
}

export async function assemblePresentationSourceManifest(
  params: AssemblePresentationSourcesParams,
): Promise<PresentationSourceBundle> {
  const manifest: PresentationSourceManifestItem[] = [];
  const missingInformation: string[] = [];
  const seenKeys = new Set<string>();

  const addItem = (item: PresentationSourceManifestItem) => {
    const key = `${item.sourceType}|${item.sourceId}|${item.sourceName.toLowerCase()}`;
    if (seenKeys.has(key) || !item.relevantContent.trim()) return;
    seenKeys.add(key);
    manifest.push(item);
  };

  const ws = params.workspace;

  // 0. Presentation Workspace Documents — STRICTLY ISOLATED to `ws.presentationId`
  if (ws) {
    const isolatedDocs = getIsolatedWorkspaceDocuments(ws, ws.presentationId);
    for (const wdoc of isolatedDocs) {
      addItem({
        sourceId: wdoc.id,
        sourceName: wdoc.fileName,
        sourceType: 'uploaded_document',
        scope: `Presentation Workspace (${ws.presentationId})`,
        verificationStatus: wdoc.verificationStatus || 'uploaded_source',
        relevantContent: wdoc.extractedText.slice(0, 6000),
        sourceReference: `${wdoc.fileName} (Presentation Workspace · ${ws.presentationId})`,
      });
    }
  }

  // 1. Extra uploaded files passed directly in chat or test
  for (const up of params.extraUploadedTexts || []) {
    addItem({
      sourceId: `upload-${up.name}`,
      sourceName: up.name,
      sourceType: 'uploaded_document',
      scope: ws ? `Presentation Workspace (${ws.presentationId})` : params.companyId ? `Company (${params.companyId})` : 'Session Upload',
      verificationStatus: 'uploaded_source',
      relevantContent: up.text.slice(0, 4000),
      sourceReference: up.name,
    });
  }

  // 2. Centralized Knowledge Context Assembly — strictly respects workspace opt-in flags & active company isolation!
  const allowCompanyKnowledge = ws ? Boolean(ws.includeCompanyKnowledge) : true;
  const allowProjectData = ws ? Boolean(ws.selectedProjectId && params.activeProject?.id === ws.selectedProjectId) : Boolean(params.activeProject);
  const allowProfessionalKb = ws ? ws.includeProfessionalKnowledge !== false : true;

  const activeCompanyScope = ws
    ? ws.companyId || ws.selectedCompanyId || params.companyId
    : params.companyId;
  const projectMatchesCompany =
    !activeCompanyScope ||
    !params.activeProject?.companyId ||
    params.activeProject.companyId === activeCompanyScope;

  const effectiveProject = allowProjectData && projectMatchesCompany ? params.activeProject : null;
  const effectiveCompanyId = allowCompanyKnowledge
    ? ws
      ? ws.selectedCompanyId || ws.companyId || params.companyId
      : params.companyId || effectiveProject?.companyId
    : undefined;
  const effectiveCompanyKnowledge = allowCompanyKnowledge ? params.companyKnowledge : undefined;

  const assembled = await assembleKnowledgeContext({
    project: effectiveProject,
    companyId: effectiveCompanyId,
    taskIntent: 'consult',
    query: params.instruction,
    professionalDocs: allowProfessionalKb ? params.professionalDocs : [],
    professionalChunks: allowProfessionalKb ? params.professionalChunks : [],
    aiSettings: params.aiSettings,
    sessionKey: effectiveCompanyId ? `pres:${effectiveCompanyId}` : 'pres:default',
    companyKnowledge: effectiveCompanyKnowledge,
    topKProfessional: allowProfessionalKb ? 4 : 0,
    topKCompany: allowCompanyKnowledge ? 6 : 0,
    charBudget: 10500,
  });

  const resolvedCompanyId = allowCompanyKnowledge ? assembled.context.contextMetadata.resolvedCompanyId : undefined;
  const companyBlock = allowCompanyKnowledge ? formatCompanyKnowledgePromptBlock(assembled.context) : '';

  if (allowCompanyKnowledge && resolvedCompanyId && effectiveCompanyKnowledge) {
    const scoped = getCompanyScopedKnowledge(effectiveCompanyKnowledge, resolvedCompanyId);
    const selectedSrcSet = ws?.selectedCompanySourceIds?.length ? new Set(ws.selectedCompanySourceIds) : null;
    const activeDocs = scoped.documents.filter(
      (d) => d.status !== 'archived' && (!selectedSrcSet || selectedSrcSet.has(d.id)),
    );
    for (const doc of activeDocs) {
      const secPreview = (doc.extractedSections || [])
        .slice(0, 6)
        .map((s) => `${s.heading ? `[${s.heading}] ` : ''}${s.text.slice(0, 450)}`)
        .join('\n');
      addItem({
        sourceId: doc.id,
        sourceName: doc.fileName,
        sourceType: 'company_knowledge',
        scope: assembled.context.portfolioContext?.overview.companyName || resolvedCompanyId,
        verificationStatus: doc.status,
        relevantContent: secPreview || (doc.rawText || '').slice(0, 2200),
        sourceReference: `${doc.fileName} (Company Knowledge · ${doc.status})`,
      });
    }

    if (assembled.context.portfolioContext) {
      addItem({
        sourceId: `portfolio-${resolvedCompanyId}`,
        sourceName: `${assembled.context.portfolioContext.overview.companyName || 'Company'} Portfolio Context`,
        sourceType: 'company_knowledge',
        scope: assembled.context.portfolioContext.overview.companyName || resolvedCompanyId,
        verificationStatus: assembled.context.portfolioContext.overview.verificationStatus,
        relevantContent: assembled.context.portfolioContext.formattedText,
        sourceReference: assembled.context.portfolioContext.overview.sourceRef || 'Company Knowledge',
      });
      for (const mi of assembled.context.portfolioContext.strategicConstraints.missingInformation) {
        missingInformation.push(`${mi.title}: ${mi.detail}`);
      }
    }
  }

  for (const m of assembled.context.missingCompanyInformation) {
    if (allowCompanyKnowledge && !missingInformation.includes(m)) missingInformation.push(m);
  }

  // 3. Active Project Canonical Data (strictly opt-in when using Presentation Workspace)
  if (effectiveProject) {
    const p = effectiveProject;
    const b = budgetOf(p);
    const kpiLines = (p.assessment.kpis || []).map(
      (k) =>
        `- ${k.name}: target=${k.target ?? 'NEEDS_CONFIRMATION'} ${k.unit || ''} [${k.authority || 'proposed'}]${k.actual != null ? `, actual=${k.actual}` : ' (no actual yet)'}`,
    );
    const delivLines = (p.proposal.deliverables || []).map(
      (d) => `- ${d.quantity}x ${d.name} [${d.status || 'proposed'}]`,
    );
    const actLines = (p.proposal.activities || [])
      .slice(0, 12)
      .map((a) => `- ${a.name}: ${a.startDate || 'TBD'}..${a.dueDate || 'TBD'} (PIC: ${a.pic || 'TBD'})`);
    const projText = [
      `Project: ${p.name} | Status: ${p.status} | Owner: ${p.owner || 'TBD'} | Department: ${p.department || 'TBD'}`,
      `Objective: ${p.assessment.objective || 'NEEDS_CONFIRMATION'}`,
      `Background: ${p.assessment.background || 'NEEDS_CONFIRMATION'}`,
      `Audience: ${p.assessment.audience || 'NEEDS_CONFIRMATION'}`,
      `Strategic Approach: ${p.proposal.approach || 'NEEDS_CONFIRMATION'}`,
      `Budget: Ceiling=${b.ceiling != null ? `Rp${b.ceiling.toLocaleString('en-US')}` : 'NEEDS_CONFIRMATION'} | Proposed=Rp${b.proposed.toLocaleString('en-US')} | Approved=${b.isApproved ? `Rp${b.approved.toLocaleString('en-US')}` : 'NOT APPROVED'} | Actual=Rp${b.actual.toLocaleString('en-US')}`,
      delivLines.length ? `Deliverables:\n${delivLines.join('\n')}` : 'Deliverables: NEEDS_CONFIRMATION',
      kpiLines.length ? `KPIs:\n${kpiLines.join('\n')}` : 'KPIs: NEEDS_CONFIRMATION',
      actLines.length ? `Timeline Activities:\n${actLines.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    addItem({
      sourceId: p.id,
      sourceName: `Project: ${p.name}`,
      sourceType: 'project_document',
      scope: p.name,
      verificationStatus: p.status === 'drafting' || p.status === 'assessment' ? 'proposed' : 'verified',
      relevantContent: projText,
      sourceReference: `Project "${p.name}" (${p.status})`,
    });
  }

  // 4. Professional Knowledge Library v2.0 references (methodological guidance only — never company facts)
  // Filter out clearly mismatched industry playbooks when the company's industry is known (PG-DEF-01).
  const companyIndustryLower = (assembled.context.portfolioContext?.overview.industry || '').toLowerCase();
  const isMismatchedIndustryPlaybook = (docId: string, title: string): boolean => {
    if (!companyIndustryLower) return false;
    const isIndustryDoc = /^kb-industry-/i.test(docId) || /industry playbook/i.test(title);
    if (!isIndustryDoc) return false;
    const hay = `${docId} ${title}`.toLowerCase();
    // Keep only if at least one substantive industry keyword overlaps with the company's industry
    const tokens = companyIndustryLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
    if (tokens.length === 0) return false;
    return !tokens.some((t) => hay.includes(t));
  };

  for (const ph of assembled.context.professionalKnowledge.slice(0, 4)) {
    if (isMismatchedIndustryPlaybook(ph.documentId, ph.title)) continue;
    addItem({
      sourceId: ph.documentId,
      sourceName: ph.title,
      sourceType: 'professional_knowledge',
      scope: 'Professional Methodology Reference',
      verificationStatus: 'methodology_reference',
      relevantContent: ph.relevantContent.slice(0, 900),
      sourceReference: `Professional KB: ${ph.title}`,
    });
  }

  const conflicts = detectSourceManifestConflicts(manifest);
  const promptSections: string[] = [];
  if (conflicts.length > 0) {
    promptSections.push(`SOURCE CONFLICTS DETECTED (DO NOT ARBITRARILY PICK ONE VALUE):\n${conflicts.map((c) => `- ${c}`).join('\n')}`);
  }
  if (companyBlock) promptSections.push(companyBlock);
  for (const item of manifest) {
    if (item.sourceType === 'company_knowledge' && item.sourceId.startsWith('portfolio-')) continue; // already in companyBlock
    promptSections.push(
      `[SOURCE: ${item.sourceName} | Type: ${item.sourceType} | Scope: ${item.scope} | Status: ${item.verificationStatus}]\n${item.relevantContent}`,
    );
  }

  return {
    manifest,
    promptContextBlock: promptSections.join('\n\n'),
    missingInformation,
    conflicts,
  };
}
