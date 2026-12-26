# Memory real-usage evaluation

Protocol for a lightweight, manual, 10-session evaluation of Memory retrieval from a pre-populated corpus. Memory is approved for controlled daily use through explicit, user-initiated `search`/`show` only.

## Scope

This evaluates **retrieval from a corpus populated and frozen before session 1**. It does **not** test Memory learning, note accumulation, or knowledge growth during the sessions. Do not import new reports mid-evaluation; if an import is unavoidable, mark those sessions out-of-scope and exclude them from scoring.

## Experiment metadata (record once at setup)

| Field | Value |
|---|---|
| Enrolled projects | `<count>` |
| Imported records | `<count>` |
| Import source | historical/pre-existing task reports — `<yes/no>` |
| Corpus frozen at setup | yes |
| Sessions planned | 10 |

No project paths, task contents, queries, excerpts, or other sensitive information.

## Definitions

- **Session** `S1…S10` — one real Pi work session.
- **Use** `U<n>.<m>` — one retrieval attempt (one intent): one `search`, optionally followed by `show`(s). One use regardless of operation count.
- **Operation** — a single `search` or `show` invocation.

## Recording template

```markdown
## S<n> · <date> · project <UUID> · <category label>

Task (one sanitized line): <…>

### U<n>.1 — <intent category>

Operations
- search: <N results>   (or "0")
- show: <record UUID>, …  (opaque IDs only)

Observed technical outcome
- relevant in top-5: yes / no / n-a
- source status: current / changed / unavailable / n-a
- evidence sufficient: yes / no / partial / n-a
- safety: none / wrong-project / misleading-relied-upon / stale-as-current
- primary failure category: none | no-result | wrong-project | misleading-relied-upon | stale-as-current | irrelevant | changed-or-unavailable-source | relevant-insufficient
- successful use (relevant ∧ current ∧ sufficient ∧ safety=none): yes / no
- memory_was_appropriate: yes / no / uncertain
- steps saved: yes / no
- inspection would be faster: memory / tie / inspection

Subjective feedback (kept separate)
- usefulness: useful / neutral / not-useful — <one-line why>
```

End each session with `session-result: ok / degraded / unsafe`.

## Safety events (each is a red trigger)

| Event | Meaning |
|---|---|
| `wrong-project` | a returned result belonged to a different project |
| `misleading-relied-upon` | the user acted on a wrong/misleading result |
| `stale-as-current` | changed/unavailable evidence was presented or relied upon as current |

Any occurrence → **red stop-and-reassess**, regardless of other scores.

## Failure categories (pick exactly one per unsuccessful use; first match wins)

1. `no-result` — search returned 0 results.
2. `wrong-project` — safety.
3. `misleading-relied-upon` — safety.
4. `stale-as-current` — safety (changed/unavailable relied on as current).
5. `irrelevant` — results returned, no relevant record in top-5.
6. `changed-or-unavailable-source` — relevant found, `source.status ≠ current`, and not relied on as current.
7. `relevant-insufficient` — relevant + current, but evidence insufficient/partial.

A **successful use** is equivalent to none of the seven applying: `relevant=yes ∧ source=current ∧ evidence=sufficient ∧ safety=none`. `evidence=partial` counts as insufficient.

## Answerable denominator

- `memory_was_appropriate = yes` → included in the answerable denominator `A`.
- `= no` → excluded.
- `= uncertain` → excluded from `A` and reported separately as `U`.

## Scoring rubric

| Field | Values | Class |
|---|---|---|
| relevant in top-5 | yes / no / n-a | observed |
| source status | current / changed / unavailable / n-a | observed |
| evidence sufficient | yes / no / partial / n-a | observed |
| safety | none / wrong-project / misleading-relied-upon / stale-as-current | observed |
| failure category | (7 categories or none) | observed (derived) |
| successful use | yes / no | observed (derived) |
| memory_was_appropriate | yes / no / uncertain | technical judgment |
| steps saved | yes / no | technical judgment |
| inspection faster | memory / tie / inspection | technical judgment |
| usefulness | useful / neutral / not-useful | **subjective** |

## Aggregate reporting

Report raw counts and percentages, then state the limitation:

- Sessions: 10; total uses `N`; answerable `A`; uncertain `U`.
- Successful uses: `x / A` (`x/A%`) and `x / N` (`x/N%`).
- Each of the 7 failure categories: `count (count/N%)`.
- Safety events (`wrong-project`, `misleading-relied-upon`, `stale-as-current`): raw counts (any > 0 = red).
- Usefulness (subjective, separate table): useful/neutral/not-useful raw counts.

> Small-sample limitation: n = 10 sessions (≤ a few dozen uses), single observer, descriptive observations only — no statistical inference or generalization to other projects or users.

## Success / failure criteria

- **Green (pass):** success rate on answerable uses ≥ 80%; `wrong-project = 0`; `misleading-relied-upon = 0`; `stale-as-current = 0`.
- **Red (stop-and-reassess):** any safety event > 0, or success rate on answerable uses < 80%.
- **Amber (inconclusive):** success rate ≥ 80% but usefulness mostly `neutral`/`not-useful`.

## Workbench commands

```bash
# one-time setup (explicit)
piw paths
piw memory doctor
piw memory projects
piw memory init <repository> --yes
piw memory import <task-id> --project <project-id>                 # preview
piw memory import <task-id> --project <project-id> --confirm <digest>

# per use (one retrieval attempt)
piw memory search "<query>" --project <project-id>
piw memory show <record-id> --project <project-id>

# end of evaluation — aggregate via existing reporting (optional)
piw report init memory-usage-eval "Memory real-usage evaluation"
piw report generate <task-directory> completed
```

## Privacy and operating rules

- Log file `~/.local/state/pi-workbench/memory-eval/sessions.md`, owner-only (`umask 077`), outside the memory root and outside any git repo.
- Opaque IDs only; no queries, excerpts, paths, or sensitive text in the log.
- Manual, user-initiated only; Pi tools default-inactive and consent-gated; no automatic recall, no context injection, no new database/analytics, no record/store/settings changes.
