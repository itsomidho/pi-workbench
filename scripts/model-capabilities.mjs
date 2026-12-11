#!/usr/bin/env node
import { workbenchPaths } from "./workbench-paths.mjs";
import { capabilities, tiers, complexities, modelKey, normalizeCapabilityPolicy as normalize } from './model-routing-policy.mjs';
import { effectiveFloor } from './model-routing-economics.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const defaultFile = () => workbenchPaths().modelCapabilities;

function readPolicy(file) {
  return normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
}
function writePolicy(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, contents, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}
function usage() {
  console.log(`Usage:\n  piw model-capabilities init [path]\n  piw model-capabilities list [path]\n  piw model-capabilities validate [path]\n  piw model-capabilities floors [path]\n\nThe interactive initializer never contacts providers and never handles credentials.\nBlank economic mode keeps version 1; choosing quality, balanced or economy writes version 2.\n'floors' prints the enforced quality floor per capability and complexity (requires economic routing).`);
}

const [action, pathArg, ...rest] = process.argv.slice(2);
if (!action || action === 'help' || action === '--help') { usage(); process.exit(0); }
const file = path.resolve(pathArg || defaultFile());
if (action === 'validate') {
  try { const policy = readPolicy(file); console.log(`Valid capability policy: ${file} (${Object.keys(policy.models).length} models)`); }
  catch (error) { console.error(`Invalid capability policy: ${error.message}`); process.exit(2); }
  process.exit(0);
}
if (action === 'list') {
  try {
    const policy = readPolicy(file);
    for (const [model, value] of Object.entries(policy.models)) console.log(`${value.enabled ? 'enabled' : 'disabled'} ${model}: ${value.capabilities.join(', ')} (${value.tier})`);
    for (const [stage, models] of Object.entries(policy.stages)) console.log(`${stage}: ${models.join(', ')}`);
    if (policy.routing) console.log(`routing: ${JSON.stringify(policy.routing)}`);
  } catch (error) { console.error(`Cannot read capability policy: ${error.message}`); process.exit(2); }
  process.exit(0);
}
if (action === 'floors') {
  try {
    const policy = readPolicy(file);
    if (!policy.routing) throw new Error('Economic routing is not enabled; add a version-2 "routing" object or run init.');
    const routing = policy.routing;
    const overrides = new Set();
    for (const level of complexities) {
      for (const cap of Object.keys(routing.complexity[level].minTierByCapability ?? {})) overrides.add(`${cap}/${level}`);
    }
    const header = ['capability', ...complexities];
    const rows = capabilities.map(cap => [cap, ...complexities.map(level => `${tiers[effectiveFloor(routing, cap, level)]}${overrides.has(`${cap}/${level}`) ? '*' : ''}`)]);
    const widths = header.map((value, i) => Math.max(value.length, ...rows.map(row => row[i].length)));
    const render = row => row.map((value, i) => i === 0 ? value.padEnd(widths[i]) : value.padStart(widths[i])).join('  ');
    console.log(`Effective quality floors: ${file} (mode: ${routing.mode})`);
    console.log(render(header));
    for (const row of rows) console.log(render(row));
    const preferred = complexities.map(level => `${level}=${routing.complexity[level].preferredTier}`).join(' ');
    const global = Object.entries(routing.minTierByCapability).map(([cap, tier]) => `${cap}=${tier}`);
    console.log(`\nPreferred tiers: ${preferred}`);
    console.log(`Top-level capability floors: ${global.length ? global.join(' ') : 'none (all standard)'}`);
    if (overrides.size) console.log('* per-capability override for that complexity; it replaces the level floor, not the top-level floor.');
  } catch (error) { console.error(`Cannot show floors: ${error.message}`); process.exit(2); }
  process.exit(0);
}
if (action !== 'init') { usage(); process.exit(2); }
if (fs.existsSync(file) && !rest.includes('--force')) {
  console.error(`Capability policy already exists: ${file}\nUse --force to replace it.`);
  process.exit(2);
}
const scriptedInput = input.isTTY ? null : fs.readFileSync(0, 'utf8').split(/\r?\n/);
const rl = input.isTTY ? readline.createInterface({ input, output }) : null;
const ask = async question => {
  if (scriptedInput) { output.write(question); return scriptedInput.shift() ?? ''; }
  return rl.question(question);
};
// Blank keeps the default; an invalid answer re-prompts instead of writing a
// policy the runtime would later reject.
const pick = async (question, allowed, fallback) => {
  while (true) {
    const value = (await ask(question)).trim().toLowerCase() || fallback;
    if (value === undefined) return undefined;
    if (allowed.includes(value)) return value;
    output.write(`Choose one of: ${allowed.join(', ')}.\n`);
  }
};
async function askEconomics(models) {
  const mode = await pick('Economic routing mode (quality, balanced, economy; blank = keep capability-only routing): ', ['quality', 'balanced', 'economy'], undefined);
  if (!mode) return undefined;
  const unknownCost = await pick('Unknown catalog cost (allow, deny) [allow]: ', ['allow', 'deny'], 'allow');
  const unknownQuota = await pick('Unknown quota data (allow, deny) [allow]: ', ['allow', 'deny'], 'allow');
  const routing = { mode, unknownCost, unknownQuota };
  while (true) {
    const raw = (await ask('Minimum tier per capability, for example security=expert (comma-separated, blank = all standard): ')).trim();
    if (!raw) break;
    const floors = {};
    let invalid = null;
    for (const entry of raw.split(',').map(value => value.trim()).filter(Boolean)) {
      const [cap, tier, ...extra] = entry.split('=').map(value => value.trim());
      if (extra.length || !capabilities.includes(cap) || !tiers.includes(tier)) { invalid = entry; break; }
      floors[cap] = tier;
    }
    if (invalid) { output.write(`Invalid floor: ${invalid}.\n`); continue; }
    routing.minTierByCapability = floors;
    break;
  }
  while (true) {
    const raw = (await ask('Quota groups as group=model+model, comma-separated (blank = none): ')).trim();
    if (!raw) break;
    const groups = {};
    let invalid = null;
    for (const entry of raw.split(',').map(value => value.trim()).filter(Boolean)) {
      const [id, members, ...extra] = entry.split('=').map(value => value.trim());
      const list = (members ?? '').split('+').map(value => value.trim()).filter(Boolean);
      if (extra.length || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id ?? '') || !list.length || list.some(key => !Object.hasOwn(models, key))) { invalid = entry; break; }
      groups[id] = { models: list };
    }
    if (invalid) { output.write(`Invalid quota group: ${invalid}.\n`); continue; }
    routing.quotaGroups = groups;
    break;
  }
  return routing;
}
try {
  console.log(`Creating ${file}`);
  console.log('Enter approved physical models. Use provider/model, for example provider-a/model-id or provider-b/model-id. Leave provider/model blank when finished.');
  const models = {};
  while (true) {
    const key = (await ask('Provider/model: ')).trim();
    if (!key) break;
    if (!modelKey(key)) { console.log('Use the form provider/model.'); continue; }
    const caps = (await ask(`Capabilities (${capabilities.join(', ')}): `)).split(',').map(value => value.trim()).filter(Boolean);
    const tier = (await ask(`Tier (${tiers.join(', ')}) [strong]: `)).trim() || 'strong';
    models[key] = { enabled: true, capabilities: caps, tier };
  }
  const stages = {};
  for (const capability of capabilities) {
    const value = (await ask(`Approved models for ${capability} (comma-separated, blank = all matching models): `)).trim();
    if (value) stages[capability] = value.split(',').map(model => model.trim()).filter(Boolean);
  }
  if (!Object.keys(models).length) throw new Error('Add at least one approved model.');
  const routing = await askEconomics(models);
  const policy = normalize({ version: routing ? 2 : 1, defaults: { allowUnlistedModels: false }, models, stages, ...(routing ? { routing } : {}) });
  const contents = `${JSON.stringify(policy, null, 2)}\n`;
  writePolicy(file, contents);
  console.log(`Created ${file}`);
  output.write(`\nSaved policy:\n${contents}`);
} catch (error) {
  console.error(`Could not create capability policy: ${error.message}`);
  process.exitCode = 2;
} finally { rl?.close(); }
