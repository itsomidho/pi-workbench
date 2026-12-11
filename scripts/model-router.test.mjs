import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { requestRouterRole } from './router-role.mjs';
import { publishRouterQuota } from './router-quota.mjs';

let instance = 0;
async function harness(t, initialRole) {
  const keys = ['PI_ROUTER_ROLE', 'PI_ROUTER_PROVIDER', 'PI_ROUTER_MODEL', 'PI_ROUTER_TRACE', 'PI_ROUTER_COMPLEXITY', 'PI_MODEL_CAPABILITIES_FILE'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  const policyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-router-policy-'));
  t.after(() => fs.rmSync(policyDir, { recursive: true, force: true }));
  // Keep the default account policy out of tests that use synthetic models.
  process.env.PI_MODEL_CAPABILITIES_FILE = path.join(policyDir, 'model-capabilities.json');
  if (initialRole !== undefined) process.env.PI_ROUTER_ROLE = initialRole;
  t.after(() => {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  const module = await import(`../extensions/model-router.ts?test=${instance++}`);
  const commands = new Map();
  const tools = new Map();
  const bus = new EventEmitter();
  const events = { emit: (name, data) => bus.emit(name, data), on: (name, handler) => { bus.on(name, handler); return () => bus.off(name, handler); } };
  let virtual;
  module.default({
    events,
    registerCommand: (name, command) => commands.set(name, command),
    registerTool: tool => tools.set(tool.name, tool),
    registerVirtualModel: model => { virtual = model; },
  });
  const general = { provider: 'test', id: 'general', api: 'openai-responses', reasoning: false, input: ['text'], contextWindow: 200_000 };
  const reasoning = { provider: 'test', id: 'reasoning', api: 'openai-responses', reasoning: true, input: ['text'], contextWindow: 100_000 };
  const notifications = [];
  let branch = [];
  const ctx = {
    model: { provider: 'router', id: 'auto' },
    modelRegistry: { getAvailable: () => [general, reasoning] },
    sessionManager: { getBranch: () => branch },
    ui: { notify: (text, level) => notifications.push({ text, level }) },
  };
  return {
    ...module, commands, tools, notifications, ctx, general, reasoning, events,
    setBranch: entries => { branch = entries; },
    route: (extra = {}) => virtual.route({ reason: 'user', messages: [], thinkingLevel: 'medium', ...extra }, ctx),
    status: async () => {
      await commands.get('router-status').handler('', ctx);
      return notifications.at(-1);
    },
  };
}

test('environment initializes role; command changes both selection and status', async t => {
  const h = await harness(t, 'think');
  assert.equal(h.getRouterRole(), 'think');
  assert.equal((await h.route()).model.id, 'reasoning');
  await h.commands.get('router-role').handler(' developer ', h.ctx);
  assert.equal(process.env.PI_ROUTER_ROLE, 'think', 'session override must not rewrite environment');
  assert.equal(h.getRouterRole(), 'developer');
  assert.equal((await h.route()).model.id, 'general');
  assert.match((await h.status()).text, /Role: developer; base requirements:.*"reasoning":false/);
});

test('local role setter changes use the same effective profile', async t => {
  const h = await harness(t, 'developer');
  h.setRouterRole('think');
  assert.equal((await h.route()).model.id, 'reasoning');
  assert.match((await h.status()).text, /Role: think;/);
});

test('event-bus requests update the registered router and require acknowledgement', async t => {
  const h = await harness(t, 'think');
  assert.equal(requestRouterRole({ events: h.events }, 'developer'), 'developer');
  assert.equal(h.getRouterRole(), 'developer');
  assert.equal((await h.route()).model.id, 'general');
  assert.match((await h.status()).text, /Role: developer;/);
  assert.throws(() => requestRouterRole({ events: h.events }, 'missing'), /Unknown router role/);
  assert.equal(h.getRouterRole(), 'developer');
  assert.throws(() => requestRouterRole({ events: { emit() {} } }, 'developer'), /unavailable or role update unconfirmed/);
});

test('unset environment defaults and invalid commands preserve current role', async t => {
  const h = await harness(t);
  assert.equal(h.getRouterRole(), 'default');
  for (const role of ['missing', 'constructor', '__proto__']) {
    await h.commands.get('router-role').handler(role, h.ctx);
    assert.equal(h.notifications.at(-1).level, 'error');
    assert.throws(() => h.setRouterRole(role), /Unknown router role/);
    assert.equal(h.getRouterRole(), 'default');
  }
});

test('invalid environment role fails explicitly and can be corrected', async t => {
  const h = await harness(t, 'missing');
  await assert.rejects(h.route(), /Unknown router role: missing/);
  assert.equal((await h.status()).level, 'error');
  h.setRouterRole('think');
  assert.equal((await h.route()).model.id, 'reasoning');
});

test('status separates virtual selection from branch-local physical response evidence', async t => {
  const h = await harness(t, 'think');
  assert.match((await h.status()).text, /unknown \(no physical response metadata on this branch\)/);
  h.setBranch([
    { type: 'message', message: { role: 'assistant', provider: 'test', model: 'old' } },
    { type: 'message', message: { role: 'assistant', provider: 'test', model: 'reasoning' } },
    { type: 'message', message: { role: 'user', content: 'next' } },
  ]);
  const { text } = await h.status();
  assert.match(text, /Selected model: router\/auto; routing: active/);
  assert.match(text, /Last physical response model: test\/reasoning/);
  assert.match(text, /not tool permissions or advisor isolation/);
  h.setBranch([]);
  assert.match((await h.status()).text, /unknown \(no physical response metadata/);
  h.setBranch([{ type: 'message', message: { role: 'assistant', provider: 'router', model: 'auto', stopReason: 'error' } }]);
  assert.match((await h.status()).text, /Last physical response model: unknown/);
});

test('direct physical selection is reported as routing inactive', async t => {
  const h = await harness(t, 'think');
  h.ctx.model = h.general;
  assert.match((await h.status()).text, /Selected model: test\/general; routing: inactive/);
});

test('role change takes effect on next user request, retaining continuation stickiness', async t => {
  const h = await harness(t, 'developer');
  h.setRouterRole('think');
  const continuation = await h.route({ reason: 'continuation', previous: { model: h.general } });
  assert.equal(continuation.model.id, 'general');
  assert.equal((await h.route()).model.id, 'reasoning');
});

test('native SDK tool protocols are eligible while unknown protocols and context sizes fail closed', async t => {
  const h = await harness(t, 'think');
  for (const api of ['openai-completions', 'mistral-conversations', 'openai-responses', 'azure-openai-responses', 'openai-codex-responses', 'anthropic-messages', 'bedrock-converse-stream', 'google-generative-ai', 'google-vertex', 'pi-messages']) {
    h.ctx.modelRegistry.getAvailable = () => [{ ...h.reasoning, api }];
    assert.equal((await h.route()).model.api, api);
  }
  h.ctx.modelRegistry.getAvailable = () => [{ ...h.reasoning, api: 'unknown-protocol' }];
  await assert.rejects(h.route(), /No accessible model/);
  for (const contextWindow of [undefined, 0, NaN, 99_999]) {
    h.ctx.modelRegistry.getAvailable = () => [{ ...h.reasoning, contextWindow }];
    await assert.rejects(h.route(), /No accessible model/);
  }
});

test('retry fallback excludes the full failed chain, exhausts explicitly, and resets for a new user request', async t => {
  const h = await harness(t, 'think');
  const candidates = [300_000, 200_000, 100_000].map((contextWindow, i) => ({ ...h.reasoning, id: `candidate-${i}`, contextWindow }));
  h.ctx.modelRegistry.getAvailable = () => candidates;
  const first = await h.route();
  assert.equal(first.model.id, 'candidate-0');
  const second = await h.route({ reason: 'retry', state: first.state, failed: { model: first.model } });
  assert.equal(second.model.id, 'candidate-1');
  const third = await h.route({ reason: 'retry', state: second.state, failed: { model: second.model } });
  assert.equal(third.model.id, 'candidate-2', 'Retry must not cycle back to an already failed model');
  await assert.rejects(h.route({ reason: 'retry', state: third.state, failed: { model: third.model } }), /No accessible model/);
  assert.equal((await h.route({ reason: 'user', state: third.state })).model.id, 'candidate-0');
  const continued = await h.route({ reason: 'continuation', state: third.state, previous: { model: third.model } });
  assert.equal(continued.model.id, 'candidate-2');
  assert.deepEqual(continued.state.failedModels, [], 'A successful continuation starts no failure quarantine');
});

test('a routing-error retry cannot resurrect a quarantined previous successful model', async t => {
  const h = await harness(t, 'think');
  h.ctx.modelRegistry.getAvailable = () => [h.reasoning];
  await assert.rejects(h.route({ reason: 'retry', state: { provider: 'test', id: 'reasoning', failedModels: ['test/reasoning'] }, previous: { model: h.reasoning } }), /No accessible model/);
});

test('provider-only overrides can fall back, while pinned failed models fail explicitly', async t => {
  const h = await harness(t, 'think');
  const other = { ...h.reasoning, id: 'backup' };
  h.ctx.modelRegistry.getAvailable = () => [h.reasoning, other];
  process.env.PI_ROUTER_PROVIDER = 'test';
  const first = await h.route();
  assert.equal((await h.route({ reason: 'retry', state: first.state, failed: { model: first.model } })).model.id, 'backup');
  process.env.PI_ROUTER_MODEL = 'reasoning';
  await assert.rejects(h.route({ reason: 'retry', failed: { model: h.reasoning } }), /Requested router override is unavailable/);
});

test('complexity and declared work capability select a suitable stage model', async t => {
  const h = await harness(t, 'developer');
  const coding = { ...h.reasoning, id: 'coding-expert', workbenchRouting: { capabilities: ['coding'], tier: 'expert' } };
  h.ctx.modelRegistry.getAvailable = () => [h.general, coding];
  const request = { reason: 'user', messages: [], thinkingLevel: 'low' };
  requestRouterRole({ events: h.events }, 'developer', 'complex');
  const result = await h.route(request);
  assert.equal(result.model.id, 'coding-expert');
  assert.equal(result.thinkingLevel, 'high');
  assert.equal(result.state.complexity, 'complex');
});

test('capability stage allowlists restrict candidates and fallback', async t => {
  const h = await harness(t, 'developer');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-policy-')), 'policy.json');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  fs.writeFileSync(file, JSON.stringify({ version: 1, defaults: { allowUnlistedModels: false }, models: {
    'test/general': { enabled: true, capabilities: ['coding'], tier: 'standard' },
    'test/reasoning': { enabled: true, capabilities: ['planning'], tier: 'expert' },
  }, stages: { coding: ['test/general'] } }));
  process.env.PI_MODEL_CAPABILITIES_FILE = file;
  assert.equal((await h.route()).model.id, 'general');
  h.ctx.modelRegistry.getAvailable = () => [h.reasoning];
  await assert.rejects(h.route(), /No accessible model/);
});

for (const [label, contents] of [
  ['invalid JSON', '{fixture-private-invalid'],
  ['null', 'null'],
  ['array', '[]'],
  ['invalid models', JSON.stringify({ models: [] })],
  ['invalid defaults', JSON.stringify({ models: {}, defaults: { allowUnlistedModels: 'true' } })],
  ['invalid model capabilities', JSON.stringify({ models: { 'test/general': { capabilities: 'coding', tier: 'strong' } } })],
  ['invalid stages', JSON.stringify({ models: {}, stages: { coding: 'test/general' } })],
  ['null stages', JSON.stringify({ models: {}, stages: null })],
]) {
  test(`router rejects ${label} policy for user, continuation, retry, and Advisor`, async t => {
    const h = await harness(t, 'developer');
    fs.writeFileSync(process.env.PI_MODEL_CAPABILITIES_FILE, contents);
    for (const request of [
      {}, { reason: 'continuation', previous: { model: h.general } },
      { reason: 'retry', failed: { model: h.reasoning } },
    ]) await assert.rejects(h.route(request), /Cannot read or validate model capability policy/);
    await assert.rejects(h.tools.get('think_advisor').execute('advisor', { brief: 'Review' }, undefined, undefined, h.ctx),
      /Cannot read or validate model capability policy/);
  });
}

test('an empty restrictive policy denies all models; an explicitly permissive one allows them', async t => {
  const h = await harness(t, 'developer');
  const file = process.env.PI_MODEL_CAPABILITIES_FILE;
  fs.writeFileSync(file, JSON.stringify({ models: {}, defaults: { allowUnlistedModels: false } }));
  await assert.rejects(h.route(), /No accessible model/);
  fs.writeFileSync(file, JSON.stringify({ models: {}, defaults: { allowUnlistedModels: true } }));
  assert.equal((await h.route()).model.id, 'general');
});

test('each user, continuation, retry, and Advisor request reads its policy exactly once', async t => {
  const h = await harness(t, 'developer');
  const file = process.env.PI_MODEL_CAPABILITIES_FILE;
  fs.writeFileSync(file, JSON.stringify({ models: {
    'test/general': { capabilities: ['coding', 'planning'], tier: 'strong' },
    'test/reasoning': { capabilities: ['coding', 'planning'], tier: 'strong' },
  } }));
  const originalRead = fs.readFileSync;
  let reads = 0;
  t.mock.method(fs, 'readFileSync', function (target, ...args) {
    if (target === file) reads++;
    return originalRead.call(this, target, ...args);
  });
  const first = await h.route();
  assert.equal(first.model.id, 'general');
  assert.equal(reads, 1);
  await h.route({ reason: 'continuation', previous: { model: first.model } });
  assert.equal(reads, 2);
  const fallback = await h.route({ reason: 'retry', state: first.state, failed: { model: first.model } });
  assert.equal(fallback.model.id, 'reasoning');
  assert.deepEqual(fallback.state.failedModels, ['test/general']);
  assert.equal(reads, 3);
  h.ctx.modelRegistry.streamSimple = model => ({ result: async () => ({ provider: model.provider, model: model.id, stopReason: 'stop', content: [{ type: 'text', text: 'Analysis.' }] }) });
  const advisor = h.tools.get('think_advisor');
  await advisor.execute('advisor', { brief: 'Review supplied evidence' }, undefined, undefined, h.ctx);
  assert.equal(reads, 4);
  fs.writeFileSync(file, '{invalid-private-policy');
  await assert.rejects(advisor.execute('advisor', { brief: 'Review again' }, undefined, undefined, h.ctx), /Cannot read or validate model capability policy/);
  assert.equal(reads, 5, 'Advisor must not reuse an earlier valid snapshot');
});

test('selection uses one consistent snapshot and reloads policy on the next request', async t => {
  const h = await harness(t, 'developer');
  const file = process.env.PI_MODEL_CAPABILITIES_FILE;
  fs.writeFileSync(file, JSON.stringify({ models: {
    'test/general': { capabilities: ['coding'], tier: 'strong' },
  } }));
  h.ctx.modelRegistry.getAvailable = () => {
    // Simulate an edit after validation but before filtering and scoring.
    fs.writeFileSync(file, JSON.stringify({ models: {}, defaults: { allowUnlistedModels: false } }));
    return [h.general, h.reasoning];
  };
  assert.equal((await h.route()).model.id, 'general');
  await assert.rejects(h.route(), /No accessible model/, 'Next request must see the restrictive edit');
  fs.unlinkSync(file);
  assert.equal((await h.route()).model.id, 'general', 'A missing file keeps the existing permissive default');
});

for (const reason of ['user', 'continuation', 'retry']) {
  test(`a previously valid policy is revalidated on ${reason}`, async t => {
    const h = await harness(t, 'developer');
    const file = process.env.PI_MODEL_CAPABILITIES_FILE;
    fs.writeFileSync(file, JSON.stringify({ models: { 'test/general': { capabilities: ['coding'], tier: 'strong' } } }));
    const first = await h.route();
    fs.writeFileSync(file, '{invalid-private-policy');
    const request = { reason, state: first.state, previous: { model: first.model } };
    if (reason === 'retry') request.failed = { model: first.model };
    await assert.rejects(h.route(request), /Cannot read or validate model capability policy/);
  });
}

test('legacy bare policies remain usable', async t => {
  const h = await harness(t, 'developer');
  fs.writeFileSync(process.env.PI_MODEL_CAPABILITIES_FILE, JSON.stringify({
    'test/general': { capabilities: ['coding'], tier: 'strong' },
  }));
  assert.equal((await h.route()).model.id, 'general');
});

test('explicit model override still respects role requirements', async t => {
  const h = await harness(t, 'think');
  process.env.PI_ROUTER_MODEL = 'general';
  await assert.rejects(h.route(), /Requested router override is unavailable/);
  h.setRouterRole('developer');
  assert.equal((await h.route()).model.id, 'general');
});


test('router tools share registered command state and report continuation limits', async t => {
  const h = await harness(t, 'developer');
  const set = h.tools.get('router_set_role');
  const status = h.tools.get('router_status');
  const changed = await set.execute('set', { role: 'think', complexity: 'complex' }, undefined, undefined, h.ctx);
  assert.equal(changed.details.role, 'think');
  assert.equal(changed.details.complexity, 'complex');
  assert.equal(changed.details.routingActive, true);
  assert.equal(changed.details.lastPhysicalResponseModel, null);
  assert.match(changed.details.appliesTo, /not the current tool continuation/);
  assert.match((await h.status()).text, /Role: think;/);
  await h.commands.get('router-role').handler('developer simple', h.ctx);
  assert.equal((await status.execute('status', {}, undefined, undefined, h.ctx)).details.role, 'developer');
  await assert.rejects(set.execute('set', { role: 'missing' }, undefined, undefined, h.ctx), /Unknown router role/);
  await assert.rejects(set.execute('set', { role: 'think', complexity: 'invalid' }, undefined, undefined, h.ctx), /Unknown router complexity/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(set.execute('set', { role: 'think' }, controller.signal, undefined, h.ctx), /cancelled/);
  assert.equal(h.getRouterRole(), 'developer');
  h.ctx.model = h.general;
  assert.equal((await status.execute('status', {}, undefined, undefined, h.ctx)).details.routingActive, false);
});

test('Advisor selects its own profile without mutating coordinator, honours scope and fails closed', async t => {
  const h = await harness(t, 'developer');
  let selected;
  h.ctx.modelRegistry.streamSimple = (model, context) => {
    selected = model;
    assert.deepEqual(context.tools, []);
    return { result: async () => ({ role: 'assistant', provider: model.provider, model: model.id, stopReason: 'stop', content: [{ type: 'text', text: 'Separate analysis.' }] }) };
  };
  const advisor = h.tools.get('think_advisor');
  const result = await advisor.execute('advisor', { brief: 'Review supplied evidence' }, undefined, undefined, h.ctx);
  assert.equal(selected.id, 'reasoning');
  assert.equal(result.details.effectiveRole, 'think-advisor');
  assert.equal(h.getRouterRole(), 'developer');
  assert.equal(h.getRouterComplexity(), 'moderate');
  h.ctx.scopedModels = [{ model: h.general }];
  await assert.rejects(advisor.execute('advisor', { brief: 'Review' }, undefined, undefined, h.ctx), /No accessible model/);
  assert.equal(h.getRouterRole(), 'developer');
  h.ctx.scopedModels = [{ model: h.reasoning }];
  assert.equal((await advisor.execute('advisor', { brief: 'Review again' }, undefined, undefined, h.ctx)).details.physicalResponseModel, 'test/reasoning');
});

test('Advisor honors a directly selected compatible model instead of switching providers', async t => {
  const h = await harness(t, 'developer');
  const advisor = h.tools.get('think_advisor');
  const backup = { ...h.reasoning, provider: 'backup', id: 'reasoning' };
  h.ctx.model = { ...h.reasoning, provider: 'direct', id: 'reasoning' };
  h.ctx.modelRegistry.getAvailable = () => [h.reasoning, backup, h.ctx.model];
  let selected;
  h.ctx.modelRegistry.streamSimple = (model) => {
    selected = model;
    return { result: async () => ({ provider: model.provider, model: model.id, stopReason: 'stop', content: [{ type: 'text', text: 'Direct analysis.' }] }) };
  };
  const result = await advisor.execute('advisor', { brief: 'Review direct model' }, undefined, undefined, h.ctx);
  assert.equal(selected.provider, 'direct');
  assert.equal(result.details.selectedModel, 'direct/reasoning');
  assert.equal(h.getRouterRole(), 'developer');
});

test('Advisor fails clearly when the directly selected model is unsuitable', async t => {
  const h = await harness(t, 'developer');
  const advisor = h.tools.get('think_advisor');
  h.ctx.model = h.general;
  await assert.rejects(advisor.execute('advisor', { brief: 'Review direct model' }, undefined, undefined, h.ctx), /Selected direct model test\/general does not satisfy think-advisor requirements/);
  assert.equal(h.getRouterRole(), 'developer');
});

test('Advisor respects capability policy and prevents overlapping requests', async t => {
  const h = await harness(t, 'developer');
  const advisor = h.tools.get('think_advisor');
  h.ctx.modelRegistry.getAvailable = () => [{ ...h.reasoning, workbenchRouting: { capabilities: ['coding'] } }];
  await assert.rejects(advisor.execute('advisor', { brief: 'Review' }, undefined, undefined, h.ctx), /No accessible model/);
  h.ctx.modelRegistry.getAvailable = () => [h.reasoning];
  let finish;
  h.ctx.modelRegistry.streamSimple = () => ({ result: () => new Promise(resolve => { finish = resolve; }) });
  const pending = advisor.execute('advisor', { brief: 'Review' }, undefined, undefined, h.ctx);
  await assert.rejects(advisor.execute('advisor2', { brief: 'Review' }, undefined, undefined, h.ctx), /already running/);
  finish({ provider: 'test', model: 'reasoning', stopReason: 'stop', content: [{ type: 'text', text: 'Done' }] });
  await pending;
  assert.equal(h.getRouterRole(), 'developer');
});

function economicSetup(h, routing = {}) {
  const models = ['standard', 'strong', 'expert'].map((tier, i) => ({
    ...h.reasoning, provider: i === 2 ? 'other' : 'test', id: tier,
    cost: { input: i + 1, output: i + 1, cacheRead: 0 },
    workbenchRouting: { capabilities: ['security'], tier: 'expert' }, // must not override saved quality
  }));
  const policy = { version: 2, models: Object.fromEntries(models.map((m, i) => [`${m.provider}/${m.id}`, { capabilities: ['coding', 'planning', 'security'], tier: ['standard', 'strong', 'expert'][i] }])), routing };
  h.ctx.modelRegistry.getAvailable = () => models;
  const save = () => fs.writeFileSync(process.env.PI_MODEL_CAPABILITIES_FILE, JSON.stringify(policy));
  save();
  return { models, policy, save };
}
const quotaReading = (used = 0) => ({ observedAt: Date.now() - 10, expiresAt: Date.now() + 60_000, meters: [{ id: 'window', used, limit: 100, unit: 'credits' }] });

test('economic policy is opt-in; modes and role/complexity floors use user declarations', async t => {
  const h = await harness(t, 'developer');
  const { models, policy, save } = economicSetup(h, { mode: 'economy', minTierByCapability: { security: 'expert' } });
  assert.equal((await h.route()).model.id, 'standard');
  policy.routing.mode = 'balanced'; save();
  assert.equal((await h.route()).model.id, 'strong');
  policy.routing.mode = 'quality'; save();
  assert.equal((await h.route()).model.id, 'expert');
  policy.routing.mode = 'economy'; save();
  h.setRouterRole('security-auditor', 'simple');
  assert.equal((await h.route()).model.id, 'expert', 'cheap security model cannot bypass floor');
  h.setRouterRole('developer', 'complex');
  policy.routing.complexity = { complex: { minTier: 'strong' } }; save();
  assert.equal((await h.route()).model.id, 'strong');
  delete policy.routing; save();
  // Legacy inline metadata remains authoritative, hence none declare coding.
  await assert.rejects(h.route(), /No accessible model/);
  h.ctx.modelRegistry.getAvailable = () => models.map(({ workbenchRouting, ...model }) => model);
  assert.equal((await h.route()).model.id, 'expert');
  assert.equal(h.routerStatus(h.ctx).lastEconomicDecision, null);
});

test('economic routing respects scope, stage allowlists, disabled models and explicit pins', async t => {
  const h = await harness(t, 'developer');
  const { models, policy, save } = economicSetup(h, { mode: 'economy' });
  h.ctx.scopedModels = [{ model: models[1] }, { model: models[2] }];
  assert.equal((await h.route()).model.id, 'strong');
  policy.stages = { coding: ['other/expert'] }; save();
  assert.equal((await h.route()).model.id, 'expert');
  process.env.PI_ROUTER_MODEL = 'test/standard';
  await assert.rejects(h.route(), /override is unavailable/);
  delete process.env.PI_ROUTER_MODEL;
  delete policy.stages; delete h.ctx.scopedModels;
  policy.models['test/standard'].enabled = false; save();
  assert.equal((await h.route()).model.id, 'strong');
  policy.routing.complexity = { moderate: { minTier: 'expert' } }; save();
  process.env.PI_ROUTER_MODEL = 'test/strong';
  await assert.rejects(h.route(), /economic policy/);
  assert.deepEqual(h.routerStatus(h.ctx).lastEconomicDecision.candidates[0].reasons, ['below-quality-floor']);
});

test('economic selection preserves mandatory reasoning, vision, tools and context checks', async t => {
  const h = await harness(t, 'think');
  const { models, policy, save } = economicSetup(h, { mode: 'economy' });
  for (const invalid of [{ reasoning: false }, { contextWindow: 1 }, { api: 'unknown' }]) {
    h.ctx.modelRegistry.getAvailable = () => [{ ...models[0], ...invalid }, models[2]];
    assert.equal((await h.route()).model.id, 'expert');
  }
  h.setRouterRole('qa');
  for (const value of Object.values(policy.models)) value.capabilities.push('qa');
  save();
  h.ctx.modelRegistry.getAvailable = () => [models[0], { ...models[2], input: ['image', 'text'] }];
  assert.equal((await h.route()).model.id, 'expert');
});

test('quota groups span models and providers; exhausted shared allowance cannot be evaded', async t => {
  const h = await harness(t, 'developer');
  const { policy, save } = economicSetup(h, { mode: 'economy', unknownQuota: 'deny', quotaGroups: { shared: { models: ['test/standard', 'test/strong'] }, independent: { models: ['other/expert'] } } });
  await assert.rejects(h.route(), /economic policy/);
  publishRouterQuota({ events: h.events }, 'shared', quotaReading(100));
  publishRouterQuota({ events: h.events }, 'independent', quotaReading(1));
  assert.equal((await h.route()).model.provider, 'other');
  publishRouterQuota({ events: h.events }, 'independent', quotaReading(100));
  await assert.rejects(h.route(), /economic policy/);
  policy.routing.quotaGroups.shared.models.push('other/expert'); save();
  publishRouterQuota({ events: h.events }, 'independent', quotaReading(1));
  await assert.rejects(h.route(), /economic policy/, 'all applicable groups must be eligible');
  policy.routing.unknownQuota = 'allow'; save();
  publishRouterQuota({ events: h.events }, 'shared', null);
  publishRouterQuota({ events: h.events }, 'shared', { ...quotaReading(), observedAt: 0, expiresAt: 1 });
  assert.equal((await h.route()).model.id, 'standard');
  const decision = h.routerStatus(h.ctx).lastEconomicDecision;
  assert.equal(decision.candidates[0].quota.groups[0].reason, 'stale');
  assert.match((await h.status()).text, /Last economic decision/);
});

test('sticky economics retain turn capability/complexity, but stop rather than switch on exhaustion', async t => {
  const h = await harness(t, 'developer');
  const { policy, save } = economicSetup(h, { mode: 'balanced', unknownQuota: 'deny', quotaGroups: { account: { models: ['test/standard', 'test/strong', 'other/expert'] } } });
  publishRouterQuota({ events: h.events }, 'account', quotaReading());
  const first = await h.route();
  assert.equal(first.model.id, 'strong');
  h.setRouterRole('security-auditor', 'complex');
  policy.routing.minTierByCapability = { security: 'expert' }; save();
  const next = { reason: 'continuation', previous: { model: first.model }, state: first.state };
  assert.equal((await h.route(next)).model.id, 'strong');
  assert.equal(h.routerStatus(h.ctx).lastEconomicDecision.reason, 'sticky-continuation');
  assert.equal((await h.route({ state: first.state })).model.id, 'expert', 'new user applies updated role and complexity');
  publishRouterQuota({ events: h.events }, 'account', quotaReading(100));
  await assert.rejects(h.route(next), /Sticky continuation stopped/);
  assert.equal(h.routerStatus(h.ctx).lastEconomicDecision.selectedModel, null);
});

test('unknown-cost policy and retry quarantine remain effective in economic mode', async t => {
  const h = await harness(t, 'developer');
  const { models, policy, save } = economicSetup(h, { mode: 'economy', unknownCost: 'deny' });
  delete models[0].cost;
  assert.equal((await h.route()).model.id, 'strong');
  const first = await h.route();
  const second = await h.route({ reason: 'retry', failed: { model: first.model }, state: first.state });
  assert.equal(second.model.id, 'expert');
  await assert.rejects(h.route({ reason: 'retry', failed: { model: second.model }, state: second.state }), /economic policy/);
  assert.equal((await h.route()).model.id, 'strong');
  policy.routing.unknownCost = 'allow'; save();
  assert.equal((await h.route()).model.id, 'strong', 'unknown is not cheaper than a known positive price');
});

test('policy errors name the structural cause, the fix, and never echo file contents', async t => {
  const h = await harness(t, 'developer');
  const file = process.env.PI_MODEL_CAPABILITIES_FILE;
  fs.writeFileSync(file, JSON.stringify({ version: 2, models: { 'test/general': { capabilities: ['coding'], tier: 'standard' } }, routing: { complexity: { complex: { minTierByCapability: { unknown: 'standard' } } } } }));
  await assert.rejects(h.route(), /Cannot read or validate model capability policy: Invalid complexity capability floor fields\. Fix it \(piw model-capabilities validate\) and reload Workbench/);
  fs.writeFileSync(file, '{"models":{"test/general":{"capabilities":["coding"],"tier":"TOPSECRET"}');
  await assert.rejects(h.route(), error => /not valid JSON/.test(error.message) && !error.message.includes('TOPSECRET') && !error.message.includes('"tier"'));
});

test('legacy sticky continuations stop when scope, approval or allowlist is revoked', async t => {
  const h = await harness(t, 'developer');
  const file = process.env.PI_MODEL_CAPABILITIES_FILE;
  fs.writeFileSync(file, JSON.stringify({
    models: { 'test/general': { capabilities: ['coding'], tier: 'standard' }, 'test/reasoning': { capabilities: ['coding'], tier: 'standard' } },
    stages: { coding: ['test/general', 'test/reasoning'] },
  }));
  const first = await h.route();
  assert.equal(first.model.id, 'general');
  const continuation = { reason: 'continuation', previous: { model: first.model }, state: first.state };
  assert.equal((await h.route(continuation)).model.id, 'general', 'unchanged approval keeps model affinity');
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  policy.stages.coding = ['test/reasoning'];
  fs.writeFileSync(file, JSON.stringify(policy));
  await assert.rejects(h.route(continuation), /outside-stage-allowlist/);
  policy.stages.coding = ['test/general', 'test/reasoning'];
  policy.models['test/general'].enabled = false;
  fs.writeFileSync(file, JSON.stringify(policy));
  await assert.rejects(h.route(continuation), /disabled/);
  fs.writeFileSync(file, JSON.stringify({ models: {}, defaults: { allowUnlistedModels: true } }));
  assert.equal((await h.route(continuation)).model.id, 'general', 'undeclared permissive policy keeps model affinity');
  h.ctx.scopedModels = [{ model: h.reasoning }];
  await assert.rejects(h.route(continuation), /outside-current-scope/);
  h.ctx.scopedModels = [{ model: h.general }, { model: h.reasoning }];
  assert.equal((await h.route(continuation)).model.id, 'general');
  fs.writeFileSync(file, JSON.stringify({ models: { 'test/general': { capabilities: ['security'], tier: 'standard' }, 'test/reasoning': { capabilities: ['coding'], tier: 'standard' } }, defaults: { allowUnlistedModels: true } }));
  await assert.rejects(h.route(continuation), /capability-not-declared/);
  const securityState = { ...first.state, capability: 'security', requirements: { reasoning: false, tools: true, vision: false, contextWindowMin: 64_000, capability: 'security' } };
  assert.equal((await h.route({ ...continuation, state: securityState })).model.id, 'general', 'frozen turn capability still permits the model');
});

test('turn requirements remain frozen on retry after the session role changes', async t => {
  const h = await harness(t, 'developer');
  const { models, policy, save } = economicSetup(h, { mode: 'economy' });
  policy.stages = { coding: ['test/standard', 'test/strong'], security: ['other/expert'] }; save();
  const first = await h.route();
  assert.equal(first.model.id, 'standard');
  h.setRouterRole('security-auditor', 'complex');
  const retry = await h.route({ reason: 'retry', failed: { model: first.model }, state: first.state });
  assert.equal(retry.model.id, 'strong');
  assert.equal(retry.state.requirements.capability, 'coding');
  assert.equal(retry.state.complexity, 'moderate');
  assert.equal((await h.route({ state: retry.state })).model.id, 'expert');
});

test('direct Advisor model cannot be silently replaced by an environment override', async t => {
  const h = await harness(t, 'developer');
  const { models } = economicSetup(h, { mode: 'economy' });
  h.ctx.model = models[1];
  let calls = 0;
  h.ctx.modelRegistry.streamSimple = () => { calls++; };
  process.env.PI_ROUTER_MODEL = 'expert';
  await assert.rejects(h.tools.get('think_advisor').execute('a', { brief: 'Review' }, undefined, undefined, h.ctx), /conflicts with the selected direct model/);
  assert.equal(calls, 0);
});

test('Advisor obeys economic policy without silently replacing a direct physical model', async t => {
  const h = await harness(t, 'developer');
  const { models, policy, save } = economicSetup(h, { mode: 'economy', minTierByCapability: { planning: 'strong' } });
  let calls = 0;
  h.ctx.modelRegistry.streamSimple = model => {
    calls++;
    return { result: async () => ({ provider: model.provider, model: model.id, stopReason: 'stop', content: [{ type: 'text', text: 'Advice' }] }) };
  };
  const advisor = h.tools.get('think_advisor');
  h.ctx.model = models[0];
  await assert.rejects(advisor.execute('a', { brief: 'Review' }, undefined, undefined, h.ctx), /economic policy/);
  assert.equal(calls, 0);
  h.ctx.model = { provider: 'router', id: 'auto' };
  assert.equal((await advisor.execute('a', { brief: 'Review' }, undefined, undefined, h.ctx)).details.selectedModel, 'test/strong');
  policy.routing.mode = 'typo'; save();
  await assert.rejects(h.route({ reason: 'continuation', previous: { model: models[1] } }), /Cannot read or validate/);
});
