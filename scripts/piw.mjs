#!/usr/bin/env node
import { workbenchPaths } from "./workbench-paths.mjs";
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { parseProviderEnv } from './provider-env.mjs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

function usage() {
  console.log(`Pi Workbench ${version}

Usage:
  piw [Pi options...]
  piw -- <prompt> [more prompts...]
  piw report init <slug> <title>
  piw report generate <task-directory> [status] [details.json]
  piw domain list
  piw domain check
  piw domain detect [project-directory]
  piw init <domain> <project>
  piw init-from-think <domain> <project> <slug> <think-note>
  piw task create <domain> <project> <slug> <title>
  piw task list
  piw task status <domain>/<project>/<date-slug> <status>
  piw task transition <domain>/<project>/<date-slug> <status>
  piw task approve <domain>/<project>/<date-slug>
  piw task artifacts <init|write|context> <task-directory> [stage] [summary]
  piw adapter create <name> [destination] [--protocol <api>]
  piw adapter check <path>
  piw adapter install <path>
  piw adapter configure <provider>
  piw adapter health <provider>
  piw adapter models <provider>
  piw adapter list
  piw adapter remove <provider>
  piw memory inspect <repository>
  piw memory init <repository> --yes [--attach <project-id>]
  piw memory projects
  piw memory import <task-id> --project <project-id> [--confirm <preview-digest>]
  piw memory search <query> --project <project-id>
  piw memory show <record-id> --project <project-id>
  piw memory propose <evidence-id> --project <project-id> --type <type> --claim <claim> [--confirm <preview-digest>]
  piw memory accept <note-id> --project <project-id> [--confirm <preview-digest>]
  piw memory forget <record-id> --project <project-id> [--confirm <preview-digest>]
  piw memory doctor
  piw model-capabilities init [path]
  piw model-capabilities list [path]
  piw model-capabilities validate [path]
  piw check
  piw doctor
  piw paths
  piw update [--check|--yes]
  piw run [pi arguments...]
  piw version
  piw help

Run piw run --help for Pi's full option reference.`);
}

function loadProviderEnv(args) {
  const providerFlag = args.findIndex((value) => value === '--provider' || value.startsWith('--provider='));
  const provider = providerFlag >= 0 ? (args[providerFlag].includes('=') ? args[providerFlag].split('=', 2)[1] : args[providerFlag + 1]) : null;
  const configDir = workbenchPaths().providers;
  const files = provider ? [path.join(configDir, `${provider}.env`)] : (fs.existsSync(configDir) ? fs.readdirSync(configDir).filter((name) => name.endsWith('.env')).map((name) => path.join(configDir, name)) : []);
  const env = { ...process.env };
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    Object.assign(env, parseProviderEnv(fs.readFileSync(file, 'utf8')));
  }
  const caKey = Object.keys(env).find((key) => /_CA_CERT$/.test(key) && env[key]);
  if (caKey) env.NODE_EXTRA_CA_CERTS = env[caKey].replace(/^~(?=\/)/, process.env.HOME);
  return env;
}
function safeCwd() {
  try { return process.cwd(); } catch { return os.homedir(); }
}

function run(command, args = [], options = {}) {
  const result = spawnSync(command, args, { cwd: options.cwd ?? root, stdio: 'inherit', env: options.env ?? process.env });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

function launchPi(piArgs) {
  const separator = piArgs.indexOf('--');
  const optionArgs = separator < 0 ? piArgs : piArgs.slice(0, separator);
  run('pi', [
    ...(optionArgs.some((value) => value === '--model' || value.startsWith('--model=')) ? [] : ['--model', 'router/auto']),
    ...piArgs,
  ], { cwd: safeCwd(), env: loadProviderEnv(optionArgs) });
}

const argv = process.argv.slice(2);
const [group, action, ...args] = argv;
if (group === 'help' || group === '--help' || group === '-h') {
  usage();
  process.exit(0);
}
if (group === 'version' || group === '--version' || group === '-v') {
  console.log(version);
  process.exit(0);
}
// Do not send an unknown Workbench subcommand to Pi as a prompt.
if (group === undefined || group.startsWith('-') || group.startsWith('@') || group === 'run') {
  launchPi(group === 'run' ? argv.slice(1) : argv);
}
if (group === 'paths' && !action) {
  console.log(JSON.stringify(workbenchPaths(), null, 2));
  process.exit(0);
}
if (group === 'report') {
  run(process.execPath, [path.join(root, 'scripts', 'report-cli.mjs'), action, ...args], { cwd: safeCwd() });
}
if (group === 'domain') {
  run(process.execPath, [path.join(root, 'scripts', 'domain-cli.mjs'), action, ...args], { cwd: safeCwd() });
}
// These commands take positional arguments immediately after the command name.
if (group === 'init' || group === 'init-from-think') {
  run(process.execPath, [path.join(root, 'scripts', group === 'init' ? 'init-project.mjs' : 'create-task-from-think.mjs'), ...[action, ...args].filter(Boolean)]);
}
if (group === 'memory') {
  run(process.execPath, [path.join(root, 'scripts', 'memory-cli.mjs'), ...[action, ...args].filter(Boolean)], { cwd: safeCwd() });
}
if (group === 'adapter') {
  run(process.execPath, [path.join(root, 'scripts', 'adapter.mjs'), action, ...args], { cwd: safeCwd() });
}
if (group === 'model-capabilities') {
  run(process.execPath, [path.join(root, 'scripts', 'model-capabilities.mjs'), action, ...args], { cwd: safeCwd() });
}
switch (`${group}:${action ?? ''}`) {
  case 'init:':
    run(process.execPath, ['scripts/init-project.mjs', ...args]);
    break;
  case 'init-from-think:':
    run(process.execPath, ['scripts/create-task-from-think.mjs', ...args]);
    break;
  case 'task:create':
    run(process.execPath, ['scripts/create-task.mjs', ...args]);
    break;
  case 'task:list':
    run(process.execPath, ['scripts/list-tasks.mjs', ...args]);
    break;
  case 'task:approve':
    run(process.execPath, ['scripts/task-approve.mjs', ...args]);
    break;
  case 'task:status':
  case 'task:transition':
    run(process.execPath, ['scripts/task-transition.mjs', ...args]);
    break;
  case 'task:artifacts':
    run(process.execPath, ['scripts/task-artifacts.mjs', ...args]);
    break;
  case 'adapter:create':
    run(process.execPath, ['scripts/create-adapter.mjs', ...args]);
    break;
  case 'model-capabilities:init':
  case 'model-capabilities:list':
  case 'model-capabilities:validate':
    run(process.execPath, ['scripts/model-capabilities.mjs', action, ...args], { cwd: safeCwd() });
    break;
  case 'check':
  case 'check:':
    run('npm', ['run', 'check']);
    break;
  case 'doctor:':
    run('bash', ['scripts/doctor.sh']);
    break;
  case 'update:':
  case 'update:--check':
  case 'update:--yes':
    run(process.execPath, ['scripts/update.mjs', ...(action === '--check' || action === '--yes' ? [action, ...args] : args)]);
    break;
  default:
    console.error(`Unknown command: ${group}${action ? ` ${action}` : ''}`);
    usage();
    process.exit(2);
}
