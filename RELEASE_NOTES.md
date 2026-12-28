# Release Notes — Creative Workflow 1.0.0-rc1

- **Application Name:** Creative Workflow by Gressandhy
- **Version:** `1.0.0` (Release Candidate `1.0.0-rc1`)
- **Bundle Identifier:** `com.gressandhy.creativeworkflow`
- **Supported Platform:** macOS Apple Silicon (`darwin` / `arm64`)
- **Electron Runtime:** `41.7.1`
- **Build Artifact:** `build-mac/Creative-Workflow-1.0.0-rc1-arm64.app`
- **Signing Status:** Ad-hoc signed (`Signature=adhoc`, not notarized — **for internal RC testing only**)

## Key Capabilities Included in 1.0.0-rc1

1. **Flexible Project Workflows (F1–F3A):** Configure any project as `Flexible`, `Standard Full`, `Lightweight Execution`, `Strategy Only`, or `Custom` across 15 components without deleting historical project data.
2. **Agent Proposed Drafts (F3B):** Generate structured, non-authoritative `Agent Proposed` drafts for missing or pending components with explicit rationale, assumptions, and missing-information disclosures. Unaccepted drafts never affect budgets, KPIs, health, readiness, or approvals.
3. **Evidence-Based Organizational Governance (F4):** Automatically locks formal approval only when verified primary-company policies, active financial authority thresholds, explicit assigner mandates, or authorized manual management locks apply — with strict company-boundary isolation (related/external entities never lock primary projects). Supports audited `Start Execution Without Formal Approval` when approval is `Not Applicable` and unlocked.
4. **Adaptive A4 PDF & Document Export (F5):** Cleanly omits `Not Applicable` sections, discloses `Pending` items via a restrained `Draft — Pending items noted` banner and table, excludes unaccepted `Agent Proposed` drafts, preserves Final Approval governance, and distinguishes self-authorization from formal management approval.
5. **Bilingual Interface:** Full Indonesian (`id`) and English (`en`) UI and document export support.

## Known Limitations

- Internal RC build is **ad-hoc signed** (not notarized for external distribution).
- Single-user local-first desktop app without centralized authentication or server-side RBAC.
- Live Gemini 2.5 Flash API calls require a user-configured API key; offline deterministic fallback is used when unavailable.
- See [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) for full details.
