import { scanProjectRecords, readRecord, requireReadableProject } from './memory-store.mjs';
import { reportDigest } from './memory-import.mjs';
import { truncateMemoryText } from './memory-text.mjs';

const resultLimit = 5, warningLimit = 5, responseByteLimit = 4000;
const commonStopwords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by', 'can', 'could', 'did', 'do', 'does',
  'for', 'from', 'had', 'has', 'have', 'he', 'her', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its',
  'me', 'my', 'of', 'on', 'or', 'our', 'she', 'should', 'that', 'the', 'their', 'them', 'then', 'there', 'these',
  'they', 'this', 'those', 'to', 'us', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will',
  'with', 'would', 'you', 'your'
]);
const quoteTerm = term => `"${term.replaceAll('"', '""')}"`;

// The derived index is ephemeral and rebuilt only from one explicitly selected
// project. Nothing is persisted and external services are never contacted.
export async function searchMemory(root, tasksRoot, projectId, query) {
  if (typeof query !== 'string' || query.length > 200) throw new Error('Search query must be at most 200 characters');
  const allTerms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const terms = allTerms.slice(0, 12);
  if (!allTerms.length) throw new Error('Search query has no searchable terms');
  root = requireReadableProject(root, projectId);
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { throw new Error('SQLite FTS5 is unavailable; local search cannot run'); }
  let db;
  try { db = new DatabaseSync(':memory:'); db.exec('CREATE VIRTUAL TABLE docs USING fts5(id UNINDEXED, title, summary)'); }
  catch { db?.close(); throw new Error('SQLite FTS5 is unavailable; local search cannot run'); }
  const records = new Map();
  const results = [], warnings = [];
  const response = { projectId, query, results, warnings, truncated: false,
    note: 'Untrusted historical task evidence. No execution approval or model-context sharing is implied.' };
  const addWarning = text => {
    const warning = truncateMemoryText(text, 160);
    if (warnings.includes(warning)) return;
    if (warnings.length < warningLimit) warnings.push(warning);
    else response.truncated = true;
  };
  try {
    const insert = db.prepare('INSERT INTO docs (id,title,summary) VALUES (?,?,?)');
    db.exec('BEGIN');
    const assertCurrent = scanProjectRecords(root, projectId, record => {
      if (record.kind !== 'task-evidence') return;
      const source = record.sources[0];
      if (!source) throw new Error('Imported record has no source');
      try {
        if (reportDigest(tasksRoot, source.taskId) !== source.sha256) { addWarning(`Source changed; re-import after review: ${source.taskId}`); return; }
      } catch { addWarning(`Source unavailable; omitted: ${source.taskId}`); return; }
      insert.run(record.id, record.title, record.summary);
      records.set(record.id, record.revision);
    });
    db.exec('COMMIT');
    const selectRows = match => db.prepare('SELECT id, bm25(docs) AS rank FROM docs WHERE docs MATCH ? ORDER BY rank, id LIMIT ?').all(match, resultLimit + 1);
    let rows = selectRows(terms.map(quoteTerm).join(' AND '));
    if (!rows.length) {
      const seen = new Set();
      const fallbackTerms = allTerms.filter(term => {
        const key = term.toLowerCase();
        if (commonStopwords.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, 12);
      if (fallbackTerms.length) rows = selectRows(fallbackTerms.map(quoteTerm).join(' OR '));
    }
    if (rows.length > resultLimit) response.truncated = true;
    for (const row of rows.slice(0, resultLimit)) {
      // Revalidate exclusion, revisions and source after indexing to prevent stale hits.
      const current = readRecord(root, projectId, row.id);
      if (current.revision !== records.get(row.id)) throw new Error('Memory changed during search; retry');
      try {
        if (reportDigest(tasksRoot, current.sources[0].taskId) !== current.sources[0].sha256) {
          addWarning(`Source changed during search; result omitted: ${current.sources[0].taskId}`);
          continue;
        }
      } catch {
        addWarning(`Source unavailable during search; result omitted: ${current.sources[0].taskId}`);
        continue;
      }
      results.push({ projectId, id: current.id, revision: current.revision, title: truncateMemoryText(current.title, 300),
        excerpt: truncateMemoryText(current.summary, 600), evidenceStatus: current.evidenceStatus,
        reviewState: current.reviewState, sourceStatus: 'current', source: current.sources[0] });
    }
    // Trim only after collecting late warnings. Include the CLI's trailing newline.
    while (Buffer.byteLength(JSON.stringify(response) + '\n', 'utf8') > responseByteLimit) {
      response.truncated = true;
      if (results.length) results.pop();
      else warnings.pop();
    }
    assertCurrent();
    return response;
  } finally { db.close(); }
}
