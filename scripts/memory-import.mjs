import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assertMemorySchema } from './memory-schema.mjs';
import { redactText } from './report-data.mjs';
import { requireReadableProject, writeDraft, readRecord } from './memory-store.mjs';
import { truncateMemoryText } from './memory-text.mjs';

const taskPattern = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\/\d{4}-\d{2}-\d{2}-[a-z][a-z0-9-]*$/;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const maxBytes = 4 * 1024 * 1024;
function safeReport(tasksRoot, taskId) {
  if (!taskPattern.test(taskId)) throw new Error('Invalid task identifier');
  // Reject symlinks in the task workspace and every relative component.
  const base = path.resolve(tasksRoot), parts = [...taskId.split('/'), 'reports', 'final.json'];
  let current = path.parse(base).root;
  for (const segment of base.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment); const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe task workspace');
  }
  for (const [i, segment] of parts.entries()) {
    current = path.join(current, segment); const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) throw new Error('Unsafe report path');
  }
  const fd = fs.openSync(current, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > maxBytes) throw new Error('Unsafe or oversized report');
    const buffer = Buffer.alloc(st.size + 1); let size = 0, count;
    while (size < buffer.length && (count = fs.readSync(fd, buffer, size, buffer.length - size, size)) > 0) size += count;
    if (size !== st.size || fs.fstatSync(fd).size !== st.size) throw new Error('Report changed during read');
    return buffer.subarray(0, size);
  } finally { fs.closeSync(fd); }
}
// Prefer omission to guessing whether a suspicious field was safely redacted.
function safeText(value, max = 250) {
  if (typeof value !== 'string') return '';
  // Reuse report redaction and omit the whole field if any secret pattern matches.
  const redacted = redactText(value);
  if (redacted !== value) return '[sensitive field omitted]';
  return truncateMemoryText(value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim(), max);
}
function reportTimestamp(value) {
  const invalid = () => new Error('Invalid report generatedAt: expected a valid ISO timestamp with an explicit time zone');
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) throw invalid();
  const [, local, fraction = '', zone] = match;
  const wallTime = `${local}.${fraction.padEnd(3, '0')}`;
  const calendar = new Date(`${wallTime}Z`);
  const instant = new Date(`${wallTime}${zone}`);
  // Date can silently roll over invalid calendar days. Do not invent provenance.
  if (!Number.isFinite(+calendar) || !Number.isFinite(+instant) || calendar.toISOString() !== `${wallTime}Z` ||
      instant.getUTCFullYear() < 0 || instant.getUTCFullYear() > 9999) throw invalid();
  return instant.toISOString();
}
function deterministicId(projectId, taskId) {
  const bytes = crypto.createHash('sha256').update(JSON.stringify([projectId, taskId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex'); return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export function reportDigest(tasksRoot, taskId) { return sha(safeReport(tasksRoot, taskId)); }
export function previewImport(root, tasksRoot, projectId, taskId) {
  root = requireReadableProject(root, projectId);
  const bytes = safeReport(tasksRoot, taskId), digest = sha(bytes);
  let report;
  try { report = assertMemorySchema('report', JSON.parse(bytes.toString('utf8'))); }
  catch { throw new Error('Invalid or unsupported task report'); }
  if (report.task.id !== taskId) throw new Error('Report task ID does not match requested task');
  if (report.task.status === 'in-progress') throw new Error('Task report is not terminal');
  const generatedAt = reportTimestamp(report.generatedAt);
  const title = safeText(report.task.title, 250) || 'Untitled task';
  const goal = safeText(report.issue.goal, 500);
  const checks = report.verification.slice(0, 8).map(c => `${safeText(c.name, 120)}: ${c.status}`);
  const summary = [`Goal: ${goal || 'not recorded'}`, `Report: ${report.task.status}`, `Lifecycle: ${safeText(report.task.lifecycleStatus,80) || 'unknown'}`, `Checks: ${checks.join('; ') || 'none recorded'}`].join('\n');
  const criteriaStatuses = new Set(['met', 'unmet', 'unverified']);
  const criteria = (report.acceptanceCriteria ?? []).slice(0, 12)
    .map(item => ({ criterion: safeText(item?.criterion, 500), status: criteriaStatuses.has(item?.status) ? item.status : 'unverified' }))
    .filter(item => item.criterion);
  const plan = safeText(report.plan?.content, 1500);
  const outcome = safeText(report.outcome?.summary, 1500);
  const evidence = {};
  if (criteria.length) evidence.criteria = criteria;
  if (plan) evidence.plan = plan;
  if (outcome) evidence.outcome = outcome;
  const recordId = deterministicId(projectId, taskId);
  let previous;
  try { previous = readRecord(root, projectId, recordId); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const unchanged = previous?.sources[0]?.sha256 === digest;
  const record = { schemaVersion: 1, id: recordId, projectId, revision: unchanged ? previous.revision : (previous?.revision ?? 0) + 1, kind: 'task-evidence', title, summary, ...(Object.keys(evidence).length ? { evidence } : {}), tags: [],
    sources: [{ taskId, artifact: 'reports/final.json', pointer: '', sha256: digest, recordedAt: generatedAt }],
    createdAt: previous?.createdAt ?? generatedAt, updatedAt: generatedAt, privacy: { modelContextSharing: false, exportAllowed: false },
    reviewState: 'proposed', evidenceStatus: 'unknown' };
  assertMemorySchema('record', record);
  const approvalDigest = sha(JSON.stringify({ version: 1, projectId, taskId, record }));
  return { projectId, taskId, sourceDigest: digest, approvalDigest, record, warning: 'Explicit project mapping is user-provided; report completion is not verification. Redaction is best-effort. Inspect before confirming.' };
}
export async function confirmImport(root, tasksRoot, projectId, taskId, approvalDigest) {
  const preview = previewImport(root, tasksRoot, projectId, taskId);
  if (!/^[a-f0-9]{64}$/.test(approvalDigest) || approvalDigest !== preview.approvalDigest) throw new Error('Preview changed or confirmation digest is invalid; preview again');
  // A second read catches changes between preview generation and confirmation.
  if (reportDigest(tasksRoot, taskId) !== preview.sourceDigest) throw new Error('Report changed; preview again');
  let previous;
  try { previous = readRecord(root, projectId, preview.record.id); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous?.sources[0]?.sha256 === preview.sourceDigest) return { imported: false, record: previous };
  await writeDraft(root, projectId, preview.record, previous?.revision ?? 0);
  return { imported: true, record: preview.record };
}
