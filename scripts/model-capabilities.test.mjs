import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const cli = path.join(root, 'scripts', 'model-capabilities.mjs');

test('interactive capability policy init displays the exact policy it saves', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-capabilities-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'model-capabilities.json');
  const input = [
    'openai-codex/gpt-5',
    'planning,coding,review',
    'strong',
    '',
    'openai-codex/gpt-5',
    '', '', '', '', '', '', 
  ].join('\n') + '\n';
  const output = execFileSync(process.execPath, [cli, 'init', file], { input, encoding: 'utf8' });
  const saved = fs.readFileSync(file, 'utf8');
  const heading = '\nSaved policy:\n';
  assert.ok(output.includes(heading), 'init should label the actual saved policy');
  assert.equal(output.split(heading)[1], saved);
  assert.doesNotMatch(output, /Sample structure/);
  const policy = JSON.parse(saved);
  assert.equal(policy.version, 1);
  assert.equal(policy.defaults.allowUnlistedModels, false);
  assert.deepEqual(policy.models['openai-codex/gpt-5'].capabilities, ['planning', 'coding', 'review']);
  assert.deepEqual(policy.stages.planning, ['openai-codex/gpt-5']);
  assert.deepEqual(policy.stages.qa, []);
  assert.deepEqual(policy.stages.testing, []);
  assert.deepEqual(Object.keys(policy.stages), ['planning', 'coding', 'debugging', 'review', 'qa', 'testing', 'security']);
  assert.equal(Object.keys(policy.models).some(key => key.toLowerCase().includes('tabdl')), false);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.match(execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8' }), /Valid capability policy/);
  assert.match(execFileSync(process.execPath, [cli, 'list', file], { encoding: 'utf8' }), /openai-codex\/gpt-5/);
});

test('capability policy accepts slash-containing model IDs in models and stage allowlists', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-capabilities-slash-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'policy.json');
  const key = 'provider-a/namespace/model-v1';
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    models: { [key]: { capabilities: ['planning'], tier: 'strong' } },
    stages: { planning: [key] },
  }));
  assert.match(execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8' }), /Valid capability policy/);
  assert.ok(execFileSync(process.execPath, [cli, 'list', file], { encoding: 'utf8' }).includes(`planning: ${key}`));
});

test('capability policy rejects malformed keys and unknown stage models', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-capabilities-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'policy.json');
  const model = { capabilities: ['planning'], tier: 'strong' };
  for (const key of ['provider-a//model', 'provider-a/namespace//model', 'provider-a/model/', '/model', 'provider-a/model name']) {
    fs.writeFileSync(file, JSON.stringify({ models: { [key]: model } }));
    assert.throws(() => execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8', stdio: 'pipe' }), error => error.status === 2 && /Invalid model policy/.test(error.stderr), key);
  }
  fs.writeFileSync(file, JSON.stringify({
    models: { 'provider-a/namespace/model': model },
    stages: { planning: ['provider-a/namespace/unknown'] },
  }));
  assert.throws(() => execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8', stdio: 'pipe' }), error => error.status === 2 && /Invalid planning stage allowlist/.test(error.stderr));
});

test('capability policy validation rejects unknown capabilities and stage models', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-capabilities-invalid-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'invalid.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, models: { 'anthropic/claude-test': { capabilities: ['unknown'], tier: 'strong' } } }));
  assert.throws(() => execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8', stdio: 'pipe' }), error => error.status === 2 && /Invalid capabilities/.test(error.stderr));
});

test('interactive init can opt into version-2 economic routing with retried invalid answers', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-capabilities-economic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'model-capabilities.json');
  const input = [
    'provider-a/small', 'coding,testing', 'standard', '',
    '', '', '', '', '', '', '',
    'fast', 'economy', 'sometimes', '', 'deny',
    'security=expert,unknown=strong', 'good', 'security=expert',
    'pool=provider-a/missing', 'pool=provider-a/small',
    '',
  ].join('\n') + '\n';
  const output = execFileSync(process.execPath, [cli, 'init', file], { input, encoding: 'utf8' });
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(output, /Choose one of: quality, balanced, economy/);
  assert.match(output, /Invalid floor: unknown=strong/);
  assert.match(output, /Invalid quota group: pool=provider-a\/missing/);
  assert.equal(policy.version, 2);
  assert.equal(policy.routing.mode, 'economy');
  assert.equal(policy.routing.unknownCost, 'allow');
  assert.equal(policy.routing.unknownQuota, 'deny');
  assert.deepEqual(policy.routing.minTierByCapability, { security: 'expert' });
  assert.deepEqual(policy.routing.quotaGroups, { pool: { models: ['provider-a/small'] } });
  assert.equal(policy.routing.complexity.complex.preferredTier, 'expert');
  assert.match(execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8' }), /Valid capability policy/);
});

test('interactive init keeps version 1 when economic routing is left blank', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-capabilities-v1-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'model-capabilities.json');
  const input = ['provider-a/small', 'coding', 'standard', '', '', '', '', '', '', '', '', ''].join('\n') + '\n';
  execFileSync(process.execPath, [cli, 'init', file], { input, encoding: 'utf8' });
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(policy.version, 1);
  assert.equal(policy.routing, undefined);
});

test('floors prints the enforced matrix, marks overrides and refuses version 1', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-floors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'policy.json');
  const model = { capabilities: ['coding', 'qa', 'security'], tier: 'standard' };
  fs.writeFileSync(file, JSON.stringify({ version: 2, models: { 'provider-a/model': model }, routing: {
    complexity: {
      complex: { minTier: 'strong', preferredTier: 'expert', minTierByCapability: { qa: 'standard' } },
      moderate: { preferredTier: 'strong' },
    },
    minTierByCapability: { security: 'strong' },
  } }));
  const output = execFileSync(process.execPath, [cli, 'floors', file], { encoding: 'utf8' });
  const line = name => output.split('\n').find(row => row.startsWith(name));
  assert.match(output, /Effective quality floors: .*policy\.json \(mode: balanced\)/);
  assert.match(line('qa'), /standard\s+standard\s+standard\*/);
  assert.match(line('coding'), /standard\s+standard\s+strong/);
  assert.match(line('security'), /strong\s+strong\s+strong/);
  assert.match(output, /Preferred tiers: simple=standard moderate=strong complex=expert/);
  assert.match(output, /Top-level capability floors: security=strong/);
  assert.match(output, /per-capability override/);
  assert.equal(fs.readFileSync(file, 'utf8').includes('"routing"'), true, 'inspection must not rewrite the policy');
  fs.writeFileSync(file, JSON.stringify({ models: { 'provider-a/model': model } }));
  assert.throws(() => execFileSync(process.execPath, [cli, 'floors', file], { encoding: 'utf8', stdio: 'pipe' }),
    error => error.status === 2 && /Economic routing is not enabled/.test(error.stderr));
  assert.throws(() => execFileSync(process.execPath, [cli, 'floors', path.join(dir, 'missing.json')], { encoding: 'utf8', stdio: 'pipe' }),
    error => error.status === 2 && /Cannot show floors/.test(error.stderr));
});

test('CLI preserves economic policy settings and uses the same strict versioned contract', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-model-economic-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'policy.json');
  const policy = { version: 2, models: { 'provider-a/model': { capabilities: ['coding'], tier: 'standard' } }, routing: { mode: 'economy', unknownQuota: 'deny', quotaGroups: { account: { models: ['provider-a/model'] } } } };
  fs.writeFileSync(file, JSON.stringify(policy));
  const before = fs.readFileSync(file, 'utf8');
  assert.match(execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8' }), /Valid capability policy/);
  const listed = execFileSync(process.execPath, [cli, 'list', file], { encoding: 'utf8' });
  const routing = JSON.parse(listed.split('routing: ')[1]);
  assert.equal(routing.mode, 'economy');
  assert.equal(routing.unknownQuota, 'deny');
  assert.deepEqual(routing.quotaGroups, policy.routing.quotaGroups);
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'inspection must not rewrite user policy');
  for (const invalid of [{ ...policy, version: 1 }, { ...policy, version: 3 }, { ...policy, routing: { ...policy.routing, unknownField: true } }, { ...policy, defaults: { allowUnlistedModels: 'yes' } }]) {
    fs.writeFileSync(file, JSON.stringify(invalid));
    assert.throws(() => execFileSync(process.execPath, [cli, 'validate', file], { encoding: 'utf8', stdio: 'pipe' }), error => error.status === 2);
  }
});
