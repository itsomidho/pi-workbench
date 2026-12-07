#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Synthetic, network-free benchmark. An optional checkout selects implementation
// code only; policies and model metadata are always generated in a temporary dir.
const [checkout = fileURLToPath(new URL('../', import.meta.url)), ...extra] = process.argv.slice(2);
if (extra.length) throw new Error('Usage: node scripts/router-benchmark.mjs [checkout]');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piw-router-benchmark-'));
const file = path.join(dir, 'policy.json');
const keys = ['PI_MODEL_CAPABILITIES_FILE', 'PI_ROUTER_ROLE', 'PI_ROUTER_COMPLEXITY', 'PI_ROUTER_PROVIDER', 'PI_ROUTER_MODEL', 'PI_ROUTER_TRACE'];
const originalEnv = Object.fromEntries(keys.map(key => [key, process.env[key]]));
const originalRead = fs.readFileSync;
try {
  for (const key of keys) delete process.env[key];
  process.env.PI_MODEL_CAPABILITIES_FILE = file;
  process.env.PI_ROUTER_ROLE = 'think';
  const { default: extension } = await import(pathToFileURL(path.resolve(checkout, 'extensions/model-router.ts')).href);
  let virtual;
  extension({ events: { on() {} }, registerCommand() {}, registerTool() {}, registerVirtualModel(model) { virtual = model; } });
  const cases = [];
  for (const size of [6, 100, 500]) {
    const models = Array.from({ length: size }, (_, i) => ({
      provider: 'fixture', id: `model-${i}`, api: 'openai-responses', reasoning: true,
      input: ['text', 'image'], contextWindow: 200000, maxTokens: 8192,
    }));
    fs.writeFileSync(file, JSON.stringify({
      defaults: { allowUnlistedModels: false },
      models: Object.fromEntries(models.map(model => [`${model.provider}/${model.id}`, { capabilities: ['planning'], tier: 'strong' }])),
    }));
    const route = () => virtual.route({ reason: 'user', messages: [], thinkingLevel: 'medium' }, { modelRegistry: { getAvailable: () => models } });
    for (let i = 0; i < 2; i++) await route();
    let reads = 0;
    const times = [];
    fs.readFileSync = function (target, ...args) {
      if (target === file) reads++;
      return originalRead.call(this, target, ...args);
    };
    try {
      for (let i = 0; i < 12; i++) {
        const start = performance.now();
        const result = await route();
        times.push(performance.now() - start);
        assert.equal(result.model.id, 'model-0', 'Stable ranking must preserve the selected model');
      }
    } finally { fs.readFileSync = originalRead; }
    times.sort((a, b) => a - b);
    const percentile = q => Number(times[Math.ceil(times.length * q) - 1].toFixed(3));
    cases.push({ models: size, samples: times.length, policyReadsPerRoute: reads / times.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: percentile(1) });
  }
  console.log(JSON.stringify({ node: process.version, cpu: os.cpus()[0]?.model, checkout: path.resolve(checkout), cache: 'Warm OS cache; 2 warmups per case; excludes module/process startup and provider requests', cases }, null, 2));
} finally {
  fs.readFileSync = originalRead;
  for (const key of keys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
