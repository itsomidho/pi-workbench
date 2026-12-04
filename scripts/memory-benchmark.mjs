#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initializeMemory, enrollProject } from './memory-store.mjs';
import { inspectRepository } from './memory-identity.mjs';
import { initMainSessionTask, buildTaskReport } from './report-data.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';

// Always create fresh synthetic fixtures. Optional roots select implementation code, not input data.
const [baseline, candidate = fileURLToPath(new URL('../', import.meta.url)), ...extra] = process.argv.slice(2);
if (extra.length) throw new Error('Usage: node scripts/memory-benchmark.mjs [baseline-checkout [candidate-checkout]]');
const implementations = await Promise.all((baseline ? [['baseline', baseline], ['candidate', candidate]] : [['candidate', candidate]])
  .map(async ([name, root]) => {
    root = path.resolve(root);
    const { searchMemory } = await import(pathToFileURL(path.join(root, 'scripts', 'memory-search.mjs')).href);
    return { name, cli: path.join(root, 'scripts', 'piw.mjs'), searchMemory, warm: [], freshCli: [] };
  }));
const cases = [['timeout', 5], ['checkpoint pending', 3], ['uniqueworkload', 1], ['nonexistent fixtureword', 0], ['outsideprojectonly', 0]];
const prefix = 'general/main-session/2026-01-02-';
const show = n => Number(n.toFixed(2));
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = q => sorted[Math.ceil(sorted.length * q) - 1];
  return { samples: values.length, p50Ms: show(percentile(0.50)), p95Ms: show(percentile(0.95)), maxMs: show(sorted.at(-1)) };
}
function verify(response, project, label, expected) {
  assert.equal(response.projectId, project);
  assert.equal(response.results.length, expected, response.query);
  assert.deepEqual(response.warnings, []);
  assert.ok(Buffer.byteLength(JSON.stringify(response) + '\n') <= 4000);
  for (const result of response.results) {
    assert.equal(result.projectId, project);
    assert.equal(result.sourceStatus, 'current');
    assert.ok(result.source.taskId.startsWith(`${prefix}${label}-`));
  }
}
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'piw-memory-benchmark-'));
try {
  const root = path.join(dir, 'memory'), tasks = path.join(dir, 'tasks');
  fs.mkdirSync(tasks, { mode: 0o700 });
  await initializeMemory(root);
  async function enroll(label) {
    const repo = path.join(dir, label);
    execFileSync('git', ['init', '-q', repo]);
    return enrollProject(root, inspectRepository(repo));
  }
  const primary = await enroll('primary'), other = await enroll('other');
  const templateDir = initMainSessionTask('benchmark-template', 'Synthetic timeout test', tasks);
  const template = buildTaskReport(templateDir, { tasksRoot: tasks, status: 'completed', generatedAt: '2026-01-02T03:04:05.000Z', details: {
    verification: [{ name: 'Catalog timeout test', exitCode: 0 }, { name: 'Cache refresh check', exitCode: 1 }, { name: 'Pending integration checks' }],
    changes: Array.from({ length: 8 }, (_, i) => ({ file: `src/fixture-${i}.js`, summary: `Fixture-only change ${i}. ` + 'Synthetic excluded report content. '.repeat(15) })),
  } });
  const previewMs = [], confirmMs = [];
  let staleFile, reportBytes = 0;
  for (const [label, project, size] of [['primary', primary, 1000], ['other', other, 50]]) {
    for (let i = 0; i < size; i++) {
      const taskId = `${prefix}${label}-${String(i).padStart(4, '0')}`;
      const directory = path.join(tasks, taskId, 'reports');
      const file = path.join(directory, 'final.json');
      const marker = label === 'other' ? ' outsideprojectonly' : i < 3 ? ' checkpoint pending' : i === 100 ? ' uniqueworkload' : '';
      const report = { ...template, task: { ...template.task, id: taskId, title: `Fixture ${label} ${i}: timeout regression`, status: i % 4 === 3 ? 'blocked' : 'completed' },
        issue: { ...template.issue, goal: `Investigate retry timeout for component ${i % 40}. Trace the catalog request and confirm the cache refresh behavior.${marker}` } };
      const bytes = JSON.stringify(report);
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, bytes, { mode: 0o600 });
      reportBytes += Buffer.byteLength(bytes);
      if (label === 'primary' && i === 100) staleFile = file;
      const start = performance.now();
      const preview = previewImport(root, tasks, project, taskId);
      const confirmStarted = performance.now();
      const result = await confirmImport(root, tasks, project, taskId, preview.approvalDigest);
      confirmMs.push(performance.now() - confirmStarted);
      previewMs.push(confirmStarted - start);
      assert.equal(result.imported, true);
    }
  }
  for (const [project, count] of [[primary, 1000], [other, 50]]) {
    assert.equal(fs.readdirSync(path.join(root, 'projects', project, 'records')).length, count);
  }
  const env = { ...process.env, PI_MEMORY_DIR: root, PI_TASKS_DIR: tasks };
  for (let round = 0; round < 4; round++) {
    for (const [query, expected] of cases) {
      const ordered = round % 2 ? implementations.toReversed() : implementations;
      for (const implementation of ordered) {
        const start = performance.now();
        const result = spawnSync(process.execPath, [implementation.cli, 'memory', 'search', query, '--project', primary], { env, encoding: 'utf8', timeout: 10000 });
        implementation.freshCli.push(performance.now() - start);
        assert.equal(result.status, 0, result.stderr || result.error?.message);
        assert.ok(Buffer.byteLength(result.stdout) <= 4000);
        verify(JSON.parse(result.stdout), primary, 'primary', expected);
      }
    }
  }
  for (const implementation of implementations) {
    for (const [query, expected] of cases) verify(await implementation.searchMemory(root, tasks, primary, query), primary, 'primary', expected);
    verify(await implementation.searchMemory(root, tasks, other, 'outsideprojectonly'), other, 'other', 5);
    verify(await implementation.searchMemory(root, tasks, other, 'uniqueworkload'), other, 'other', 0);
  }
  for (let round = 0; round < 12; round++) {
    for (const [query, expected] of cases) {
      const ordered = round % 2 ? implementations.toReversed() : implementations;
      let first;
      for (const implementation of ordered) {
        const start = performance.now();
        const result = await implementation.searchMemory(root, tasks, primary, query);
        implementation.warm.push(performance.now() - start);
        verify(result, primary, 'primary', expected);
        if (first) assert.deepEqual(result, first);
        else first = result;
      }
    }
  }
  fs.appendFileSync(staleFile, '\n');
  for (const implementation of implementations) {
    const result = await implementation.searchMemory(root, tasks, primary, 'uniqueworkload');
    assert.deepEqual(result.results, []);
    assert.ok(result.warnings.some(warning => warning.includes('Source changed')));
  }
  console.log(JSON.stringify({ node: process.version, os: `${os.platform()} ${os.arch()}`, cpu: os.cpus()[0]?.model,
    fixtures: { primary: 1000, other: 50, reportBytes }, cache: 'OS cache not flushed; warmed by fixture creation and imports',
    imports: { preview: stats(previewMs), confirmation: stats(confirmMs) },
    search: Object.fromEntries(implementations.map(i => [i.name, { warm: stats(i.warm), freshCli: stats(i.freshCli) }])),
  }, null, 2));
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
