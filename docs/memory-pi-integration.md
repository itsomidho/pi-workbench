# Phase 4 design: read-only Pi memory integration

**Status: design approved; implementation gates 2-4 are tracked separately (shared read-only service, default-inactive tools, session consent UX). Gate 5 controlled evaluation is complete (real-sanitized-corpus retrieval plus the deterministic mock-provider model path); automatic recall, persistent opt-in, provider distinctions, and broader rollout remain unapproved.** Manual CLI search remains the default, memory tools are inactive until explicit per-session consent, and automatic recall remains off.

## Workbench commands

This design adds no new CLI commands. Until a separate implementation approval, manual memory workflows use the existing commands:

| Command | Purpose |
| --- | --- |
| `piw memory search <query> --project <project-id>` | Manual local search. |
| `piw memory show <record-id> --project <project-id>` | Inspect a stored record and source status. |
| `piw memory doctor` | Check storage and SQLite/FTS5 capability. |

The proposed `memory_search` and `memory_read` Pi tools are design-only and are not implemented or active by default.

## 1. Scope

This design covers a future, explicitly enabled read-only Pi integration for local task memory:

- Two read-only tools: `memory_search` and `memory_read`.
- Server-resolved project context; never a model-supplied project ID or path.
- Default-off activation, explicit per-session consent, and a visible off switch.
- A separate consent boundary for sending retrieved memory text to a model provider.
- Safety invariants, failure behavior, and phased approval gates.

Out of scope: writes/imports/acceptance/forgetting through Pi tools, command execution from remembered text, automatic recall, startup/background context injection, semantic embeddings, external services, and cross-project sharing. Existing CLI commands and storage semantics stay unchanged.

## 2. Existing constraints and API facts

- `docs/memory-design.md` section 10 requires read-only tools, server-resolved project context, the same privacy/project filters as the CLI, no write/accept/delete/execute/promote operations, manual default, explicit opt-in, and separate model-context consent.
- Pi extensions register custom tools with `pi.registerTool()` and can keep them inactive until explicitly activated; extensions receive `ctx.cwd`, session state, trust state, and UI helpers. Exact activation API usage and behavior must be validated during the implementation gate.
- Existing Workbench extensions register tools and commands without granting memory mutation capabilities.
- The local memory implementation already has bounded, project-scoped search/show paths with source revalidation, exclusions, disabled/writer-lock/SQLITE checks, and response budgets. The integration must reuse those invariants rather than bypass them with filesystem or shell access.

## 3. Read-only tool contracts

Common rules for both tools:

- Input is validated against a strict schema; unknown fields are rejected.
- The tool cannot accept a project ID, repository path, file path, record revision override, or raw report source.
- Output is JSON-shaped data with explicit provenance, freshness/source status, and the warning that historical evidence is untrusted data and not execution approval.
- Results are bounded before return; truncation is explicit.
- Tools never write memory files, create notes, import reports, call network/model APIs, execute commands, or change approvals/standards.
- On any storage/capability/scope failure, return an actionable error and no invented results; ordinary Pi work continues.

### `memory_search`

Input:

```json
{ "query": "string (1-200 chars)" }
```

Behavior:

- Resolve the project server-side from the session working directory (section 4); fail closed if not exactly one enrolled project matches.
- Enforce memory enabled, readable project, no writer lock, and SQLite FTS5 availability through the existing search path.
- Return at most 5 bounded results; the model cannot override the limit. Each result contains record ID, revision, title, bounded excerpt, evidence status, review state, source status, and source citation (task ID/artifact/digest/recorded date), plus explicit truncation/warnings.
- Preserve existing bounds: search uses the existing excerpt limit and 4,000-byte compact response cap; read reuses show bounds (1,200 UTF-16 code unit excerpt, 16 KiB compact response cap). Never include raw report fields, omitted source content, or other projects.
- If the source became stale/missing or the project is disabled, return the existing warning/error behavior rather than stale hits.

### `memory_read`

Input:

```json
{ "recordId": "UUID string" }
```

Behavior:

- Resolve the project server-side; validate the record belongs to that project and is not excluded.
- Return a bounded stored excerpt, revision, kind, provenance, review/evidence status, and source status/freshness using the existing `show` bounds.
- Do not read or print raw report files; use the existing stored-record show path.
- Missing, excluded, malformed, or other-project records fail closed with a bounded error.

## 4. Project resolution

- Resolve the active working directory from `ctx.cwd` through the same repository identity inspection used by `piw memory inspect` (repository root/common Git identity/remote).
- Match only against explicitly enrolled projects in the configured memory store; never infer a project from task-folder labels or a model argument.
- If the working directory is unenrolled, not a repository, or matches zero/multiple projects, fail closed with an explanation and suggest manual `piw memory inspect`/`init` or CLI search.
- Re-resolve on session working-directory changes/resume; do not cache a project across a cwd change.
- Resolve through `inspectRepository(ctx.cwd)` so subdirectories resolve through repository root/common identity and worktrees share the enrolled common identity only. Non-Git workspaces, unenrolled roots, and ambiguous/multiple matches fail closed. A monorepo is one repository identity unless a future approved policy maps components separately.

## 5. Opt-in, activation, and model-context sharing

- **Default:** tools are inactive and absent from the model tool set; no startup, turn-boundary, or per-tool-call memory injection occurs.
- **Activation:** explicit per-session command/UI action held in session memory only, with visible confirmation of target project and tool names. New, resumed, or restarted sessions start inactive. Persistent per-project opt-in is deferred to gate 6 with separate explicit approval and must show the active-project scope.
- **Separate sharing consent:** activating tools inherently means a model-invoked tool result may be sent to the active model provider. Show a visible notice that retrieved excerpts enter the model conversation and may be sent to that provider; require explicit confirmation for every provider, including local providers, until a separately approved provider-trust distinction exists. Project enrollment or trust alone never grants this.
- **Audit:** local-only session metadata entries (tool name, project ID, timestamp, result count/status) may be recorded through Pi's local-only session entry mechanism; query text, excerpts, record IDs, and source content are never logged. No persistent content logs or external telemetry.
- **Off switch:** disabling tools removes them from the active tool set immediately and restores default non-injection behavior. Disabling memory storage remains an additional independent control.
- **Revocation:** a session can disable sharing/tools without deleting stored memory; forgetting memory remains a separate confirmed CLI action.
- **No hidden injection:** do not automatically search before planning, attach memory to system prompts, inject after tool calls, or share memory with nested/advisor/model calls.
- **Identity/role boundary:** role profiles or tool descriptions are not permission boundaries; the server-side tool implementation enforces all read/scope checks.

## 6. Safety invariants

- Project isolation: no result from another project; wrong/ambiguous/unenrolled cwd fails closed.
- Data-only evidence: remembered text is labelled untrusted historical evidence and cannot invoke commands, modify approvals, or change tool permissions.
- Source truth: stale/changed/missing sources follow the existing omit/warn rules; completion is never promoted to verified knowledge.
- Failure isolation: disabled memory, active/stale writer lock, missing SQLite/FTS5, malformed store, and locked paths fail with bounded errors; no partial or fabricated recall.
- Privacy: no raw report fields, commands, results, or credentials; best-effort redaction limitations remain visible.
- Bounds: enforce result count, excerpt length, and response byte budget at the server boundary before returning to the model.
- No side effects: read-only tools cannot mutate memory, tasks, reports, standards, approvals, or Pi settings (other than the explicit activation/off-switch action owned by the user).
- No external requests: tools perform no fetch/network/model calls and do not execute remembered commands.
- No content logging: never log query text, excerpts, record IDs, or source content; only local session metadata audit is allowed, with no external telemetry.

## 7. Test and evaluation gates

Automated tests required before any implementation is enabled:

1. Tool availability is default-off; project/trust/enrollment alone does not activate tools or sharing.
2. Explicit session activation requires visible consent; new session resets; off switch removes tools immediately.
3. Server project resolution rejects unenrolled, ambiguous, non-Git, and non-repository cwd; worktrees/subdirectories resolve through `inspectRepository`; monorepos stay one repository identity; cwd changes re-resolve; tool input cannot override project/path.
4. `memory_search`/`memory_read` match CLI scoping, disabled/writer-lock/SQLite, stale/missing source, exclusion, bounds, and freshness outcomes.
5. Cross-project leakage attempts via `recordId` or query return no other-project data.
6. Prompt-injection text is returned as data only; no tool execution, approval mutation, or permission change.
7. No write/mutation/network/command-execution path is reachable from either tool.
8. Output budgets and truncation flags hold for Unicode and oversized inputs; malformed input fails closed.
9. No automatic injection hooks exist on startup/turn/tool lifecycle; only direct model-invoked tool calls after consent.
10. Provider/consent tests verify sharing notice, revocation, session reset, and failure without memory.
11. Manual CLI workflows and existing response/search semantics remain unchanged when tools are off.
12. Human baseline or a separately approved real-sanitized-corpus evaluation confirms usefulness before gate 5 controlled model evaluation or user-facing enablement; synthetic metrics alone are not sufficient for enabling automatic recall.
13. No content logs or external telemetry are emitted; any local audit metadata is bounded and contains no query/excerpt/record/source content.

## 8. Phased implementation and approval gates

Each gate requires a separate explicit approval; this design authorizes none of them. Gates 2-4 were implemented in separate approved tasks; gate 5 (controlled evaluation) is complete; gate 6 and later policy decisions remain unapproved.

1. **Design approval:** review this document and resolve open decisions.
2. **Shared read-only service extraction (separate approval when code changes):** expose existing search/show logic as tested server functions without behavior changes; no Pi extension. If reuse requires no extraction, document that and skip with explicit approval.
3. **Pi extension tool registration, default inactive:** implement tool schemas, server project resolution, bounds, and fail-closed behavior; keep tools absent/off by default in tests.
4. **Explicit activation/consent UX:** add session-only activation, visible sharing notice for every provider, off switch, local metadata audit, and tests; no automatic recall or startup injection.
5. **Controlled evaluation:** requires human baseline or an approved real-sanitized-corpus evaluation before controlled model evaluation or user-facing enablement; run approved local/sanitized evaluation of tool calls, output budgets, and safety; no real sensitive data without explicit scope.
6. **Further policy decision:** decide whether automatic recall, persistent per-project opt-in, local/remote provider distinctions, or any broader rollout is warranted. Each needs new approval.

## 9. Resolved decisions

- **Activation state:** session-only in-memory activation; new/resumed/restarted sessions start inactive. Local-only session metadata audit is allowed without content. Persistent per-project opt-in is deferred to gate 6 with separate approval.
- **Provider notice:** the same visible sharing notice is required for all model providers, including local ones, until a separately approved provider-trust distinction exists.
- **Tool schema and bounds:** `memory_search` accepts only `{query}` with a fixed limit of 5; `memory_read` accepts only `{recordId}`. Reuse existing search/show bounds with explicit truncation/warnings; the model cannot set limits.
- **Project resolution:** resolve via `inspectRepository(ctx.cwd)` and enrolled identity only; subdirectories and worktrees follow repository/common identity; a monorepo is one identity; non-Git/unenrolled/ambiguous cases fail closed.
- **Logging/telemetry:** no query, excerpt, record-ID, or source-content logging and no external telemetry; only bounded local session metadata audit is allowed.
- **Human/real-task evaluation timing:** not required for gate 3 default-inactive registration; required before gate 5 controlled model evaluation or any user-facing enablement.
- **Shared extraction:** implement gate 2 separately when code changes; skip only with explicit approval and documented reuse of existing functions.

No blocking open decisions remain for gate 2 or gate 3. Persistent opt-in, provider distinctions, automatic recall, and broader rollout remain later-gate decisions requiring separate approval.

## 10. Acceptance checklist for this design

- [x] Read-only tool contracts, server project resolution, bounds, provenance/freshness, and no-write/no-execute boundaries are defined.
- [x] Default-off activation, explicit per-session opt-in, separate model-context sharing consent, off switch, and failure behavior are defined.
- [x] Safety invariants and test gates cover isolation, injection-as-data, stale/missing/disabled/lock/SQLite failures, bounds, and zero external requests.
- [x] Phased implementation gates and open decisions are recorded.
- [x] No runtime or Pi configuration changes are part of this design task.
