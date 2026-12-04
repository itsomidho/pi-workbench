import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fork, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initializeMemory, enrollProject, listProjects, writeDraft, readRecord, excludeRecord, memoryStorageStatus, previewForget, confirmForget } from './memory-store.mjs';
import { inspectRepository } from './memory-identity.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(t, { taskEvidence = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piw-memory-safety-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'state'), repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { mode: 0o700 });
  const result = spawnSync('git', ['init', '-q'], { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  await initializeMemory(root);
  const identity = inspectRepository(repo), projectId = await enrollProject(root, identity);
  const evidence = taskEvidence
    ? { kind: 'task-evidence', sources: [{ taskId: 'general/main-session/2026-01-02-fixture', artifact: 'reports/final.json',
      pointer: '', sha256: 'a'.repeat(64), recordedAt: null }] }
    : { kind: 'knowledge', sources: [], knowledgeType: 'pitfall', claim: 'Synthetic', conditions: [] };
  const record = { schemaVersion: 1, id: randomUUID(), projectId, revision: 1, ...evidence,
    title: 'Synthetic', summary: 'original', tags: [], createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), privacy: { modelContextSharing: false, exportAllowed: false },
    reviewState: 'proposed', evidenceStatus: 'unknown' };
  await writeDraft(root, projectId, record);
  const file = path.join(root, 'projects', projectId, 'records', `${record.id}.json`);
  return { dir, root, identity, projectId, record, file };
}
async function worker(t, options) {
  const child = fork(fileURLToPath(new URL('./test-support/memory-worker.mjs', import.meta.url)), [JSON.stringify(options)], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'], execArgv: [],
  });
  let errors = ''; child.stderr.on('data', chunk => { errors += chunk; });
  const messages = [];
  child.on('message', message => messages.push(message));
  const exit = new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', (code, signal) => resolve({ code, signal })); });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exit; });
  const until = async predicate => {
    const end = Date.now() + 6000;
    while (!predicate()) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Fixture exited early: ${errors}`);
      if (Date.now() > end) throw new Error(`Fixture timeout: ${errors}`);
      await sleep(10);
    }
  };
  await until(() => messages.some(m => m.ready));
  return { child, exit, messages, until };
}

for (const checkpoint of ['before', 'after']) {
  test(`SIGKILL ${checkpoint} record rename leaves old or new canonical data and a blocking lock`, { timeout: 12000 }, async t => {
    const f = await fixture(t), marker = path.join(f.dir, 'checkpoint');
    const w = await worker(t, { action: 'write', root: f.root, projectId: f.projectId,
      record: { ...f.record, revision: 2, summary: 'updated' }, expectedRevision: 1, checkpoint, target: f.file, marker });
    w.child.send('start'); await w.until(() => fs.existsSync(marker));
    w.child.kill('SIGKILL'); assert.equal((await w.exit).signal, 'SIGKILL');
    // JSON never becomes partial, even when the process dies mid-operation.
    const canonical = JSON.parse(fs.readFileSync(f.file, 'utf8'));
    assert.equal(canonical.revision, checkpoint === 'before' ? 1 : 2);
    await assert.rejects(writeDraft(f.root, f.projectId, { ...canonical, revision: canonical.revision + 1 }, canonical.revision), /lock is busy/);
    assert.throws(() => readRecord(f.root, f.projectId, f.record.id), /writer lock/);
    // Simulate explicit operator recovery ONLY after the child is confirmed dead.
    fs.unlinkSync(path.join(f.root, '.writer-lock'));
    assert.equal(readRecord(f.root, f.projectId, f.record.id).revision, canonical.revision);
    await writeDraft(f.root, f.projectId, { ...canonical, revision: canonical.revision + 1 }, canonical.revision);
  });
}

for (const checkpoint of ['before', 'after']) {
  test(`SIGKILL ${checkpoint} forget exclusion commit leaves safe, retryable state`, { timeout: 10000 }, async t => {
    const f = await fixture(t, { taskEvidence: true }), marker = path.join(f.dir, 'checkpoint');
    const target = path.join(f.root, 'projects', f.projectId, 'tombstones.json'), recordId = f.record.id;
    const { approvalDigest } = previewForget(f.root, f.projectId, recordId);
    const w = await worker(t, { action: 'forget', root: f.root, projectId: f.projectId, recordId, approvalDigest, target, checkpoint, marker });
    w.child.send('start'); await w.until(() => fs.existsSync(marker)); w.child.kill('SIGKILL');
    assert.equal((await w.exit).signal, 'SIGKILL');
    assert.equal(fs.existsSync(f.file), true);
    assert.throws(() => previewForget(f.root, f.projectId, recordId), /writer lock/);
    fs.unlinkSync(path.join(f.root, '.writer-lock')); // Operator confirmed the writer exited.
    if (checkpoint === 'after') {
      assert.throws(() => readRecord(f.root, f.projectId, recordId), /excluded/);
      await assert.rejects(writeDraft(f.root, f.projectId, { ...f.record, revision: 2 }, 1), /excluded/);
    } else assert.deepEqual(readRecord(f.root, f.projectId, recordId), f.record);
    const retry = previewForget(f.root, f.projectId, recordId);
    assert.equal(retry.cleanupPending, checkpoint === 'after');
    assert.equal(retry.approvalDigest, approvalDigest);
    await confirmForget(f.root, f.projectId, recordId, retry.approvalDigest);
    assert.equal(fs.existsSync(f.file), false);
    assert.throws(() => readRecord(f.root, f.projectId, recordId), /excluded/);
  });
}

test('separate processes racing one revision produce exactly one committed winner', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const options = { action: 'write', root: f.root, projectId: f.projectId, expectedRevision: 1 };
  const a = await worker(t, { ...options, record: { ...f.record, revision: 2, summary: 'A' } });
  const b = await worker(t, { ...options, record: { ...f.record, revision: 2, summary: 'B' } });
  a.child.send('start'); b.child.send('start');
  const exits = await Promise.all([a.exit, b.exit]);
  assert.deepEqual(exits.map(x => x.code).sort(), [0, 1]);
  assert.equal([...a.messages, ...b.messages].filter(m => m.error?.includes('revision conflict')).length, 1);
  const value = readRecord(f.root, f.projectId, f.record.id);
  assert.equal(value.revision, 2); assert.ok(['A', 'B'].includes(value.summary));
});

test('SIGKILL during initialization never resets a partially initialized store', { timeout: 10000 }, async t => {
  const f = await fixture(t), root = path.join(f.dir, 'initializing'), marker = path.join(f.dir, 'checkpoint');
  const w = await worker(t, { action: 'init', root, checkpoint: 'before', target: path.join(root, 'settings.json'), marker });
  w.child.send('start'); await w.until(() => fs.existsSync(marker)); w.child.kill('SIGKILL'); await w.exit;
  const saved = fs.readFileSync(path.join(root, 'registry.json'), 'utf8');
  fs.unlinkSync(path.join(root, '.writer-lock'));
  await assert.rejects(initializeMemory(root), /Incomplete memory initialization/);
  assert.equal(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'), saved);
});

for (const checkpoint of ['before', 'after']) {
  test(`SIGKILL ${checkpoint} enrollment commit preserves the registry`, { timeout: 10000 }, async t => {
    const f = await fixture(t), repo = path.join(f.dir, 'another'); fs.mkdirSync(repo, { mode: 0o700 });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0);
    const marker = path.join(f.dir, 'checkpoint');
    const w = await worker(t, { action: 'enroll', root: f.root, identity: inspectRepository(repo),
      checkpoint, target: path.join(f.root, 'registry.json'), marker });
    w.child.send('start'); await w.until(() => fs.existsSync(marker)); w.child.kill('SIGKILL'); await w.exit;
    fs.unlinkSync(path.join(f.root, '.writer-lock'));
    const projects = listProjects(f.root);
    assert.equal(projects.length, checkpoint === 'before' ? 1 : 2);
    assert.equal(readRecord(f.root, f.projectId, f.record.id).summary, 'original');
  });
}

test('public roots and files, hardlinks, FIFOs, and symlinked writer locks fail closed', async t => {
  const f = await fixture(t), publicRoot = path.join(f.dir, 'public'); fs.mkdirSync(publicRoot, { mode: 0o755 });
  await assert.rejects(initializeMemory(publicRoot), /Unsafe/);
  assert.equal(fs.statSync(publicRoot).mode & 0o777, 0o755);
  const shared = path.join(f.dir, 'untrusted-parent'); fs.mkdirSync(shared); fs.chmodSync(shared, 0o777);
  await assert.rejects(initializeMemory(path.join(shared, 'memory')), /Unsafe memory directory ancestor/);
  assert.equal(fs.existsSync(path.join(shared, 'memory')), false);
  fs.chmodSync(f.file, 0o644);
  assert.throws(() => readRecord(f.root, f.projectId, f.record.id), /Unsafe/); fs.chmodSync(f.file, 0o600);
  const link = path.join(f.dir, 'hardlink'); fs.linkSync(f.file, link);
  assert.throws(() => readRecord(f.root, f.projectId, f.record.id), /Unsafe/); fs.unlinkSync(link);
  const saved = fs.readFileSync(f.file); fs.unlinkSync(f.file);
  assert.equal(spawnSync('mkfifo', [f.file]).status, 0);
  assert.throws(() => readRecord(f.root, f.projectId, f.record.id), /Unsafe/);
  fs.unlinkSync(f.file); fs.writeFileSync(f.file, saved, { mode: 0o600 });
  const outside = path.join(f.dir, 'outside'); fs.writeFileSync(outside, 'do not overwrite');
  fs.symlinkSync(outside, path.join(f.root, '.writer-lock'));
  await assert.rejects(writeDraft(f.root, f.projectId, { ...f.record, revision: 2 }, 1), /Unsafe memory writer lock/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'do not overwrite');
});

test('disabled memory blocks enrollment, writes and record reads but allows forgetting', async t => {
  const f = await fixture(t), file = path.join(f.root, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(file)); settings.enabled = false;
  fs.writeFileSync(file, JSON.stringify(settings));
  await initializeMemory(f.root); // must not silently re-enable memory
  assert.equal(JSON.parse(fs.readFileSync(file)).enabled, false);
  await assert.rejects(enrollProject(f.root, f.identity), /disabled/);
  await assert.rejects(writeDraft(f.root, f.projectId, { ...f.record, revision: 2 }, 1), /disabled/);
  assert.throws(() => readRecord(f.root, f.projectId, f.record.id), /disabled/);
  await excludeRecord(f.root, f.projectId, f.record.id);
  assert.equal(fs.existsSync(f.file), false);
});

test('independent enrollment processes cannot lose registry entries', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const children = [];
  for (let n = 0; n < 3; n++) {
    const repo = path.join(f.dir, `repo-${n}`); fs.mkdirSync(repo, { mode: 0o700 });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0);
    children.push(await worker(t, { action: 'enroll', root: f.root, identity: inspectRepository(repo) }));
  }
  for (const child of children) child.child.send('start');
  const exits = await Promise.all(children.map(child => child.exit));
  assert.deepEqual(exits.map(result => result.code), [0, 0, 0]);
  const data = JSON.parse(fs.readFileSync(path.join(f.root, 'registry.json')));
  assert.equal(data.projects.length, 4); assert.equal(data.revision, 4);
  assert.equal(new Set(data.projects.map(project => project.id)).size, 4);
});

test('doctor is read-only and distinguishes absent storage, disabled storage and interrupted metadata', async t => {
  const f = await fixture(t), absent = path.join(f.dir, 'absent');
  assert.deepEqual(memoryStorageStatus(absent), { initialized: false, enabled: null, writerLockPresent: false, problems: [] });
  assert.equal(fs.existsSync(absent), false);
  assert.equal(memoryStorageStatus(f.root).initialized, true);
  fs.writeFileSync(path.join(f.root, '.writer-lock'), 'fixture', { mode: 0o600 });
  const status = memoryStorageStatus(f.root);
  assert.equal(status.writerLockPresent, true); assert.equal(status.problems.length, 1);
  fs.unlinkSync(path.join(f.root, '.writer-lock'));
  fs.unlinkSync(path.join(f.root, 'settings.json'));
  assert.equal(memoryStorageStatus(f.root).initialized, false);
  assert.equal(fs.existsSync(path.join(f.root, 'settings.json')), false);
  await assert.rejects(initializeMemory(f.root), /Incomplete/);
});

test('a missing exclusion file and an identity changed after preview cannot be silently reset', async t => {
  const f = await fixture(t), marks = path.join(f.root, 'projects', f.projectId, 'tombstones.json');
  await excludeRecord(f.root, f.projectId, f.record.id);
  const saved = fs.readFileSync(marks); fs.unlinkSync(marks);
  await assert.rejects(enrollProject(f.root, f.identity), /ENOENT/);
  assert.equal(fs.existsSync(marks), false);
  fs.writeFileSync(marks, saved, { mode: 0o600 });
  assert.equal(spawnSync('git', ['remote', 'add', 'origin', 'https://example.test/changed.git'], { cwd: f.identity.root }).status, 0);
  await assert.rejects(enrollProject(f.root, f.identity), /identity changed/);
  await assert.rejects(enrollProject(f.root, inspectRepository(f.identity.root)), /Ambiguous/);
  assert.throws(() => readRecord(f.root, f.projectId, f.record.id), /excluded/);
});

test('SQLite absence is reported without installing dependencies or creating a database', async () => {
  const code = `import { sqliteCapability } from ${JSON.stringify(new URL('./memory-store.mjs', import.meta.url).href)}; console.log(JSON.stringify(await sqliteCapability()));`;
  const result = spawnSync(process.execPath, ['--no-experimental-sqlite', '--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { available: false, fts5: false });
});

test('malformed state errors never quote source contents', async t => {
  const f = await fixture(t); fs.writeFileSync(f.file, '{FAKE-SECRET-TEST');
  assert.throws(() => readRecord(f.root, f.projectId, f.record.id), error => /Invalid memory record JSON/.test(error.message) && !error.message.includes('FAKE-SECRET'));
});
