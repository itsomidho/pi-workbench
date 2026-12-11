import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { normalizeCapabilityPolicy as normalize } from './model-routing-policy.mjs';
import { assessEconomicCandidate, assessQuota, estimateModelCost, rankEconomicCandidates } from './model-routing-economics.mjs';
import { createQuotaStore, publishRouterQuota, quotaSnapshotStatus, routerQuotaEvent, validateQuotaSnapshot } from './router-quota.mjs';

const declaration = { capabilities: ['coding', 'security'], tier: 'standard' };
const model = (id, price = 1) => ({ provider: 'synthetic', id, cost: { input: price, output: price, cacheRead: price / 10 } });
const policy = routing => normalize({ version: 2, models: { 'synthetic/a': declaration, 'synthetic/b': declaration, 'synthetic/c': declaration }, routing });
const snapshot = (used = 0, unit = 'requests') => ({ observedAt: 100, expiresAt: 500, meters: [{ id: 'window', used, limit: 100, unit, resetsAt: 600 }] });
const assess = (m, routing, extra = {}) => assessEconomicCandidate({ model: m, declaration, routing, capability: 'coding', complexity: 'simple', score: 1, now: 200, ...extra });

test('shared policy normalizes legacy, empty deny-all and opt-in version 2 without dropping settings', () => {
  assert.equal(normalize({ 'synthetic/a': declaration }).version, 1);
  assert.equal(normalize({ models: {} }).defaults.allowUnlistedModels, false);
  assert.equal(normalize({ version: 2, models: {} }).routing, undefined);
  const p = policy({ mode: 'economy', unknownQuota: 'deny', quotaGroups: { account: { models: ['synthetic/a', 'synthetic/b'] } } });
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(p))), p);
  assert.deepEqual(p.routing.quotaGroups.account.models, ['synthetic/a', 'synthetic/b']);
});

test('strict shared parser rejects malformed, ambiguous and unsupported policies rather than losing fields', () => {
  for (const raw of [null, [], { version: 3, models: {} }, { version: 1, models: {}, routing: {} },
    { models: {}, defaults: null }, { models: {}, stages: { coding: null } }, { models: {}, unexpected: true },
    { models: { 'synthetic/a': { ...declaration, enabled: 'yes' } } }]) assert.throws(() => normalize(raw));
  for (const routing of [null, [], { mode: 'fast' }, { unknownQuota: 'guess' }, { unknownCost: null },
    { estimate: { inputTokens: -1 } }, { estimate: { inputTokens: Infinity } }, { estimate: { inputTokens: 10, cachedInputTokens: 11 } },
    { complexity: { impossible: {} } }, { complexity: { simple: { minTier: 'cheap' } } }, { minTierByCapability: { other: 'expert' } },
    { quotaGroups: { account: { models: ['synthetic/missing'] } } }, { quotaGroups: { account: { models: [] } } }, { maxCost: 1 }]) assert.throws(() => policy(routing), JSON.stringify(routing));
});

test('estimates account for cached input and context thresholds; missing prices are not free', () => {
  const estimate = { inputTokens: 1_000, cachedInputTokens: 500, outputTokens: 100 };
  const m = model('a', 2);
  assert.equal(estimateModelCost(m, estimate), 0.0013);
  assert.equal(estimateModelCost({ ...m, cost: { ...m.cost, tiers: [{ inputTokensAbove: 999, input: 4, output: 4, cacheRead: 0.4 }] } }, estimate), 0.0026);
  assert.equal(estimateModelCost({ ...m, cost: { ...m.cost, tiers: [{ inputTokensAbove: 1_000, input: 4, output: 4, cacheRead: 0.4 }] } }, estimate), 0.0013);
  for (const cost of [undefined, {}, { input: NaN, output: 0 }, { input: -1, output: 0 }, { input: 0, output: 0 }, { input: 0, output: 0, cacheRead: 0, tiers: {} }]) assert.equal(estimateModelCost({ cost }, estimate), null);
  assert.equal(estimateModelCost(model('free', 0), estimate), 0);
  assert.equal(estimateModelCost({ cost: { input: 1, output: 1 } }, { ...estimate, cachedInputTokens: 0 }), 0.0011);
});

test('economic modes are deterministic, distinguish unknown cost, and never defeat quality floors', () => {
  const routing = policy({ mode: 'economy', minTierByCapability: { security: 'expert' } }).routing;
  const cheap = assess(model('a', 0), routing);
  const strong = assess(model('b', 2), routing, { declaration: { ...declaration, tier: 'strong' }, score: 20 });
  const expert = assess(model('c', 5), routing, { declaration: { ...declaration, tier: 'expert' }, score: 30 });
  assert.equal(rankEconomicCandidates([expert, strong, cheap], 'economy')[0].key, 'synthetic/a');
  assert.equal(rankEconomicCandidates([cheap, strong, expert], 'quality')[0].key, 'synthetic/c');
  const moderate = [cheap, strong, expert].map(item => assess(item.model, routing, { declaration: { ...declaration, tier: item.tier }, complexity: 'moderate', score: item.score }));
  assert.equal(rankEconomicCandidates(moderate, 'balanced')[0].key, 'synthetic/b');
  assert.equal(assess(model('a', 0), routing, { capability: 'security' }).eligible, false);
  assert.equal(assess(model('a'), routing, { declaration: {} }).eligible, false);
  const unknown = assess({ ...model('b'), cost: undefined }, routing);
  assert.equal(unknown.estimatedCostUsd, null);
  assert.equal(rankEconomicCandidates([unknown, cheap], 'economy')[0].key, cheap.key);
  assert.equal(assess({ ...model('b'), cost: undefined }, { ...routing, unknownCost: 'deny' }).eligible, false);
  const tie = [assess(model('b'), routing), assess(model('a'), routing)];
  assert.equal(rankEconomicCandidates(tie, 'economy')[0].key, 'synthetic/a');
});

test('a capability can lower only its own complexity floor without weakening others', () => {
  const routing = normalize({ version: 2, models: { 'synthetic/a': declaration, 'synthetic/b': { ...declaration, tier: 'strong' } }, routing: {
    complexity: { complex: { minTier: 'strong', preferredTier: 'expert', minTierByCapability: { qa: 'standard' } } },
    minTierByCapability: { security: 'expert' },
  } }).routing;
  const standard = model('a', 1);
  const asQa = assessEconomicCandidate({ model: standard, declaration, routing, capability: 'qa', complexity: 'complex', score: 1, now: 200 });
  assert.equal(asQa.eligible, true);
  assert.equal(asQa.minimumTier, 'standard');
  const asCoding = assessEconomicCandidate({ model: standard, declaration, routing, capability: 'coding', complexity: 'complex', score: 1, now: 200 });
  assert.equal(asCoding.eligible, false, 'other capabilities keep the complex floor');
  assert.deepEqual(asCoding.reasons, ['below-quality-floor']);
  const asSecurity = assessEconomicCandidate({ model: standard, declaration, routing, capability: 'security', complexity: 'simple', score: 1, now: 200 });
  assert.equal(asSecurity.eligible, false, 'global capability floor still applies');
  assert.throws(() => normalize({ version: 2, models: { 'synthetic/a': declaration }, routing: { complexity: { complex: { minTierByCapability: { unknown: 'standard' } } } } }));
  assert.throws(() => normalize({ version: 2, models: { 'synthetic/a': declaration }, routing: { complexity: { complex: { minTierByCapability: { qa: 'cheap' } } } } }));
});

test('quota contract supports shared, independent, overlapping and missing groups in native units', () => {
  const routing = policy({ quotaGroups: { shared: { models: ['synthetic/a', 'synthetic/b'] }, independent: { models: ['synthetic/c'] }, monthly: { models: ['synthetic/a'] } } }).routing;
  const readings = { shared: snapshot(100, 'tokens'), independent: snapshot(25, 'credits'), monthly: snapshot(1, 'usd') };
  const readQuota = group => readings[group];
  for (const id of ['a', 'b']) assert.equal(assessQuota(`synthetic/${id}`, routing, readQuota, 200).status, 'exhausted');
  assert.equal(assessQuota('synthetic/c', routing, readQuota, 200).allowed, true);
  readings.shared = snapshot(50, 'tokens');
  readings.monthly = snapshot(100, 'usd');
  assert.equal(assessQuota('synthetic/a', routing, readQuota, 200).allowed, false);
  assert.equal(assessQuota('synthetic/b', routing, readQuota, 200).allowed, true);
  assert.equal(assessQuota('synthetic/other', routing, readQuota, 200).status, 'unknown');
  assert.equal(assessQuota('synthetic/other', { ...routing, unknownQuota: 'deny' }, readQuota, 200).allowed, false);
  assert.equal(assessQuota('synthetic/a', { ...routing, unknownQuota: 'deny' }, () => { throw new Error('private adapter diagnostic'); }, 200).allowed, false);
});

test('quota freshness, reset boundaries, multiple windows and malformed snapshots are explicit', () => {
  assert.equal(quotaSnapshotStatus(snapshot(), 200).status, 'available');
  assert.equal(quotaSnapshotStatus(snapshot(), 99).reason, 'future');
  assert.equal(quotaSnapshotStatus(snapshot(), 500).reason, 'stale');
  assert.equal(quotaSnapshotStatus({ ...snapshot(), expiresAt: 1_000 }, 600).reason, 'stale');
  assert.equal(quotaSnapshotStatus(undefined, 200).reason, 'missing');
  assert.equal(quotaSnapshotStatus({ ...snapshot(), meters: [] }, 200).reason, 'invalid');
  assert.equal(quotaSnapshotStatus({ ...snapshot(), meters: [{ ...snapshot().meters[0], limit: 0 }] }, 200).status, 'exhausted');
  const multi = snapshot(1);
  multi.meters.push({ id: 'other', used: 10, limit: 10, unit: 'credits' });
  assert.equal(quotaSnapshotStatus(multi, 200).status, 'exhausted');
  const mixed = { observedAt: 100, expiresAt: 1_000, meters: [{ id: 'short', used: 1, limit: 10, unit: 'requests', resetsAt: 150 }, { id: 'long', used: 10, limit: 10, unit: 'tokens', resetsAt: 900 }] };
  assert.equal(quotaSnapshotStatus(mixed, 200).status, 'exhausted', 'expired window cannot hide a still-current exhausted window');
  mixed.meters[1].used = 9;
  assert.equal(quotaSnapshotStatus(mixed, 200).reason, 'stale');
  for (const s of [null, { ...snapshot(), secret: 'do-not-echo' }, { ...snapshot(), expiresAt: 100 },
    { ...snapshot(), meters: [{ id: 'x', used: -1, limit: 10, unit: 'tokens' }] },
    { ...snapshot(), meters: [{ id: 'x', used: NaN, limit: 10, unit: 'tokens' }] },
    { ...snapshot(), meters: [...snapshot().meters, ...snapshot().meters] }]) assert.throws(() => validateQuotaSnapshot(s));
});

test('expired snapshots are evicted before enforcing the group capacity', () => {
  let now = 200;
  const store = createQuotaStore(() => now);
  for (let i = 0; i < 256; i++) {
    const request = { group: `g${i}`, snapshot: snapshot() };
    store.receive(request);
    assert.equal(request.accepted, true);
  }
  const blocked = { group: 'new', snapshot: snapshot() }; store.receive(blocked);
  assert.ok(blocked.error);
  now = 500;
  const request = { group: 'new', snapshot: { ...snapshot(), observedAt: 500, expiresAt: 1000, meters: [{ id: 'window', used: 0, limit: 1, unit: 'requests' }] } };
  store.receive(request);
  assert.equal(request.accepted, true);
  assert.equal(store.get('g0'), undefined);
});

test('quota event bridge requires acknowledgement, copies snapshots and invalidates malformed updates', () => {
  const bus = new EventEmitter();
  const pi = { events: bus };
  assert.throws(() => publishRouterQuota(pi, 'account', snapshot()), /unconfirmed/);
  const store = createQuotaStore(() => 200);
  bus.on(routerQuotaEvent, request => store.receive(request));
  const s = snapshot();
  publishRouterQuota(pi, 'account', s);
  s.meters[0].used = 100;
  assert.equal(store.get('account').meters[0].used, 0);
  const copy = store.get('account'); copy.meters[0].used = 100;
  assert.equal(store.get('account').meters[0].used, 0);
  assert.throws(() => publishRouterQuota(pi, 'account', { secret: 'never-output-this' }), error => !error.message.includes('never-output-this'));
  assert.equal(store.get('account'), undefined);
  publishRouterQuota(pi, 'account', snapshot(100));
  assert.throws(() => publishRouterQuota(pi, 'account', { ...snapshot(0), observedAt: 99 }), /rejected/);
  assert.equal(store.get('account').meters[0].used, 100, 'out-of-order responses cannot erase confirmed exhaustion');
  assert.throws(() => publishRouterQuota(pi, 'account', { ...snapshot(0), observedAt: 300 }), /rejected/);
  assert.equal(store.get('account').meters[0].used, 100, 'future timestamps cannot replace the last reading');
  publishRouterQuota(pi, 'account', { ...snapshot(1), observedAt: 200 });
  assert.equal(store.get('account').meters[0].used, 1);
  publishRouterQuota(pi, 'account', null);
  assert.equal(store.get('account'), undefined);
});
