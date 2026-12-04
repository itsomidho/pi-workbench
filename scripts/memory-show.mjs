import { reportDigest } from './memory-import.mjs';
import { readRecord, taskEvidenceSource } from './memory-store.mjs';
import { truncateMemoryText } from './memory-text.mjs';

export function showMemoryRecord(root, tasksRoot, projectId, recordId) {
  const record = readRecord(root, projectId, recordId);
  const source = taskEvidenceSource(record);
  let status;
  try { status = reportDigest(tasksRoot, source.taskId) === source.sha256 ? 'current' : 'changed'; }
  catch { status = 'unavailable'; }
  const current = readRecord(root, projectId, recordId);
  if (JSON.stringify(current) !== JSON.stringify(record)) throw new Error('Memory changed during inspection; retry');

  const result = {
    projectId, recordId, revision: record.revision, kind: record.kind,
    title: truncateMemoryText(record.title, 300),
    excerpt: truncateMemoryText(record.summary, 1200),
    reviewState: record.reviewState, evidenceStatus: record.evidenceStatus,
    source: {
      taskId: truncateMemoryText(source.taskId, 768),
      artifact: source.artifact,
      pointer: truncateMemoryText(source.pointer, 128),
      sha256: source.sha256, recordedAt: source.recordedAt, status,
    },
    truncated: false,
    note: 'Stored historical evidence only. No raw report contents, verification, or execution approval are implied.',
  };
  result.truncated = result.title !== record.title || result.excerpt !== record.summary ||
    result.source.taskId !== source.taskId || result.source.pointer !== source.pointer;
  if (Buffer.byteLength(JSON.stringify(result) + '\n') > 16 * 1024) throw new Error('Memory view exceeds its output budget');
  return result;
}
