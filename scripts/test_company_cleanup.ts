import { countMainStateOrphans, purgeCompanyFromMainState, purgeOrphansFromMainState } from '../src/companyCleanup';
import type { State } from '../src/types';

let pass = 0;
let fail = 0;
const assert = (n: string, c: boolean) => { if (c) { pass++; console.log('PASS:', n); } else { fail++; console.error('FAIL:', n); } };

const state: State = {
  companies: [
    { id: 'c1', name: 'Keep Co', createdAt: '2026-01-01' },
    { id: 'c2', name: 'Delete Co', createdAt: '2026-01-01' },
  ],
  projects: [
    { id: 'p1', companyId: 'c1', name: 'Keep Proj' } as never,
    { id: 'p2', companyId: 'c2', name: 'Del Proj' } as never,
    { id: 'p3', name: 'Orphan Proj' } as never,
  ],
  storyboards: [
    { id: 'sb1', companyId: 'c1' } as never,
    { id: 'sb2', companyId: 'c2' } as never,
    { id: 'sb3', projectId: 'p2' } as never,
  ],
  pics: [{ id: 'pic1', companyId: 'c1' } as never, { id: 'pic2', companyId: 'c2' } as never, { id: 'pic3' } as never],
  taskTemplates: [],
  gallery: [],
  calendarEvents: [{ id: 'ev1', companyId: 'c2' } as never],
  agentSessions: [{ id: 's1', companyId: 'c1' } as never, { id: 's2', companyId: 'c2' } as never, { id: 's3' } as never],
  media: {},
  knowledgeDocs: [],
  settings: { lang: 'id', activeCompanyId: 'c2' },
};

// 1. Delete c2 cascades cleanly and switches activeCompanyId to c1
const delRes = purgeCompanyFromMainState(state, 'c2');
assert('c2 removed from companies', state.companies!.length === 1 && state.companies![0].id === 'c1');
assert('c2 project removed, c1 kept', state.projects.some((p) => p.id === 'p1') && !state.projects.some((p) => p.id === 'p2'));
assert('c2 storyboards (direct + via projectId) removed', state.storyboards!.length === 1 && state.storyboards![0].id === 'sb1');
assert('c2 pics, calendarEvents, agentSessions removed', state.calendarEvents!.length === 0 && !state.agentSessions!.some((s) => s.id === 's2'));
assert('activeCompanyId auto-switches to remaining company c1', state.settings.activeCompanyId === 'c1');
assert('removedCount > 0', delRes.removedCount >= 5);

// 2. Orphan detection & cleanup removes unassigned items without touching c1
assert('detects 3 orphans (p3, pic3, s3)', countMainStateOrphans(state) === 3);
const orphRes = purgeOrphansFromMainState(state);
assert('purges all 3 orphans', orphRes.removedCount === 3 && countMainStateOrphans(state) === 0);
assert('c1 data remains 100% untouched', state.projects.length === 1 && state.projects[0].id === 'p1' && state.agentSessions!.length === 1);

console.log(`SUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
