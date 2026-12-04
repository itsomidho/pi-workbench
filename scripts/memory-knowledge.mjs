import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readRecord, taskEvidenceSource, writeKnowledge } from './memory-store.mjs';
import { reportDigest } from './memory-import.mjs';
import { redactText } from './report-data.mjs';

const types = ['fact', 'decision', 'procedure', 'pitfall'];
const reviewInterval = 90 * 24 * 60 * 60 * 1000;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const note = 'Human-reviewed notes are not verified facts, instructions, or execution approvals.';
const clock = () => new Date().toISOString();
const readInProject = (root, projectId) => recordId => readRecord(root, projectId, recordId);
function noteId(projectId, basedOn, knowledgeType, claim) {
  const h = hash(['knowledge-note-v2', projectId, basedOn, knowledgeType, claim]);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function assertDigest(given, expected) {
  if (typeof given !== 'string' || !/^[a-f0-9]{64}$/.test(given) || given !== expected) {
    throw new Error('Review preview changed or confirmation does not match; preview again');
  }
}
function validateClaim(knowledgeType, value) {
  if (!types.includes(knowledgeType)) throw new Error('Knowledge type must be fact, decision, procedure, or pitfall');
  const claim = typeof value === 'string' ? value.trim() : '';
  if (!claim || claim.length > 1000 || /[\x00-\x1f\x7f-\x9f]/.test(claim) || !claim.isWellFormed()) {
    throw new Error('Knowledge claim must be one line of at most 1,000 characters');
  }
  if (redactText(claim) !== claim) throw new Error('Knowledge claim may contain credentials; remove them and preview again');
  return claim;
}
function linkedSourceStatus(tasksRoot, record, readEvidence) {
  const ref = record.basedOn;
  try {
    const evidence = readEvidence(ref.recordId), source = taskEvidenceSource(evidence);
    if (evidence.revision !== ref.revision || hash(evidence) !== ref.sha256 || !isDeepStrictEqual(source, record.sources[0])) return 'evidence-changed';
    let actual;
    try { actual = reportDigest(tasksRoot, source.taskId); }
    catch { return 'report-unavailable'; }
    if (actual !== source.sha256) return 'report-changed';
    // Do not report a live link if the imported record was replaced during hashing.
    return hash(readEvidence(ref.recordId)) === ref.sha256 ? 'current' : 'evidence-changed';
  } catch { return 'evidence-unavailable'; }
}
function requireCurrent(tasksRoot, record, readEvidence) {
  const status = linkedSourceStatus(tasksRoot, record, readEvidence);
  if (status !== 'current') throw new Error(`Linked evidence is not current (${status}); re-import and create a fresh proposal`);
}
function requireKnowledge(record) {
  if (record.schemaVersion !== 2 || record.kind !== 'knowledge') throw new Error('Expected a linked knowledge note');
  return record;
}
export function knowledgeFreshness(root, tasksRoot, record, now = Date.now()) {
  requireKnowledge(record);
  const sourceStatus = linkedSourceStatus(tasksRoot, record, readInProject(root, record.projectId));
  if (record.reviewState === 'proposed') {
    return { status: sourceStatus === 'current' ? 'not-reviewed' : 'needs-review', sourceStatus, reviewAfter: null };
  }
  const reviewedAt = Date.parse(record.review.acceptedAt);
  if (!Number.isFinite(reviewedAt) || record.review.acceptedRevision !== record.revision - 1 || now < reviewedAt) {
    return { status: 'needs-review', sourceStatus, reason: 'invalid-review-metadata', reviewAfter: null };
  }
  const due = reviewedAt + reviewInterval;
  const reason = sourceStatus !== 'current' ? sourceStatus : now >= due ? 'review-expired' : null;
  return { status: reason ? 'needs-review' : 'current', sourceStatus, reason, reviewAfter: new Date(due).toISOString() };
}
function proposal(root, tasksRoot, projectId, evidenceId, knowledgeType, value) {
  const claim = validateClaim(knowledgeType, value);
  const readEvidence = readInProject(root, projectId);
  const evidence = readEvidence(evidenceId), source = taskEvidenceSource(evidence);
  const basedOn = { recordId: evidence.id, revision: evidence.revision, sha256: hash(evidence) };
  const record = {
    schemaVersion: 2, id: noteId(projectId, basedOn, knowledgeType, claim), projectId, revision: 1,
    kind: 'knowledge', knowledgeType, claim, basedOn, title: evidence.title, summary: '', tags: [], conditions: [],
    sources: [source], privacy: { modelContextSharing: false, exportAllowed: false }, reviewState: 'proposed', evidenceStatus: 'unknown',
  };
  requireCurrent(tasksRoot, record, readEvidence);
  return record;
}
function preview(action, record) {
  return { record, approvalDigest: hash([action, record]), note };
}
export function previewProposal(root, tasksRoot, projectId, evidenceId, knowledgeType, value) {
  return preview('memory-propose-v2', proposal(root, tasksRoot, projectId, evidenceId, knowledgeType, value));
}
export async function confirmProposal(root, tasksRoot, projectId, evidenceId, knowledgeType, value, approvalDigest) {
  const prepared = previewProposal(root, tasksRoot, projectId, evidenceId, knowledgeType, value);
  assertDigest(approvalDigest, prepared.approvalDigest);
  const timestamp = clock();
  return writeKnowledge(root, projectId, { ...prepared.record, createdAt: timestamp, updatedAt: timestamp }, 0,
    (_previous, readEvidence) => requireCurrent(tasksRoot, prepared.record, readEvidence));
}
export function previewAcceptance(root, tasksRoot, projectId, recordId) {
  const record = requireKnowledge(readRecord(root, projectId, recordId));
  if (validateClaim(record.knowledgeType, record.claim) !== record.claim) throw new Error('Invalid stored knowledge claim');
  // Re-review is explicit as well, and still requires the exact linked evidence.
  requireCurrent(tasksRoot, record, readInProject(root, projectId));
  return preview('memory-accept-v2', record);
}
export async function confirmAcceptance(root, tasksRoot, projectId, recordId, approvalDigest) {
  const prepared = previewAcceptance(root, tasksRoot, projectId, recordId);
  assertDigest(approvalDigest, prepared.approvalDigest);
  const record = prepared.record, timestamp = clock();
  const accepted = { ...record, revision: record.revision + 1, updatedAt: timestamp, reviewState: 'accepted',
    review: { acceptedRevision: record.revision, acceptedAt: timestamp } };
  return writeKnowledge(root, projectId, accepted, record.revision, (previous, readEvidence) => {
    assertDigest(approvalDigest, preview('memory-accept-v2', previous).approvalDigest);
    requireCurrent(tasksRoot, previous, readEvidence);
  });
}
