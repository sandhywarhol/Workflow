# Known Limitations — Creative Workflow 1.0.0-rc1

This document explicitly records architectural and operational limitations verified during Phases F1–G.

## 1. Single-User Local Identity & No Centralized RBAC
- Creative Workflow is a local-first single-user desktop application without a centralized authentication server or multi-user session store.
- Workflow Core enforces `GovernanceActorContext` role checks (`owner`, `manager`, `assigner`, `member`, `viewer`) at the domain boundary, but UI callers currently derive actor names from local workspace fields (`project.owner`, `project.assignedBy`).
- These actor labels are **not** cryptographically authenticated principals and should not be treated as enterprise multi-user RBAC security boundaries.

## 2. macOS Code Signing & Notarization
- The `1.0.0-rc1` artifact (`Creative-Workflow-1.0.0-rc1-arm64.app`) is **ad-hoc signed** (`Signature=adhoc`, `TeamIdentifier=not set`) and **not notarized** with an Apple Developer ID.
- Suitable for **internal Release Candidate testing only**; not ready for external public distribution without Developer ID signing, notarization, and DMG packaging.

## 3. Gemini API Dependency & Offline Fallback
- Gemini 2.5 Flash is the primary reasoning engine for structured `Agent Proposed` generation and Company Knowledge extraction, requiring a valid API key and network connectivity.
- When offline or unconfigured, `generateAgentProposalWithGeminiOrFallback()` falls back to a deterministic grounded builder (`modelProvenance.provider = 'deterministic_fallback'`).
- During Phase F6/G2 automated validation, live Gemini API execution was marked **`BLOCKED`** because no isolated staging `GEMINI_API_KEY` was available in the test environment.

## 4. Lexical Policy Scope Matching
- `evaluateApprovalGovernance()` matches Company Knowledge policy scope against project `department`, `name`, `description`, and universal company-wide scope keywords deterministically without fuzzy AI expansion.
- Abbreviated or non-overlapping custom department names (e.g., `"QA Lab"` vs `"R&D Quality Assurance"`) will not auto-match unless aligned with the documented policy scope or marked with a universal scope term.

## 5. Headless SSR vs Interactive Gantt Rendering
- Interactive Gantt bars render live inside Electron/browser views; headless server-side HTML test harnesses substitute a placeholder notice while full schedule tables render normally in Electron `printToPDF` A4 exports.
