#!/usr/bin/env node
import { workbenchPaths } from "./workbench-paths.mjs";
import { capabilities, tiers, modelKey, normalizeCapabilityPolicy as normalize } from './model-routing-policy.mjs';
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
  console.log(`Usage:\n  piw model-capabilities init [path]\n  piw model-capabilities list [path]\n  piw model-capabilities validate [path]\n\nThe interactive initializer never contacts providers and never handles credentials.`);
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
  const policy = normalize({ version: 1, defaults: { allowUnlistedModels: false }, models, stages });
  const contents = `${JSON.stringify(policy, null, 2)}\n`;
  writePolicy(file, contents);
  console.log(`Created ${file}`);
  output.write(`\nSaved policy:\n${contents}`);
} catch (error) {
  console.error(`Could not create capability policy: ${error.message}`);
  process.exitCode = 2;
} finally { rl?.close(); }
