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

  const tools = new Map(), hooks = [], commands = [], messages = [];
  const pi = {
    registerTool(tool) { tools.set(tool.name, tool); },
    on(...args) { hooks.push(args); },
    registerCommand(...args) { commands.push(args); },
    sendMessage(...args) { messages.push(args); },
  };
  const module = await import(`../extensions/memory-tools.ts?test=${instance++}`);
  module.default(pi);
  return {
    dir, root, tasks, repoA, repoB, projectA, projectB, recordId: preview.record.id,
    tools, hooks, commands, messages, ctxA: { cwd: repoA }, ctxB: { cwd: repoB },
  };
}

const rejects = async (fn, pattern) => assert.rejects(async () => fn(), pattern);

test('memory tools register only read-only tools default-inactive with strict schemas and no hooks/commands', async t => {
  const f = await fixture(t);
  assert.deepEqual([...f.tools.keys()].sort(), ['memory_read', 'memory_search']);
  assert.equal(f.hooks.length, 0);
  assert.equal(f.commands.length, 0);
  assert.equal(f.messages.length, 0);
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  assert.equal(search.defaultActive, false);
  assert.equal(read.defaultActive, false);
  assert.deepEqual(Object.keys(search.parameters.properties), ['query']);
  assert.deepEqual(search.parameters.required, ['query']);
  assert.equal(search.parameters.additionalProperties, false);
  assert.deepEqual(Object.keys(read.parameters.properties), ['recordId']);
  assert.deepEqual(read.parameters.required, ['recordId']);
  assert.equal(read.parameters.additionalProperties, false);
});

test('memory tools delegate to shared service with cwd project resolution and bounded JSON output', async t => {
  const f = await fixture(t);
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  const found = await search.execute('call-1', { query: 'timeout' }, undefined, undefined, f.ctxA);
  assert.equal(found.details.projectId, f.projectA);
  assert.equal(found.details.results.length, 1);
  assert.equal(JSON.parse(found.content[0].text).results[0].source.taskId.startsWith('general/main-session/'), true);
  assert.ok(Buffer.byteLength(found.content[0].text, 'utf8') <= 4000);
  const other = await search.execute('call-2', { query: 'timeout' }, undefined, undefined, f.ctxB);
  assert.equal(other.details.projectId, f.projectB);
  assert.deepEqual(other.details.results, []);
  const shown = read.execute('call-3', { recordId: f.recordId }, undefined, undefined, f.ctxA);
  assert.equal(shown.details.projectId, f.projectA);
  assert.equal(shown.details.recordId, f.recordId);
  assert.equal(shown.details.source.status, 'current');
  assert.deepEqual(JSON.parse(shown.content[0].text), shown.details);
  assert.ok(Buffer.byteLength(shown.content[0].text, 'utf8') <= 16 * 1024);
  assert.throws(() => read.execute('call-4', { recordId: f.recordId }, undefined, undefined, f.ctxB));
  const recordsDir = path.join(f.root, 'projects', f.projectA, 'records');
  assert.equal(fs.readdirSync(recordsDir).length, 1);
});

test('memory tools reject malformed/extra parameters, missing cwd, and abort requests safely', async t => {
  const f = await fixture(t);
  const search = f.tools.get('memory_search'), read = f.tools.get('memory_read');
  await rejects(() => search.execute('x', {}, undefined, undefined, f.ctxA), /Invalid tool parameters/);
  await rejects(() => search.execute('x', { query: 'timeout', limit: 5 }, undefined, undefined, f.ctxA), /Invalid tool parameters/);
  await rejects(() => search.execute('x', { query: 'x'.repeat(201) }, undefined, undefined, f.ctxA), /at most 200/);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, {}), /working directory/);
  await rejects(() => search.execute('x', { query: 'timeout' }, { aborted: true }, undefined, f.ctxA), /cancelled/);
  assert.throws(() => read.execute('x', {}, undefined, undefined, f.ctxA), /Invalid tool parameters/);
  assert.throws(() => read.execute('x', { recordId: f.recordId, projectId: f.projectB }, undefined, undefined, f.ctxA), /Invalid tool parameters/);
  assert.throws(() => read.execute('x', { recordId: 'x'.repeat(129) }, undefined, undefined, f.ctxA), /Invalid record identifier/);
  const plain = path.join(f.dir, 'plain'); fs.mkdirSync(plain);
  await rejects(() => search.execute('x', { query: 'timeout' }, undefined, undefined, { cwd: plain }), /Git repository/);
});
