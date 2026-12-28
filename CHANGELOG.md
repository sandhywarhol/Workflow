# Changelog

All notable changes to **Creative Workflow by Gressandhy** are documented in this file.

## [1.0.0-rc1] — 2026-12-28

### Added
- **Phase F1 — Adaptive Workflow Foundation:** Project-level `workflowConfig` separating Requirement (`required` / `optional` / `not_applicable`), Information Status (`empty` / `pending` / `completed`), and `Agent Proposed` lifecycle. New projects default to the `flexible` profile (only Project Name required); legacy projects without `workflowConfig` resolve virtually to `standard_full` without automatic IndexedDB writes.
- **Phase F2 — Adaptive Workflow Integration:** Unified adaptive readiness, Assessment/Proposal step validation, Preflight, phase access (`canAccessProjectPhase`), health, and closure logic respecting `required`, `optional`, `not_applicable`, and `pending` states.
- **Phase F3A — Project Workflow Settings UI:** Dedicated `ProjectWorkflowSettingsModal` supporting all 5 workflow profiles (`flexible`, `standard_full`, `lightweight_execution`, `strategy_only`, `custom`), per-component requirement toggles, Pending reason tracking, reversible profile switching, and diff-based audit logging.
- **Phase F3B — Agent Proposed Engine:** Non-authoritative `Agent Proposed` system (`agentProposalEngine.ts`, `agentProposalGenerator.ts`, `AgentProposalPanel.tsx`) with strict 23-key allowlist, protected-field blocklist, Gemini 2.5 Flash primary + deterministic grounded fallback, and inline actions (**Use**, **Edit & Apply**, **Keep as Draft**, **Regenerate**, **Delete**).
- **Phase F4 — Organizational Governance & Approval Authorization:** Deterministic `evaluateApprovalGovernance()` engine enforcing verified primary-company policies, active financial authority thresholds (authoritative budget only), explicit assigner mandates (`assignerRequiresApproval`), authorized manual management locks, strict MAL/GTB company-boundary isolation, and `Start Execution Without Formal Approval` with mandatory `Need Confirmation` and immutable audit logging.
- **Phase F5 — Adaptive PDF & Document Export:** Pure Workflow Core `resolveDocumentExportPlan()` integrated into `Docs.tsx` (`DocView`, `proposalDoc`, `progressDoc`, `finalDoc`) with restrained `Draft — Pending items noted` banner, compact Pending Information Disclosure table, clean omission of `Not Applicable` sections, exclusion of unaccepted `Agent Proposed` drafts, and accurate self-authorization disclosures.
- **Phase F6 & G — Release Candidate Hardening & Packaging:** Deterministic `1.0.0` version alignment across `package.json`, `package-lock.json`, macOS `Info.plist`, and `release-metadata.json` (kept separate from Electron runtime `41.7.1`), isolated macOS arm64 RC packaging (`Creative-Workflow-1.0.0-rc1-arm64.app`), real Electron `printToPDF` visual verification, and isolated backup/recovery verification.

### Fixed
- **Pending Budget Executive Summary (`src/Docs.tsx`):** Prevented `proposalDoc` from displaying `"Rp 0"` when `budget` is marked `Pending` with no budget items; now renders `"budget pending (unavailable)"`.
- **Self-Authorized / N/A Budget Summary Tiles (`src/Docs.tsx`):** Omitted `Approved Budget` and `Actual Expenditure` tiles in `finalDoc` when `budget` is `Not Applicable`, and displayed `"Not Formally Approved"` instead of `"Rp 0"` when budget is applicable but not formally approved.

### Known Limitations
- See [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) for current single-user local identity, ad-hoc macOS code signing, live Gemini API environment dependency, and lexical policy scope matching boundaries.
