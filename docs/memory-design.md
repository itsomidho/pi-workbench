# Task-grounded local memory: architecture and MVP specification

**Status: Local enrollment, import, search, inspection, confirmed forgetting, and manual knowledge review are implemented.** Writes to task evidence and notes require explicit project scope and preview-digest confirmation. Search uses an in-memory SQLite FTS index rebuilt per request and returns task evidence only; it tries exact all-term matching first and falls back to stopword-filtered ranked content-term matching. A 12-report manual pilot re-evaluation met the top-five retrieval and no-answer thresholds with zero safety violations; human matched-pair comparison remains unperformed. Automatic recall and model-context sharing remain unimplemented.

## Workbench commands

| Command | Purpose |
| --- | --- |
| `piw memory inspect <repository>` | Inspect identity and mapping candidates without enrollment. |
| `piw memory init <repository> --yes [--attach <project-id>]` | Explicitly enroll a repository or map a matching clone. |
| `piw memory projects` | List enrolled project identities. |
| `piw memory import <task-id> --project <project-id> [--confirm <preview-digest>]` | Preview a report, then confirm the exact digest to import. |
| `piw memory search <query> --project <project-id>` | Search one project's imported task evidence locally. |
| `piw memory show <record-id> --project <project-id>` | Inspect stored evidence or a knowledge note and its freshness. |
| `piw memory propose <evidence-id> --project <project-id> --type <type> --claim <claim> [--confirm <preview-digest>]` | Preview a manual note backed by imported evidence, then confirm to save it as a draft. |
| `piw memory accept <note-id> --project <project-id> [--confirm <preview-digest>]` | Preview and accept or re-review an exact note revision. |
| `piw memory forget <record-id> --project <project-id> [--confirm <preview-digest>]` | Preview and confirm removal of a local memory record, not its source report. |
| `piw memory doctor` | Probe local SQLite/FTS capability without indexing. |

## Implemented Phase 2 scope and limits

Run `import` without `--confirm` first. Inspect the sanitized preview, then rerun with its exact `approvalDigest`; there is no blanket `--yes` for report content. Reports must be canonical schema-v1 terminal snapshots under the effective task workspace and match the requested task ID. An ISO `generatedAt` timestamp with seconds, optional milliseconds (one to three fractional digits), and an explicit time zone (`Z` or `±HH:MM`) is normalized to UTC milliseconds. Invalid or ambiguous timestamps are rejected. The project assignment is explicitly user-provided, not inferred from `general/main-session` labels. No automatic bulk import occurs.

Imports currently copy a sanitized title, goal, report/lifecycle statuses, up to eight verification names/statuses, and bounded, structured acceptance criteria, plan, and outcome details (`evidence`: at most 12 criteria of up to 500 characters each plus a status, a plan up to 1,500 characters, and an outcome up to 1,500 characters). Commands, results, free-form decisions, logs and response contents are excluded. Suspicious fields are omitted conservatively; redaction is best-effort. Every imported item stays `proposed` with `unknown` evidence status: completion is never promoted into verified knowledge. Source hashes and paths remain attached.

Identical project/task/source digests are idempotent. A changed report updates the same task-evidence record at a higher revision after another preview/confirmation. Earlier copied snapshots are not retained; the original task artifacts remain the history source. Until re-import, the old record is omitted from search when its source hash no longer matches. Stable task-derived record IDs ensure an excluded task cannot reappear merely because its report digest changed. Exclusions apply before results are returned. Import/search make no external requests, invoke no model and execute no remembered commands.

The current derived index is SQLite FTS5 `:memory:` and is rebuilt per search from the selected project only. There is no persistent database, dirty marker or rebuild command yet; this intentionally trades large-archive performance for simple failure recovery and no persistent stale index. Existing canonical data stays authoritative. Queries are limited to 200 characters. Exact matching uses the first twelve literal terms; FTS operators are not executable query syntax. Search first requires all those literal terms; if no record matches, it derives up to twelve unique content terms from the full query after removing common English stopwords, then retries with those quoted terms as an OR query ranked by FTS5 BM25 with deterministic ID tie-breaks and reapplies the same scope, source, and budget checks. Results are limited to five, with excerpts of up to 600 UTF-16 code units without splitting Unicode code points. Compact JSON output is capped at 4,000 UTF-8 bytes including warnings, citations, and the trailing newline. The batched scan meets the initial synthetic warm-query target on the measured host (see below). Real-task usefulness has not been evaluated.

## Inspecting and forgetting evidence

Use the record ID returned by `search`, not the original task ID. Both commands require `--project <project-id>` and work without SQLite. They support imported task evidence and linked v2 knowledge notes, not legacy internal knowledge drafts.

- **Show:** Returns a stored excerpt, provenance, review and evidence status, and a source hash status: `current`, `changed`, or `unavailable` (for example, missing or unsafe to read). When present, it also returns the bounded structured `evidence` (acceptance criteria with statuses, plan, and outcome). Changed and unavailable sources do not make the saved text current; the excerpt is historical. The command hashes the source but never prints raw report contents. The excerpt is capped at 1,200 UTF-16 code units without splitting code points, and the compact JSON response is capped at 16 KiB, including its trailing newline. Disabled memory blocks `show`.
- **Forget:** Without `--confirm`, returns a read-only, metadata-only preview. Forgetting a knowledge note removes only that note; it does not exclude its source. Rerun with its `approvalDigest`; confirmation is bound to the project, record ID, revision and stored content, and is rechecked under the writer lock. Forget works even when the report is unavailable or memory is disabled. For imported evidence, it saves the opaque record ID and source digest as project-local exclusions before removing the selected canonical record. Notes that link to the excluded evidence ID are hidden even if their older report digest is different; they remain on disk until individually forgotten. Other projects and original task artifacts are untouched. Other same-project records referencing the excluded digest are hidden, not physically deleted by this command. If the v1 exclusion file reaches its limit (1,000 record IDs or source digests), the command fails without removing the record.
- **Interrupted deletion:** Once the writer is confirmed stopped and a stale lock is manually resolved, rerun `forget` to preview and confirm again. `cleanupPending: true` means the exclusion is already effective but the canonical copy still needs removal. This is not a secure-erase operation; it does not purge backups, filesystem remnants or orphaned temporary files.

## Reviewing a local knowledge note

1. Run `memory propose <evidence-id> --project <project-id> --type <type> --claim <claim>` to preview a manual one-line claim against current imported evidence. The type is `fact`, `decision`, `procedure`, or `pitfall`. Review the preview and rerun with its exact `approvalDigest` as `--confirm` to save a proposed note. Keep credentials and personal information out of CLI arguments; known credential formats are rejected on a best-effort basis.
2. Run `memory accept <note-id> --project <project-id>` and confirm its separate preview digest to accept the exact saved revision. Acceptance increments the note revision and records which revision was reviewed and when. It never grants permission to run a command or marks the claim independently verified.
3. Use `memory show` on the note ID to see the claim and review state. Freshness is computed at inspection: an accepted note needs review after 90 days, if its imported evidence revision or contents change, or if its source report is changed or unavailable. Checks compare the current content, not a history of outages or temporary file changes. Explicitly re-review an expired note if its linked evidence is still current. For changed evidence, re-import it and create and accept a new proposal. The old note stays stale.

Proposal and acceptance recheck the linked report and the exact imported evidence revision under the writer lock. Notes are not indexed, shared with models, or automatically used for planning. No SQLite capability is needed for review. New linked notes use record schema v2; v1 task records require no migration. Older Workbench readers that do not support v2 will fail closed if they encounter such a note. In-place editing, conflict resolution, supersession, and earlier review snapshots remain out of scope.

The remainder of this document describes the broader target architecture. Persistent indexing, richer evidence projections, raw source inspection, automatic recall and Pi integration require further implementation or approval.

## 1. Goal and recommendation

Reduce repeated investigation by finding relevant task evidence and short reusable lessons before planning new work. Preserve source links, repository boundaries, uncertainty, and current project standards. This is retrieval of prior evidence, not model training, a permission system, or a promise of greater intelligence.

Build on the existing task and report formats. Use inspectable JSON records as the canonical memory store and a rebuildable SQLite full-text index for discovery. Do not introduce embeddings, a daemon, cloud synchronization, or autonomous background summarization in the MVP.

Three layers have different authority:

| Layer | Contents | Authority |
|---|---|---|
| Task history | Recorded attempts, decisions, checks, failures and outcomes | Historical evidence; not guaranteed correct |
| Reusable knowledge | Small, reviewed claims or procedures with sources | Accepted contextual advice; still revalidate |
| Search index | Derived text, filters and source identifiers | Disposable discovery aid, never the source of truth |

## 2. Existing foundation and gaps

Existing sources:

- `scripts/task-artifacts.mjs`: shared context and numbered handoffs.
- `scripts/report-data.mjs`: normalization, evidence handling and best-effort redaction.
- `schemas/task-report.schema.json`: canonical report structure.
- [Task reports](reports.md): distinction between report status, task lifecycle, check outcomes, approval, and delivery.
- `scripts/workbench-paths.mjs`: effective XDG/override paths for user state and configuration.

A finished stage is not a passing test. A completed report is not proof of deployment. Human acceptance of a lesson is not independent verification of its source. Keep these distinctions in every record and retrieval response.

Current task labels such as `general/main-session` are not repository identities. Existing tasks without an unambiguous repository association require explicit mapping before enrollment. Never infer identity from a task slug or directory basename.

The design is informed by Workbench's task formats, not a feature comparison with LaPis, Pi Active Memory or Hindsight; those tools have not been evaluated here.

## 3. MVP boundaries

Include:

- Explicit project enrollment and user-selected task imports.
- Local task-evidence search and human-reviewed knowledge records.
- Repository-scoped full-text search, source inspection and a bounded context brief.
- Corrections, supersession, freshness checks, forgetting and index rebuilds.
- Both successful and failed attempts, labelled by their actual outcome.

Exclude:

- Raw session ingestion, provider responses, credentials or arbitrary filesystem crawling.
- Automatic migration of every existing task or automatic promotion to trusted knowledge.
- Automatic execution of remembered commands, inherited approvals or edits to standards.
- Global cross-project retrieval, shared organizational memory or external memory services.
- External embedding calls, periodic model-based consolidation, or automatic skill creation.

Search results are untrusted data. They do not modify system instructions, grant tool permissions, or replace the user's current task. Existing standards and current repository evidence take precedence over remembered advice.

## 4. Storage and installation lifecycle

Proposed layout, resolved from effective Workbench state/configuration roots rather than hardcoded home paths:

```text
<state>/memory/
  registry.json                 # project identities, enrollment and exclusions
  projects/<project-uuid>/
    records/<record-uuid>.json   # canonical, sanitized records
    tombstones.json             # exclusions that survive rebuild/re-import
  index.sqlite                  # derived index; includes private WAL/SHM files
<state>/memory/settings.json      # explicit enrollment; recall and sharing disabled
```

Default `<state>` is `~/.local/state/pi-workbench`, and `<config>` is `~/.config/pi-workbench`. Honor effective XDG roots. Add a dedicated optional `PI_MEMORY_DIR` override during implementation; `piw paths` must show its effective value. Task source paths independently honor `PI_TASKS_DIR` and legacy fallback. Do not relocate existing tasks.

Files use mode `0600`, directories `0700`; filesystem privacy is not encryption. Phase 1 refuses existing public memory roots instead of changing their permissions. It rejects symlinks, hard-linked/non-regular files, untrusted ancestor ownership, and non-sticky writable ancestors; JSON reads are bounded and use no-follow descriptors. This is filesystem hardening, not a sandbox against root or a malicious process running as the same user. Reject symlink escapes, non-regular record files, and sources outside the configured task workspace. Treat override directories as explicit user choices, but enforce containment within them. Credentials are never used to construct project IDs or filenames.

Canonical records use schema versions, monotonic record revisions, atomic replacement, and a single-writer lock. Create a durable record first, then update the index. Mark the index dirty before a write; after a crash, rebuild from records rather than trust a partially updated index. Phase 1 has no index yet, so dirty markers and index recovery are deferred to Phase 2. Concurrent writers must wait with a bounded timeout or fail clearly. Never silently overwrite a newer revision. Phase 1 serializes writers using an exclusive lock with a 1.5-second wait bound. A killed writer leaves its lock behind: reads of records and new writes fail closed until an operator confirms the writer has stopped and removes only that stale lock. Never remove a lock solely because it looks old; PID reuse and active processes make that unsafe. Orphaned temporary files are not authoritative and are not automatically promoted.

Use Node's built-in SQLite only after probing availability and FTS5 support on supported Node releases. Do not assume support merely from a version string. If unavailable, inspection of canonical records remains possible, while search reports an actionable capability error. No dependency is installed automatically. SQLite is an implementation choice to validate in the prototype, not an already-added runtime requirement.

Workbench updates must preserve this user state. Rebuilds must not modify sources or reset exclusions. Backups are explicit, local and private; do not automatically back up sensitive deleted content.

## 5. Repository identity and scope

Allocate a stable project UUID on enrollment. Store aliases for canonical local repository roots, Git common directories/worktrees, and credential-free remote identities. Parse SSH and HTTPS remote forms into host, optional port, and repository path without contacting the remote. Remove authentication/user information; do not lowercase case-sensitive repository paths. Preserve host/port distinctions. Resolve local symlinks before matching.

A matching remote is a candidate identity, not permission to merge projects: forks, clones, moves and renamed repositories need confirmation when mapping is ambiguous. A repo without a remote still gets a stable UUID. Worktrees can share a project identity but retain branch/revision applicability per record. Never assume identical basenames mean identical projects.

Use the explicit project context or discover it from the current repository. An unknown or ambiguous identity stops import/retrieval and asks for mapping; it never falls back to all projects. Do not infer identity from the framework domain alone.

MVP retrieval is same-project only. A future user-wide memory tier would require explicit promotion of redacted, genuinely generic knowledge and a separately approved cross-project policy. Do not use the existing organizational memory integration as an implicit import source or mirror its content automatically.

## 6. Source ingestion and evidence

Import only selected tasks from the effective task workspace after project enrollment and mapping approval. The default source is the canonical `reports/final.json`, not rendered HTML, raw logs, shell history or conversation transcripts. Tasks lacking canonical reports remain inspectable with existing task commands; ask the user to generate a report rather than silently normalize arbitrary files into memory.

The Phase 2 history projection copies only an allowlist: task ID/title, goal, report/lifecycle outcome, up to eight verification names/outcomes, and bounded structured acceptance criteria, plan, and outcome. Change summaries, evidence descriptions, risks, unresolved work, command bodies, free-form decisions, raw responses and attachments remain excluded until a richer projection is separately reviewed. Apply another redaction pass and allow a preview before persistence. Excluded or suspicious fields must not enter the index. Redaction is best-effort, so user review and source minimization remain necessary.

Attach the task-relative report path, report schema version, field pointer, report generation timestamp, and source SHA-256. A report field pointer is more durable than an HTML line number. Capture repository revision/tool versions only when actually recorded; otherwise mark unknown. A local digest establishes content identity, not independent correctness.

Terminal report outcomes include failed/blocked/stopped work, not just completed work. Record conflicting report and lifecycle states explicitly. Never infer a verified fix from a completed snapshot. Conflicting, missing, or unverified evidence cannot support automatic claims of success.

Repeated import of the same task/source digest is idempotent. A changed report creates a new source revision and marks dependent lessons as needing review. Do not silently rewrite accepted advice. Duplicate generation timestamps alone do not mean new knowledge.

## 7. Canonical record contracts

Common fields:

| Field | Meaning |
|---|---|
| `schemaVersion`, `id`, `revision` | Storage format and stable record identity |
| `projectId`, `kind` | Scope and `task-evidence` or `knowledge` |
| `title`, `summary`, `tags` | Bounded searchable text, not unrestricted attachments |
| `evidence` (optional) | Bounded structured acceptance criteria, plan and outcome for task evidence |
| `sources[]` | Task ID, task-relative artifact path, JSON pointer, digest and recorded timestamp |
| `createdAt`, `updatedAt` | UTC timestamps |
| `privacy` | Local storage; export/model-context permission policy |

Knowledge additionally requires:

- `knowledgeType`: `fact`, `decision`, `procedure`, or `pitfall`.
- `claim`: one specific assertion; split unrelated lessons.
- `conditions`: applicability such as repository revision, environment and tool versions.
- `evidenceStatus`: `recorded-verified`, `recorded-unverified`, `contradicted`, or `unknown`. The first means source checks were recorded as passing, not independently rerun.
- `reviewState`: `proposed`, `accepted`, `rejected`, or `superseded`.
- `freshness`: last validated date, next review date, relevant paths/versions and current `current`, `needs-review`, or `source-missing` status.
- `acceptedAt` and explicit user acceptance record, separate from evidence status.
- `supersedes[]` and `conflictsWith[]`, when applicable.

Example, illustrative only:

```json
{
  "schemaVersion": 1,
  "id": "example-lesson-id",
  "revision": 1,
  "projectId": "example-project-id",
  "kind": "knowledge",
  "knowledgeType": "pitfall",
  "title": "Inspect the Pi launcher before debugging lifecycle tests",
  "claim": "This test harness invokes the resolved Pi entry point through Node; a shell launcher cannot be used as a JavaScript entry point.",
  "conditions": { "component": "consumer lifecycle tests", "piVersion": "1.8.0", "revision": null },
  "evidenceStatus": "recorded-verified",
  "reviewState": "proposed",
  "sources": [{
    "taskId": "general/main-session/example-task",
    "artifact": "reports/final.json",
    "pointer": "/verification/0",
    "sha256": "<digest>",
    "recordedAt": "<UTC timestamp>"
  }],
  "freshness": { "status": "needs-review", "validatedAt": null, "reviewAfter": null }
}
```

Never store an old absolute executable path as an unconditional procedure. Unknown conditions remain unknown, not invented defaults.

### Storage schema compatibility

The `evidence` field is optional and additive: records written before its introduction remain valid and stay readable, searchable, and displayable, and `show` simply omits `evidence` when absent. However, every record read path validates against the current `memory-record.schema.json` and rejects unknown top-level keys (`additionalProperties: false`). A build older than the `evidence` field therefore rejects enriched records on read ("Invalid or unsupported memory record schema"). Downgrading/rolling back to a pre-evidence version requires re-applying the newer build or forgetting the enriched records; records without `evidence` are unaffected. Do not hand-edit records to strip `evidence` as a workaround.

## 8. Trust, freshness and corrections

History indexing and knowledge acceptance are separate operations. A task finishing may emit an optional local import candidate, but cannot automatically accept a lesson. MVP lesson proposals are written/reviewed in the main session or manually entered through the CLI; there is no hidden model call or automatic raw-task upload.

The user accepts the exact visible proposal revision. Editing it invalidates prior acceptance until confirmed again. Accepting a memory never grants execution permission or approval to modify standards. Proposed/rejected records are excluded from default context briefs.

Default freshness policy: review accepted advice after 90 days, or sooner if known applicability conditions change. This interval is a conservative starting point, not a universal expiry. Revision changes alone are not proof a lesson is false: a changed relevant path or tool version marks it for review. Unknown applicability is disclosed and ranked lower; do not invent semantic version compatibility. Source hashes are checked before assembling a brief, so missing or changed evidence cannot silently remain current.

Conflicting accepted records must be shown together with a conflict label; do not pick whichever is newer as truth. Mark affected knowledge for review and exclude it from automatic advice. Explicitly superseding a lesson preserves its history while removing it from default recall.

## 9. Retrieval and context budgets

Local search performs no model or external network request. Apply project, visibility and record-state filters **before** full-text ranking. Use parameterized queries and quote/bound FTS input so malformed search syntax cannot become SQL or break retrieval.

Rank by lexical relevance, applicability, evidence status and freshness, with deterministic tie breaks. Accepted knowledge and task history appear as separate result types. Recent failures may be useful but must not be promoted above verified solutions merely because they are recent. Avoid numeric confidence scores that imply statistical calibration.

Search defaults: at most five results, excerpts up to 600 UTF-16 code units each, and no more than 4,000 UTF-8 bytes for the serialized response including metadata and citations. These are not model-token estimates. If results or warnings exceed the limits, return fewer and mark the response as truncated rather than dropping citations from displayed results.

Current Phase 2 results include project ID, record ID/revision, a bounded source citation, evidence status, review state and a `current` source-status marker; report/lifecycle outcome is retained in the bounded excerpt. `show` returns the bounded stored excerpt, bounded structured evidence (criteria/plan/outcome when present), and citation, not arbitrary paths or raw source contents. Stale or unverified items are omitted or carry warnings. If relevance is poor, return no result instead of filling the budget.

Memory failure never blocks ordinary task work: report the failure, proceed without memory, and do not fabricate recall. Cached search results must be rechecked against current tombstones and revisions before display.

## 10. Implemented interfaces and future hooks

Phase 1 implements `piw memory inspect <repository>`, `piw memory init <repository> --yes [--attach <project-id>]`, `piw memory projects`, and `piw memory doctor`. Phase 2 additionally implements explicit preview/confirmation for `piw memory import <task-id> --project <id>` and project-scoped `piw memory search <query> --project <id>`. Run `inspect` first to see the sanitized identity and matching-remote candidates. `--attach` explicitly maps a matching remote to an existing project; independent clones are never automatically merged. `doctor` probes SQLite in memory only and reports absent/unsafe/incomplete metadata or a present writer lock without repairing it. An active or stale writer lock blocks import previews, searches, `show`, and forget previews; confirmed mutations wait only for the existing bounded lock timeout. Schema-validated registry inspection (`projects`, `inspect`) and recovery diagnostics (`doctor`) remain available. `piw paths` shows the effective memory directory. Setting `enabled` to `false` in the private root's `settings.json` blocks enrollment, import, search and `show` while metadata inspection and `forget` remain available. Restarting initialization never silently enables it again. Automatic recall and model-context sharing remain fixed to `false`.

The following interfaces remain **proposed, not implemented**:

| Command | Contract |
|---|---|
| `piw memory revise <record-id>` | Create a proposed revision; do not silently mutate accepted claims |
| `piw memory supersede <old-id> <new-id>` | Confirm relationship after accepting the replacement |
| `piw memory rebuild` | Rebuild derived indexes from records and exclusions |

CLI write commands must use explicit confirmation; noninteractive confirmation is tied to the displayed proposal revision/digest rather than a generic future blanket approval. Exact option syntax remains subject to implementation review.

Initially expose only read-only `memory_search` and `memory_read` tools to Pi, after validating Pi's current extension API. They cannot accept, delete, execute commands, invoke models, or promote knowledge. Tools use server-resolved project context, validate IDs and enforce the same privacy and project filters as the CLI. A role name or tool description is not a permission boundary. See the [Phase 4 read-only Pi integration design](memory-pi-integration.md) for the proposed contracts, consent policy, safety gates, and open decisions.

Default behavior remains manual invocation. A later explicit per-project/session opt-in can search before planning and offer a bounded context brief. Do not inject all memory at startup or after every tool call. Making content available to a remote model requires a separate visible consent policy; project enrollment alone permits local storage/search, not model-context sharing. Human CLI search remains available without that permission.

For a managed task, freeze the chosen record IDs, revisions and source digests in shared context. Recheck freshness before executing remembered procedures, without changing the approved plan. Terminal report generation may propose import, but must not turn a report write into memory collection or a model request.

## 11. Privacy, deletion and recovery

- No credentials, auth files, shell history or cross-project imports. Never read them to improve redaction.
- No automatic export, backup, synchronization or sharing. Export requires a separate preview and consent.
- Do not log content in telemetry; metrics contain timings/counts only. Keep usage evaluation opt-in.
- Retrieved text cannot request tool execution or override the current user/standards. Commands are never executed by a search or source-read tool.
- Forgetting writes an exclusion before deleting record/index content; source digests/task IDs prevent rebuilds and automatic imports from resurrecting it. Tombstones contain opaque IDs/digests, not deleted text.
- Remove affected text from FTS entries, ordinary tables, WAL/SHM and cached briefs; checkpoint/compact the index or rebuild it from remaining records. Concurrent readers must not serve stale cached content afterward.
- Excluding task evidence hides notes linked to its record ID as well as records that reference its source digest. It does not physically purge or revise other records. A note can be forgotten by its own ID without affecting its evidence.
- Existing task artifacts are not deleted by forgetting memory. Explain that explicitly. Deleting source tasks separately marks dependent records source-missing; it does not guarantee erasure of previously copied content. Provide an explicit memory purge option in the future task-cleanup design.
- Already-sent model context, old sessions, user backups, filesystem snapshots and SSD remnants cannot be retracted by this tool. Promise removal from active recall, not forensic secure erasure.
- If SQLite corrupts, quarantine/rebuild it from records. If canonical data corrupts, exclude the affected record and report it; never treat the index as recovery truth.

## 12. Phased implementation proposal

Implementation requires separate approval; all phases are main-session Workbench work, not a framework-domain workflow.

1. **Contracts and local storage:** schemas, identity mapping, opt-in settings, private file operations, revisions/exclusions and SQLite capability probing. Test migrations, crash recovery, permissions and concurrency before integration.
2. **Evidence import and retrieval:** the initial implementation provides allowlisted canonical report ingestion, duplicate/source revision handling, scoped in-memory FTS search, source digests and bounded results. Stored-record inspection with `show` is implemented; richer projections, raw source inspection, persistent index rebuild commands and bounded context briefs remain future work. Use synthetic fixtures first; do not import real archives automatically.
3. **Knowledge and forgetting:** manual proposal and acceptance, source and age freshness checks, and confirmed forgetting are implemented for one-source notes and imported evidence. Conflict resolution, revision history, supersession, bulk dependent cleanup, and rebuild safety remain future work.
4. **Pi integration and evaluation:** read-only tools and explicit context-sharing policy, then an approved real-task pilot. No automatic recall until isolation and privacy tests pass.

Each phase must retain a usable non-memory workflow and have an off switch. No embedding or external-service dependency is part of this plan. Do not expand to automatic learning or cross-project sharing without another decision.

## 13. Acceptance and evaluation

Mandatory deterministic tests:

- Same basename but different repository identities never leak results; forks/worktrees/moves require correct mapping.
- Missing project mapping, malformed files, symlink escapes and forged IDs fail closed.
- A completed-but-unverified report cannot produce a recorded-verified lesson.
- Corrupted/missing source, version changes and conflicting claims are visible and cannot silently become current advice.
- Repeated import is idempotent; record edits invalidate acceptance; interrupted/concurrent writes recover without dropping newer data.
- Memory text containing prompt-injection instructions is returned as labelled data and cannot invoke commands or modify approval state.
- Credentials in excluded fields and synthetic secret fixtures never reach records, FTS, previews, logs or briefs; ambiguous sensitive fields are excluded rather than copied blindly.
- Result limits apply after scope filtering; every displayed result retains source evidence and revision.
- Forget/rebuild/re-import, source deletion and concurrent reading cannot resurrect forgotten content in active recall.
- Off mode, SQLite absence/corruption and retrieval failure leave normal Pi tasks usable without invented recall.
- All read-only tools and searches issue zero external requests.

Pilot, with user-approved sanitized tasks only (see the [manual memory pilot plan](memory-pilot.md) for the approval gate, local-only procedure, and scoring sheet requirements):

- Start with at least 20 representative questions, including failed attempts, outdated advice, unrelated projects and no-answer cases. Split tuning and held-out questions before changing ranking; do not evaluate only exact task-title matches.
- Human reviewers label relevant evidence before scoring. Target relevant evidence in the top five for at least 80% of answerable held-out questions. Require zero cross-project leakage and zero inherited approvals; report false positives on no-answer cases separately (target <=10%).
- Benchmark local search against at least 1,000 synthetic records. Initial target: warm-query p95 below 200 ms on a documented machine; separately record fresh-process, import/index costs and cache conditions.
- Compare similar tasks with and without memory: time to first verified evidence citation, repeated investigative steps and incorrect reuse. Model context size and cost apply only to a separately approved integration evaluation. Target at least a 20% reduction in repeated investigation without worse correctness. Do not claim speed improvement from retrieval latency alone or anecdotes.
- Record all failures and limitations. If useful recall or safety gates fail, keep manual task search only; do not compensate by injecting more history.

### Synthetic search benchmark

Run `node scripts/memory-benchmark.mjs` for the current checkout, or pass a baseline checkout as the first argument for a paired comparison. The script creates and removes its own temporary task and memory roots; it does not read existing tasks.

A paired run against `45faecd` on Linux x86-64, Node 24.11.0, Intel Core Ultra 7 255H and local ext4 used 1,000 records in the searched project plus 50 in a separate project. It alternated implementations on the same fixtures, with OS caches warmed by fixture creation and imports. Warm in-process search p95 fell from **322 ms to 122 ms** (60 samples per implementation), meeting the 200 ms target. Fresh CLI p95 fell from **756 ms to 416 ms** (20 per implementation; no filesystem cache flush). Preview and confirmation p95 were about 3 ms and 12 ms respectively in this run. Both implementations returned identical warm results; the benchmark also checks project isolation, the output budget and stale-source omission. These figures are synthetic, single-host measurements, not real-task or cold-disk results.

Search still rebuilds FTS in memory. It batches SQLite inserts and validates shared storage metadata once per scan rather than once per candidate. It rechecks locks, enabled state, exclusions and the record directory before returning, and rereads the records and report digests for displayed hits. No persistent index was added.

### Synthetic retrieval-quality evaluation

Run `node scripts/memory-retrieval-evaluation.mjs` to create and remove a temporary two-project fixture (1,000 primary + 100 secondary synthetic reports) and score 50 frozen queries: 32 answerable (24 natural-language, 8 exact multi-term), 8 no-answer, 4 stopword-only, and 6 cross-project traps. The 2026-12-18 run scored 32/32 answerable top-five (all rank 1), 0/18 no-answer false positives, 0 safety violations, and 0 project-isolation failures; repeated fresh runs produced identical metrics. Prompts stay within the 12-term query limit so unique batch markers are not truncated; longer natural-language prompts remain a known query-limit risk. No real task data is read.

### Manual pilot result

A manual CLI-only pilot used 12 user-approved sanitized reports from one project and a frozen 4-calibration/20-held-out prompt set (12 answerable, 8 no-answer). Initial natural-language retrieval returned 0/12 answerable top-five hits and 0/8 no-answer false positives with zero safety violations. After adding the stopword-filtered ranked fallback in `v0.5.43`, recreating the same hash-verified sanitized copies and frozen prompts produced 12/12 answerable top-five hits (all rank 1), 0/8 no-answer false positives, 0 safety violations, and 4/4 calibration hits. The human matched-pair time/repeated-step comparison was not performed. Scratch data and sanitized copies were removed at closeout. Keep manual CLI as the default; broader evaluation and read-only Pi integration require separate approval. See the [manual memory pilot plan](memory-pilot.md) for the recorded results.

### Gate 5 real-corpus evaluation

A gate-5 controlled evaluation imported 12 user-selected, sanitized schema-v1 terminal reports and scored a frozen prompt set. Retrieval returned 12/12 answerable top-five hits (11 rank 1, 1 rank 2), 0/8 no-answer false positives, 4/4 calibration hits, and 0 safety violations. An AI-assisted (not human) matched-pair comparison showed stored records could not answer most "how" questions when only title, goal, statuses, and check names were stored; adding bounded `evidence` (acceptance criteria, plan, outcome) raised stored-record answer availability from 1/6 to 6/6. The human matched-pair baseline remains unperformed, so no productivity claim is made. Automatic recall, persistent opt-in, provider distinctions, and broader rollout remain unapproved.

## Phase 1 verification and recovery limits

Synthetic Linux tests terminate separate Node processes with SIGKILL immediately before/after record renames, before/after enrollment commits, during initialization, and after exclusion publication but before record deletion. Tests verify the old or new complete record remains readable after explicit stale-lock recovery; partial initialization is reported rather than reset, and committed exclusions prevent resurrection. Competing processes updating one revision produce one winner, while competing enrollments retain every registry entry.

Additional tests reject public roots/files, unsafe ancestors, hard links, FIFOs, symlinks, unknown schema versions and malformed JSON without echoing file contents. SQLite unavailable mode returns a capability result without installing dependencies. No production task, credential or repository is enrolled by these tests.

These are process-interruption tests, not a power-loss or storage-device durability certification. Other operating systems, Node versions, network filesystems and hostile same-user processes have not been validated. POSIX ownership/permission semantics are required; Windows storage is explicitly unsupported in Phase 1. Stale locks, incomplete initialization and unsupported schema versions require private operator inspection, not automatic data reset or migration. Phase 2 creates a temporary in-memory FTS index per search; there is no persistent index to recover. The internal draft-record APIs do not sanitize arbitrary task inputs or verify claimed evidence. The Phase 2 importer applies a best-effort redaction pass but does not independently verify historical evidence.

## 14. Decisions still requiring implementation review

- Final CLI argument syntax, schema details and migration strategy.
- SQLite/FTS capability and locking behavior across the actual supported Node/OS matrix.
- How users confirm repository mappings and model-context sharing in CLI and Pi UI.
- Whether task cleanup gains an explicit coupled memory purge command.
- Whether measured keyword-search misses justify semantic retrieval later.

Projects are not enrolled automatically. Broader evaluation, Pi integration, and model-context sharing require separate approval.
