import { tiers } from './model-routing-policy.mjs';
import { quotaSnapshotStatus } from './router-quota.mjs';

// Catalog USD / million tokens, including context-dependent price tiers. This is
// a fixed comparison workload, not a tokenizer, invoice, or budget reservation.
export function estimateModelCost(model, estimate) {
  const cost = model.cost;
  if (!cost || typeof cost !== 'object' || (cost.tiers !== undefined && !Array.isArray(cost.tiers))) return null;
  let rates = cost;
  let threshold = -1;
  for (const tier of cost.tiers ?? []) {
    if (!tier || !Number.isFinite(tier.inputTokensAbove) || tier.inputTokensAbove < 0) return null;
    if (estimate.inputTokens > tier.inputTokensAbove && tier.inputTokensAbove > threshold) {
      rates = tier; threshold = tier.inputTokensAbove;
    }
  }
  const parts = [[estimate.inputTokens - estimate.cachedInputTokens, rates.input], [estimate.cachedInputTokens, rates.cacheRead], [estimate.outputTokens, rates.output]];
  if (parts.some(([tokens, rate]) => tokens > 0 && (!Number.isFinite(rate) || rate < 0))) return null;
  const usd = parts.reduce((sum, [tokens, rate]) => sum + (tokens === 0 ? 0 : tokens * rate), 0) / 1_000_000;
  return Number.isFinite(usd) ? usd : null;
}

export function assessQuota(modelKey, routing, readQuota = () => undefined, now = Date.now()) {
  const groups = Object.entries(routing.quotaGroups).filter(([, value]) => value.models.includes(modelKey));
  const meters = groups.map(([group]) => {
    let snapshot;
    try { snapshot = readQuota(group); } catch { /* Adapter failure is unknown, never unlimited. */ }
    return { group, ...quotaSnapshotStatus(snapshot, now) };
  });
  const status = meters.some(item => item.status === 'exhausted') ? 'exhausted'
    : !meters.length || meters.some(item => item.status === 'unknown') ? 'unknown' : 'available';
  return { status, groups: meters, allowed: status !== 'exhausted' && (status !== 'unknown' || routing.unknownQuota === 'allow') };
}

// Single source of truth for the effective quality floor, shared by ranking and
// the CLI so a displayed floor cannot drift from the enforced one.
export function effectiveFloor(routing, capability, complexity) {
  const preference = routing.complexity[complexity];
  // A per-capability override replaces this level's floor for that capability.
  // The global capability floor remains an independent lower bound.
  const levelFloor = preference.minTierByCapability?.[capability] ?? preference.minTier;
  return Math.max(tiers.indexOf(levelFloor), tiers.indexOf(routing.minTierByCapability[capability] ?? 'standard'));
}

export function assessEconomicCandidate({ model, declaration, routing, capability, complexity, score, readQuota, now }) {
  const key = `${model.provider}/${model.id}`;
  const preference = routing.complexity[complexity];
  const tier = tiers.indexOf(declaration.tier);
  const floor = effectiveFloor(routing, capability, complexity);
  const estimatedCostUsd = estimateModelCost(model, routing.estimate);
  const quota = assessQuota(key, routing, readQuota, now);
  const reasons = [];
  if (!Number.isFinite(score)) reasons.push('invalid-quality-score');
  if (tier < floor) reasons.push(tier < 0 ? 'unknown-quality-tier' : 'below-quality-floor');
  if (estimatedCostUsd === null && routing.unknownCost === 'deny') reasons.push('unknown-cost');
  if (!quota.allowed) reasons.push(quota.status === 'exhausted' ? 'quota-exhausted' : 'unknown-quota');
  return {
    model, key, score, tier: declaration.tier ?? null, minimumTier: tiers[floor],
    preferredTier: preference.preferredTier, tierDistance: tier < 0 ? null : Math.abs(tier - tiers.indexOf(preference.preferredTier)),
    estimatedCostUsd, quota, eligible: reasons.length === 0, reasons,
  };
}

export function rankEconomicCandidates(candidates, mode) {
  const costCompare = (a, b) => a.estimatedCostUsd === null ? (b.estimatedCostUsd === null ? 0 : 1)
    : b.estimatedCostUsd === null ? -1 : a.estimatedCostUsd - b.estimatedCostUsd;
  return candidates.filter(item => item.eligible).sort((a, b) => {
    const quality = b.score - a.score;
    const distance = a.tierDistance - b.tierDistance;
    const cost = costCompare(a, b);
    if (mode === 'quality') return quality || cost || a.key.localeCompare(b.key);
    if (mode === 'balanced') return distance || cost || quality || a.key.localeCompare(b.key);
    return cost || distance || quality || a.key.localeCompare(b.key);
  });
}

export function economicDiagnostics(assessments, selected, mode, reason) {
  return {
    mode, reason, selectedModel: selected ? `${selected.provider}/${selected.id}` : null,
    candidates: assessments.map(({ model, score, ...detail }) => detail),
  };
}
