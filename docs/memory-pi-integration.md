# Phase 4 design: read-only Pi memory integration

**Status: proposed design only. No runtime code, Pi configuration, or memory policy is implemented by this document.** Manual CLI search remains the default. Automatic recall and model-context sharing remain off.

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
{ "query": "string (1-200 chars)", "limit": "optional integer 1-5" }
```

Behavior:

- Resolve the project server-side from the session working directory (section 4); fail closed if not exactly one enrolled project matches.
- Enforce memory enabled, readable project, no writer lock, and SQLite FTS5 availability through the existing search path.
- Return at most `limit` (default 5) bounded results containing record ID, revision, title, bounded excerpt, evidence status, review state, source status, and source citation (task ID/artifact/digest/recorded date).
- Preserve the existing excerpt/response byte limits; never include raw report fields, omitted source content, or other projects.
- If the source became stale/missing or the project is disabled, return the existing warning/error behavior rather than stale hits.

### `memory_read`

Input:

```json
{ "recordId": "UUID string" }
```

Behavior:

- Resolve the project server-side; validate the record belongs to that project and is not excluded.
- Return a bounded stored excerpt, revision, kind, provenance, review/evidence status, and source status/freshness.
- Do not read or print raw report files; use the existing stored-record show path.
- Missing, excluded, malformed, or other-project records fail closed with a bounded error.

## 4. Project resolution

- Resolve the active working directory from `ctx.cwd` through the same repository identity inspection used by `piw memory inspect` (repository root/common Git identity/remote).
- Match only against explicitly enrolled projects in the configured memory store; never infer a project from task-folder labels or a model argument.
- If the working directory is unenrolled, not a repository, or matches zero/multiple projects, fail closed with an explanation and suggest manual `piw memory inspect`/`init` or CLI search.
- Re-resolve on session working-directory changes/resume; do not cache a project across a cwd change.
- Worktree/subdirectory behavior must be specified and tested: exact identity rules only, with ambiguous mappings failing closed rather than guessing.

## 5. Opt-in, activation, and model-context sharing

- **Default:** tools are inactive and absent from the model tool set; no startup, turn-boundary, or per-tool-call memory injection occurs.
- **Activation:** explicit per-session command/UI action, with visible confirmation of the target project and tool names. A new session starts inactive. Persisting a per-project preference requires separate explicit choice and must still show the active-project scope.
- **Separate sharing consent:** activating tools inherently means a model-invoked tool result may be sent to the active model provider. Before activation, show a clear notice that retrieved excerpts will enter the model conversation and may be sent to that provider; require explicit confirmation. Project enrollment or trust alone never grants this.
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

## 7. Test and evaluation gates

Automated tests required before any implementation is enabled:

1. Tool availability is default-off; project/trust/enrollment alone does not activate tools or sharing.
2. Explicit session activation requires visible consent; new session resets; off switch removes tools immediately.
3. Server project resolution rejects unenrolled, ambiguous, and non-repository cwd; cwd changes re-resolve; tool input cannot override project/path.
4. `memory_search`/`memory_read` match CLI scoping, disabled/writer-lock/SQLite, stale/missing source, exclusion, bounds, and freshness outcomes.
5. Cross-project leakage attempts via `recordId` or query return no other-project data.
6. Prompt-injection text is returned as data only; no tool execution, approval mutation, or permission change.
7. No write/mutation/network/command-execution path is reachable from either tool.
8. Output budgets and truncation flags hold for Unicode and oversized inputs; malformed input fails closed.
9. No automatic injection hooks exist on startup/turn/tool lifecycle; only direct model-invoked tool calls after consent.
10. Provider/consent tests verify sharing notice, revocation, session reset, and failure without memory.
11. Manual CLI workflows and existing response/search semantics remain unchanged when tools are off.
12. Human baseline/real-task evaluation or a separately approved evaluation confirms usefulness before broader rollout; synthetic metrics alone are not sufficient for enabling automatic recall.

## 8. Phased implementation and approval gates

Each gate requires a separate explicit approval; this design authorizes none of them.

1. **Design approval:** review this document and resolve open decisions.
2. **Shared read-only service extraction (optional):** expose existing search/show logic as tested server functions without behavior changes; no Pi extension.
3. **Pi extension tool registration, default inactive:** implement tool schemas, server project resolution, bounds, and fail-closed behavior; keep tools absent/off by default in tests.
4. **Explicit activation/consent UX:** add per-session activation, visible sharing notice, off switch, and tests; no automatic recall or startup injection.
5. **Controlled evaluation:** run approved local/sanitized evaluation of model tool calls, output budgets, and safety; no real sensitive data without explicit scope.
6. **Further policy decision:** decide whether automatic recall, persistent per-project opt-in, local/remote provider distinctions, or any broader rollout is warranted. Each needs new approval.

## 9. Open decisions

- Where per-project/session activation state lives, its lifetime, and how revocation is audited locally.
- Whether local model providers still require the same visible sharing notice (conservative default: yes for any model provider until explicitly distinguished).
- Exact tool input/output fields, truncation metadata, and whether `limit` is exposed to the model or fixed to 5.
- Git worktree/subdirectory mapping policy and behavior for non-Git workspaces or monorepos.
- Whether tool-use telemetry/logging is allowed, what is redacted, and retention limits.
- Whether human baseline/real-task evaluation must pass before gate 3 or can wait until gate 5.
- Whether to implement shared service extraction separately from Pi extension registration.

## 10. Acceptance checklist for this design

- [x] Read-only tool contracts, server project resolution, bounds, provenance/freshness, and no-write/no-execute boundaries are defined.
- [x] Default-off activation, explicit per-session opt-in, separate model-context sharing consent, off switch, and failure behavior are defined.
- [x] Safety invariants and test gates cover isolation, injection-as-data, stale/missing/disabled/lock/SQLite failures, bounds, and zero external requests.
- [x] Phased implementation gates and open decisions are recorded.
- [x] No runtime or Pi configuration changes are part of this design task.
