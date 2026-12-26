import { reportDigest } from './memory-import.mjs';
import { readRecord, taskEvidenceSource } from './memory-store.mjs';
import { knowledgeFreshness } from './memory-knowledge.mjs';
import { truncateMemoryText } from './memory-text.mjs';

export function showMemoryRecord(root, tasksRoot, projectId, recordId) {
  const record = readRecord(root, projectId, recordId);
  const linked = record.schemaVersion === 2;
  const source = linked ? record.sources[0] : taskEvidenceSource(record);
  const freshness = linked ? knowledgeFreshness(root, tasksRoot, record) : null;
  let status = freshness?.sourceStatus;
  if (!linked) {
    try { status = reportDigest(tasksRoot, source.taskId) === source.sha256 ? 'current' : 'changed'; }
    catch { status = 'unavailable'; }
  }
  const current = readRecord(root, projectId, recordId);
  if (JSON.stringify(current) !== JSON.stringify(record)) throw new Error('Memory changed during inspection; retry');

  const evidenceView = (!linked && record.evidence && Object.keys(record.evidence).length)
    ? {
        ...(record.evidence.criteria?.length ? { criteria: record.evidence.criteria.map(c => ({ criterion: truncateMemoryText(c.criterion, 500), status: c.status })) } : {}),
        ...(record.evidence.plan ? { plan: truncateMemoryText(record.evidence.plan, 1500) } : {}),
        ...(record.evidence.outcome ? { outcome: truncateMemoryText(record.evidence.outcome, 1500) } : {}),
      }
    : null;

  const result = {
    projectId, recordId, revision: record.revision, kind: record.kind,
    title: truncateMemoryText(record.title, 300),
    ...(linked ? {
      knowledgeType: record.knowledgeType, claim: truncateMemoryText(record.claim, 1000),
      basedOn: record.basedOn, review: record.review ?? null, freshness,
    } : { excerpt: truncateMemoryText(record.summary, 1200), ...(evidenceView ? { evidence: evidenceView } : {}) }),
    reviewState: record.reviewState, evidenceStatus: record.evidenceStatus,
    source: {
      taskId: truncateMemoryText(source.taskId, 768),
      artifact: source.artifact,
      pointer: truncateMemoryText(source.pointer, 128),
      sha256: source.sha256, recordedAt: source.recordedAt, status,
    },
    truncated: false,
    note: linked ? 'A local note, not independent verification or approval to act.' :
      'Stored historical evidence only. No raw report contents, verification, or execution approval are implied.',
  };
  result.truncated = result.title !== record.title || (linked ? result.claim !== record.claim : result.excerpt !== record.summary) ||
    (evidenceView && JSON.stringify(evidenceView) !== JSON.stringify(record.evidence)) ||
    result.source.taskId !== source.taskId || result.source.pointer !== source.pointer;
  if (Buffer.byteLength(JSON.stringify(result) + '\n') > 16 * 1024) throw new Error('Memory view exceeds its output budget');
  return result;
}
