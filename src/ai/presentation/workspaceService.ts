/**
 * Presentation Workspace & Document Isolation Service
 *
 * Guarantees strict per-presentation document isolation:
 * - Every uploaded document belongs to exactly ONE `presentationId`.
 * - Documents uploaded to a Presentation Workspace are NEVER added to Company Knowledge.
 * - Retrieval for Presentation A can NEVER access documents from Presentation B.
 * - Documents referenced by an existing presentation revision cannot be silently deleted
 *   (they are preserved as `archived` to maintain full provenance).
 */
import { extractDocumentContent } from '../companyKnowledge/fileExtractor';
import { extractPptxContent } from './pptxExtractor';
import type {
  PresentationRecord,
  PresentationSourceManifestItem,
  PresentationStoreState,
  PresentationWorkspace,
  PresentationWorkspaceDoc,
} from './types';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createPresentationWorkspace(input: {
  title?: string;
  objective?: string;
  audience?: string;
  instructions?: string;
  language?: 'id' | 'en';
  companyId?: string;
  sessionId?: string;
  includeCompanyKnowledge?: boolean;
  selectedCompanyId?: string;
  selectedCompanySourceIds?: string[];
  selectedProjectId?: string;
  includeProfessionalKnowledge?: boolean;
}): PresentationWorkspace {
  const now = new Date().toISOString();
  const ownerCompanyId = input.companyId ?? input.selectedCompanyId;
  return {
    presentationId: makeId('pres-ws'),
    companyId: ownerCompanyId,
    sessionId: input.sessionId,
    title: (input.title || '').trim(),
    objective: (input.objective || '').trim(),
    audience: (input.audience || '').trim(),
    instructions: (input.instructions || '').trim(),
    language: input.language === 'en' ? 'en' : 'id',
    documents: [],
    includeCompanyKnowledge: Boolean(input.includeCompanyKnowledge),
    selectedCompanyId: ownerCompanyId,
    selectedCompanySourceIds: input.selectedCompanySourceIds || [],
    selectedProjectId: input.selectedProjectId,
    includeProfessionalKnowledge: input.includeProfessionalKnowledge !== false,
    createdAt: now,
    updatedAt: now,
    latestRevision: 0,
  };
}

/**
 * Strictly scopes Presentation Workspaces to the active company so switching companies
 * never exposes or reopens another company's presentation workspace.
 */
export function filterWorkspacesByCompany(
  workspaces: readonly PresentationWorkspace[] | undefined,
  activeCompanyId?: string,
): PresentationWorkspace[] {
  const list = workspaces ? [...workspaces] : [];
  const cid = typeof activeCompanyId === 'string' ? activeCompanyId.trim() : '';
  if (!cid) return list;
  return list.filter((w) => {
    const owner = (w.companyId || w.selectedCompanyId || '').trim();
    return owner === cid;
  });
}

export function upsertPresentationWorkspace(
  state: PresentationStoreState,
  workspace: PresentationWorkspace,
): PresentationStoreState {
  const now = new Date().toISOString();
  const nextWs: PresentationWorkspace = { ...workspace, updatedAt: now };
  const list = state.workspaces || [];
  const exists = list.some((w) => w.presentationId === workspace.presentationId);
  return {
    ...state,
    updatedAt: now,
    workspaces: exists
      ? list.map((w) => (w.presentationId === workspace.presentationId ? nextWs : w))
      : [nextWs, ...list],
  };
}

export function getPresentationWorkspace(
  state: PresentationStoreState,
  presentationId: string,
): PresentationWorkspace | undefined {
  return (state.workspaces || []).find((w) => w.presentationId === presentationId);
}

/**
 * STRICT ISOLATION GATE:
 * Returns ONLY ready documents explicitly owned by `presentationId`.
 * Never returns documents from any other workspace or archived/errored docs.
 */
export function getIsolatedWorkspaceDocuments(
  workspace: PresentationWorkspace | undefined,
  expectedPresentationId: string,
): PresentationWorkspaceDoc[] {
  if (!workspace || workspace.presentationId !== expectedPresentationId) return [];
  return (workspace.documents || []).filter(
    (d) =>
      d.presentationId === expectedPresentationId &&
      d.status === 'ready' &&
      Boolean(d.extractedText.trim()),
  );
}

/**
 * Extracts and attaches a document strictly to ONE Presentation Workspace.
 * Reuses `extractDocumentContent` from the existing document pipeline.
 * NEVER touches `creative-workflow-company-knowledge-v1`.
 */
export async function addDocumentToWorkspace(
  state: PresentationStoreState,
  presentationId: string,
  fileInput: { fileName: string; sizeBytes?: number; arrayBuffer?: ArrayBuffer; textContent?: string },
): Promise<{ state: PresentationStoreState; doc: PresentationWorkspaceDoc; ok: boolean; error?: string }> {
  const ws = getPresentationWorkspace(state, presentationId);
  if (!ws) {
    throw new Error(`Presentation Workspace "${presentationId}" not found.`);
  }

  const now = new Date().toISOString();
  const docId = makeId('ws-doc');
  const ext = (fileInput.fileName.split('.').pop() || 'txt').toLowerCase();

  let doc: PresentationWorkspaceDoc;
  try {
    const bytes = fileInput.arrayBuffer
      ? new Uint8Array(fileInput.arrayBuffer)
      : new TextEncoder().encode(fileInput.textContent || '');
    const extracted =
      ext === 'pptx'
        ? await (async () => {
            const p = await extractPptxContent(bytes);
            return {
              ok: p.ok,
              format: 'pptx',
              rawText: p.rawText,
              sections: p.slides.map((s) => ({ heading: `Slide ${s.slideNumber}`, text: s.text })),
              warnings: p.warnings,
              error: p.error,
            };
          })()
        : await extractDocumentContent({
            fileName: fileInput.fileName,
            bytes,
          });
    if (!extracted.ok || !extracted.rawText.trim()) {
      doc = {
        id: docId,
        presentationId,
        fileName: fileInput.fileName,
        format: extracted.format || ext,
        sizeBytes: fileInput.sizeBytes ?? 0,
        uploadedAt: now,
        status: 'error',
        extractionError: extracted.error || 'No readable text could be extracted from this file.',
        extractedText: '',
        extractedCharCount: 0,
        warnings: extracted.warnings,
        sourceType: 'presentation_upload',
        verificationStatus: 'uploaded_source',
      };
      const nextState = upsertPresentationWorkspace(state, {
        ...ws,
        documents: [doc, ...ws.documents],
      });
      return { state: nextState, doc, ok: false, error: doc.extractionError };
    }

    doc = {
      id: docId,
      presentationId,
      fileName: fileInput.fileName,
      format: extracted.format || ext,
      sizeBytes: fileInput.sizeBytes ?? extracted.rawText.length,
      uploadedAt: now,
      status: 'ready',
      extractedText: extracted.rawText,
      extractedCharCount: extracted.rawText.length,
      sectionCount: extracted.sections?.length || 1,
      warnings: extracted.warnings,
      sourceType: 'presentation_upload',
      verificationStatus: 'uploaded_source',
    };
    const nextState = upsertPresentationWorkspace(state, {
      ...ws,
      documents: [doc, ...ws.documents],
    });
    return { state: nextState, doc, ok: true };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    doc = {
      id: docId,
      presentationId,
      fileName: fileInput.fileName,
      format: ext,
      sizeBytes: fileInput.sizeBytes ?? 0,
      uploadedAt: now,
      status: 'error',
      extractionError: errMsg,
      extractedText: '',
      extractedCharCount: 0,
      sourceType: 'presentation_upload',
      verificationStatus: 'uploaded_source',
    };
    const nextState = upsertPresentationWorkspace(state, {
      ...ws,
      documents: [doc, ...ws.documents],
    });
    return { state: nextState, doc, ok: false, error: errMsg };
  }
}

/**
 * Checks whether a workspace document is referenced by any generated presentation revision.
 */
export function isWorkspaceDocumentReferenced(
  state: PresentationStoreState,
  presentationId: string,
  docId: string,
  fileName: string,
): boolean {
  const ws = getPresentationWorkspace(state, presentationId);
  const linkedRecords: PresentationRecord[] = state.presentations.filter(
    (p) => p.id === ws?.latestPresentationId || p.id === presentationId,
  );
  for (const rec of linkedRecords) {
    if (
      (rec.sourcesUsed || []).some(
        (s) => s.sourceId === docId || s.sourceName.toLowerCase() === fileName.toLowerCase(),
      )
    ) {
      return true;
    }
    for (const prev of rec.previousVersions || []) {
      if (
        (prev.plan?.sourceReferences || []).some((ref) =>
          ref.toLowerCase().includes(fileName.toLowerCase()),
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Removes or archives a workspace document with strict provenance protection:
 * - Never silently deletes a document referenced by an existing presentation revision.
 * - If referenced and `action === 'remove'`, blocks deletion and archives instead (or returns `archivedInstead: true`).
 */
export function removeOrArchiveWorkspaceDocument(
  state: PresentationStoreState,
  presentationId: string,
  docId: string,
  action: 'remove' | 'archive',
): {
  state: PresentationStoreState;
  removed: boolean;
  archivedInstead: boolean;
  reason?: string;
} {
  const ws = getPresentationWorkspace(state, presentationId);
  if (!ws) return { state, removed: false, archivedInstead: false, reason: 'Workspace not found.' };
  const target = ws.documents.find((d) => d.id === docId && d.presentationId === presentationId);
  if (!target) return { state, removed: false, archivedInstead: false, reason: 'Document not found in workspace.' };

  const referenced = isWorkspaceDocumentReferenced(state, presentationId, docId, target.fileName);
  if (action === 'archive' || referenced) {
    const nextWs: PresentationWorkspace = {
      ...ws,
      documents: ws.documents.map((d) =>
        d.id === docId ? { ...d, status: 'archived' as const } : d,
      ),
    };
    return {
      state: upsertPresentationWorkspace(state, nextWs),
      removed: false,
      archivedInstead: action === 'remove' && referenced,
      reason:
        action === 'remove' && referenced
          ? `Document "${target.fileName}" is referenced by an existing presentation revision and was archived instead of deleted to preserve provenance.`
          : undefined,
    };
  }

  const nextWs: PresentationWorkspace = {
    ...ws,
    documents: ws.documents.filter((d) => d.id !== docId),
  };
  return {
    state: upsertPresentationWorkspace(state, nextWs),
    removed: true,
    archivedInstead: false,
  };
}

/**
 * Surfaces potential numeric/metric conflicts across distinct sources in the manifest
 * so Gemini explicitly notes conflicts instead of arbitrarily choosing a value.
 */
export function detectSourceManifestConflicts(manifest: PresentationSourceManifestItem[]): string[] {
  const conflicts: string[] = [];
  if (manifest.length < 2) return conflicts;

  const extractLabeledValues = (text: string): Map<string, Set<string>> => {
    const map = new Map<string, Set<string>>();
    const re = /\b(revenue|omzet|pendapatan|budget|anggaran|profit|laba|target|sales)\s*[:=-]?\s*(rp\.?\s*[\d.,]+(?:\s*(?:juta|jt|miliar|m|k))?|\d+(?:[.,]\d+)?%)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const k = m[1].toLowerCase();
      const v = m[2].replace(/\s+/g, ' ').trim();
      if (!map.has(k)) map.set(k, new Set());
      map.get(k)!.add(v);
    }
    return map;
  };

  const byMetric = new Map<string, Array<{ source: string; value: string }>>();
  for (const item of manifest) {
    const vals = extractLabeledValues(item.relevantContent);
    for (const [metric, set] of vals.entries()) {
      for (const v of set) {
        if (!byMetric.has(metric)) byMetric.set(metric, []);
        byMetric.get(metric)!.push({ source: item.sourceName, value: v });
      }
    }
  }

  for (const [metric, entries] of byMetric.entries()) {
    const uniqueVals = new Set(entries.map((e) => e.value.toLowerCase()));
    const uniqueSources = new Set(entries.map((e) => e.source));
    if (uniqueVals.size > 1 && uniqueSources.size > 1) {
      const summary = entries
        .slice(0, 4)
        .map((e) => `${e.source}: ${e.value}`)
        .join(' vs ');
      conflicts.push(`Potential source conflict on "${metric}" (${summary}) — surface both sources and do not arbitrarily choose one value.`);
    }
  }
  return conflicts;
}
