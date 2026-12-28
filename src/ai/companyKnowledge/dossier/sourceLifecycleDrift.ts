/**
 * Phase D3.3a — Read-Only Source Lifecycle Drift Detector
 *
 * Detects all 6 lifecycle drift event types against a prior dossier version without mutating
 * the historical snapshot or triggering automatic regeneration:
 * 1. `source_document_deleted`
 * 2. `source_document_unavailable`
 * 3. `record_superseded`
 * 4. `evidence_removed`
 * 5. `evidence_changed` (via authoritative SHA-256 content hash — detects edits even if `updatedAt` is unchanged!)
 * 6. `conflict_introduced_or_resolved`
 */
import type { CompanyDocument, CompanyKnowledgeState } from '../types';
import { buildCompanyDossierFactPacks, type BuildFactPackOptions } from './canonicalFactPack';
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import type {
  DeterministicCompanyDossierDraft,
  DossierSectionKey,
  SourceLifecycleDriftEvent,
  SourceLifecycleDriftReport,
} from './types';

/**
 * Compares a prior `dossierVersion` snapshot against current `CompanyKnowledgeState`.
 * Strictly read-only: preserves historical citations & snapshots untouched.
 */
export async function detectSourceLifecycleDrift(
  state: CompanyKnowledgeState,
  dossierVersion: DeterministicCompanyDossierDraft,
  opts: BuildFactPackOptions = {},
): Promise<SourceLifecycleDriftReport> {
  const companyId = dossierVersion.companyId;
  const currentPack = await buildCompanyDossierFactPacks(state, companyId, {
    ...opts,
    primaryCompanyName: opts.primaryCompanyName || dossierVersion.primaryCompanyName,
  });

  const events: SourceLifecycleDriftEvent[] = [];

  // Index documents currently in state for this company
  const docById = new Map<string, CompanyDocument>();
  for (const d of state.documents || []) {
    if (d.companyId === companyId) docById.set(d.id, d);
  }

  // Index current records by recordId across all 13 sections
  const currentRecordById = new Map<string, { sectionKey: DossierSectionKey; contentHash: string; status: string; supersededById?: string }>();
  for (const secKey of DOSSIER_SECTION_ORDER) {
    for (const r of currentPack.sections[secKey].records) {
      currentRecordById.set(r.recordId, {
        sectionKey: secKey,
        contentHash: r.contentHash,
        status: r.verificationStatus,
        supersededById: r.revision.supersededById,
      });
    }
  }

  // Build lookup of which claims & sections reference each documentId and recordId in the prior dossier
  const docToRefs = new Map<string, { sections: Set<DossierSectionKey>; claims: Set<string> }>();
  const recToRefs = new Map<string, { sections: Set<DossierSectionKey>; claims: Set<string> }>();

  for (const secKey of DOSSIER_SECTION_ORDER) {
    const sec = dossierVersion.sections[secKey];
    if (!sec) continue;
    for (const claim of sec.claims) {
      for (const cit of claim.citations) {
        if (cit.recordId) {
          if (!recToRefs.has(cit.recordId)) recToRefs.set(cit.recordId, { sections: new Set(), claims: new Set() });
          recToRefs.get(cit.recordId)!.sections.add(secKey);
          recToRefs.get(cit.recordId)!.claims.add(claim.claimId);
        }
        if (cit.documentId) {
          if (!docToRefs.has(cit.documentId)) docToRefs.set(cit.documentId, { sections: new Set(), claims: new Set() });
          docToRefs.get(cit.documentId)!.sections.add(secKey);
          docToRefs.get(cit.documentId)!.claims.add(claim.claimId);
        }
      }
    }
  }

  // 1 & 2. Check source documents (deleted vs unavailable/archived)
  for (const docId of dossierVersion.reproducibility.sourceDocumentIds) {
    const doc = docById.get(docId);
    const refs = docToRefs.get(docId);
    const sectionKeys = refs ? Array.from(refs.sections) : [];
    const affectedClaimIds = refs ? Array.from(refs.claims) : [];

    if (!doc) {
      events.push({
        type: 'source_document_deleted',
        sectionKeys,
        affectedClaimIds,
        documentId: docId,
        detail: `Source document "${docId}" referenced by dossier v${dossierVersion.version} no longer exists in Company Knowledge.`,
      });
    } else if (doc.status === 'archived' || doc.lifecycleStatus === 'archived' || !doc.rawText?.trim()) {
      events.push({
        type: 'source_document_unavailable',
        sectionKeys,
        affectedClaimIds,
        documentId: docId,
        detail: `Source document "${doc.fileName}" is archived or has no readable text.`,
      });
    }
  }

  // 3, 4 & 5. Check source records (removed, superseded, content-changed via SHA-256)
  for (const recordId of dossierVersion.reproducibility.sourceRecordIds) {
    const cur = currentRecordById.get(recordId);
    const prevHash = dossierVersion.reproducibility.sourceRecordContentHashes[recordId];
    const refs = recToRefs.get(recordId);
    const sectionKeys = refs ? Array.from(refs.sections) : [];
    const affectedClaimIds = refs ? Array.from(refs.claims) : [];

    if (!cur) {
      events.push({
        type: 'evidence_removed',
        sectionKeys,
        affectedClaimIds,
        recordId,
        detail: `Authoritative record "${recordId}" referenced by dossier v${dossierVersion.version} was removed.`,
      });
      continue;
    }

    if (cur.status === 'superseded' || Boolean(cur.supersededById)) {
      events.push({
        type: 'record_superseded',
        sectionKeys: Array.from(new Set([...sectionKeys, cur.sectionKey])),
        affectedClaimIds,
        recordId,
        detail: `Authoritative record "${recordId}" has been superseded${cur.supersededById ? ` by "${cur.supersededById}"` : ''}.`,
      });
    }

    if (prevHash && cur.contentHash !== prevHash) {
      events.push({
        type: 'evidence_changed',
        sectionKeys: Array.from(new Set([...sectionKeys, cur.sectionKey])),
        affectedClaimIds,
        recordId,
        detail: `Canonical SHA-256 content hash changed for record "${recordId}" (content or provenance modified).`,
      });
    }
  }

  // 6. Check B5 conflicts introduced or resolved per section
  for (const secKey of DOSSIER_SECTION_ORDER) {
    const prevIds = new Set(dossierVersion.reproducibility.sectionConflictIds[secKey] || []);
    const curIds = new Set(currentPack.sections[secKey].activeConflicts.map((c) => c.conflictId));

    for (const cid of curIds) {
      if (!prevIds.has(cid)) {
        events.push({
          type: 'conflict_introduced_or_resolved',
          sectionKeys: [secKey],
          affectedClaimIds: [],
          conflictId: cid,
          detail: `New active conflict "${cid}" introduced in section "${secKey}".`,
        });
      }
    }
    for (const cid of prevIds) {
      if (!curIds.has(cid)) {
        events.push({
          type: 'conflict_introduced_or_resolved',
          sectionKeys: [secKey],
          affectedClaimIds: [],
          conflictId: cid,
          detail: `Previously active conflict "${cid}" resolved or removed in section "${secKey}".`,
        });
      }
    }
  }

  const affectedSections = Array.from(new Set(events.flatMap((e) => e.sectionKeys)));
  const affectedClaimIds = Array.from(new Set(events.flatMap((e) => e.affectedClaimIds)));

  return {
    companyId,
    dossierVersion: dossierVersion.version,
    hasDrift: events.length > 0,
    affectedSections,
    affectedClaimIds,
    events,
  };
}
