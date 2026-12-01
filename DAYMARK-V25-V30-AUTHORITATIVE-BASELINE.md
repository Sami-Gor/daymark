# Daymark V2.5 → V3.0 — Authoritative Baseline

**Status:** AUTHORITATIVE — single source of truth for V2.5/V3.0 documentation decisions.  
**Published:** 2026-11-30  
**Scope:** documentation and release-baseline decisions only. This is not an implementation plan, a V3.0 requirements document, or authorisation to release.  
**Repository:** `Sami-Gor/daymark`  
**Authoritative copies:** the GitHub repository copy, the retained T5 primary mirror, the retained T5 research mirror, and the operational Daymark Workspace copy. See §6 for paths and roles.  

---

## 1. Decisions

1. **V2.5 is the release immediately preceding V3.0.** V2.5 is not merely a branch name and not merely a documentation milestone.
2. **V3.0 uses the actual released V2.5 codebase as its baseline.** V3.0 implementation must not start from `main`, `v2.0.0`, an unreleased PR branch, a prototype, or a planning document.
3. **V2.5 release metadata will be recorded here when V2.5 is released:** exact tag name, commit SHA, `versionCode`, `versionName`, signed AAB/APK SHA-256, signer/certificate fingerprint, Play track and release date. Until then these fields are explicitly **unset**.
4. **PR #102 is not automatically the complete V2.5 release foundation.** It is an open, draft, conflicting multilingual-narration candidate. It may become a component of V2.5, but it does not by itself establish the V2.5 release or the V3.0 baseline.
5. **Previous V3.0 plans are historical research, not binding implementation specifications.** This includes the T5 `v30-plan/` document set and any earlier V3.0 baseline, roadmap, architecture, widget-contract or evidence plan.
6. **V3.0 requirements will be established through the new remediation and solution-design programme.** No old V3.0 plan is automatically adopted. The previous plan remains valuable evidence and design input, but its scope, gates and terminology must be re-evaluated before use.
7. **The coordinate-free widget is the preferred direction, subject to V2.5 verification.** The widget must not independently access location or make background weather requests. Any coordinate-bearing widget contract is superseded for current planning unless V2.5 verification explicitly adopts it.
8. **V3.1 voice-engine lifecycle/concurrency remains separate.** It is not part of the V3.0 privacy/location initiative and must not be treated as a V3.0 prerequisite or as V3.0 evidence.
9. **The existing free, no-advertising, no-subscription model remains unchanged.** The business-model investigation is closed for current work. Commercial advertising, subscriptions, in-app purchases or paid distribution are not authorised by this baseline and must return to the owner as a separate decision if proposed.

---

## 2. Release baseline status

| Field | Status |
|---|---|
| V2.5 release tag | **UNSET — V2.5 is not released** |
| V2.5 commit SHA | **UNSET** |
| V2.5 versionCode / versionName | **UNSET** |
| V2.5 signed AAB/APK SHA-256 | **UNSET** |
| V2.5 signer/certificate | **UNSET** |
| V2.5 Play track / date | **UNSET** |
| V3.0 baseline | **NOT SELECTED** until item 2 is satisfied under the released V2.5 |
| V3.0 implementation | **NOT AUTHORISED** by this document |

Known current facts at publication (not substitutes for the release record above):

- GitHub `main` is at `72f6b0` and its documented version is 2.2.0. `main` is **not** the V3.0 baseline.
- No `v2.5.0` tag exists.
- PR #102 (`feature/v25-offline-multilingual-narration`, head `105d5de`) is **OPEN, DRAFT, CONFLICTING**; the `docs/release/v2.5-development-scope.md` file on its branch lists the Android weather widget as a separate workstream.
- The current `main` widget is snapshot-only and coordinate-free (`WidgetWeather` rejects latitude/longitude); this is the preferred direction subject to V2.5 verification.
- `origin/fix/v3.1-c1-c2-authority-fencing` is a separate voice-native lifecycle branch; it has no V3.0 privacy authority.

When V2.5 is released, replace the UNSET fields with the real values and update the hash in every authoritative copy listed in §6. Do not create a separate V2.5 baseline document.

---

## 3. What is historical

The following are **historical** and must not be used as current operative instructions without this baseline:

- `/Volumes/DaymarkM1/Development/DayMark Research /v30-plan/` — old V3.0 privacy/location research, dated 2026-11-04. It is input only.
- `/Volumes/DaymarkM1/Development/DayMark Research /v25-plan/` — old V2.5 widget planning, dated 2026-11-04. It is input only.
- `/Volumes/DaymarkM1/Development/DayMark Research /DAYMARK-V3-DEVICE-TEST-PLAN.md` and `...EVIDENCE-REVIEW.md` — V3.1 voice-native lifecycle documents, not V3.0.
- Any old README/roadmap that states V2.5 is “planned” without the release record, or that presents a V3.0 coordinate-snapshot widget as a requirement.
- Any old report that treats a `v3.1` voice branch as part of the 3.0 privacy release.

Historical documents may be retained for audit. They must carry a prominent historical/superseded notice pointing here. Do not delete forensic evidence merely to remove a contradiction.

---

## 4. Superseded statements

The following statements are explicitly superseded by this document:

1. “PR #102 is the complete V2.5 foundation.”
2. “V3.0 can start from `main` / `v2.0.0` / the widget prototype.”
3. “V3.0 can start once the old planning document’s G0 is satisfied, without an actual released V2.5.”
4. “The old V3.0 plan is a binding implementation specification.”
5. “The widget must persist a grid-aligned coordinate snapshot.”
6. “V3.1 voice lifecycle work is part of V3.0.”
7. “A commercial business model has been selected or is required.”
8. Any separate V2.5/V3.0 baseline, roadmap or lineage investigation created after this document.

These statements must be amended, removed or marked historical wherever they appear. Where a historical document must remain intact, put this notice at its beginning:

> **HISTORICAL — SUPERSEDED:** This document is historical research. It is not a current V2.5/V3.0 baseline or implementation specification. See `DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md` for current decisions. PR #102 is not automatically the complete V2.5 foundation; the coordinate-free widget is preferred subject to V2.5 verification; V3.1 voice work is separate.

---

## 5. Change control

- This file is the only authoritative V2.5/V3.0 baseline.
- Do not create a competing baseline, roadmap, lineage investigation or release-foundation document.
- Update the release metadata in §2 only when V2.5 is actually released.
- V3.0 requirements must be created by the new remediation/solution-design programme and must cite this document.
- The GitHub copy, the two retained T5 mirrors, and the operational Daymark Workspace copy must remain byte-identical and be verified by SHA-256 after every update.
- This document does not authorise application changes, tags, releases, merges or Play Console changes.

---

## 6. Authoritative copy record

| Copy | Path | Role |
|---|---|---|
| GitHub | `/DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md` | Public source of truth and review copy |
| T5 primary | `/Volumes/T5Backup/Daymark/DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md` | Retained primary mirror |
| T5 research | `/Volumes/DaymarkM1/Development/DayMark Research /v30-plan/DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md` | Retained research mirror |
| Daymark Workspace | `/Volumes/DaymarkWorkspace/Daymark/DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md` | Operational Workspace copy used by Daymark agents |

**Integrity:** all four copies must have the same SHA-256; the release metadata update must be applied to every copy in the same change. The Workspace copy is operational and must be updated in the same change as the GitHub copy; the T5Backup and DaymarkM1 copies are retained mirrors.
