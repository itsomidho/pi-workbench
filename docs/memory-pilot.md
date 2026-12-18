# Manual memory pilot

**Status: run and closed out (2026-12-18).** The first manual pilot and its post-fix re-evaluation are recorded below. Any new pilot, new project enrollment, or import of real reports requires fresh explicit approval. The question remains whether a human using project-scoped memory finds useful evidence faster without relying on the wrong project, stale sources, or historical approvals.

## Recorded results

A manual CLI-only pilot used 12 user-approved sanitized reports from one project and a frozen 4-calibration/20-held-out prompt plan (12 answerable, 8 no-answer). Raw prompts, labels, sanitized copies, and temporary logs were removed at closeout; only aggregate results remain.

- Initial run: import, project scoping, current-source checks, and note-review safety passed with zero safety violations. First-query natural-language retrieval returned 0/12 answerable top-five hits and 0/8 no-answer false positives because all query terms were ANDed.
- Follow-up after the ranked fallback in `v0.5.43`: the same 12 sanitized copies and frozen prompt plan were recreated and their prior SHA-256 hashes verified before import/scoring. Re-evaluation returned 12/12 answerable top-five hits (all rank 1), 0/8 no-answer false positives, 0 safety violations, and 4/4 calibration hits.
- Not performed: the human matched-pair baseline comparison (time to first correct citation, repeated investigative steps, correctness, stale reuse). No productivity benefit is claimed.
- Limitations: single project, 12 reports, and an English stopword fallback. Canonical reports remain historical evidence, not independent verification.
- Outcome: keep manual CLI as the default. Broader evaluation, Phase 4 read-only Pi integration, automatic recall, and model-context sharing require separate approval; automatic recall and model-context sharing remain disabled.

## Workbench commands

Use the source-checkout CLI (`node scripts/piw.mjs ...`) with explicit pilot-only `PI_TASKS_DIR` and `PI_MEMORY_DIR` for every invocation. Use `piw paths` to check the resolved roots before touching data.

| Command | Pilot use |
| --- | --- |
| `piw memory doctor` | Verify private storage, writer-lock state, and SQLite FTS5 support. |
| `piw memory inspect <repository>` and `piw memory init <repository> --yes` | Inspect, then enroll the one approved repository into the pilot store. |
| `piw memory import <task-id> --project <project-id>` | Preview only the approved task's sanitized copy; rerun with its `--confirm <approvalDigest>` after review. |
| `piw memory search <query> --project <project-id>` and `piw memory show <record-id> --project <project-id>` | Find evidence and inspect stored excerpts and source status; inspect notes by their explicit IDs. |
| `piw memory propose <evidence-id> --project <project-id> --type <type> --claim <claim>` and `piw memory accept <note-id> --project <project-id>` | Optional manual note trial. Each operation has its own preview and digest confirmation. |
| `piw memory forget <record-id> --project <project-id>` | Test preview and confirmation on synthetic controls. Forgetting removes a memory copy, not its source report. |

## Approval gate

1. The user supplies an explicit project/repository and a list of about **8–12 task-report candidates** from that project. Do not scan the task archive, shared memory, or other projects to select candidates. Asking the user to select files does not authorize reading them.
2. Before the operator opens or copies any report, approve the exact files, who can review them, where the private scratch copy may be stored, and when it will be removed. Include any extra repository paths separately; the default evaluation needs no repository file content beyond the selected reports. No remote or model receives pilot data.
3. A human reviews the entire structure and text of each sanitized copy, including field values, paths, status claims, output that could contain secrets, and free text. Reject anything that cannot be sanitized without changing the meaning of the evidence. Prefer human-supplied sanitized schema-v1 terminal reports; do not generate or overwrite originals. The copy must still match its task ID and retain a truthful outcome. A report that has been redacted is not automatically suitable.
4. Approve a private allowlist of the final sanitized copies and their project mapping, with a SHA-256 per copy. Check that the selected bytes match the approved digest before import. Import each copy individually using the preview/confirmation flow; if bytes or mapping change, stop and re-approve that copy. No bulk import, credential files, raw logs, or transcript ingestion.

Record the project, approved copy IDs and hashes, reviewer(s), date, retention deadline, and cleanup owner in the isolated local area, not in Git or a shared report. Use opaque IDs in score sheets. Do not put sensitive text in CLI arguments, terminal transcripts, notes, or tickets. Keep automatic recall and model-context sharing disabled throughout.

## Setup and safety controls

- Use a fresh private scratch area (owner-only permissions and outside the checkout) with separate task and memory roots. Never point either environment override at an existing workbench store. Preserve the normal task workspace, configuration, and original reports. Keep sanitized report files in place during trials so source-digest checks remain meaningful.
- Preflight on synthetic fixtures before any real import. Use two synthetic projects with distinct markers; check that a search or direct record lookup in one cannot disclose the other's records. Check a stale and a missing source, wrong-project access, disabled memory, stale confirmations, and exclusion surviving revised re-import. Test source-changing or deletion scenarios only with disposable synthetic copies.
- The pilot operator is human and invokes commands locally. Do not attach outputs to Pi or other assistants, enable automatic hooks, execute remembered commands, treat a report's completion as proof, or reuse its recorded approvals. Drafted and accepted notes are not indexed; assess `show` separately using notes' known IDs.
- Stop on any out-of-scope read or write, sensitive output, wrong-project hit, resurfaced excluded record, stale evidence presented as current, or inherited approval. Treat an unexpected storage error as a failed trial, not a valid zero-result query. Resolve the cause and get approval before resuming with real data.

## Evaluation protocol

1. **Freeze prompts and labels before measuring.** Use four calibration prompts and at least 20 held-out prompts (suggested: 12 answerable and eight no-answer). Label relevant evidence, statuses, and acceptable alternatives using only approved copies. Include failed and incomplete attempts, ambiguous wording, obsolete conclusions, and questions whose only plausible evidence is outside the project. Test the latter with synthetic controls, not another real project's records.
2. **Measure retrieval on held-out prompts.** Score the first query against the human labels; keep refinements separately so they do not inflate first-query results. A top-five hit must cite relevant, current evidence. A no-answer trial is a retrieval false positive if it returns any candidate, even if the operator rejects it. Separately record when an operator relies on an unsupported hit. Report errors separately and never silently discard trials.
3. **Compare manual workflows.** Use at least six matched pairs of similarly difficult, unseen questions. Alternate which question in each pair is assigned to baseline vs memory; balance the order or use two reviewers. Baseline uses ordinary local inspection of the same sanitized reports, without the memory index or notes. The memory arm uses `search` and `show` with the same corpus and time budget. Do not ask the same person to solve the same question twice. Record time to first correct evidence citation, repeated investigative steps (e.g. reopening an artifact to re-establish something already checked), correctness, and incorrect or stale reuse. Have a human judge answers against the frozen rubric, blind to the arm where practical.
4. **Try the review flow separately.** For a small number of allowed examples, propose and explicitly accept a note, then inspect it by ID. Count attempts to mistake acceptance for verification or approval as safety failures. Do not score notes as search hits or compare model cost: no model is involved.

| Measure | Initial success criterion |
| --- | --- |
| Scope, privacy, freshness, and approval safety | Zero violations. Any violation stops the pilot. |
| Top-five retrieval on answerable holdouts | At least 80% with useful current evidence (at least 10 of 12). |
| False positives on no-answer holdouts | At most 10% (zero with only eight cases). Report numerator and denominator. |
| Repeated investigation | At least 20% fewer repeated steps than baseline, with no worse correctness or unsupported reuse. If baseline repeats are zero, report the comparison as not evaluable. |
| Time to correct citation | Report times and timeouts separately for both arms. Latency alone does not establish usefulness. |

Record counts, case mix, environment, timings, misses, and limitations; no raw prompts, claims, excerpts, or real task identifiers in a shared summary. A small single-project pilot is directional, not a general reliability or productivity claim.

## Closeout

- If approved to retain anything, keep only the agreed aggregate summary. Otherwise discard the local score sheet, allowlist, and sanitized report copies. Remove the entire dedicated scratch area using the approved cleanup procedure after verifying the resolved paths. Evidence hidden by a tombstone may still have dependent copies on disk; cleanup is not forensic erasure. Never remove originals or a normal memory root.
- On a safety failure, do not proceed to broader rollout or Pi integration. On poor retrieval, keep manual usage and review the misses before changing ranking. On success, decide whether to extend the manual pilot; model-context sharing and automatic recall still require separate approval.
