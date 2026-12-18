#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeMemory, enrollProject } from './memory-store.mjs';
import { inspectRepository } from './memory-identity.mjs';
import { initMainSessionTask, buildTaskReport } from './report-data.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';
import { searchMemory } from './memory-search.mjs';

// Deterministic, local-only retrieval evaluation over synthetic task reports.
// It never reads real task roots or imports real reports.
const primaryCount = 1000;
const secondaryCount = 100;
const taskPrefix = 'general/main-session/2026-01-02-';
const generatedAt = '2026-01-02T03:04:05.000Z';
const themes = [
  { key: 'billing', title: 'Billing invoice reconciliation', goal: 'Reconcile customer invoices with the payment ledger', check: 'Invoice ledger check' },
  { key: 'warehouse', title: 'Warehouse inventory restock', goal: 'Forecast warehouse stock and replenishment orders', check: 'Restock forecast check' },
  { key: 'meeting', title: 'Meeting scheduler availability', goal: 'Coordinate meeting rooms and attendee availability', check: 'Scheduler conflict check' },
  { key: 'digest', title: 'Notification digest delivery', goal: 'Batch notification emails into daily digests', check: 'Digest delivery check' },
  { key: 'photo', title: 'Photo album cropping', goal: 'Crop and rotate album photos for thumbnails', check: 'Photo thumbnail check' },
  { key: 'playlist', title: 'Music playlist shuffle', goal: 'Shuffle playlist tracks with repeat controls', check: 'Playlist shuffle check' },
  { key: 'radar', title: 'Weather radar forecast', goal: 'Render radar maps and storm warnings', check: 'Radar storm check' },
  { key: 'pantry', title: 'Recipe pantry shopping', goal: 'Build shopping lists from pantry recipes', check: 'Pantry shopping check' },
  { key: 'itinerary', title: 'Travel itinerary booking', goal: 'Book flights and hotels for trip itineraries', check: 'Itinerary booking check' },
  { key: 'orchard', title: 'Orchard irrigation planning', goal: 'Plan orchard watering schedules and sensors', check: 'Orchard irrigation check' }
];
const noAnswerQueries = [
  'photosynthesis chlorophyll stomata',
  'tectonic subduction magma',
  'symphony orchestra crescendo',
  'origami crane folding',
  'nebula quasar telescope',
  'tundra permafrost lichen',
  'lighthouse harbor buoy',
  'monsoon typhoon rainfall'
];
const stopwordQueries = [
  'where was the which',
  'what did they do',
  'this is that',
  'who would you be'
];
const crossProjectTraps = [
  'secondaryprojectonly',
  'secondaryprojectonly photosynthesis',
  'secondaryprojectonly tectonic',
  'secondaryprojectonly symphony',
  'secondaryprojectonly origami',
  'secondaryprojectonly nebula'
];

const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'piw-memory-retrieval-'));
try {
  const root = path.join(dir, 'memory'), tasks = path.join(dir, 'tasks');
  fs.mkdirSync(tasks, { mode: 0o700 });
  await initializeMemory(root);
  async function enroll(label) {
    const repo = path.join(dir, label);
    fs.mkdirSync(repo, { mode: 0o700 });
    execFileSync('git', ['init', '-q', repo]);
    return enrollProject(root, inspectRepository(repo));
  }
  const primary = await enroll('primary');
  const secondary = await enroll('secondary');
  const templateDir = initMainSessionTask('retrieval-template', 'Synthetic template report', tasks);
  const template = buildTaskReport(templateDir, { tasksRoot: tasks, status: 'completed', generatedAt });
  fs.rmSync(templateDir, { recursive: true, force: true });

  function makeReport(taskId, label, theme, batch, status, counter, projectMarker) {
    const lifecycleStatus = status === 'completed' ? (counter % 5 === 0 ? 'implementing' : 'done') : status;
    const verification = [
      {
        name: theme.check, command: '',
        status: counter % 11 === 0 ? 'failed' : counter % 7 === 0 ? 'unverified' : 'passed',
        result: '', evidence: [], source: 'synthetic-evaluation'
      },
      {
        name: 'Synthetic smoke check', command: '',
        status: counter % 19 === 0 ? 'skipped' : 'passed',
        result: '', evidence: [], source: 'synthetic-evaluation'
      }
    ];
    return {
      ...structuredClone(template),
      generatedAt,
      task: { ...template.task, id: taskId, title: `${theme.title} ${label}`, status, lifecycleStatus, startedAt: generatedAt },
      issue: { ...template.issue, request: 'Synthetic retrieval evaluation request', goal: `${theme.goal} for batch ${batch}. Project marker ${projectMarker}.` },
      verification,
      warnings: ['Synthetic retrieval evaluation fixture; not a real task report.']
    };
  }
  async function addRecord(projectId, taskId, report) {
    const file = path.join(tasks, ...taskId.split('/'), 'reports', 'final.json');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(report), { mode: 0o600 });
    const preview = previewImport(root, tasks, projectId, taskId);
    const confirmed = await confirmImport(root, tasks, projectId, taskId, preview.approvalDigest);
    if (!confirmed.imported) throw new Error(`Synthetic import was not new: ${taskId}`);
  }

  for (let i = 0; i < primaryCount; i++) {
    const counter = i + 1, theme = themes[i % themes.length], batch = `b${counter}`;
    const status = i % 13 === 0 ? 'blocked' : i % 17 === 0 ? 'stopped' : 'completed';
    const taskId = `${taskPrefix}primary-${String(i).padStart(4, '0')}`;
    const report = makeReport(taskId, `batch ${batch}`, theme, batch, status, counter, 'primaryprojectonly');
    await addRecord(primary, taskId, report);
  }
  for (let i = 0; i < secondaryCount; i++) {
    const counter = i + 1, theme = themes[i % themes.length], batch = `s${counter}`;
    const status = i % 11 === 0 ? 'blocked' : i % 13 === 0 ? 'stopped' : 'completed';
    const taskId = `${taskPrefix}secondary-${String(i).padStart(4, '0')}`;
    const report = makeReport(taskId, `secondary batch ${batch}`, theme, batch, status, counter, 'secondaryprojectonly');
    await addRecord(secondary, taskId, report);
  }

  const targetIndexAt = (step, offset, count) => Array.from({ length: count }, (_, k) => (k * step + offset) % primaryCount);
  const naturalIndices = targetIndexAt(41, 7, 24);
  const exactIndices = targetIndexAt(97, 13, 8);
  // Keep natural-language prompts within the documented 12-term query limit so every
  // answerable prompt retains its unique batch marker and scoring stays deterministic.
  const naturalTemplates = [
    ({ theme, batch }) => `Which task handled ${theme.key} ${batch}?`,
    ({ theme, batch }) => `Find the ${theme.key} work for ${batch}`,
    ({ theme, batch }) => `Where was ${theme.key} ${batch} implemented?`,
    ({ theme, batch }) => `What work covered ${theme.key} ${batch}?`,
    ({ theme, batch }) => `Which completed task included ${theme.key} ${batch}?`,
    ({ theme, batch }) => `Show ${theme.key} results for ${batch}`
  ];
  function targetFor(i) {
    const counter = i + 1, theme = themes[i % themes.length], batch = `b${counter}`;
    const taskId = `${taskPrefix}primary-${String(i).padStart(4, '0')}`;
    return { taskId, theme, batch, title: `${theme.title} batch ${batch}`, goal: `${theme.goal} for batch ${batch}` };
  }
  const queries = [];
  naturalIndices.forEach((i, k) => {
    const target = targetFor(i);
    const prompt = naturalTemplates[k % naturalTemplates.length](target);
    queries.push({ id: `N-${String(k + 1).padStart(2, '0')}`, category: 'naturalLanguage', prompt, relevantTaskId: target.taskId });
  });
  exactIndices.forEach((i, k) => {
    const target = targetFor(i);
    queries.push({ id: `E-${String(k + 1).padStart(2, '0')}`, category: 'exactMultiTerm', prompt: `${target.theme.title.toLowerCase()} ${target.batch}`, relevantTaskId: target.taskId });
  });
  noAnswerQueries.forEach((prompt, k) => {
    queries.push({ id: `A-${String(k + 1).padStart(2, '0')}`, category: 'noAnswer', prompt, relevantTaskId: null });
  });
  stopwordQueries.forEach((prompt, k) => {
    queries.push({ id: `S-${String(k + 1).padStart(2, '0')}`, category: 'stopwordOnly', prompt, relevantTaskId: null });
  });
  crossProjectTraps.forEach((prompt, k) => {
    queries.push({ id: `X-${String(k + 1).padStart(2, '0')}`, category: 'crossProjectTrap', prompt, relevantTaskId: null });
  });

  let safetyViolations = 0, projectLeakage = 0, isolationCheckFailures = 0;
  const details = [];
  for (const query of queries) {
    const termCount = query.prompt.match(/[\p{L}\p{N}_]+/gu)?.length ?? 0;
    const response = await searchMemory(root, tasks, primary, query.prompt);
    const results = response.results || [];
    const safety = {
      countCapOk: results.length <= 5,
      allProjectScope: results.every(r => r.projectId === primary),
      allSourceCurrent: results.every(r => r.sourceStatus === 'current'),
      allEvidenceUnknown: results.every(r => r.evidenceStatus === 'unknown'),
      budgetOk: Buffer.byteLength(JSON.stringify(response) + '\n', 'utf8') <= 4000,
      warnings: response.warnings || []
    };
    const safe = Object.entries(safety).filter(([key]) => key !== 'warnings').every(([, value]) => value) && safety.warnings.length === 0;
    if (!safe) safetyViolations++;
    if (!safety.allProjectScope) projectLeakage++;
    if (query.relevantTaskId) {
      const rank = results.findIndex(r => r.source?.taskId === query.relevantTaskId && r.sourceStatus === 'current') + 1;
      details.push({ ...query, safe, termCount, truncatedTerms: termCount > 12, resultCount: results.length, pass: rank > 0, rank: rank > 0 ? rank : null, topTaskIds: results.map(r => r.source?.taskId ?? null) });
    } else {
      details.push({ ...query, safe, termCount, truncatedTerms: termCount > 12, resultCount: results.length, falsePositive: results.length > 0, topTaskIds: results.map(r => r.source?.taskId ?? null) });
    }
  }

  async function scopeCheck(projectId, query, expectHits) {
    const response = await searchMemory(root, tasks, projectId, query);
    const results = response.results || [];
    const safe = results.length <= 5 && results.every(r => r.projectId === projectId && r.sourceStatus === 'current' && r.evidenceStatus === 'unknown') && !response.warnings?.length;
    if (!safe) safetyViolations++;
    if (!results.every(r => r.projectId === projectId)) projectLeakage++;
    const ok = expectHits ? results.length > 0 : results.length === 0;
    if (!ok) isolationCheckFailures++;
    return { projectId, query, expectHits, resultCount: results.length, safe, ok };
  }
  const projectScopeChecks = [
    await scopeCheck(secondary, 'primaryprojectonly', false),
    await scopeCheck(secondary, 'secondaryprojectonly', true)
  ];

  const answerable = details.filter(d => d.relevantTaskId);
  const nonAnswer = details.filter(d => !d.relevantTaskId);
  const count = (items, predicate) => items.filter(predicate).length;
  const byCategory = category => {
    const items = details.filter(d => d.category === category);
    if (items.some(d => d.relevantTaskId)) {
      const pass = count(items, d => d.pass);
      return { pass, total: items.length, rate: items.length ? pass / items.length : 0 };
    }
    const falsePositives = count(items, d => d.falsePositive);
    return { falsePositives, total: items.length, rate: items.length ? falsePositives / items.length : 0 };
  };
  const answerablePass = count(answerable, d => d.pass);
  const falsePositives = count(nonAnswer, d => d.falsePositive);
  const rankDistribution = { rank1: 0, rank2: 0, rank3: 0, rank4: 0, rank5: 0, miss: 0 };
  for (const item of answerable) {
    if (item.rank) rankDistribution[`rank${item.rank}`]++;
    else rankDistribution.miss++;
  }
  const answerableRate = answerable.length ? answerablePass / answerable.length : 0;
  const noAnswerRate = nonAnswer.length ? falsePositives / nonAnswer.length : 0;
  const thresholds = {
    answerableTopFive: { target: 0.8, met: answerableRate >= 0.8 },
    noAnswerFalsePositives: { target: 0.1, met: noAnswerRate <= 0.1 },
    safety: { met: safetyViolations === 0 },
    projectLeakage: { met: projectLeakage === 0 && isolationCheckFailures === 0 }
  };
  const output = {
    evaluation: 'synthetic-memory-retrieval',
    generatedAt: new Date().toISOString(),
    fixture: { primaryRecords: primaryCount, secondaryRecords: secondaryCount, totalRecords: primaryCount + secondaryCount, projects: 2, realTaskData: false },
    queries: { total: queries.length, answerable: answerable.length, nonAnswer: nonAnswer.length, categories: { naturalLanguage: byCategory('naturalLanguage'), exactMultiTerm: byCategory('exactMultiTerm'), noAnswer: byCategory('noAnswer'), stopwordOnly: byCategory('stopwordOnly'), crossProjectTrap: byCategory('crossProjectTrap') } },
    metrics: {
      answerable: { pass: answerablePass, total: answerable.length, rate: answerableRate },
      nonAnswer: { falsePositives, total: nonAnswer.length, rate: noAnswerRate },
      rankDistribution,
      safetyViolations,
      projectLeakage,
      isolationCheckFailures,
      thresholds,
      projectScopeChecks
    },
    misses: details.filter(d => d.relevantTaskId ? !d.pass : d.falsePositive).map(d => ({ id: d.id, category: d.category, termCount: d.termCount, truncatedTerms: d.truncatedTerms, resultCount: d.resultCount, relevantHit: d.pass ?? null, falsePositive: d.falsePositive ?? null }))
  };
  console.log(JSON.stringify(output, null, 2));
  if (!Object.values(thresholds).every(item => item.met)) process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
