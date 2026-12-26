import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { initMainSessionTask, buildTaskReport } from './report-data.mjs';
import { initializeMemory, enrollProject, previewForget, confirmForget, readRecord, writeDraft } from './memory-store.mjs';
import { atomicJson } from './memory-files.mjs';
import { inspectRepository } from './memory-identity.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';
import { searchMemory } from './memory-search.mjs';
import { showMemoryRecord } from './memory-show.mjs';
import { previewProposal, confirmProposal, previewAcceptance, confirmAcceptance, knowledgeFreshness } from './memory-knowledge.mjs';
import { assertMemorySchema } from './memory-schema.mjs';

const cli = fileURLToPath(new URL('./piw.mjs', import.meta.url));
const memoryCli = fileURLToPath(new URL('./memory-cli.mjs', import.meta.url));
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-records-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'memory'), tasks = path.join(dir, 'tasks');
  fs.mkdirSync(tasks);
  await initializeMemory(root);
  async function enroll(name) {
    const repo = path.join(dir, name);
    const git = spawnSync('git', ['init', '-q', repo], { encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
    return enrollProject(root, inspectRepository(repo));
  }
  const projectId = await enroll('repo-a'), otherId = await enroll('repo-b');
  const taskDir = initMainSessionTask('record-fixture', 'Synthetic timeout record', tasks);
  const taskId = path.relative(tasks, taskDir);
  const report = buildTaskReport(taskDir, { tasksRoot: tasks, status: 'completed', generatedAt: '2026-01-02T03:04:05.000Z',
    details: { verification: [{ name: 'Synthetic timeout check', command: 'excluded-fixture-command', exitCode: 0 }] } });
  const reportFile = path.join(taskDir, 'reports', 'final.json');
  fs.mkdirSync(path.dirname(reportFile));
  fs.writeFileSync(reportFile, JSON.stringify(report));
  async function importTo(project) {
    const p = previewImport(root, tasks, project, taskId);
    await confirmImport(root, tasks, project, taskId, p.approvalDigest);
    const projectDir = path.join(root, 'projects', project), recordId = p.record.id;
    return { recordId, record: p.record, file: path.join(projectDir, 'records', `${recordId}.json`), marks: path.join(projectDir, 'tombstones.json') };
  }
  const primary = await importTo(projectId);
  const env = { ...process.env, PI_MEMORY_DIR: root, PI_TASKS_DIR: tasks };
  const run = (...args) => spawnSync(process.execPath, [cli, 'memory', ...args], { encoding: 'utf8', env });
  const noSqlite = (...args) => spawnSync(process.execPath, ['--no-experimental-sqlite', memoryCli, ...args], { encoding: 'utf8', env });
  return { dir, root, tasks, taskId, projectId, otherId, reportFile, report, importTo, ...primary, run, noSqlite };
}
function output(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function failed(result, message) {
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, message);
}

test('show is scoped, read-only, and does not display raw source report fields', async t => {
  const f = await fixture(t), before = fs.readFileSync(f.file);
  const args = ['show', f.recordId, '--project', f.projectId];
  const response = f.noSqlite(...args), view = output(response);
  assert.equal(view.projectId, f.projectId);
  assert.equal(view.recordId, f.recordId);
  assert.equal(view.revision, 1);
  assert.match(view.excerpt, /Synthetic timeout check: passed/);
  assert.doesNotMatch(response.stdout, /excluded-fixture-command/);
  assert.equal(view.evidenceStatus, 'unknown');
  assert.equal(view.source.taskId, f.taskId);
  assert.equal(view.source.sha256, f.record.sources[0].sha256);
  assert.equal(view.source.status, 'current');
  assert.equal(view.truncated, false);
  assert.deepEqual(fs.readFileSync(f.file), before);
  failed(f.run('show', f.recordId), /Usage/);
  failed(f.run('show', f.recordId, '--project', f.otherId), /ENOENT/);
  failed(f.run('show', f.recordId, '--project', randomUUID()), /Unknown memory project/);
  failed(f.run('show', '../final.json', '--project', f.projectId), /Invalid memory identifier/);
  fs.appendFileSync(f.reportFile, '\n');
  assert.equal(output(f.run(...args)).source.status, 'changed');
  fs.unlinkSync(f.reportFile);
  const unsafe = path.join(f.dir, 'other-file');
  fs.writeFileSync(unsafe, 'outside source contents');
  fs.symlinkSync(unsafe, f.reportFile);
  const unavailable = f.run(...args);
  assert.equal(output(unavailable).source.status, 'unavailable');
  assert.doesNotMatch(unavailable.stdout, /outside source contents/);
});

test('show rechecks exclusions after hashing the report', async t => {
  const f = await fixture(t), lstatSync = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (file, ...args) => {
    if (file === f.reportFile) atomicJson(f.marks, { ...json(f.marks), sourceDigests: [f.record.sources[0].sha256] }, 'tombstones');
    return lstatSync(file, ...args);
  });
  assert.throws(() => showMemoryRecord(f.root, f.tasks, f.projectId, f.recordId), /excluded/);
});

test('show output is byte-bounded and does not split a Unicode code point', async t => {
  const f = await fixture(t);
  await writeDraft(f.root, f.projectId, { ...f.record, revision: 2, summary: 'a' + '😀'.repeat(1000) }, 1);
  const res = f.run('show', f.recordId, '--project', f.projectId), view = output(res);
  assert.ok(Buffer.byteLength(res.stdout) <= 16 * 1024);
  assert.equal(view.truncated, true);
  assert.equal(view.excerpt, 'a' + '😀'.repeat(599));
  assert.equal(view.source.status, 'current');
});

test('show fails closed when max-bounded evidence exceeds the output budget under escaping', async t => {
  const f = await fixture(t);
  const evidence = {
    criteria: Array.from({ length: 12 }, () => ({ criterion: '"'.repeat(500), status: 'met' })),
    plan: '\\'.repeat(1500),
    outcome: '\\'.repeat(1500)
  };
  await writeDraft(f.root, f.projectId, { ...f.record, revision: 2, summary: '"'.repeat(1200), evidence }, 1);
  assert.throws(() => showMemoryRecord(f.root, f.tasks, f.projectId, f.recordId), /output budget/);
});

test('forget removes only the confirmed project record and blocks both original and revised re-imports', async t => {
  const f = await fixture(t), other = await f.importTo(f.otherId);
  const marksBefore = fs.readFileSync(f.marks), sourceBefore = fs.readFileSync(f.reportFile);
  const args = ['forget', f.recordId, '--project', f.projectId];
  const previewResult = f.run(...args), preview = output(previewResult);
  assert.doesNotMatch(previewResult.stdout, /Synthetic timeout|excluded-fixture-command/);
  assert.equal(preview.revision, 1);
  assert.equal(preview.cleanupPending, false);
  failed(f.run('forget', f.recordId), /Usage/);
  failed(f.run(...args, '--yes'), /Usage/);
  failed(f.run(...args, '--confirm', 'nonsense'), /Invalid forget confirmation/);
  failed(f.run(...args, '--confirm', '0'.repeat(64)), /does not match/);
  failed(f.run('forget', other.recordId, '--project', f.otherId, '--confirm', preview.approvalDigest), /does not match/);
  failed(f.run('forget', f.recordId, '--project', f.otherId, '--confirm', preview.approvalDigest), /not found in this project/);
  assert.ok(fs.existsSync(f.file));
  assert.deepEqual(fs.readFileSync(f.marks), marksBefore);
  assert.deepEqual(output(f.noSqlite(...args, '--confirm', preview.approvalDigest)), {
    projectId: f.projectId, recordId: f.recordId, revision: 1, forgotten: true, sourceArtifactsDeleted: false,
  });
  assert.equal(fs.existsSync(f.file), false);
  assert.deepEqual(fs.readFileSync(f.reportFile), sourceBefore);
  assert.deepEqual(json(f.marks), { schemaVersion: 1, recordIds: [f.recordId], sourceDigests: [f.record.sources[0].sha256] });
  failed(f.run(...args), /already forgotten/);
  failed(f.run('show', f.recordId, '--project', f.projectId), /excluded/);
  assert.deepEqual((await searchMemory(f.root, f.tasks, f.projectId, 'timeout')).results, []);
  assert.equal((await searchMemory(f.root, f.tasks, f.otherId, 'timeout')).results[0].id, other.recordId);
  assert.throws(() => previewImport(f.root, f.tasks, f.projectId, f.taskId), /excluded/);
  fs.appendFileSync(f.reportFile, '\n');
  assert.throws(() => previewImport(f.root, f.tasks, f.projectId, f.taskId), /excluded/);
});

test('a same-project source exclusion suppresses dependent records without breaking the search', async t => {
  const f = await fixture(t), alias = { ...f.record, id: randomUUID() };
  await writeDraft(f.root, f.projectId, alias);
  assert.equal((await searchMemory(f.root, f.tasks, f.projectId, 'timeout')).results.length, 2);
  const preview = previewForget(f.root, f.projectId, f.recordId);
  await confirmForget(f.root, f.projectId, f.recordId, preview.approvalDigest);
  assert.deepEqual((await searchMemory(f.root, f.tasks, f.projectId, 'timeout')).results, []);
  assert.throws(() => showMemoryRecord(f.root, f.tasks, f.projectId, alias.id), /excluded/);
});

test('forget revalidates the preview under the writer lock', async t => {
  const f = await fixture(t), preview = previewForget(f.root, f.projectId, f.recordId);
  const openSync = fs.openSync, lock = path.join(f.root, '.writer-lock');
  let replaced = false;
  t.mock.method(fs, 'openSync', (file, flags, ...rest) => {
    if (file === lock && flags === 'wx' && !replaced) {
      replaced = true; // Simulates a writer committing before forget gets the lock.
      atomicJson(f.file, { ...f.record, revision: 2, summary: 'Newer synthetic content' }, 'record');
    }
    return openSync(file, flags, ...rest);
  });
  await assert.rejects(confirmForget(f.root, f.projectId, f.recordId, preview.approvalDigest), /Forget preview changed/);
  assert.equal(replaced, true);
  assert.equal(readRecord(f.root, f.projectId, f.recordId).revision, 2);
  assert.deepEqual(json(f.marks).recordIds, []);
});

test('forget remains available while memory is disabled, without disclosing record content', async t => {
  const f = await fixture(t), settings = path.join(f.root, 'settings.json');
  atomicJson(settings, { ...json(settings), enabled: false }, 'settings');
  fs.unlinkSync(f.reportFile);
  failed(f.run('show', f.recordId, '--project', f.projectId), /Memory is disabled/);
  const args = ['forget', f.recordId, '--project', f.projectId], result = f.run(...args);
  const preview = output(result);
  assert.doesNotMatch(result.stdout, /Synthetic timeout/);
  assert.equal(output(f.run(...args, '--confirm', preview.approvalDigest)).forgotten, true);
  assert.equal(json(settings).enabled, false);
  assert.equal(fs.existsSync(f.file), false);
});

test('forget does not remove a record if its exclusion cannot be stored', async t => {
  const f = await fixture(t);
  const marks = { ...json(f.marks), recordIds: Array.from({ length: 1000 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) };
  atomicJson(f.marks, marks, 'tombstones');
  const preview = previewForget(f.root, f.projectId, f.recordId);
  await assert.rejects(confirmForget(f.root, f.projectId, f.recordId, preview.approvalDigest), /exclusion limit reached/);
  assert.deepEqual(readRecord(f.root, f.projectId, f.recordId), f.record);
  assert.deepEqual(json(f.marks), marks);
});

const claim = 'A synthetic fixture illustrates a bounded retry policy.';
async function propose(f, evidenceId = f.recordId, projectId = f.projectId) {
  const args = [f.root, f.tasks, projectId, evidenceId, 'pitfall', claim];
  const { approvalDigest } = previewProposal(...args);
  return confirmProposal(...args, approvalDigest);
}
async function accept(f, noteId) {
  const args = [f.root, f.tasks, f.projectId, noteId];
  return confirmAcceptance(...args, previewAcceptance(...args).approvalDigest);
}

test('knowledge CLI requires explicit scoped proposal and acceptance previews', async t => {
  const f = await fixture(t), input = ['propose', f.recordId, '--project', f.projectId, '--type', 'pitfall', '--claim', claim];
  const records = path.dirname(f.file), snapshot = fs.readdirSync(records);
  const proposal = output(f.noSqlite(...input));
  assert.equal(proposal.record.claim, claim);
  assert.equal(proposal.record.basedOn.recordId, f.recordId);
  assert.equal(proposal.record.basedOn.revision, 1);
  assert.equal(proposal.record.reviewState, 'proposed');
  assert.deepEqual(fs.readdirSync(records), snapshot);
  failed(f.run(...input, '--yes'), /Usage/);
  failed(f.run(...input, '--confirm', 'f'.repeat(64)), /does not match/);
  const draft = output(f.run(...input, '--confirm', proposal.approvalDigest));
  assert.equal(draft.id, proposal.record.id);
  assert.equal(draft.reviewState, 'proposed');
  assert.equal(output(f.run('show', draft.id, '--project', f.projectId)).freshness.status, 'not-reviewed');
  const acceptance = ['accept', draft.id, '--project', f.projectId];
  failed(f.run('accept', draft.id), /Usage/);
  failed(f.run('accept', draft.id, '--project', f.otherId), /ENOENT/);
  failed(f.run(...acceptance, '--confirm', proposal.approvalDigest), /does not match/);
  const { approvalDigest } = output(f.run(...acceptance));
  assert.equal(readRecord(f.root, f.projectId, draft.id).reviewState, 'proposed');
  const accepted = output(f.noSqlite(...acceptance, '--confirm', approvalDigest));
  assert.equal(accepted.revision, 2);
  assert.equal(accepted.review.acceptedRevision, 1);
  assert.equal(accepted.reviewState, 'accepted');
  assert.equal(accepted.evidenceStatus, 'unknown');
  assert.equal(accepted.privacy.modelContextSharing, false);
  assert.equal(output(f.run('show', draft.id, '--project', f.projectId)).freshness.status, 'current');
  failed(f.run(...acceptance, '--confirm', approvalDigest), /does not match/);
  assert.deepEqual((await searchMemory(f.root, f.tasks, f.projectId, 'bounded retry')).results, []);
  assert.equal((await searchMemory(f.root, f.tasks, f.projectId, 'timeout')).results.length, 1);
});

test('proposal omits credentials and cannot adopt another project’s evidence', async t => {
  const f = await fixture(t);
  const args = [f.root, f.tasks, f.projectId, f.recordId, 'pitfall'];
  const result = f.run('propose', f.recordId, '--project', f.projectId, '--type', 'pitfall', '--claim', 'TOKEN=FAKE_FIXTURE_VALUE');
  failed(result, /may contain credentials/);
  assert.doesNotMatch(result.stderr, /FAKE_FIXTURE_VALUE/);
  assert.throws(() => previewProposal(...args, 'a'.repeat(1001)), /1,000 characters/);
  assert.throws(() => previewProposal(f.root, f.tasks, f.otherId, f.recordId, 'pitfall', claim), /ENOENT/);
  const original = previewProposal(...args, claim);
  const other = await f.importTo(f.otherId);
  await assert.rejects(confirmProposal(f.root, f.tasks, f.otherId, other.recordId, 'pitfall', claim, original.approvalDigest), /does not match/);
});

test('accepted notes need review after report changes or evidence revisions', async t => {
  const f = await fixture(t), draft = await propose(f), accepted = await accept(f, draft.id);
  const show = () => showMemoryRecord(f.root, f.tasks, f.projectId, draft.id);
  const report = fs.readFileSync(f.reportFile);
  fs.unlinkSync(f.reportFile);
  assert.equal(show().freshness.reason, 'report-unavailable');
  assert.throws(() => previewAcceptance(f.root, f.tasks, f.projectId, draft.id), /report-unavailable/);
  fs.writeFileSync(f.reportFile, report);
  fs.appendFileSync(f.reportFile, '\n');
  assert.equal(show().freshness.reason, 'report-changed');
  const freshEvidence = await f.importTo(f.projectId);
  assert.equal(freshEvidence.record.revision, 2);
  assert.equal(show().freshness.reason, 'evidence-changed');
  assert.equal(show().reviewState, 'accepted'); // Historical acceptance is preserved, not current.
  const newDraft = await propose(f);
  assert.notEqual(newDraft.id, draft.id);
  assert.equal((await accept(f, newDraft.id)).reviewState, 'accepted');
  assert.equal(knowledgeFreshness(f.root, f.tasks, accepted).status, 'needs-review');
});

test('elapsed review intervals require explicit re-review of the same evidence', async t => {
  const f = await fixture(t), draft = await propose(f), accepted = await accept(f, draft.id);
  const future = Date.parse(accepted.review.acceptedAt) + 90 * 86400000;
  assert.equal(knowledgeFreshness(f.root, f.tasks, accepted, future).reason, 'review-expired');
  const renewed = await accept(f, draft.id);
  assert.equal(renewed.review.acceptedRevision, 2);
  assert.equal(renewed.revision, 3);
});

test('accept checks evidence again under the writer lock', async t => {
  const f = await fixture(t), draft = await propose(f);
  const args = [f.root, f.tasks, f.projectId, draft.id], { approvalDigest } = previewAcceptance(...args);
  const openSync = fs.openSync, lock = path.join(f.root, '.writer-lock');
  let changed = false;
  t.mock.method(fs, 'openSync', (file, flags, ...rest) => {
    if (file === lock && flags === 'wx' && !changed) {
      changed = true;
      fs.appendFileSync(f.reportFile, '\n');
    }
    return openSync(file, flags, ...rest);
  });
  await assert.rejects(confirmAcceptance(...args, approvalDigest), /report-changed/);
  assert.equal(changed, true);
  assert.equal(readRecord(f.root, f.projectId, draft.id).reviewState, 'proposed');
});

test('accept rejects a changed draft even when its revision number is unchanged', async t => {
  const f = await fixture(t), draft = await propose(f);
  const args = [f.root, f.tasks, f.projectId, draft.id], { approvalDigest } = previewAcceptance(...args);
  const openSync = fs.openSync, lock = path.join(f.root, '.writer-lock');
  const file = path.join(path.dirname(f.file), `${draft.id}.json`);
  let changed = false;
  t.mock.method(fs, 'openSync', (target, flags, ...rest) => {
    if (target === lock && flags === 'wx' && !changed) {
      changed = true;
      atomicJson(file, { ...draft, claim: 'A different synthetic note.' }, 'record');
    }
    return openSync(target, flags, ...rest);
  });
  await assert.rejects(confirmAcceptance(...args, approvalDigest), /does not match/);
  assert.equal(changed, true);
  assert.equal(readRecord(f.root, f.projectId, draft.id).reviewState, 'proposed');
});

test('forgetting evidence hides dependent notes even after re-import changed its digest', async t => {
  const f = await fixture(t), old = await propose(f);
  await accept(f, old.id);
  fs.appendFileSync(f.reportFile, '\n');
  await f.importTo(f.projectId);
  const preview = previewForget(f.root, f.projectId, f.recordId);
  await confirmForget(f.root, f.projectId, f.recordId, preview.approvalDigest);
  assert.throws(() => showMemoryRecord(f.root, f.tasks, f.projectId, old.id), /excluded/);
  assert.throws(() => previewAcceptance(f.root, f.tasks, f.projectId, old.id), /excluded/);
  const cleanup = previewForget(f.root, f.projectId, old.id);
  await confirmForget(f.root, f.projectId, old.id, cleanup.approvalDigest);
  assert.equal(fs.existsSync(path.join(path.dirname(f.file), `${old.id}.json`)), false);
});

test('forgetting just a knowledge note leaves its report and imported evidence searchable', async t => {
  const f = await fixture(t), draft = await propose(f);
  const p = previewForget(f.root, f.projectId, draft.id);
  await confirmForget(f.root, f.projectId, draft.id, p.approvalDigest);
  assert.throws(() => showMemoryRecord(f.root, f.tasks, f.projectId, draft.id), /excluded/);
  await assert.rejects(propose(f), /excluded/);
  assert.equal((await searchMemory(f.root, f.tasks, f.projectId, 'timeout')).results[0].id, f.recordId);
  assert.equal(fs.existsSync(f.reportFile), true);
  assert.deepEqual(json(f.marks).sourceDigests, []);
});

test('legacy evidence cannot be promoted in place or acquire v2 review metadata', async t => {
  const f = await fixture(t);
  assert.throws(() => assertMemorySchema('record', { ...f.record, reviewState: 'accepted' }), /Invalid/);
  assert.throws(() => assertMemorySchema('record', { ...f.record, schemaVersion: 2 }), /Invalid/);
  assert.throws(() => previewAcceptance(f.root, f.tasks, f.projectId, f.recordId), /linked knowledge note/);
  const draft = await propose(f);
  assert.throws(() => assertMemorySchema('record', { ...draft, sources: [] }), /Invalid/);
  await assert.rejects(writeDraft(f.root, f.projectId, { ...draft, revision: 2 }, 1), /confirmed transition/);
});

test('show and forget refuse unsafe record files and leave source and exclusions untouched', async t => {
  const f = await fixture(t), preview = previewForget(f.root, f.projectId, f.recordId);
  const marksBefore = fs.readFileSync(f.marks);
  fs.unlinkSync(f.file);
  fs.symlinkSync(f.reportFile, f.file);
  const sourceBefore = fs.readFileSync(f.reportFile);
  const check = () => showMemoryRecord(f.root, f.tasks, f.projectId, f.recordId);
  assert.throws(check, /Unsafe/);
  assert.throws(() => previewForget(f.root, f.projectId, f.recordId), /Unsafe/);
  await assert.rejects(confirmForget(f.root, f.projectId, f.recordId, preview.approvalDigest), /Unsafe/);
  assert.deepEqual(fs.readFileSync(f.marks), marksBefore);
  assert.deepEqual(fs.readFileSync(f.reportFile), sourceBefore);
});
