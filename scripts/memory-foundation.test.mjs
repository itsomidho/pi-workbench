import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { inspectRepository, normalizeRemote, resolveIdentity } from './memory-identity.mjs';
import { initializeMemory, enrollProject, listProjects, writeDraft, readRecord, excludeRecord, sqliteCapability } from './memory-store.mjs';
import { workbenchPaths } from './workbench-paths.mjs';

function fixture(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piw-memory-test-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function git(dir, ...args) { const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); }
function repository(dir, remote) { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q'); if (remote) git(dir, 'remote', 'add', 'origin', remote); return inspectRepository(dir); }
const record = (projectId, recordId = randomUUID()) => ({ schemaVersion: 1, id: recordId, projectId, revision: 1, kind: 'knowledge', title: 'Fixture', summary: 'Safe synthetic example', tags: [], sources: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), privacy: { modelContextSharing: false, exportAllowed: false }, reviewState: 'proposed', evidenceStatus: 'unknown', knowledgeType: 'pitfall', claim: 'Synthetic claim', conditions: [] });

test('paths are opt-in and honor XDG and explicit override', t => {
  const home = fixture(t);
  assert.equal(workbenchPaths({ HOME: home }).memory, path.join(home, '.local/state/pi-workbench/memory'));
  assert.equal(workbenchPaths({ HOME: home, XDG_STATE_HOME: path.join(home, 'xdg') }).memory, path.join(home, 'xdg/pi-workbench/memory'));
  assert.equal(workbenchPaths({ HOME: home, PI_MEMORY_DIR: '~/custom' }).memory, path.join(home, 'custom'));
  assert.deepEqual(fs.readdirSync(home), []);
});

test('project identities preserve repository path case, strip credentials and do not merge clones', async t => {
  const dir = fixture(t), root = path.join(dir, 'state');
  const a = repository(path.join(dir, 'one/repo'), 'https://user:pass@Example.COM/Group/Repo.git');
  const b = repository(path.join(dir, 'two/repo'), 'git@example.com:Group/Repo.git');
  const other = repository(path.join(dir, 'three/repo'), 'https://example.com/group/Repo.git');
  assert.equal(a.remote, 'example.com/Group/Repo'); assert.equal(b.remote, a.remote);
  assert.notEqual(other.remote, a.remote);
  assert.equal(normalizeRemote('ssh://user@example.com:2222/Group/Repo.git'), 'example.com:2222/Group/Repo');
  await initializeMemory(root); const first = await enrollProject(root, a);
  assert.equal(resolveIdentity(listProjects(root), { ...a, commonDir: path.join(dir, 'replacement-git') }).status, 'ambiguous');
  const candidates = resolveIdentity(listProjects(root), b);
  assert.deepEqual(candidates, { status: 'confirmation-required', candidates: [first] });
  await assert.rejects(enrollProject(root, b), /explicit project mapping/);
  assert.equal(await enrollProject(root, b, { attachTo: first }), first);
  const third = await enrollProject(root, other); assert.notEqual(first, third);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'), /user:pass/);
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(root, 'registry.json')).mode & 0o777, 0o600);
});

test('records require known project, matching revision, version, safe paths and exclusions', async t => {
  const dir = fixture(t), root = path.join(dir, 'state'); await initializeMemory(root);
  const p = await enrollProject(root, repository(path.join(dir, 'repo'))), r = record(p);
  await writeDraft(root, p, r); assert.deepEqual(readRecord(root, p, r.id), r);
  await assert.rejects(writeDraft(root, p, r), /revision conflict/);
  const next = { ...r, revision: 2, summary: 'Revised' }; await writeDraft(root, p, next, 1);
  await assert.rejects(writeDraft(root, p, { ...next, revision: 3, schemaVersion: 99 }, 2), /schema/);
  assert.equal(readRecord(root, p, r.id).revision, 2);
  await assert.rejects(writeDraft(root, randomUUID(), record(randomUUID())), /Unknown memory project/);
  assert.throws(() => readRecord(root, p, '../outside'), /identifier/);
  const recfile = path.join(root, 'projects', p, 'records', `${r.id}.json`);
  fs.unlinkSync(recfile); fs.symlinkSync('/etc/passwd', recfile);
  assert.throws(() => readRecord(root, p, r.id), /Unsafe/);
  fs.unlinkSync(recfile); await writeDraft(root, p, r);
  await excludeRecord(root, p, r.id, 'a'.repeat(64));
  assert.throws(() => readRecord(root, p, r.id), /excluded/);
  await assert.rejects(writeDraft(root, p, r), /excluded/);
  const dependent = { ...record(p), sources: [{ taskId: 'general/main-session/fixture', artifact: 'reports/final.json', pointer: '/verification/0', sha256: 'a'.repeat(64), recordedAt: null }] };
  await assert.rejects(writeDraft(root, p, dependent), /excluded/);
});

test('orphaned temporary writes leave committed data intact and concurrent writers detect stale revisions', async t => {
  const dir = fixture(t), root = path.join(dir, 'state'); await initializeMemory(root);
  const p = await enrollProject(root, repository(path.join(dir, 'repo'))), r = record(p); await writeDraft(root, p, r);
  const records = path.join(root, 'projects', p, 'records');
  fs.writeFileSync(path.join(records, '.memory-interrupted.tmp'), '{partial');
  assert.equal(readRecord(root, p, r.id).revision, 1);
  const results = await Promise.allSettled([writeDraft(root, p, { ...r, revision: 2, summary: 'A' }, 1), writeDraft(root, p, { ...r, revision: 2, summary: 'B' }, 1)]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(results.filter(x => x.status === 'rejected').length, 1);
  assert.equal(readRecord(root, p, r.id).revision, 2);
});

test('locked writers fail boundedly without changing data', async t => {
  const dir = fixture(t), root = path.join(dir, 'state'); await initializeMemory(root);
  fs.writeFileSync(path.join(root, '.writer-lock'), 'fixture');
  const start = Date.now(); await assert.rejects(initializeMemory(root), /lock is busy/);
  assert.ok(Date.now() - start < 4000); assert.equal(listProjects(root).length, 0);
});

test('symlinked roots and project directories are refused', async t => {
  const dir = fixture(t), root = path.join(dir, 'state'); await initializeMemory(root);
  const p = await enrollProject(root, repository(path.join(dir, 'repo')));
  const project = path.join(root, 'projects', p), moved = `${project}-moved`;
  fs.renameSync(project, moved); fs.symlinkSync(moved, project);
  assert.throws(() => readRecord(root, p, randomUUID()), /Unsafe/);
  const link = path.join(dir, 'link'); fs.symlinkSync(root, link);
  await assert.rejects(initializeMemory(link), /Unsafe/);
});

test('CLI inspect is read-only and enrollment requires explicit confirmation', t => {
  const dir = fixture(t), repo = path.join(dir, 'repo'), memory = path.join(dir, 'memory');
  repository(repo);
  const cli = new URL('./piw.mjs', import.meta.url).pathname;
  const env = { ...process.env, HOME: dir, PI_MEMORY_DIR: memory };
  const run = (...args) => spawnSync(process.execPath, [cli, 'memory', ...args], { encoding: 'utf8', env });
  assert.equal(run('inspect', repo).status, 0); assert.equal(fs.existsSync(memory), false);
  assert.notEqual(run('init', repo).status, 0); assert.equal(fs.existsSync(memory), false);
  const initialized = run('init', repo, '--yes'); assert.equal(initialized.status, 0, initialized.stderr);
  const result = JSON.parse(initialized.stdout); assert.equal(result.modelContextSharing, false);
  assert.equal(JSON.parse(run('inspect', repo).stdout).match.projectId, result.projectId);
  assert.equal(JSON.parse(run('doctor').stdout).searchAvailable, true);
});

test('worktrees share Git common identity but independent repositories do not', async t => {
  const dir = fixture(t), repo = path.join(dir, 'repo'), root = path.join(dir, 'state');
  repository(repo); git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'fixture');
  git(repo, 'worktree', 'add', '-q', path.join(dir, 'tree'), '-b', 'fixture');
  await initializeMemory(root); const p = await enrollProject(root, inspectRepository(repo));
  assert.deepEqual(resolveIdentity(listProjects(root), inspectRepository(path.join(dir, 'tree'))), { status: 'matched', projectId: p });
});

test('unknown schema versions fail closed without modifying stored data', async t => {
  const dir = fixture(t), root = path.join(dir, 'state'); await initializeMemory(root);
  const file = path.join(root, 'registry.json'), corrupted = '{"schemaVersion":2,"revision":0,"projects":[]}';
  fs.writeFileSync(file, corrupted);
  assert.throws(() => listProjects(root), /unsupported/);
  await assert.rejects(initializeMemory(root), /unsupported/);
  assert.equal(fs.readFileSync(file, 'utf8'), corrupted);
});

test('SQLite capability probe uses memory only', async () => {
  const result = await sqliteCapability();
  assert.equal(typeof result.available, 'boolean'); assert.equal(result.fts5, result.available);
});
