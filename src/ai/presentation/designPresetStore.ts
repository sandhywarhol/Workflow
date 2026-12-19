/**
 * Presentation Generator Phase B — Independent Custom Design Preset Library
 *
 * Persisted in its own dedicated IndexedDB key (`creative-workflow-design-presets-v1`),
 * completely separate from:
 * - Company Knowledge (`creative-workflow-company-knowledge-v1`)
 * - Professional Knowledge Library
 * - Presentation Workspaces (`creative-workflow-presentations-v1`)
 *
 * Supports full preset lifecycle: Save, Rename, Edit, Duplicate, Apply, Archive, Delete.
 */
import { get, set } from 'idb-keyval';
import type { CustomDesignPresetStoreState, DesignPresetSpec } from './types';

export const DESIGN_PRESETS_STORAGE_KEY = 'creative-workflow-design-presets-v1';

export function createEmptyDesignPresetStore(): CustomDesignPresetStoreState {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    presets: [],
  };
}

export async function loadDesignPresetStore(): Promise<CustomDesignPresetStoreState> {
  try {
    const raw = await get<CustomDesignPresetStoreState>(DESIGN_PRESETS_STORAGE_KEY);
    if (raw && raw.schemaVersion === 1 && Array.isArray(raw.presets)) {
      return raw;
    }
  } catch {
    // Non-browser / Node test fallback
  }
  return createEmptyDesignPresetStore();
}

export async function saveDesignPresetStore(state: CustomDesignPresetStoreState): Promise<void> {
  const next: CustomDesignPresetStoreState = {
    ...state,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
  };
  await set(DESIGN_PRESETS_STORAGE_KEY, next);
}

function makePresetId(): string {
  return `cpreset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createCustomDesignPreset(
  state: CustomDesignPresetStoreState,
  presetInput: Omit<DesignPresetSpec, 'id' | 'isBuiltIn' | 'createdAt' | 'updatedAt'> & { id?: string },
): { state: CustomDesignPresetStoreState; preset: DesignPresetSpec } {
  const now = new Date().toISOString();
  const preset: DesignPresetSpec = {
    ...presetInput,
    id: presetInput.id || makePresetId(),
    isBuiltIn: false,
    category: 'custom',
    createdAt: now,
    updatedAt: now,
    archived: false,
  };
  return {
    preset,
    state: {
      ...state,
      updatedAt: now,
      presets: [preset, ...state.presets],
    },
  };
}

export function renameCustomDesignPreset(
  state: CustomDesignPresetStoreState,
  presetId: string,
  newName: string,
): CustomDesignPresetStoreState {
  const trimmed = newName.trim();
  if (!trimmed) return state;
  const now = new Date().toISOString();
  return {
    ...state,
    updatedAt: now,
    presets: state.presets.map((p) => (p.id === presetId ? { ...p, name: trimmed, updatedAt: now } : p)),
  };
}

export function updateCustomDesignPreset(
  state: CustomDesignPresetStoreState,
  presetId: string,
  patch: Partial<Pick<DesignPresetSpec, 'name' | 'description' | 'palette' | 'typography' | 'spacing' | 'defaultCoverArchetype' | 'designFreedom' | 'notes'>>,
): CustomDesignPresetStoreState {
  const now = new Date().toISOString();
  return {
    ...state,
    updatedAt: now,
    presets: state.presets.map((p) => (p.id === presetId ? { ...p, ...patch, isBuiltIn: false, updatedAt: now } : p)),
  };
}

export function duplicateCustomDesignPreset(
  state: CustomDesignPresetStoreState,
  presetId: string,
): { state: CustomDesignPresetStoreState; duplicate?: DesignPresetSpec } {
  const src = state.presets.find((p) => p.id === presetId);
  if (!src) return { state };
  const now = new Date().toISOString();
  const duplicate: DesignPresetSpec = {
    ...src,
    id: makePresetId(),
    name: `${src.name} (Copy)`,
    isBuiltIn: false,
    archived: false,
    palette: { ...src.palette, chartColors: [...src.palette.chartColors] },
    typography: { ...src.typography },
    spacing: { ...src.spacing },
    createdAt: now,
    updatedAt: now,
  };
  return {
    duplicate,
    state: {
      ...state,
      updatedAt: now,
      presets: [duplicate, ...state.presets],
    },
  };
}

export function archiveCustomDesignPreset(
  state: CustomDesignPresetStoreState,
  presetId: string,
  archived = true,
): CustomDesignPresetStoreState {
  const now = new Date().toISOString();
  return {
    ...state,
    updatedAt: now,
    presets: state.presets.map((p) => (p.id === presetId ? { ...p, archived, updatedAt: now } : p)),
  };
}

export function deleteCustomDesignPreset(
  state: CustomDesignPresetStoreState,
  presetId: string,
): CustomDesignPresetStoreState {
  const now = new Date().toISOString();
  return {
    ...state,
    updatedAt: now,
    presets: state.presets.filter((p) => p.id !== presetId),
  };
}
