# Changelog

## 0.5.46 - 2026-12-26

- Document that the Phase 4 memory gate 5 controlled evaluation is complete, including the real-sanitized-corpus retrieval results and the `evidence`-depth improvement, in the memory design and Pi-integration docs.
- Add the Memory real-usage evaluation protocol (`docs/memory-usage-evaluation.md`) for a manual 10-session retrieval evaluation, and link it from the README.

## 0.5.45 - 2026-12-26

- Resolve Phase 4 memory integration design decisions and document the phased approval gates for read-only Pi memory.
- Extract a shared Pi-independent read-only memory service that resolves project context from the working directory and fails closed for non-Git, unenrolled, ambiguous, disabled, and locked states.
- Register default-inactive, read-only `memory_search` and `memory_read` Pi tools with strict schemas, cwd-based project resolution, bounded outputs, and safe errors.
- Add per-session `/memory-tools on|off` consent UX with a visible provider notice, session reset, and metadata-only audit; automatic recall and model-context sharing stay disabled.
- Add a deterministic mock-provider evaluation of the real Pi tool-call path covering inactive/forced-activation refusal, consent activation, bounded search/read, and the off switch.
- Store bounded, structured acceptance criteria, plan, and outcome (`evidence`) in imported task evidence so `memory show` returns the stored criteria, plan, and outcome alongside the summary, while preserving privacy, project isolation, and read-only boundaries.
- Harden memory evidence compatibility and output-budget tests: legacy and enriched records across read/search/show, a schema regression guard, and show failing closed at the 16 KiB budget under escaping.

## 0.5.44 - 2026-12-18

- Add a deterministic synthetic retrieval evaluation for local memory search across two synthetic projects, and record the passing evaluation result and 12-term prompt-limit risk in the memory design.
- Keep fallback content terms from the full query after stopword filtering and deduplication before the 12-term budget, preserving trailing terms in long natural-language queries while exact matching stays bounded.
- Add the Phase 4 read-only Pi memory integration design covering tool contracts, project resolution, opt-in/context-sharing consent, safety test gates, and phased approvals.

## 0.5.43 - 2026-12-18

- Add ranked fallback for natural-language local memory search: try exact all-term matching first, then retry with common stopwords removed using any remaining term, ranked by BM25 while preserving project scoping, source revalidation, and response limits.

## 0.5.42 - 2026-12-14

- Quote the Figma skill's colon-containing argument hint so skill frontmatter parses without warnings, and clarify its task/brief placeholders.

## 0.5.41 - 2026-12-13

- Add complete Figma workflow modes and automatic Think routing for Figma design, editing, synchronization, and UI implementation tasks.

## 0.5.40 - 2026-12-13

- Fix the consumer lifecycle fixture to execute Pi's shell launcher directly during installer and update integration tests.

## 0.5.39 - 2026-12-12

- Name the structural cause in model-capability policy errors (field, capability or provider/model) without echoing file contents, and point to `piw model-capabilities validate` plus a Workbench reload instead of a generic failure.

## 0.5.38 - 2026-12-11

- Document how to treat intermittent organization or trial providers: keep mandatory floors satisfiable by stable providers and let opportunistic models win through tier preference instead of gating a capability.

## 0.5.37 - 2026-12-11

- Add `piw model-capabilities floors [path]` to print the enforced quality floor per capability and complexity, using the same resolver as routing and marking per-capability overrides.

## 0.5.36 - 2026-12-11

- Allow `routing.complexity.<level>.minTierByCapability` so one capability can use a lower floor at a complexity level without weakening other capabilities or the top-level capability floor.

## 0.5.35 - 2026-12-09

- Add opt-in, provider-neutral economic routing: version-2 policy modes (`quality`, `balanced`, `economy`), role/capability and complexity quality floors, and catalog-based cost comparison.
- Separate estimated USD cost from native quota membership. Trusted extensions publish bounded, expiring quota snapshots over an acknowledged event bridge; shared groups span models and providers. No live provider integration is bundled.
- Let `piw model-capabilities init` opt into version-2 economic routing, capability floors and quota groups, re-prompting on invalid answers instead of saving a policy the runtime would reject.
- Validate routing policy through one strict, versioned CLI/runtime parser, and expose the last economic decision through `router_status` and `/router-status`.
- Freeze turn requirements across continuations and retries, and stop rather than silently switch models when a sticky selection is no longer approved.
- Reject previously ignored unknown policy versions and fields instead of silently dropping them; unsupported version-1 settings must be removed before upgrade.

## 0.5.34 - 2026-12-07

- Reuse one validated router policy snapshot per request and Advisor invocation, preserving fresh validation on retries and continuations without a cross-request cache.
- Add router policy read-count/freshness regressions and a network-free synthetic benchmark with documented before/after results.

## 0.5.33 - 2026-12-05

- Start Pi with bare `piw` or direct Pi flags such as `piw --list-models`. Keep `piw run` as a compatibility alias and Workbench subcommands unchanged.
- Preserve the current project, saved provider credentials and the `router/auto` default. Use `piw -- "your prompt"` for a positional prompt; unknown Workbench commands still fail rather than being forwarded.

## 0.5.32 - 2026-12-05

- Add opt-in, project-scoped local task memory with private storage and explicit repository enrollment.
- Preview and confirm imports of selected task reports. Search and inspect bounded excerpts with source provenance and freshness checks, using a local in-memory SQLite FTS index for search.
- Preview and confirm forgetting a record without deleting its original task report; project-local exclusions prevent re-import and hide dependent records.
- Propose and accept an exact revision of a human-reviewed knowledge note. Notes need review after 90 days or when their evidence changes or disappears. Notes are not indexed or shared with models.
- Add synthetic privacy, isolation, recovery, and performance coverage, plus a runbook for a future opt-in real-data pilot. Nothing is imported automatically. Automatic recall and model-context sharing are not available.

## 0.5.31 - 2026-12-03

- Fail closed on malformed routing policies instead of permitting unapproved providers.
- Protect hidden API-key input during multiline terminal pastes and disable secret recall through input history.
- Fix adapter source restoration on failed installs, exact tarball selection, complete validation, piped input, and credential lookup by adapter directory.
- Share credential parsing across configuration, health checks, and Pi startup.
- Give newly generated adapters bounded catalog requests and a private last-known-good fallback with explicit stale-data warnings; existing adapters require manual migration.

## 0.5.30 - 2026-12-02

- Make `think_advisor` honor a directly selected compatible physical model and fail clearly when it cannot satisfy Advisor requirements, avoiding silent provider switches.

## 0.5.29 - 2026-11-28

- Preserve bounded, sanitized Advisor provider/transport errors and selected-model diagnostics instead of hiding the underlying error.
- Explicitly attribute failed-Advisor fallback analysis to the coordinator; do not claim independent review or guess an unrecorded failure cause.

## 0.5.28 - 2026-11-28

- Add current-session `router_set_role` and `router_status` tools while preserving router slash commands and next-user-request dispatch semantics.
- Add bounded `think_advisor` brief-only analysis with no tool execution, inherited history, or coordinator-role mutation; report physical response identity and retain explicit failure fallback.
- Update Think protocols and document costs, activation, safety boundaries, and real Pi fixture coverage.

## 0.5.27 - 2026-11-25

- Use one daily cURL command for fresh installations and updates of existing archive installations.
- Protect Git checkouts, symlinks, and unrelated directories, and reject downgrades.

## 0.5.26 - 2026-11-24

- Add a Git-free, version-pinned bootstrap installer for `~/.pi-workbench`.
- Document the tagged cURL install command and add release preparation and version consistency checks.

## 0.5.25 - 2026-11-24

- Accept slash-containing model IDs in capability policies and stage allowlists while rejecting malformed IDs and unknown stage models.
- Stabilize the adapter Ctrl+C test by waiting against a real deadline and collecting child exit status in one place; keep cancellation and credential-safety assertions unchanged.

## 0.5.24 - 2026-11-24

- Require one short inline template and one short summary template for GitLab merge-request reviews.
- Keep review comments unpublished until the user explicitly approves them.

## 0.5.23 - 2026-11-22

- Document adapter protocol selection, defaults, and migration limitations in the README.
- Synchronize the adapter command reference and top-level CLI help with `--protocol` support.

## 0.5.22 - 2026-11-22

- Allow adapter creation to select an API with `--protocol`, rejecting unsupported values before creating files.
- Read the generated provider API from `manifest.protocol` instead of hardcoding Responses.
- Document protocol selection and add adapter creation regression tests.

## 0.5.21 - 2026-11-20

- Add a complete Workbench command index to the README and topic-specific command references to the guides, including session model scope and its interaction with saved routing policy.

## 0.5.20 - 2026-11-20

- Show the actual saved model capability policy after initialization instead of a static example.
- Isolate router tests from the user's saved model capability policy.

## 0.5.19 - 2026-11-20

- Use XDG configuration and state paths for Workbench user files, preserve explicit overrides and legacy fallback without moving files, and expose effective locations with `piw paths`.

## 0.5.18 - 2026-11-20

- Remove a provider-specific adapter guide and generalize public adapter and troubleshooting documentation to vendor-neutral provider placeholders.

## 0.5.17 - 2026-11-20

- Document the complete `piw model-capabilities init|list|validate` command family and default policy path in the README and model-routing guide.

## 0.5.16 - 2026-11-20

- Start the exact approved managed task when the user says plain `go` after a Think handoff; revalidate task identity, status, and approval hash instead of selecting a global newest task.
- Route stages using planning/coding/debugging/review/QA/testing/security capability profiles and persisted simple/moderate/complex task complexity; support optional exact model capability/tier policies.
- Add interactive `piw model-capabilities` initialization, validation, listing, full stage allowlists, secure default storage, and vendor-neutral examples.

## 0.5.15 - 2026-11-20

- Resolve local project standards from explicit canonical/home-relative repository paths and inject the effective standards root and unique match into Think/development; keep ambiguous/unsafe scans unconfirmed.
- Track all failed model candidates within a branch-local retry chain to prevent A→B→A cycling; reset for a new user request and fail explicitly on exhaustion.
- Add real Pi dispatch/fallback/exhaustion and forced disabled-write tests; document account guardrail limitations and approved model scopes.
- Preserve positional prompts and `@files` in `piw run`, and honor the `--` separator when detecting model/provider options.
- Validate structured command outcomes, report changes, acceptance evidence, and delivery states in new workflow handoffs; retain conservative legacy report regeneration.
- Add real Pi RPC coverage for valid evidence propagation and bounded rejection of prose/malformed handoff fields.

## 0.5.14 - 2026-11-18

- Generate one evidence-backed task report as JSON, Markdown, and self-contained dark HTML with responsive navigation, accessible states, and light printing.
- Produce reports for completed, blocked, stopped, aborted, and missing-handoff managed runs; add report-only main-session CLI support.
- Scope report evidence to the current run, preserve unknown verification/acceptance/delivery states, escape output, and redact common secrets.
- Discover and validate domain packs dynamically; route Think and development using repository evidence and explicit manifest entries.
- Load selected domain role instructions in managed stages and preserve explicit task identifiers for execution.
- Add domain CLI commands, multi-domain tests, and domain authoring documentation.
- Ship baseline Laravel, Django, Next.js, and Nuxt development packs with guides, standards, role profiles, and safe stack detection.
- Detect Next.js/Nuxt by package dependencies, not React/Vue or configuration filenames; cover both packs in real Pi command-discovery and mock-workflow tests.
- Check plan approval on start, continuation, and resume; pause aborted runs and later-stage blocking findings.
- Correct handoff selection for skipped fix stages and re-review after fixes.
- Document a linked source-checkout installation and prevent archive updates from replacing a linked development checkout.
- Confirm workflow role updates through the registered router's event bus rather than isolated module imports.
- Treat corrupt handoffs as bounded failures and omit malformed optional report records with warnings.
- Correct WordPress pack reference paths and separate bundled baseline rules from private project facts.
- Handle source/install paths containing spaces in structural validation and the source-update guard.
- Restore the application, global CLI, and Pi registration after failed updates; retain recovery archives if rollback fails, and guard Git update targets as well as linked commands.
- Honor custom Pi agent directories in the installer and add real isolated npm/Pi lifecycle coverage.
- Recognize native SDK tool transports (including Codex, Azure, Bedrock, Vertex, Mistral, and Pi messages); fail closed on missing or insufficient context metadata.
- Correct WordPress REST guidance: missing permission callbacks do not prevent registration, and custom sanitizers need explicit schema validation callbacks.

## 0.5.13 - 2026-11-16

- Align think skill and workflow approval gates, advisor boundaries, and coordinator-only fallback disclosure.
- Make session router-role changes override the initial environment role consistently.
- Report effective role, selected model, and branch-local physical response metadata separately.
- Reject unknown router roles explicitly and clarify that capability profiles do not enforce tool permissions.
- Add regression coverage for router behavior and think instruction contracts.

## 0.5.12 - Unreleased

- Resolve adapter base URLs before Pi sends model requests.
- Fix `Invalid URL` failures for dynamic provider adapters.

## 0.5.11 - Unreleased

- Recover safely when `piw` is launched from a deleted working directory.

## 0.5.10 - Unreleased

- Discover dynamic adapter models during Pi startup.
- Keep adapter refresh available for explicit model-catalog refreshes.

## 0.5.9 - Unreleased

- Complete adapter npm installation before Pi registration.
- Ensure `piw adapter install` registers the adapter package in Pi.

## 0.5.8 - Unreleased

- Write adapter credential files with real newlines.
- Read and recover credential files that contain literal `\\n` separators.

## 0.5.7 - Unreleased

- Show a clear existing-adapter message instead of a raw stack trace.
- Make hidden adapter credential prompts reliable in Fish, tmux, and interactive terminals.

## 0.5.6 - Unreleased

- Keep the public adapter configuration namespace provider-specific, such as `PROVIDER_*`.
- Prompt for an optional CA certificate path and apply it to adapter health and Pi runs.

## 0.5.5 - Unreleased

- Replace readline hidden input with raw terminal input so API keys are never echoed.
- Fix literal `\\n` output after hidden credential prompts.

## 0.5.4 - Unreleased

- Prevent hidden adapter API keys from being echoed by readline in interactive terminals.

## 0.5.3 - Unreleased

- Run Pi registration updates from a stable home directory during `piw update`.
- Prevent consumer updates from failing when the application directory is replaced.

## 0.5.2 - Unreleased

- Fix hidden API-key input in interactive adapter configuration on tmux and LXD terminals.
- Restore terminal echo reliably after credential prompts.

## 0.5.1 - Unreleased

- Store generated adapters in `$HOME/.pi-adapters` by default.
- Keep adapter source separate from the Workbench installation and project directories.

## 0.5.0 - Unreleased

- Add adapter check, install, configure, health, models, list, and remove commands.
- Add secure interactive provider credential storage outside repositories.
- Load configured provider credentials automatically for direct runs and router model discovery.
- Support dynamic model catalogs with configurable paths and static model catalogs.
- Add adapter lifecycle documentation.

## 0.4.3 - Unreleased

- Load WordPress workflow skills, including `merge-request-review`, in Pi.

## 0.4.2 - Unreleased

- Fix the primary `piw run` path to preserve the caller's working directory.

## 0.4.1 - Unreleased

- Install updates from an npm package archive so the global `piw` binary never points into a deleted temporary directory.
- Preserve the final application directory while refreshing Pi registration.

## 0.4.0 - Unreleased

- Preserve the caller's working directory when launching Pi with `piw run`.
- Keep Workbench installation files separate from the project being worked on.

## 0.3.9 - Unreleased

- Preserve the consumer application directory during `piw update`.
- Register a temporary copy with Pi so Pi installation cannot empty the source directory.

## 0.3.8 - Unreleased

- Preserve explicit `--model` values passed through `piw run`.

## 0.3.7 - Unreleased

- Add `piw run` as the Workbench entry point with `router/auto` as the default model.
- Pass through Pi arguments while preserving explicit model selection.

## 0.3.6 - Unreleased

- Fix `piw update --check` and `piw update --yes` argument routing.

## 0.3.5 - Unreleased

- Make `install.sh` install the `piw` CLI globally and register the Workbench package with Pi.

## 0.3.4 - Unreleased

- Install Node.js 22 when bootstrapping dependencies so Pi's runtime requirement is satisfied.
- Fail clearly when an existing Node.js version is too old for Pi.

## 0.3.3 - Unreleased

- Add opt-in dependency bootstrap for apt-based systems.
- Add `piw update` and `piw update --check` for release-archive installations.

## 0.3.2 - Unreleased

- Fix consumer reinstall guidance when an older global `piw` binary is already present.
- Ensure the release archive and CLI report the same package version.

## 0.3.0 - Unreleased

- Added think-note to domain task handoff.
- Added shared task context and compact stage handoff briefs.
- Added plan approval hashes and approval enforcement.
- Added managed implement, review, fix, QA, test, audit, and finish orchestration.
- Added bounded review/fix loops, retry handling, resume state, usage tracking, and final reports.
- Added domain manifests and quality-gate configuration.
- Added Pi RPC integration tests with a deterministic streaming mock provider.
- Added workflow protections against concurrent runs and repository/release commands.

## 0.2.0 - 2026-11-15

- Added the `piw` command-line interface.
- Added domain-aware project and task commands.
- Added the initial Pi Workbench task lifecycle and adapter tooling.
