# Provider-neutral economic routing

Economic routing is **opt-in**. A version 2 capability policy containing `routing` enables it. Version 1, legacy bare model maps, missing policies, and version 2 without `routing` retain capability-based selection. No provider API adapter, credential lookup, background polling, account change, or live quota integration is bundled.

## Workbench commands

| Command | Purpose |
| --- | --- |
| `piw model-capabilities validate [path]` | Validate the shared versioned policy without contacting providers. |
| `piw model-capabilities list [path]` | Display declarations and normalized economic settings. |
| `piw model-capabilities floors [path]` | Print the enforced floor per capability and complexity, derived by the same resolver the router uses. |
| `/router-role <role> [complexity]` | Set the next routed user request's capability profile. |
| `/router-status` | Inspect historical response identity and last economic decision. |

## Architecture

```text
Pi catalog + session scope + user declarations
    → mandatory capability checks, stage allowlists, overrides, retry exclusions
    → role/capability and complexity quality floors
    → cost-data and quota eligibility
    → deterministic quality / balanced / economy ranking
    → decision diagnostic (not physical dispatch evidence)
```

- `scripts/model-routing-policy.mjs`: shared strict, side-effect-free CLI/runtime parser. No separate economic policy that can disagree with the capability policy.
- `scripts/model-routing-economics.mjs`: pure eligibility, cost comparison and ranking. Takes a quota reader and clock; knows no provider identities, endpoints, credentials or subscription products.
- `scripts/router-quota.mjs`: validated snapshot contract and acknowledged session event bridge for trusted extensions. No mutable cross-extension module singleton.
- `extensions/model-router.ts`: Pi integration, current scope/role, sticky continuations, failure quarantine, snapshot store and diagnostics.

A quota **group** represents a shared consumption pool, not a provider. A group can cover one model, many models or models from multiple providers. A model can belong to multiple groups. Each group can contain multiple meters in different native units. Every applicable group/window must permit selection. Reaching a shared limit cannot be evaded by selecting another member of that group.

## Policy example

The wizard writes version 2 for you; the example below documents the full shape for manual edits. Replace placeholders with approved exact catalog IDs — they are not installed models — and validate a copy before use. Do not copy quota group membership from another account.

```json
{
  "version": 2,
  "defaults": { "allowUnlistedModels": false },
  "models": {
    "provider-a/model-small": {
      "enabled": true,
      "capabilities": ["coding", "testing"],
      "tier": "standard"
    },
    "provider-b/model-large": {
      "enabled": true,
      "capabilities": ["coding", "planning", "security"],
      "tier": "expert"
    }
  },
  "routing": {
    "mode": "balanced",
    "unknownCost": "allow",
    "unknownQuota": "allow",
    "estimate": {
      "inputTokens": 10000,
      "cachedInputTokens": 0,
      "outputTokens": 1000
    },
    "complexity": {
      "simple": { "minTier": "standard", "preferredTier": "standard" },
      "moderate": { "minTier": "standard", "preferredTier": "strong" },
      "complex": { "minTier": "strong", "preferredTier": "expert", "minTierByCapability": { "qa": "standard" } }
    },
    "minTierByCapability": { "security": "expert" },
    "quotaGroups": {
      "account-pool": { "models": ["provider-a/model-small"] },
      "separate-account": { "models": ["provider-b/model-large"] }
    }
  }
}
```

`routing: {}` uses `balanced`, allows unknown cost/quota, and compares a fixed 10,000-input/1,000-output-token workload with no cache reads. Default complexity preferences are standard/strong/expert respectively; **all default floors are standard**. Configure stronger floors explicitly. `minTierByCapability` uses the existing work capabilities (`planning`, `coding`, `debugging`, `review`, `qa`, `testing`, `security`); role names map to them. It can appear at the top level (applies to every complexity) and inside a complexity entry, where it **replaces that level's `minTier` for the named capability only**. The effective floor is the higher of the resulting level floor and the top-level capability floor. That is how, for example, `qa` can stay on a `standard` vision model at `complex` while `security` keeps an `expert` floor and every other capability keeps the `complex` floor. Preferred tiers are preferences, never tier ceilings.

Economic mode requires a saved, user-approved model tier; adapter inline self-ratings cannot supply or override quality floors. These declarations are not benchmark results. A model not declared in the policy cannot satisfy even the standard floor. Catalog reasoning, tools, vision and context checks remain mandatory. Scope, stage allowlists, disabled flags and explicit pins remain restrictions, not ranking bonuses.

### Stable and opportunistic providers

A floor is an availability promise; a tier is only a ranking input. Set floors at tiers your **always-available** providers can satisfy, and let intermittent providers earn selection through tier fit instead of gating a capability on them.

- Declaring an `expert` model is safe. Requiring `expert` for a capability is only safe when a stable provider can reach `expert`.
- If the only `expert` model belongs to an organization or trial provider that appears intermittently, `security: expert` turns every outage into a hard stop (`no-eligible-model`) for that capability.
- Keep opportunistic models in the stage allowlists and in `preferredTier`: when they are reachable they win on tier fit, and when they disappear the stable candidate still serves the request.
- The router has no independent uptime signal. It sees only Pi's current catalog and credentials, so an unavailable provider is simply absent — that absence must not be the sole path to a mandatory capability.

```json
"routing": {
  "complexity": {
    "complex": { "minTier": "strong", "preferredTier": "expert", "minTierByCapability": { "qa": "standard" } }
  },
  "minTierByCapability": { "security": "strong" }
}
```

Here `expert` remains reachable as a preference while every floor stays satisfiable by a stable `strong` model. Verify with `piw model-capabilities floors [path]`, then run one real request per critical capability twice: once with the opportunistic provider configured, once without it, and confirm the second run still answers rather than stopping.

### Ranking

All modes first exclude models below the floor, models with exhausted quotas, and models denied by unknown-data rules. Then:

| Mode | Priority among eligible candidates |
| --- | --- |
| `quality` | Existing capability score, then estimated cost |
| `balanced` | Distance from preferred tier, then estimated cost, then capability score |
| `economy` | Estimated cost, then distance from preferred tier, then capability score |

Final ties use exact `provider/model` ordering. Known costs sort before unknown costs when cost is compared; an explicitly known zero is different from missing/invalid prices. Balanced mode does not silently sacrifice preferred-tier fit for the cheapest model. Economy can choose a lower tier only when the configured floor allows it.

Provider-only overrides still rank within that provider. An explicit model pin or directly selected Advisor model must pass economic eligibility or fail; neither silently expands to another model. Ordinary direct physical-model requests bypass `router/auto` and its economic policy altogether.

### Cost is a comparison, not accounting

The estimate uses Pi catalog USD-per-million input/output/cache-read rates and context-dependent price tiers. Cached input is a subset of total input; the rest is priced as uncached. This is a fixed hypothetical workload, **not measured request tokens or actual billing**. Cache writes, image-specific output prices, tool charges, subscription allowance conversion, cache loss on switching and unknown reasoning-token usage are not predicted. No latency or quality benchmarks are inferred. Stale catalog prices cannot be detected automatically.

Dollars are never equated with native quota units. Quota meters determine eligibility, not predicted marginal subscription consumption or cheapest allowance burn. There is no hard `maxCost`, budget reservation, consumption forecasting, multi-process accounting, or guarantee against concurrent/external account use.

## Trusted-extension quota interface

An extension may refresh provider/account data independently and publish a snapshot using `publishRouterQuota(pi, group, snapshot)` from `scripts/router-quota.mjs`. Import from the actual Workbench installation path, or use the event contract below if the extension is installed separately. This API is for trusted extension code, **not an assistant-callable setter or permission boundary**.

```js
import { publishRouterQuota } from '/absolute/path/to/pi-workbench/scripts/router-quota.mjs';

// Run after extensions have registered, e.g. from session_start or a refresh command.
const now = Date.now();
publishRouterQuota(pi, 'account-pool', {
  observedAt: now,
  expiresAt: now + 30_000,
  meters: [
    { id: 'short-window', used: 75, limit: 100, unit: 'requests', resetsAt: now + 300_000 },
    { id: 'monthly', used: 250_000, limit: 1_000_000, unit: 'tokens', resetsAt: now + 86_400_000 }
  ]
});
// Invalidate immediately on refresh failure or account change:
publishRouterQuota(pi, 'account-pool', null);
```

- Times are nonnegative Unix milliseconds; `expiresAt > observedAt`. Optional resets must be later than observation. Meter IDs are unique, amounts finite/nonnegative; zero limit means exhausted. At most 32 meters per snapshot and 256 groups per session. IDs/units are 1–80 ASCII alphanumeric/`.`/`_`/`-` characters starting with an alphanumeric character.
- A snapshot is unknown if missing, invalid, future-dated or expired. After a reset boundary, the affected meter is unknown; a still-current exhausted meter takes precedence. The router never guesses a fresh zero reading after reset.
- Any fresh, still-current meter with `used >= limit` exhausts the group. Native units are not added; the maximum used fraction is diagnostic only. Mixed unknown groups do not override a separately confirmed exhausted group.
- Publisher helpers synchronously require acknowledgement. The raw event is `workbench:router-quota` with a mutable `{ group, snapshot, accepted: false, error: null }` request. The registered router sets `accepted: true` or a sanitized error. No acknowledgement means publication failed.
- Snapshots are cloned at storage/read boundaries. Older or future observations cannot overwrite a newer reading; malformed updates invalidate the old reading. Expired snapshots are evicted when needed for capacity. Publishing `null` explicitly clears a group. Publishers must authenticate the intended account, manage refresh cadence, invalidation, network timeouts/cancellation and their own credentials. Never include secrets or raw provider payloads.
- The store is session-local and resets on reload/restart; it is not replayed with transcript branches. Quotas represent live account state, while retry exclusions remain branch-local.

### Unknown data and stopping

`unknownCost` and `unknownQuota` each accept `allow` or `deny`. Defaults allow unknown data for provider compatibility, not because it is safe to assume unlimited usage. With `unknownQuota: "deny"`, **unmapped models are unknown too**, so every eligible fallback needs fresh group data. A provider with no quota API can still operate with `allow`, or a trusted extension can supply a manually observed, expiring snapshot.

Confirmed exhaustion always blocks, even when unknown data is allowed. Only already approved scoped candidates can be selected as alternatives; no new provider is enrolled. An allowed fallback can still incur charges under its account terms. The router never enables overage billing, but cannot guarantee the provider will not bill overage; use provider-side controls where required.

Continuations retain their model and original turn capability/complexity. Economic continuations recheck approval, quality/cost eligibility and current quota; failure stops rather than silently switching models and losing cache/reasoning compatibility. Role/complexity updates apply at the next user request. Pi remains responsible for scheduling retries; failed-chain exclusions and explicit-pin failure behavior remain intact.

## Validation and diagnostics

```bash
piw model-capabilities validate /path/to/policy.json
piw model-capabilities list /path/to/policy.json
PI_MODEL_CAPABILITIES_FILE=/path/to/policy.json PI_ROUTER_TRACE=1 piw
```

`floors` prints the effective matrix and marks per-capability overrides with `*`; it refuses version-1 policies because no economic floor applies there. `init` asks for an economic mode after the stage allowlists; leaving that blank keeps version 1. Choosing a mode prompts for unknown-data handling, optional per-capability tier floors (`security=expert`) and optional quota groups (`pool=provider-a/model-one+provider-a/model-two`). Invalid answers re-prompt, and the saved file is validated by the same strict parser the runtime uses. Runtime and CLI use the same parser. Unknown versions/fields, malformed enums and references are rejected, not silently stripped. Existing supported version-1/bare-map policies remain supported; remove previously ignored custom fields before upgrading. An empty restrictive policy is valid and denies all candidates.

`router_status` and `/router-status` expose `lastEconomicDecision`: mode, selection reason, selected model, and the assessed capability-eligible candidates' floor/preferred tier, estimated cost, quota freshness and rejection reasons. This is a **session-local decision diagnostic**, not branch-local historical dispatch proof or a promise about the next request. It can describe an Advisor call. Legacy decisions clear it to null. `PI_ROUTER_TRACE=1` prints economic diagnostics without full catalog objects, snapshots, credentials or message contents. Actual response metadata remains the source of physical dispatch evidence.

## Verification

`node --test scripts/model-routing-economics.test.mjs scripts/model-capabilities.test.mjs scripts/model-router.test.mjs scripts/router-runtime-integration.test.mjs` covers shared policy round trips, legacy selection, mandatory checks and floors, costs/cache/context tiers, shared/independent/overlapping/unknown quotas, freshness/reset boundaries, event acknowledgement, sticky safety and retry exclusions. Real Pi integration uses an offline mock provider to verify physical dispatch and cross-extension snapshot publication; it is not a live-provider or savings benchmark.
