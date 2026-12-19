/**
 * Presentation Generator Phase D — Visual Assets & Authenticity Guardrails
 *
 * Manages per-workspace visual assets (real photography, product photos, brand logos, diagrams)
 * with strict authenticity rules:
 * 1. Real brand logos & product photos MUST come from `user_uploaded` or `source_embedded`.
 *    Conceptual/AI-generated graphics are strictly blocked from masquerading as logos or product photos.
 * 2. Every visual asset is strictly isolated to ONE `presentationId` workspace.
 * 3. Assets are attached as independent editable PowerPoint image elements (`ppt/media/*`) —
 *    NEVER rasterizing whole slides into flat images.
 */
import { getPresentationWorkspace, upsertPresentationWorkspace } from './workspaceService';
import type {
  PresentationPlan,
  PresentationStoreState,
  PresentationVisualAsset,
  VisualAssetCategory,
  VisualAssetSourceKind,
} from './types';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

function makeAssetId(): string {
  return `vasset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function validateVisualAssetAuthenticity(asset: {
  sourceKind: VisualAssetSourceKind;
  category: VisualAssetCategory;
  dataUrl: string;
}): { allowed: boolean; reason?: string } {
  if (!asset.dataUrl || !asset.dataUrl.startsWith('data:image/')) {
    return { allowed: false, reason: 'Visual asset must be a valid image data URL.' };
  }
  if (
    (asset.category === 'brand_logo' || asset.category === 'product_photo') &&
    asset.sourceKind === 'conceptual_svg'
  ) {
    return {
      allowed: false,
      reason: `Authenticity guardrail blocked conceptual/AI substitution for "${asset.category}". Upload a verified real asset instead.`,
    };
  }
  return { allowed: true };
}

export function addVisualAssetToWorkspace(
  state: PresentationStoreState,
  presentationId: string,
  input: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
    sourceKind?: VisualAssetSourceKind;
    category?: VisualAssetCategory;
    caption?: string;
    assignedSlideNumber?: number;
  },
): { state: PresentationStoreState; asset?: PresentationVisualAsset; ok: boolean; error?: string } {
  const ws = getPresentationWorkspace(state, presentationId);
  if (!ws) {
    return { state, ok: false, error: `Presentation Workspace "${presentationId}" not found.` };
  }
  const mime = (input.mimeType || '').toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    return { state, ok: false, error: `Unsupported image type "${mime}". Use PNG, JPG, WEBP, or GIF.` };
  }

  const sourceKind: VisualAssetSourceKind = input.sourceKind || 'user_uploaded';
  const category: VisualAssetCategory = input.category || 'photography';
  const check = validateVisualAssetAuthenticity({ sourceKind, category, dataUrl: input.dataUrl });
  if (!check.allowed) {
    return { state, ok: false, error: check.reason };
  }

  const asset: PresentationVisualAsset = {
    id: makeAssetId(),
    presentationId,
    fileName: input.fileName,
    mimeType: mime,
    dataUrl: input.dataUrl,
    sourceKind,
    category,
    caption: input.caption?.trim() || undefined,
    assignedSlideNumber: input.assignedSlideNumber,
    uploadedAt: new Date().toISOString(),
    authenticityVerified: sourceKind === 'user_uploaded' || sourceKind === 'source_embedded',
  };

  const nextState = upsertPresentationWorkspace(state, {
    ...ws,
    visualAssets: [...(ws.visualAssets || []), asset],
  });
  return { state: nextState, asset, ok: true };
}

export function removeVisualAssetFromWorkspace(
  state: PresentationStoreState,
  presentationId: string,
  assetId: string,
): PresentationStoreState {
  const ws = getPresentationWorkspace(state, presentationId);
  if (!ws) return state;
  return upsertPresentationWorkspace(state, {
    ...ws,
    visualAssets: (ws.visualAssets || []).filter((a) => a.id !== assetId),
  });
}

/**
 * Deterministically attaches verified workspace visual assets onto matching slides
 * while enforcing strict workspace ownership and authenticity guardrails.
 */
export function attachWorkspaceVisualAssetsToPlan(
  plan: PresentationPlan,
  visualAssets: PresentationVisualAsset[] | undefined,
  expectedPresentationId?: string,
): { plan: PresentationPlan; attachedCount: number; warnings: string[] } {
  if (!visualAssets || visualAssets.length === 0) {
    return { plan, attachedCount: 0, warnings: [] };
  }
  const warnings: string[] = [];
  const validAssets = visualAssets.filter((a) => {
    if (expectedPresentationId && a.presentationId !== expectedPresentationId) {
      warnings.push(`Skipped visual asset "${a.fileName}" belonging to another workspace.`);
      return false;
    }
    const check = validateVisualAssetAuthenticity(a);
    if (!check.allowed) {
      warnings.push(check.reason || `Blocked visual asset "${a.fileName}".`);
      return false;
    }
    return true;
  });

  if (validAssets.length === 0) {
    return { plan, attachedCount: 0, warnings };
  }

  const usedIds = new Set<string>();
  let attachedCount = 0;

  const nextSlides = plan.slides.map((s) => {
    if (s.visualAssetDataUrl) return s;

    // 1. Explicit slide assignment takes priority
    const explicit = validAssets.find(
      (a) => !usedIds.has(a.id) && a.assignedSlideNumber === s.slideNumber,
    );
    if (explicit) {
      usedIds.add(explicit.id);
      attachedCount++;
      return {
        ...s,
        visualAssetDataUrl: explicit.dataUrl,
        visualAssetCaption: explicit.caption || explicit.fileName,
      };
    }

    // 2. Cover photography asset for photography_dominant cover
    if (s.slideNumber === 1 && plan.coverArchetype === 'photography_dominant') {
      const coverAsset = validAssets.find(
        (a) => !usedIds.has(a.id) && (a.category === 'photography' || a.category === 'product_photo'),
      );
      if (coverAsset) {
        usedIds.add(coverAsset.id);
        attachedCount++;
        return {
          ...s,
          visualAssetDataUrl: coverAsset.dataUrl,
          visualAssetCaption: coverAsset.caption || coverAsset.fileName,
        };
      }
    }

    // 3. Split visual slide receives next available verified asset
    if (s.layout === 'split_visual') {
      const nextAsset = validAssets.find((a) => !usedIds.has(a.id));
      if (nextAsset) {
        usedIds.add(nextAsset.id);
        attachedCount++;
        return {
          ...s,
          visualAssetDataUrl: nextAsset.dataUrl,
          visualAssetCaption: nextAsset.caption || nextAsset.fileName,
        };
      }
    }

    return s;
  });

  return {
    plan: { ...plan, slides: nextSlides },
    attachedCount,
    warnings,
  };
}
