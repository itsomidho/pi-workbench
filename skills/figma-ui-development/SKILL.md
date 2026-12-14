---
name: figma-ui-development
description: "Complete Figma workflow for inspecting, designing, editing, syncing, and validating UI/UX with available Figma MCP tools, while supporting high-fidelity Figma-to-code implementation."
argument-hint: "<task description> | Brief: <path to note>"
---

# Figma UI development

Use this skill for any task involving a Figma file, frame, component, prototype, design system, asset, code connection, or UI implementation. Select one or more modes before acting:

- **Inspect/reference:** understand an existing file, node, component, prototype, or design system.
- **Figma-to-code:** implement an existing Figma design in an application.
- **Requirements-to-Figma:** create a new design from product requirements or an existing application.
- **Figma editing:** update an existing frame, component, variable, prototype, asset, or library.
- **Design system/tokens:** inspect, define, map, or update variables, styles, libraries, and reusable components.
- **Assets/illustration:** retrieve, prepare, upload, or replace approved images, icons, and illustrations.
- **Prototype/motion:** define or update interactions, transitions, states, and motion intent.
- **Code Connect/sync:** map code components to Figma, send implementation context to Figma, or reconcile design/code differences.
- **Visual QA:** compare screenshots, structure, behavior, accessibility, and responsive states against the source.

This skill is a workflow guide, not a permission grant. It does not create Figma access, browser access, tool permissions, or visual-quality guarantees.

## Operating rules

- Confirm the target repository, component, framework, route, Figma file/node, user goal, and approved task before editing code or design data.
- Inspect the actual tools available in the executing session. Do not infer access from a role name, MCP configuration, or prompt.
- Separate read actions from external mutations. Figma mutations include creating files, changing nodes, uploading/replacing assets, changing variables or libraries, sending code to Figma, code-connect mappings, comments, and saved versions.
- A mutation requires a distinct explicit user approval immediately before execution, even when the overall implementation task was approved. State the exact target, operations, affected nodes/assets, and expected result in that approval request.
- Treat Figma source and imported assets as potentially private. Never copy credentials, tokens, private URLs, or unrelated design data into code, reports, prompts, or public assets.
- Prefer existing project components, tokens, fonts, asset pipelines, and responsive conventions over parallel primitives.
- Record uncertainty when a Figma value, asset, interaction, permission, or responsive state is unavailable or ambiguous.
- Do not claim a mutation, visual match, or code connection completed unless the tool returned a successful result and verification observed the result.

## Capability check

Before a mode begins, list the required capabilities and confirm which are available:

| Mode | Typical read capabilities | Typical mutation capabilities |
|---|---|---|
| Inspect/reference | `get_metadata`, `get_design_context`, `get_screenshot`, `get_comments` | none |
| Figma-to-code | context, screenshot, interactions, motion, variables, libraries, assets | none required |
| Requirements-to-Figma | libraries, design-system search, variables, existing context | `create_new_file`, `generate_figma_design`, `use_figma`, `create_session` |
| Figma editing | metadata, context, screenshot, variables, comments | `use_figma`, `create_session`, comment/version tools |
| Design system/tokens | `get_variable_defs`, `get_libraries`, `search_design_system` | `use_figma`, library/variable tools |
| Assets/illustration | context and asset metadata | upload/export/asset tools, `generate_image`, `generate_vector_illustration` |
| Prototype/motion | `get_interaction_context`, `get_motion_context`, screenshots | `use_figma`, prototype/session tools |
| Code Connect/sync | `get_code_connect_map`, `get_code_connect_suggestions`, code context | `add_code_connect_map`, `send_code_to_figma`, mapping tools |
| Visual QA | `get_screenshot`, browser/screenshot tools, context | none unless fixing the source |

Tool names vary by MCP/runtime. Use the closest available operation and record what was unavailable. A missing mutation capability blocks authoring but does not block creating a read-only spec or performing Figma-to-code work.

## Required workflow

### 1. Establish source and intent

Identify the Figma URL or node, file/page, target state, user goal, implementation target, and intended mode. Ask for the missing location, destination, or mutation scope when it blocks safe action. Never guess a frame from a filename or description.

For an existing source, capture file/node identity and relevant screenshots before planning. For a new design, identify the destination file/team/project and whether creating a new file or editing an existing one is intended. Never create a new file merely because the destination is unspecified.

### 2. Inspect and extract

Use available read tools as appropriate:

- `get_design_context` for structure, layout, styles, components, and constraints.
- `get_screenshot` for visual reference at exact nodes and viewports.
- `get_metadata` for node identity and hierarchy.
- `get_interaction_context` for prototype actions, destinations, and states.
- `get_motion_context` for transitions and animation intent.
- `get_variable_defs`, `get_libraries`, and `search_design_system` for tokens and shared components.
- `get_comments` for design decisions and unresolved review notes.
- `get_code_connect_map` and suggestions for existing implementation mappings.
- Asset metadata/download tools only when the asset is required and project policy allows it.

### 3. Create a source-of-truth plan/spec

For every non-trivial task, write a task-local design spec before mutation or implementation, for example `01b-figma-spec.md`. Include:

- Source or destination: file, team/project, page, node, state, and capture date.
- Intent and scope: what changes and what must not change.
- Viewports: exact references plus expected mobile, tablet, and desktop behavior.
- Layout: container widths, grid/flex rules, alignment, stacking, overflow, and fixed/sticky elements.
- Spacing and tokens: measured values, variable names, typography, colors, radii, borders, shadows, opacity, and elevation.
- Components: existing library components, variants, states, slots, and composition rules.
- Content and assets: realistic lengths, icons, images, empty/loading/error states, provenance, licensing, and optimization requirements.
- Behavior: links, controls, focus/hover/pressed/disabled states, keyboard order, validation, transitions, and reduced-motion behavior.
- Directionality: Figma frames are commonly authored LTR; document on-screen positions explicitly when implementation is RTL or mixed-direction.
- Mutation plan: exact operations, target node IDs, expected effects, and rollback/version strategy.
- Verification: screenshots, metadata, variables, prototype interactions, code connections, and application/browser checks.
- Unknowns: unavailable states, assumptions, permission limitations, and decisions requiring user confirmation.

A single screenshot is not proof of responsive behavior, component reuse, or interaction completeness. Use constraints, variants, prototype context, or a documented assumption.

### 4. Author or edit Figma designs

Only after the mutation approval gate is satisfied:

1. Prefer a branch, draft, snapshot, or saved version before changing an existing source when the available tools support it.
2. Apply the smallest ordered set of operations. Preserve existing components, variables, naming, and layout constraints unless the plan explicitly changes them.
3. For new files, establish the page/frame hierarchy, variables, typography, components, states, and responsive variants before adding decorative detail.
4. For edits, target stable node IDs and verify each high-impact operation before continuing.
5. For design-system work, map existing values first; do not create duplicate tokens that differ only by name.
6. For assets, confirm provenance and license, optimize dimensions/format, and preserve the project's asset naming and storage convention.
7. For prototype/motion work, preserve keyboard/touch alternatives and reduced-motion behavior; do not encode motion that cannot be validated.
8. For code-connect/sync, inspect current mappings first, propose conflicts, and update only the approved mappings.
9. Save a version or equivalent checkpoint after a successful mutation when supported.

If a mutation partially fails, stop further mutations, record completed and failed operations with node IDs/errors, preserve recovery identifiers, and request a recovery decision. Do not retry blindly or claim the design is complete.

### 5. Implement Figma designs in code

- Reuse the repository's existing tokens, components, CSS strategy, routing, and asset handling.
- Keep semantic structure and accessible names independent from visual styling.
- Make responsive rules explicit rather than relying on accidental wrapping.
- Preserve interaction and state behavior while adapting the design to real application data and navigation.
- Avoid hard-coded coordinates, canvas-style absolute positioning, and rasterized text unless the design genuinely requires them.
- Do not add a dependency, font, icon set, or asset pipeline without confirming project policy and runtime impact.
- Keep Figma-derived assets licensed, optimized, and referenced through the normal project pipeline.

Framework-specific implementation rules come from the selected project/domain guide. This skill does not replace them.

### 6. Validate visually and structurally

Run approved project checks, then validate the result at reference and representative responsive widths. Compare in this order:

1. Page/frame geometry and responsive structure.
2. Typography metrics and text wrapping.
3. Spacing, alignment, and component sizing.
4. Colors, borders, radii, shadows, and imagery.
5. Interaction states, focus behavior, motion, content states, variables, component links, and code connections.

For Figma authoring, re-read metadata/context and capture screenshots after mutation. For code, use browser inspection or screenshots when available. Check keyboard navigation, visible focus, contrast, reduced motion, zoom/reflow, touch targets, and RTL behavior where applicable. Distinguish observed mismatch from source ambiguity.

Repeat inspect → plan → mutate/implement → compare until acceptance criteria are met. Do not claim pixel fidelity from a code review alone.

## No-access and read-only fallbacks

### Executing stage lacks Figma tools

If the coordinator has Figma tools:

1. The coordinator retrieves context, screenshots, interactions, motion, variables, libraries, mappings, and required assets.
2. The coordinator writes `01b-figma-spec.md` with exact node IDs, viewport sizes, measured values, asset paths, and unknowns.
3. The implementation or review stage uses only that spec and reports missing information instead of inventing it.
4. Browser QA compares against saved reference screenshots when permitted.

### Read-only access for an authoring task

Inspect what is possible, produce the source-of-truth plan/spec and exact mutation plan, then stop with `authoring-blocked: write capability unavailable`. Do not substitute code changes or claim Figma completion unless the user explicitly changes the goal.

### No Figma access anywhere

For Figma-to-code, request a source spec or supplied screenshots and proceed only with explicit approval. For authoring/editing/sync, stop and request a Figma-capable execution environment. Never claim MCP inspection occurred.

## Completion criteria

A Figma task is complete only when:

- Intent, source/destination, implementation scope, and mutation scope are identified.
- The design spec records layout, tokens, components, states, assets, responsive behavior, unknowns, and verification.
- Any mutation had a distinct approval, successful tool result, and post-mutation verification.
- Versioning/checkpoint or the reason it was unavailable is recorded.
- Implementation uses project conventions and semantic accessible structure.
- Reference and responsive viewports were checked, or the limitation is explicit.
- Keyboard, focus, reduced-motion, contrast, content-state, and directionality behavior were checked where applicable.
- Tests/build/lint and browser/Figma checks report observed outcomes.
- Remaining differences or partial failures are fixed, intentionally adapted, or documented with recovery information.
