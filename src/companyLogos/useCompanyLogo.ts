/**
 * Reactive Company Logo Hook & Race-Safe Object URL Controller
 *
 * Guarantees:
 * - Ephemeral `blob:` object URLs only (never persisted).
 * - Immediately clears previous company's logo when `companyId` changes.
 * - Strict sequence + companyId guard prevents stale async reads from leaking across companies.
 * - Revokes every created object URL on switch, unmount, or stale completion.
 */
import { useEffect, useRef, useState } from 'react';
import { loadCompanyLogoRecord, subscribeCompanyLogoChanges, type CompanyLogoBlobRecord } from './logoStorage';

export interface CompanyLogoUrlOps {
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}

const defaultUrlOps: CompanyLogoUrlOps = {
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
};

export interface CompanyLogoViewState {
  companyId: string;
  objectUrl: string | null;
  loading: boolean;
  error: boolean;
  record: CompanyLogoBlobRecord | null;
}

/**
 * Pure, testable controller that encapsulates async race protection and object URL lifecycle.
 * Used both by `useCompanyLogo()` and deterministic race/cleanup tests.
 */
export function createCompanyLogoController(options?: {
  loader?: (companyId: string) => Promise<CompanyLogoBlobRecord | null>;
  urlOps?: CompanyLogoUrlOps;
  onStateChange?: (state: CompanyLogoViewState) => void;
}) {
  const loader = options?.loader || loadCompanyLogoRecord;
  const urlOps = options?.urlOps || defaultUrlOps;
  const onStateChange = options?.onStateChange;

  let seq = 0;
  let disposed = false;
  let currentCompanyId = '';
  let activeObjectUrl: string | null = null;
  let state: CompanyLogoViewState = {
    companyId: '',
    objectUrl: null,
    loading: false,
    error: false,
    record: null,
  };

  const emit = (next: CompanyLogoViewState) => {
    state = next;
    onStateChange?.(next);
  };

  const revokeActive = () => {
    if (activeObjectUrl) {
      urlOps.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = null;
    }
  };

  const load = async (companyId?: string, _updatedAt?: string): Promise<CompanyLogoViewState> => {
    const cid = (companyId || '').trim();
    const mySeq = ++seq;
    currentCompanyId = cid;

    // Immediately clear previous company logo and revoke its object URL
    revokeActive();

    if (!cid || disposed) {
      emit({ companyId: cid, objectUrl: null, loading: false, error: false, record: null });
      return state;
    }

    emit({ companyId: cid, objectUrl: null, loading: true, error: false, record: null });

    try {
      const rec = await loader(cid);
      // Race guard: discard if disposed, superseded, or active company changed
      if (disposed || mySeq !== seq || currentCompanyId !== cid) {
        return state;
      }
      if (!rec || rec.companyId !== cid || !(rec.blob instanceof Blob)) {
        emit({ companyId: cid, objectUrl: null, loading: false, error: false, record: null });
        return state;
      }

      const nextUrl = urlOps.createObjectURL(rec.blob);
      // Double-check after createObjectURL in case disposed synchronously
      if (disposed || mySeq !== seq || currentCompanyId !== cid) {
        urlOps.revokeObjectURL(nextUrl);
        return state;
      }

      activeObjectUrl = nextUrl;
      emit({ companyId: cid, objectUrl: nextUrl, loading: false, error: false, record: rec });
      return state;
    } catch {
      if (disposed || mySeq !== seq || currentCompanyId !== cid) {
        return state;
      }
      emit({ companyId: cid, objectUrl: null, loading: false, error: true, record: null });
      return state;
    }
  };

  const dispose = () => {
    disposed = true;
    seq++;
    revokeActive();
  };

  return {
    load,
    dispose,
    getState: () => state,
  };
}

export function useCompanyLogo(companyId?: string, updatedAt?: string): CompanyLogoViewState {
  const cid = (companyId || '').trim();
  const [view, setView] = useState<CompanyLogoViewState>({
    companyId: cid,
    objectUrl: null,
    loading: Boolean(cid),
    error: false,
    record: null,
  });

  const controllerRef = useRef<ReturnType<typeof createCompanyLogoController> | null>(null);

  const [storeTick, setStoreTick] = useState(0);

  useEffect(() => {
    const ctrl = createCompanyLogoController({
      onStateChange: (next) => setView(next),
    });
    controllerRef.current = ctrl;
    const unsub = subscribeCompanyLogoChanges((changedCid) => {
      if (changedCid === '*' || changedCid === cid) {
        setStoreTick((n) => n + 1);
      }
    });
    return () => {
      unsub();
      ctrl.dispose();
      controllerRef.current = null;
    };
  }, [cid]);

  useEffect(() => {
    // Synchronously ensure we never show a prior company's URL even for a single frame
    setView((prev) =>
      prev.companyId !== cid
        ? { companyId: cid, objectUrl: null, loading: Boolean(cid), error: false, record: null }
        : prev,
    );
    void controllerRef.current?.load(cid, updatedAt);
  }, [cid, updatedAt, storeTick]);

  // Extra safety: never return an objectUrl if view.companyId mismatches requested cid
  if (view.companyId !== cid) {
    return { companyId: cid, objectUrl: null, loading: Boolean(cid), error: false, record: null };
  }
  return view;
}
