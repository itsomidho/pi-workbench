import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { assertMemorySchema } from './memory-schema.mjs';
import { ensureDirectory, existingDirectory, readJson, atomicJson, syncDirectory } from './memory-files.mjs';
import { inspectRepository, resolveIdentity } from './memory-identity.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const now = () => new Date().toISOString();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const id = value => { if (!uuid.test(value)) throw new Error('Invalid memory identifier'); return value; };

async function withLock(root, fn, timeoutMs = 1500) {
  const file = path.join(root, '.writer-lock'), start = Date.now();
  let fd;
  while (fd === undefined) {
    try { fd = fs.openSync(file, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Unsafe memory writer lock');
      if (Date.now() - start >= timeoutMs) throw new Error('Memory writer lock is busy; inspect stale lock before manual removal');
      await wait(25);
    }
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: now() }));
    fs.fsyncSync(fd);
    return await fn();
  } finally {
    const owned = fs.fstatSync(fd);
    fs.closeSync(fd);
    const current = fs.lstatSync(file);
    if (current.ino !== owned.ino || current.dev !== owned.dev) throw new Error('Memory writer lock changed; manual recovery required');
    fs.unlinkSync(file);
    syncDirectory(root);
  }
}
const location = (root, projectId) => path.join(root, 'projects', id(projectId));
function projectDirectories(root, projectId) {
  const projects = ensureDirectory(path.join(root, 'projects'));
  const dir = ensureDirectory(path.join(projects, id(projectId)));
  return { dir, records: ensureDirectory(path.join(dir, 'records')) };
}
function registry(root) { return readJson(path.join(root, 'registry.json'), 'registry'); }
function settings(root) { return readJson(path.join(root, 'settings.json'), 'settings'); }
function requireEnabled(root) {
  if (!settings(root).enabled) throw new Error('Memory is disabled in settings.json');
}
function requireNoWriter(root) {
  try { fs.lstatSync(path.join(root, '.writer-lock')); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw new Error('Memory writer lock is present; retry or inspect stale lock');
}
function requireProject(root, projectId) {
  const data = registry(root);
  const project = data.projects.find(p => p.id === id(projectId));
  if (!project) throw new Error('Unknown memory project');
  return project;
}
function tombstones(dir) { return readJson(path.join(dir, 'tombstones.json'), 'tombstones'); }

export async function initializeMemory(root) {
  root = ensureDirectory(root);
  return withLock(root, () => {
    const projects = ensureDirectory(path.join(root, 'projects'));
    const entries = [['registry', { schemaVersion: 1, revision: 0, projects: [] }],
      ['settings', { schemaVersion: 1, enabled: true, automaticRecall: false, modelContextSharing: false }]];
    const present = entries.map(([name]) => {
      try { fs.lstatSync(path.join(root, `${name}.json`)); return true; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    });
    if (present.some(Boolean) && !present.every(Boolean)) throw new Error('Incomplete memory initialization; inspect files before manual recovery');
    if (!present.some(Boolean) && (fs.readdirSync(projects).length || fs.readdirSync(root).some(name => !['projects', '.writer-lock'].includes(name)))) {
      throw new Error('Unrecognized or incomplete memory storage; refusing to reset it');
    }
    for (const [name, initial] of entries) {
      const file = path.join(root, `${name}.json`);
      if (present.every(Boolean)) readJson(file, name); else atomicJson(file, initial, name);
    }
    return root;
  });
}
// Registry metadata is available for inspection even while content access is blocked.
export function listProjects(root) { root = existingDirectory(root); settings(root); return registry(root).projects; }
export async function enrollProject(root, identity, { attachTo } = {}) {
  root = ensureDirectory(root);
  return withLock(root, () => {
    requireEnabled(root);
    const verified = inspectRepository(identity.root);
    if (identity.root !== verified.root || identity.commonDir !== verified.commonDir || identity.remote !== verified.remote || Object.keys(identity).length !== 3) {
      throw new Error('Repository identity changed or is not canonical; inspect it again');
    }
    const data = registry(root), match = resolveIdentity(data.projects, identity);
    if (match.status === 'ambiguous') throw new Error('Ambiguous project identity');
    if (match.status === 'matched') {
      if (attachTo && attachTo !== match.projectId) throw new Error('Identity already belongs to another project');
      const dir = existingDirectory(location(root, match.projectId));
      existingDirectory(path.join(dir, 'records'));
      tombstones(dir);
      return match.projectId;
    }
    if (match.status === 'confirmation-required' && !attachTo) throw new Error('Matching remote needs explicit project mapping');
    let project;
    if (attachTo) {
      project = data.projects.find(item => item.id === id(attachTo));
      if (!project || !match.candidates.includes(attachTo)) throw new Error('Project mapping does not match a remote candidate');
    } else {
      project = { id: randomUUID(), identities: [], createdAt: now() };
      data.projects.push(project);
    }
    project.identities.push(identity);
    const dirs = projectDirectories(root, project.id);
    const file = path.join(dirs.dir, 'tombstones.json');
    if (attachTo) readJson(file, 'tombstones');
    else atomicJson(file, { schemaVersion: 1, recordIds: [], sourceDigests: [] }, 'tombstones');
    data.revision++;
    atomicJson(path.join(root, 'registry.json'), data, 'registry');
    return project.id;
  });
}
function requireProjectRead(root, projectId, allowDisabled) {
  root = existingDirectory(root);
  requireNoWriter(root);
  if (allowDisabled) settings(root);
  else requireEnabled(root);
  requireProject(root, projectId);
  requireNoWriter(root);
  return root;
}
export function requireReadableProject(root, projectId) {
  return requireProjectRead(root, projectId, false);
}
function readableDirectories(root, projectId) {
  const dir = existingDirectory(location(root, projectId));
  return { dir, records: existingDirectory(path.join(dir, 'records')) };
}
function readScopedRecord(records, projectId, recordId) {
  const record = readJson(path.join(records, `${id(recordId)}.json`), 'record');
  if (record.projectId !== projectId || record.id !== recordId) throw new Error('Memory record belongs to another project or has the wrong ID');
  return record;
}
export function taskEvidenceSource(record) {
  if (record.kind !== 'task-evidence' || record.sources.length !== 1) throw new Error('Expected imported task evidence with one report source');
  return record.sources[0];
}
function isExcluded(record, marks) {
  return marks.recordIds.includes(record.id) || marks.recordIds.includes(record.basedOn?.recordId) ||
    record.sources.some(s => marks.sourceDigests.includes(s.sha256));
}
function readUnexcludedRecord(records, projectId, recordId, marks) {
  if (marks.recordIds.includes(id(recordId))) throw new Error('Memory record is excluded');
  const record = readScopedRecord(records, projectId, recordId);
  if (isExcluded(record, marks)) throw new Error('Memory record is excluded');
  return record;
}
export function readRecord(root, projectId, recordId) {
  root = requireReadableProject(root, projectId);
  const { dir, records } = readableDirectories(root, projectId);
  const record = readUnexcludedRecord(records, projectId, recordId, tombstones(dir));
  // A writer may have started or completed while this reader was loading data.
  requireNoWriter(root);
  if (isExcluded(record, tombstones(dir))) throw new Error('Memory record is excluded');
  return record;
}
function recordDirectoryVersion(records) {
  // Supported record writes use atomic replacement; a rename changes the directory version.
  const { dev, ino, mtimeNs, ctimeNs } = fs.lstatSync(records, { bigint: true });
  return `${dev}:${ino}:${mtimeNs}:${ctimeNs}`;
}
// Visit provisional records synchronously. Do not expose derived data until
// the scan succeeds and the caller has rechecked the snapshot before returning.
export function scanProjectRecords(root, projectId, visit) {
  root = requireReadableProject(root, projectId);
  const { dir, records } = readableDirectories(root, projectId);
  const version = recordDirectoryVersion(records);
  const marks = tombstones(dir), marksVersion = JSON.stringify(marks);
  const excludedIds = new Set(marks.recordIds), excludedDigests = new Set(marks.sourceDigests);
  const ids = fs.readdirSync(records).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5));
  if (ids.length > 10000 || ids.some(value => !uuid.test(value))) throw new Error('Invalid or excessive memory records');

  const assertCurrent = () => {
    requireReadableProject(root, projectId);
    readableDirectories(root, projectId);
    if (JSON.stringify(tombstones(dir)) !== marksVersion || recordDirectoryVersion(records) !== version) {
      throw new Error('Memory changed during search; retry');
    }
    requireNoWriter(root);
  };
  for (const recordId of ids) {
    if (excludedIds.has(recordId)) continue;
    requireNoWriter(root);
    const record = readScopedRecord(records, projectId, recordId);
    if (!excludedIds.has(record.basedOn?.recordId) && !record.sources.some(s => excludedDigests.has(s.sha256))) visit(record);
  }
  assertCurrent();
  return assertCurrent;
}
async function writeRecord(root, projectId, record, expectedRevision, verify) {
  root = existingDirectory(root);
  return withLock(root, () => {
    requireEnabled(root); requireProject(root, projectId);
    assertMemorySchema('record', record);
    const dirs = readableDirectories(root, projectId), marks = tombstones(dirs.dir);
    const recordId = id(record.id);
    if (record.projectId !== projectId || isExcluded(record, marks)) throw new Error('Record is excluded or belongs to another project');
    const file = path.join(dirs.records, `${recordId}.json`);
    let previous = null;
    try { previous = readJson(file, 'record'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if ((previous?.revision ?? 0) !== expectedRevision || record.revision !== expectedRevision + 1 ||
        (previous && (previous.id !== recordId || previous.projectId !== projectId || previous.createdAt !== record.createdAt || previous.kind !== record.kind))) throw new Error('Memory record revision conflict');
    if (verify) verify(previous, dependencyId => readUnexcludedRecord(dirs.records, projectId, dependencyId, marks));
    atomicJson(file, record, 'record');
    return record;
  });
}
export async function writeDraft(root, projectId, record, expectedRevision = 0) {
  if (record.schemaVersion === 2 || record.reviewState !== 'proposed') throw new Error('Reviewed knowledge requires a confirmed transition');
  return writeRecord(root, projectId, record, expectedRevision);
}
// verify runs synchronously under the same lock as the write and can only read this project's records.
export async function writeKnowledge(root, projectId, record, expectedRevision, verify) {
  if (record.schemaVersion !== 2 || typeof verify !== 'function') throw new Error('Expected a reviewed knowledge transition');
  return writeRecord(root, projectId, record, expectedRevision, verify);
}
function commitExclusion(dirs, marks, recordId, sourceDigest) {
  const newId = !marks.recordIds.includes(id(recordId));
  const newDigest = sourceDigest && !marks.sourceDigests.includes(sourceDigest);
  if (newId) marks.recordIds.push(recordId);
  if (newDigest) marks.sourceDigests.push(sourceDigest);
  // Publish exclusion first; even a crash before file removal cannot resurrect it.
  if (newId || newDigest) {
    try { assertMemorySchema('tombstones', marks); }
    catch { throw new Error('Memory exclusion limit reached; record was not removed'); }
    atomicJson(path.join(dirs.dir, 'tombstones.json'), marks, 'tombstones');
  }
  fs.rmSync(path.join(dirs.records, `${recordId}.json`), { force: true });
  syncDirectory(dirs.records);
}
export async function excludeRecord(root, projectId, recordId, sourceDigest) {
  root = ensureDirectory(root);
  if (sourceDigest !== undefined && !digest.test(sourceDigest)) throw new Error('Invalid source digest');
  return withLock(root, () => {
    settings(root); requireProject(root, projectId);
    const dirs = projectDirectories(root, projectId);
    commitExclusion(dirs, tombstones(dirs.dir), recordId, sourceDigest);
  });
}
function forgetTarget(dirs, marks, projectId, recordId) {
  let record;
  // Read even an excluded copy so interrupted deletion can resume. Never return its text.
  try { record = readScopedRecord(dirs.records, projectId, recordId); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(marks.recordIds.includes(recordId) ? 'Memory record is already forgotten' : 'Memory record not found in this project');
  }
  const sourceDigest = record.schemaVersion === 2 ? undefined : taskEvidenceSource(record).sha256;
  const approvalDigest = createHash('sha256').update(JSON.stringify(['memory-forget-v1', projectId, recordId, record])).digest('hex');
  const preview = { projectId, recordId, revision: record.revision, approvalDigest, cleanupPending: marks.recordIds.includes(recordId),
    warning: sourceDigest
      ? 'Removes the local memory record, prevents re-import and hides linked records in this project. The original task report is not deleted.'
      : 'Removes only this knowledge note. Its linked task evidence and original report are not deleted.' };
  return { preview, sourceDigest };
}
export function previewForget(root, projectId, recordId) {
  root = requireProjectRead(root, projectId, true);
  const dirs = readableDirectories(root, projectId);
  const { preview } = forgetTarget(dirs, tombstones(dirs.dir), projectId, recordId);
  requireNoWriter(root);
  return preview;
}
export async function confirmForget(root, projectId, recordId, approvalDigest) {
  if (typeof approvalDigest !== 'string' || !digest.test(approvalDigest)) throw new Error('Invalid forget confirmation digest; preview again');
  root = existingDirectory(root);
  return withLock(root, () => {
    settings(root); requireProject(root, projectId);
    const dirs = readableDirectories(root, projectId), marks = tombstones(dirs.dir);
    const { preview, sourceDigest } = forgetTarget(dirs, marks, projectId, recordId);
    if (approvalDigest !== preview.approvalDigest) throw new Error('Forget preview changed or confirmation does not match; preview again');
    commitExclusion(dirs, marks, recordId, sourceDigest);
    return { projectId, recordId, revision: preview.revision, forgotten: true, sourceArtifactsDeleted: false };
  });
}
export function memoryStorageStatus(root) {
  try { root = existingDirectory(root); }
  catch (error) {
    return { initialized: false, enabled: null, writerLockPresent: false,
      problems: error.code === 'ENOENT' ? [] : ['Unsafe or inaccessible memory directory'] };
  }
  let writerLockPresent = false;
  try { fs.lstatSync(path.join(root, '.writer-lock')); writerLockPresent = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try {
    const config = settings(root), data = registry(root);
    for (const project of data.projects) {
      const dir = existingDirectory(location(root, project.id));
      existingDirectory(path.join(dir, 'records'));
      tombstones(dir);
    }
    return { initialized: true, enabled: config.enabled, writerLockPresent,
      problems: writerLockPresent ? ['Writer lock present. It may be active or left by an interrupted process; do not remove without verifying the writer has stopped.'] : [] };
  } catch {
    return { initialized: false, enabled: null, writerLockPresent,
      problems: ['Incomplete, unsupported, or unsafe memory metadata; inspect privately before recovery. No files were changed.'] };
  }
}
export async function sqliteCapability() {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    try { db.exec('CREATE VIRTUAL TABLE probe USING fts5(content)'); }
    finally { db.close(); }
    return { available: true, fts5: true };
  } catch { return { available: false, fts5: false }; }
}
