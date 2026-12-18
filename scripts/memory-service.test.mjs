import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { initializeMemory, enrollProject } from './memory-store.mjs';
import { inspectRepository } from './memory-identity.mjs';
import { initMainSessionTask, buildTaskReport } from './report-data.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';
import { searchMemory } from './memory-search.mjs';
import { showMemoryRecord } from './memory-show.mjs';
import { resolveMemoryProject, searchMemoryForCwd, readMemoryRecordForCwd } from './memory-service.mjs';

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-service-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'memory'), tasks = path.join(dir, 'tasks');
  fs.mkdirSync(tasks, { mode: 0o700 });
  await initializeMemory(root);
  async function makeRepo(name, remote) {
    const repo = path.join(dir, name);
    fs.mkdirSync(repo, { mode: 0o700 });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0);
    if (remote) assert.equal(spawnSync('git', ['config', 'remote.origin.url', remote], { cwd: repo }).status, 0);
    return repo;
  }
  const repoA = await makeRepo('repo-a', 'https://example.com/org/shared.git');
  const projectA = await enrollProject(root, inspectRepository(repoA));
  const repoB = await makeRepo('repo-b');
  const projectB = await enrollProject(root, inspectRepository(repoB));
  const taskDir = initMainSessionTask('service-fixture', 'Synthetic service timeout', tasks);
  const taskId = path.relative(tasks, taskDir);
  const report = buildTaskReport(taskDir, { tasksRoot: tasks, status: 'completed', generatedAt: '2026-01-02T03:04:05.000Z',
    details: { verification: [{ name: 'Service timeout check', status: 'passed', exitCode: 0 }] } });
  fs.mkdirSync(path.join(taskDir, 'reports'));
  fs.writeFileSync(path.join(taskDir, 'reports/final.json'), JSON.stringify(report));
  const preview = previewImport(root, tasks, projectA, taskId);
  await confirmImport(root, tasks, projectA, taskId, preview.approvalDigest);
  return { dir, root, tasks, repoA, repoB, projectA, projectB, taskDir, taskId, recordId: preview.record.id, makeRepo };
}

test('resolveMemoryProject resolves enrolled identity from repo and subdirectory without caching cwd', async t => {
  const f = await fixture(t);
  const nested = path.join(f.repoA, 'nested');
  fs.mkdirSync(nested);
  const fromRoot = resolveMemoryProject(f.root, f.repoA);
  assert.equal(fromRoot.projectId, f.projectA);
  assert.equal(fromRoot.identity.root, fs.realpathSync(f.repoA));
  assert.equal(resolveMemoryProject(f.root, nested).projectId, f.projectA);
  assert.equal(resolveMemoryProject(f.root, f.repoB).projectId, f.projectB);
});

test('search and read wrappers preserve behavior, bounds, and strict project scope', async t => {
  const f = await fixture(t);
  const expectedSearch = await searchMemory(f.root, f.tasks, f.projectA, 'timeout');
  const serviceSearch = await searchMemoryForCwd(f.root, f.tasks, f.repoA, 'timeout');
  assert.deepEqual(serviceSearch, expectedSearch);
  assert.equal(serviceSearch.results.length, 1);
  assert.deepEqual((await searchMemoryForCwd(f.root, f.tasks, f.repoB, 'timeout')).results, []);
  const expectedShow = showMemoryRecord(f.root, f.tasks, f.projectA, f.recordId);
  const serviceShow = readMemoryRecordForCwd(f.root, f.tasks, f.repoA, f.recordId);
  assert.deepEqual(serviceShow, expectedShow);
  assert.throws(() => readMemoryRecordForCwd(f.root, f.tasks, f.repoB, f.recordId));
  const recordsDir = path.join(f.root, 'projects', f.projectA, 'records');
  const before = fs.readdirSync(recordsDir).sort();
  await searchMemoryForCwd(f.root, f.tasks, f.repoA, 'timeout');
  readMemoryRecordForCwd(f.root, f.tasks, f.repoA, f.recordId);
  assert.deepEqual(fs.readdirSync(recordsDir).sort(), before);
});

test('resolution fails closed for non-Git, uninitialized, unenrolled, confirmation-required, and missing cwd', async t => {
  const f = await fixture(t);
  const plain = path.join(f.dir, 'plain'); fs.mkdirSync(plain);
  assert.throws(() => resolveMemoryProject(f.root, plain), /Git repository/);
  assert.throws(() => resolveMemoryProject(path.join(f.dir, 'missing-memory'), f.repoA), /not initialized/);
  assert.throws(() => resolveMemoryProject(f.root, path.join(f.dir, 'does-not-exist')), /does not exist/);
  const unenrolled = await f.makeRepo('repo-unenrolled');
  assert.throws(() => resolveMemoryProject(f.root, unenrolled), /not enrolled/);
  const clonedRemote = await f.makeRepo('repo-copy', 'https://example.com/org/shared.git');
  assert.throws(() => resolveMemoryProject(f.root, clonedRemote), /explicit project mapping/);
});

test('resolution fails closed when memory storage is disabled or writer-locked', async t => {
  const f = await fixture(t);
  const settingsFile = path.join(f.root, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  fs.writeFileSync(settingsFile, JSON.stringify({ ...settings, enabled: false }));
  assert.throws(() => resolveMemoryProject(f.root, f.repoA), /disabled/);
  await assert.rejects(searchMemoryForCwd(f.root, f.tasks, f.repoA, 'timeout'), /disabled/);
  fs.writeFileSync(settingsFile, JSON.stringify(settings));
  fs.writeFileSync(path.join(f.root, '.writer-lock'), 'fixture', { mode: 0o600 });
  assert.throws(() => resolveMemoryProject(f.root, f.repoA), /writer lock/i);
  await assert.rejects(searchMemoryForCwd(f.root, f.tasks, f.repoA, 'timeout'), /writer lock/i);
  assert.throws(() => readMemoryRecordForCwd(f.root, f.tasks, f.repoA, f.recordId), /writer lock/i);
});

test('ambiguous project mapping fails closed', async t => {
  const f = await fixture(t);
  const registryFile = path.join(f.root, 'registry.json');
  const data = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
  const original = data.projects.find(project => project.id === f.projectA);
  data.projects.push({ ...original, id: randomUUID() });
  data.revision = (data.revision ?? 0) + 1;
  fs.writeFileSync(registryFile, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  assert.throws(() => resolveMemoryProject(f.root, f.repoA), /Ambiguous/);
});
