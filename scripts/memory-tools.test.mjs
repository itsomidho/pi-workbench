import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { initializeMemory, enrollProject } from './memory-store.mjs';
import { inspectRepository } from './memory-identity.mjs';
import { initMainSessionTask, buildTaskReport } from './report-data.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';

let instance = 0;

function makeCtx(f, { cwd = f.repoA, hasUI = true, confirmResult = true, confirmFn, model = { provider: 'fixture-provider', id: 'fixture-model' } } = {}) {
  const notifications = [], confirmCalls = [];
  const ctx = {
    cwd, hasUI, model,
    ui: {
      notify: (text, level) => notifications.push({ text, level }),
      confirm: async (title, message) => {
        confirmCalls.push({ title, message });
        return typeof confirmFn === 'function' ? await confirmFn() : confirmResult;
      },
    },
  };
  return { ctx, notifications, confirmCalls };
}

async function fixture(t) {
  const keys = ['PI_MEMORY_DIR', 'PI_TASKS_DIR'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-tools-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  const root = path.join(dir, 'memory'), tasks = path.join(dir, 'tasks');
  fs.mkdirSync(tasks, { mode: 0o700 });
  process.env.PI_MEMORY_DIR = root;
  process.env.PI_TASKS_DIR = tasks;
  await initializeMemory(root);
  async function makeRepo(name) {
    const repo = path.join(dir, name);
    fs.mkdirSync(repo, { mode: 0o700 });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0);
    return repo;
  }
  const repoA = await makeRepo('repo-a');
  const projectA = await enrollProject(root, inspectRepository(repoA));
  const repoB = await makeRepo('repo-b');
  const projectB = await enrollProject(root, inspectRepository(repoB));
  const taskDir = initMainSessionTask('tool-fixture', 'Synthetic tool timeout', tasks);
  const taskId = path.relative(tasks, taskDir);
  const report = buildTaskReport(taskDir, { tasksRoot: tasks, status: 'completed', generatedAt: '2026-01-02T03:04:05.000Z',
    details: { verification: [{ name: 'Tool timeout check', status: 'passed', exitCode: 0 }] } });
  fs.mkdirSync(path.join(taskDir, 'reports'));
  fs.writeFileSync(path.join(taskDir, 'reports/final.json'), JSON.stringify(report));
  const preview = previewImport(root, tasks, projectA, taskId);
  await confirmImport(root, tasks, projectA, taskId, preview.approvalDigest);

  const tools = new Map(), commands = new Map(), hooks = [], entries = [], messages = [];
  const activeTools = ['read', 'bash'];
  const pi = {
    registerTool(tool) { tools.set(tool.name, tool); },
    registerCommand(name, command) { commands.set(name, command); },
    on(name, handler) { hooks.push({ name, handler }); return () => {}; },
    getActiveTools() { return [...activeTools]; },
    setActiveTools(names) { activeTools.splice(0, activeTools.length, ...names); },
    appendEntry(customType, data) { entries.push({ customType, data }); },
    sendMessage(...args) { messages.push(args); },
  };
  const module = await import(`../extensions/memory-tools.ts?test=${instance++}`);
  module.default(pi);
  async function command(args, ctx) { await commands.get('memory-tools').handler(args, ctx); }
  async function activate(opts = {}) {
    const c = makeCtx(f, opts);
    await command('on', c.ctx);
    return c;
  }
  async function sessionStart(reason = 'resume') {
    for (const hook of hooks.filter(item => item.name === 'session_start')) await hook.handler({ reason }, makeCtx(f).ctx);
  }
  const f = { dir, root, tasks, repoA, repoB, projectA, projectB, recordId: preview.record.id, tools, commands, hooks, entries, messages, activeTools, pi, command, activate, sessionStart };
  return f;
}

const rejects = async (fn, pattern) => assert.rejects(async () => fn(), pattern);

test('memory tools register default-inactive with one consent command and only a session_start reset hook', async t => {
  const f = await fixture(t);
  assert.deepEqual([...f.tools.keys()].sort(), ['memory_read', 'memory_search']);
  assert.equal(f.tools.get('memory_search').defaultActive, false);
  assert.equal(f.tools.get('memory_read').defaultActive, false);
  assert.deepEqual([...f.commands.keys()], ['memory-tools']);
  assert.deepEqual(f.hooks.map(item => item.name), ['session_start']);
  assert.equal(f.messages.length, 0);
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  assert.deepEqual(Object.keys(search.parameters.properties), ['query']);
  assert.deepEqual(search.parameters.required, ['query']);
  assert.equal(search.parameters.additionalProperties, false);
  assert.deepEqual(Object.keys(read.parameters.properties), ['recordId']);
  assert.deepEqual(read.parameters.required, ['recordId']);
  assert.equal(read.parameters.additionalProperties, false);
});

test('inactive tools refuse execution and activation fails closed without UI, consent, usage, or resolved project', async t => {
  const f = await fixture(t);
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  const base = makeCtx(f).ctx;
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, base), /disabled for this session/);
  assert.throws(() => read.execute('x', { recordId: f.recordId }, undefined, undefined, base), /disabled for this session/);

  const notifications = [];
  const noUI = { cwd: f.repoA, hasUI: false, model: { provider: 'fixture-provider', id: 'fixture-model' }, ui: { notify: (text, level) => notifications.push({ text, level }), confirm: async () => { throw new Error('must not prompt without UI'); } } };
  await f.command('on', noUI);
  assert.match(notifications.at(-1).text, /visible confirmation UI/);
  assert.deepEqual(f.activeTools, ['read', 'bash']);

  const cancel = await f.activate({ confirmResult: false });
  assert.equal(cancel.confirmCalls.length, 1);
  for (const piece of [f.projectA, 'memory_search', 'memory_read', 'active model provider', 'including local providers', 'session-only']) {
    assert.ok(cancel.confirmCalls[0].message.includes(piece), `consent notice missing: ${piece}`);
  }
  assert.match(cancel.notifications.at(-1).text, /remain disabled/);
  assert.deepEqual(f.activeTools, ['read', 'bash']);

  const plain = path.join(f.dir, 'plain'); fs.mkdirSync(plain);
  const unresolved = await f.activate({ cwd: plain });
  assert.equal(unresolved.confirmCalls.length, 0);
  assert.match(unresolved.notifications.at(-1).text, /Cannot enable memory tools/);
  assert.equal(unresolved.notifications.at(-1).level, 'error');
  assert.deepEqual(f.activeTools, ['read', 'bash']);

  const usage = makeCtx(f);
  await f.command('invalid', usage.ctx);
  assert.match(usage.notifications.at(-1).text, /Usage: \/memory-tools/);
  assert.deepEqual(f.activeTools, ['read', 'bash']);
});

test('activation preserves other tools, audits metadata only, and off/session_start deactivate immediately', async t => {
  const f = await fixture(t);
  const search = f.tools.get('memory_search');
  const activated = await f.activate({ confirmResult: true });
  assert.equal(activated.confirmCalls.length, 1);
  assert.equal(activated.confirmCalls[0].title, 'Enable read-only memory tools?');
  assert.match(activated.notifications.at(-1).text, /Memory tools enabled for this session/);
  assert.deepEqual([...f.activeTools].sort(), ['bash', 'memory_read', 'memory_search', 'read']);
  assert.equal(f.entries.length, 1);
  const audit = f.entries[0];
  assert.equal(audit.customType, 'workbench-memory-tools');
  assert.deepEqual(Object.keys(audit.data).sort(), ['at', 'event', 'projectId', 'tools']);
  assert.equal(audit.data.event, 'activated');
  assert.equal(audit.data.projectId, f.projectA);
  assert.deepEqual(audit.data.tools, ['memory_search', 'memory_read']);
  assert.ok(!JSON.stringify(audit).includes('timeout'));
  await f.sessionStart('resume');
  assert.deepEqual(f.activeTools, ['read', 'bash']);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, makeCtx(f).ctx), /disabled for this session/);

  await f.activate({ confirmResult: true });
  const status = makeCtx(f);
  await f.command('status', status.ctx);
  assert.match(status.notifications.at(-1).text, /active for this session/);
  const found = await search.execute('x', { query: 'timeout' }, undefined, undefined, makeCtx(f).ctx);
  assert.equal(found.details.results.length, 1);

  const offNotifications = [];
  const headlessOff = { cwd: f.repoA, hasUI: false, model: { provider: 'fixture-provider', id: 'fixture-model' }, ui: { notify: (text, level) => offNotifications.push({ text, level }) } };
  await f.command('off', headlessOff);
  assert.deepEqual(f.activeTools, ['read', 'bash']);
  assert.match(offNotifications.at(-1).text, /disabled for this session/);
  assert.equal(f.entries.at(-1).data.event, 'deactivated');
  assert.equal(f.entries.at(-1).data.projectId, f.projectA);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, makeCtx(f).ctx), /disabled for this session/);

  await f.activate({ confirmResult: true });
  await f.sessionStart('new');
  assert.deepEqual(f.activeTools, ['read', 'bash']);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, makeCtx(f).ctx), /disabled for this session/);
});

test('activated memory tools delegate with cwd resolution, strict scope, and bounded output', async t => {
  const f = await fixture(t);
  await f.activate({ confirmResult: true });
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  const found = await search.execute('call-1', { query: 'timeout' }, undefined, undefined, makeCtx(f).ctx);
  assert.equal(found.details.projectId, f.projectA);
  assert.equal(found.details.results.length, 1);
  assert.equal(JSON.parse(found.content[0].text).results[0].source.taskId.startsWith('general/main-session/'), true);
  assert.ok(Buffer.byteLength(found.content[0].text, 'utf8') <= 4000);
  const other = await search.execute('call-2', { query: 'timeout' }, undefined, undefined, makeCtx(f, { cwd: f.repoB }).ctx);
  assert.equal(other.details.projectId, f.projectB);
  assert.deepEqual(other.details.results, []);
  const shown = read.execute('call-3', { recordId: f.recordId }, undefined, undefined, makeCtx(f).ctx);
  assert.equal(shown.details.projectId, f.projectA);
  assert.equal(shown.details.recordId, f.recordId);
  assert.equal(shown.details.source.status, 'current');
  assert.deepEqual(JSON.parse(shown.content[0].text), shown.details);
  assert.ok(Buffer.byteLength(shown.content[0].text, 'utf8') <= 16 * 1024);
  assert.throws(() => read.execute('call-4', { recordId: f.recordId }, undefined, undefined, makeCtx(f, { cwd: f.repoB }).ctx));
  const recordsDir = path.join(f.root, 'projects', f.projectA, 'records');
  assert.equal(fs.readdirSync(recordsDir).length, 1);
});

test('activated memory tools reject malformed/extra parameters, missing cwd, abort, and bad cwd safely', async t => {
  const f = await fixture(t);
  await f.activate({ confirmResult: true });
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  const ctx = makeCtx(f).ctx;
  await rejects(() => search.execute('x', {}, undefined, undefined, ctx), /Invalid tool parameters/);
  await rejects(() => search.execute('x', { query: 'timeout', limit: 5 }, undefined, undefined, ctx), /Invalid tool parameters/);
  await rejects(() => search.execute('x', { query: 'x'.repeat(201) }, undefined, undefined, ctx), /at most 200/);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, {}), /working directory/);
  await rejects(() => search.execute('x', { query: 'timeout' }, { aborted: true }, undefined, ctx), /cancelled/);
  assert.throws(() => read.execute('x', {}, undefined, undefined, ctx), /Invalid tool parameters/);
  assert.throws(() => read.execute('x', { recordId: f.recordId, projectId: f.projectB }, undefined, undefined, ctx), /Invalid tool parameters/);
  assert.throws(() => read.execute('x', { recordId: 'x'.repeat(129) }, undefined, undefined, ctx), /Invalid record identifier/);
  const plain = path.join(f.dir, 'plain'); fs.mkdirSync(plain);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, makeCtx(f, { cwd: plain }).ctx), /Git repository/);
});
