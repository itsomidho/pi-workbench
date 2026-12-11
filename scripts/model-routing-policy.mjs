// Shared, side-effect-free policy contract for the CLI and runtime.
export const capabilities = ['planning', 'coding', 'debugging', 'review', 'qa', 'testing', 'security'];
export const tiers = ['standard', 'strong', 'expert'];
export const complexities = ['simple', 'moderate', 'complex'];
export const modelKey = value => typeof value === 'string' && /^[a-z][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new Error(message); };
function fields(value, allowed, label) {
  if (!record(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(`Invalid ${label} fields.`);
}
const choice = (value, allowed, label) => allowed.includes(value) ? value : fail(`Invalid ${label}.`);
const number = (value, label) => Number.isFinite(value) && value >= 0 ? value : fail(`Invalid ${label}.`);

function routingPolicy(raw, models) {
  fields(raw, ['mode', 'unknownCost', 'unknownQuota', 'estimate', 'complexity', 'minTierByCapability', 'quotaGroups'], 'routing');
  const routing = {
    mode: choice(Object.hasOwn(raw, 'mode') ? raw.mode : 'balanced', ['quality', 'balanced', 'economy'], 'routing mode'),
    unknownCost: choice(Object.hasOwn(raw, 'unknownCost') ? raw.unknownCost : 'allow', ['allow', 'deny'], 'unknownCost'),
    unknownQuota: choice(Object.hasOwn(raw, 'unknownQuota') ? raw.unknownQuota : 'allow', ['allow', 'deny'], 'unknownQuota'),
    estimate: { inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 1_000 },
    complexity: Object.fromEntries(complexities.map((level, i) => [level, { minTier: 'standard', preferredTier: tiers[i] }])),
    minTierByCapability: {}, quotaGroups: {},
  };
  if (Object.hasOwn(raw, 'estimate')) {
    fields(raw.estimate, ['inputTokens', 'cachedInputTokens', 'outputTokens'], 'estimate');
    for (const [key, value] of Object.entries(raw.estimate)) routing.estimate[key] = number(value, key);
    if (routing.estimate.cachedInputTokens > routing.estimate.inputTokens) fail('Cached input exceeds total input.');
  }
  if (Object.hasOwn(raw, 'complexity')) {
    fields(raw.complexity, complexities, 'complexity');
    for (const [level, value] of Object.entries(raw.complexity)) {
      fields(value, ['minTier', 'preferredTier', 'minTierByCapability'], 'complexity preference');
      const override = value.minTierByCapability;
      for (const key of ['minTier', 'preferredTier']) {
        if (Object.hasOwn(value, key)) routing.complexity[level][key] = choice(value[key], tiers, key);
      }
      if (override === undefined) continue;
      fields(override, capabilities, 'complexity capability floor');
      routing.complexity[level].minTierByCapability = Object.fromEntries(
        Object.entries(override).map(([cap, tier]) => [cap, choice(tier, tiers, `${level} ${cap} floor`)]),
      );
    }
  }
  if (Object.hasOwn(raw, 'minTierByCapability')) {
    fields(raw.minTierByCapability, capabilities, 'capability floor');
    for (const [cap, tier] of Object.entries(raw.minTierByCapability)) routing.minTierByCapability[cap] = choice(tier, tiers, 'capability tier');
  }
  if (Object.hasOwn(raw, 'quotaGroups')) {
    if (!record(raw.quotaGroups)) fail('Invalid quota groups.');
    const entries = [];
    for (const [id, value] of Object.entries(raw.quotaGroups)) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id)) fail('Invalid quota group ID.');
      fields(value, ['models'], 'quota group');
      if (!Array.isArray(value.models) || !value.models.length || value.models.some(key => !modelKey(key) || !Object.hasOwn(models, key))) fail('Invalid quota group models.');
      entries.push([id, { models: [...new Set(value.models)] }]);
    }
    routing.quotaGroups = Object.fromEntries(entries);
  }
  return routing;
}

export function normalizeCapabilityPolicy(raw) {
  if (!record(raw)) fail('Capability policy must be an object with a models object.');
  const wrapped = Object.hasOwn(raw, 'models');
  if (wrapped) fields(raw, ['version', 'defaults', 'models', 'stages', 'routing'], 'policy');
  const version = wrapped && Object.hasOwn(raw, 'version') ? raw.version : 1;
  if (![1, 2].includes(version)) fail('Unsupported capability policy version.');
  const source = wrapped ? raw.models : raw;
  if (!record(source)) fail('Invalid models policy.');
  const models = Object.fromEntries(Object.entries(source).map(([key, value]) => {
    if (!modelKey(key) || !record(value)) fail(`Invalid model policy: ${key}`);
    fields(value, ['enabled', 'capabilities', 'tier'], 'model policy');
    if (!Array.isArray(value.capabilities) || !value.capabilities.length || value.capabilities.some(cap => !capabilities.includes(cap))) fail(`Invalid capabilities for ${key}`);
    if (!tiers.includes(value.tier)) fail(`Invalid tier for ${key}`);
    if (Object.hasOwn(value, 'enabled') && typeof value.enabled !== 'boolean') fail('Invalid enabled flag.');
    return [key, { enabled: value.enabled !== false, capabilities: [...new Set(value.capabilities)], tier: value.tier }];
  }));
  const defaults = wrapped && Object.hasOwn(raw, 'defaults') ? raw.defaults : {};
  fields(defaults, ['allowUnlistedModels'], 'defaults');
  if (Object.hasOwn(defaults, 'allowUnlistedModels') && typeof defaults.allowUnlistedModels !== 'boolean') fail('Invalid allowUnlistedModels.');
  const sourceStages = wrapped && Object.hasOwn(raw, 'stages') ? raw.stages : {};
  fields(sourceStages, capabilities, 'stages');
  const stages = Object.fromEntries(capabilities.map(cap => {
    const list = sourceStages[cap] ?? [];
    if ((Object.hasOwn(sourceStages, cap) && !Array.isArray(sourceStages[cap])) || !Array.isArray(list) || list.some(key => !modelKey(key) || !Object.hasOwn(models, key))) fail(`Invalid ${cap} stage allowlist.`);
    return [cap, [...new Set(list)]];
  }));
  const normalized = { version, defaults: { allowUnlistedModels: defaults.allowUnlistedModels === true }, models, stages };
  if (wrapped && Object.hasOwn(raw, 'routing')) {
    if (version !== 2) fail('Economic routing requires policy version 2.');
    normalized.routing = routingPolicy(raw.routing, models);
  }
  return normalized;
}
