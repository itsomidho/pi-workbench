import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { initializeMemory, enrollProject } from './memory-store.mjs';
import { inspectRepository } from './memory-identity.mjs';
import { initMainSessionTask, buildTaskReport } from './report-data.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const marker = 'zqevfixture';

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-memory-tools-eval-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const memoryDir = path.join(dir, 'memory'), tasksDir = path.join(dir, 'tasks'), agentDir = path.join(dir, 'agent');
  fs.mkdirSync(tasksDir, { mode: 0o700 }); fs.mkdirSync(agentDir, { mode: 0o700 });
  await initializeMemory(memoryDir);
  const projectId = await enrollProject(memoryDir, inspectRepository(root));
  const taskDir = initMainSessionTask('memory-eval-fixture', `Synthetic memory marker ${marker}`, tasksDir);
  const taskId = path.relative(tasksDir, taskDir);
  const report = buildTaskReport(taskDir, { tasksRoot: tasksDir, status: 'completed', generatedAt: '2026-01-02T03:04:05.000Z',
    details: { verification: [{ name: `${marker} verification check`, status: 'passed', exitCode: 0 }] } });
  report.issue.goal = `Investigate synthetic memory marker ${marker}`;
  fs.mkdirSync(path.join(taskDir, 'reports'));
  fs.writeFileSync(path.join(taskDir, 'reports/final.json'), JSON.stringify(report));
  const preview = previewImport(memoryDir, tasksDir, projectId, taskId);
  await confirmImport(memoryDir, tasksDir, projectId, taskId, preview.approvalDigest);
  const env = {
    ...process.env, HOME: dir, PI_CODING_AGENT_DIR: agentDir, PI_CONFIG_DIR: root,
    PI_MEMORY_DIR: memoryDir, PI_TASKS_DIR: tasksDir, PI_OFFLINE: '1',
  };
  const forcedExtension = path.join(dir, 'force-memory-tools.mjs');
  fs.writeFileSync(forcedExtension, `export default function (pi) { pi.on('session_start', () => { const active = pi.getActiveTools(); pi.setActiveTools([...new Set([...active, 'memory_search', 'memory_read'])]); }); }\n`);
  return { dir, memoryDir, tasksDir, projectId, taskDir, taskId, recordId: preview.record.id, env, forcedExtension };
}

async function startPi(t, f, extraArgs = []) {
  const child = spawn('pi', [
    '--mode', 'rpc', '-ne',
    '-e', './extensions/memory-tools.ts',
    '-e', './scripts/mock-memory-tools-extension.mjs',
    '--provider', 'memory-fixture', '--model', 'memory-model', '--no-session',
    '--no-mcp', '--no-context-files', '--no-skills', '--no-prompt-templates',
    ...extraArgs,
  ], { cwd: root, env: f.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '', stderr = '', promptId = 0;
  const events = [];
  const waiters = new Set();
  const closed = new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject); });
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGKILL');
    await closed;
  });
  child.stderr.on('data', data => { stderr += data; });
  child.stdout.on('data', data => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      let value;
      try { value = JSON.parse(line); } catch { continue; }
      events.push(value);
      for (const waiter of [...waiters]) waiter.check();
    }
  });
  child.once('close', code => {
    for (const waiter of [...waiters]) waiter.fail(new Error(`Pi exited (${code}) before expected event; stderr=${stderr}`));
  });
  function waitFor(predicate, label, { from = 0, timeout = 15000 } = {}) {
    return new Promise((resolve, reject) => {
      const waiter = {
        check: () => {
          for (let i = from; i < events.length; i++) {
            if (predicate(events[i])) {
              clearTimeout(timer); waiters.delete(waiter); resolve(events[i]); return;
            }
          }
        },
        fail: error => { clearTimeout(timer); waiters.delete(waiter); reject(error); },
      };
      const timer = setTimeout(() => waiter.fail(new Error(`Timed out waiting for ${label}; stderr=${stderr}`)), timeout);
      waiters.add(waiter);
      waiter.check();
    });
  }
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  const prompt = async message => {
    const from = events.length;
    send({ id: `prompt-${++promptId}`, type: 'prompt', message });
    return from;
  };
  const toolText = event => (event.result?.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n');
  return { child, events, waitFor, send, prompt, toolText, get stderr() { return stderr; }, closed };
}

test('mock provider evaluation: default-inactive and externally activated calls cannot bypass session consent', async t => {
  const f = await fixture(t);
  const normal = await startPi(t, f);
  const start = await normal.prompt(`EVAL_SEARCH ${marker}`);
  const inactive = await normal.waitFor(e => e.type === 'tool_execution_end' && e.toolName === 'memory_search', 'inactive tool result', { from: start });
  assert.equal(inactive.isError, true);
  const inactiveText = normal.toolText(inactive);
  assert.match(inactiveText, /not found|disabled|unavailable/i);
  assert.ok(!inactiveText.includes(marker), 'inactive call must not disclose cached evidence');
  await normal.waitFor(e => e.type === 'agent_settled', 'inactive prompt settled', { from: start });
  normal.child.stdin.end();
  await normal.closed;

  const forced = await startPi(t, f, ['-e', f.forcedExtension]);
  const forcedStart = await forced.prompt(`EVAL_SEARCH ${marker}`);
  const forcedResult = await forced.waitFor(e => e.type === 'tool_execution_end' && e.toolName === 'memory_search', 'forced-active tool result', { from: forcedStart });
  assert.equal(forcedResult.isError, true);
  const forcedText = forced.toolText(forcedResult);
  assert.match(forcedText, /disabled for this session/);
  assert.ok(!forcedText.includes(marker), 'external tool selection must not bypass consent');
  await forced.waitFor(e => e.type === 'agent_settled', 'forced prompt settled', { from: forcedStart });
  forced.child.stdin.end();
  await forced.closed;
  assert.doesNotMatch(normal.stderr + forced.stderr, /Extension error|Uncaught|TypeError|ReferenceError/i);
});

test('mock provider evaluation: confirmed activation returns bounded search/read evidence and off disables calls', async t => {
  const f = await fixture(t);
  const recordFile = path.join(f.memoryDir, 'projects', f.projectId, 'records', `${f.recordId}.json`);
  const taskFile = path.join(f.taskDir, 'reports/final.json');
  const recordBefore = fs.readFileSync(recordFile);
  const taskBefore = fs.readFileSync(taskFile);
  const pi = await startPi(t, f);

  const inactiveStart = await pi.prompt(`EVAL_SEARCH ${marker}`);
  const inactive = await pi.waitFor(e => e.type === 'tool_execution_end' && e.toolName === 'memory_search', 'inactive result', { from: inactiveStart });
  assert.equal(inactive.isError, true);
  await pi.waitFor(e => e.type === 'agent_settled', 'inactive settled', { from: inactiveStart });

  const confirmFrom = pi.events.length;
  await pi.prompt('/memory-tools on');
  const confirm = await pi.waitFor(e => e.type === 'extension_ui_request' && e.method === 'confirm', 'consent confirm', { from: confirmFrom });
  for (const needle of [f.projectId, 'memory_search', 'memory_read', 'memory-fixture/memory-model', 'active model provider', 'including local providers', 'session-only']) {
    assert.ok(confirm.message.includes(needle), `consent notice missing: ${needle}`);
  }
  pi.send({ id: confirm.id, type: 'extension_ui_response', confirmed: true });
  await pi.waitFor(e => e.type === 'extension_ui_request' && e.method === 'notify' && /^Memory tools enabled for this session/.test(e.message), 'enabled notify', { from: confirmFrom });

  const searchStart = await pi.prompt(`EVAL_SEARCH ${marker}`);
  const search = await pi.waitFor(e => e.type === 'tool_execution_end' && e.toolName === 'memory_search', 'search result', { from: searchStart });
  assert.equal(search.isError, false);
  const searchText = pi.toolText(search);
  assert.ok(Buffer.byteLength(searchText, 'utf8') <= 4000);
  const searchJson = JSON.parse(searchText);
  assert.equal(searchJson.projectId, f.projectId);
  assert.equal(searchJson.results.length, 1);
  assert.equal(searchJson.results[0].source.taskId, f.taskId);
  assert.equal(searchJson.results[0].sourceStatus, 'current');
  assert.match(searchJson.results[0].title, new RegExp(marker));
  await pi.waitFor(e => e.type === 'agent_settled', 'search settled', { from: searchStart });

  const readStart = await pi.prompt(`EVAL_READ:${f.recordId}`);
  const read = await pi.waitFor(e => e.type === 'tool_execution_end' && e.toolName === 'memory_read', 'read result', { from: readStart });
  assert.equal(read.isError, false);
  const readText = pi.toolText(read);
  assert.ok(Buffer.byteLength(readText, 'utf8') <= 16 * 1024);
  const readJson = JSON.parse(readText);
  assert.equal(readJson.projectId, f.projectId);
  assert.equal(readJson.recordId, f.recordId);
  assert.equal(readJson.source.status, 'current');
  assert.equal(readJson.source.taskId, f.taskId);
  await pi.waitFor(e => e.type === 'agent_settled', 'read settled', { from: readStart });

  for (const [prompt, toolName, pattern] of [
    ['EVAL_SEARCH_EXTRA', 'memory_search', /Invalid tool parameters/],
    ['EVAL_READ_EXTRA', 'memory_read', /Invalid tool parameters/],
  ]) {
    const badStart = await pi.prompt(prompt);
    const bad = await pi.waitFor(e => e.type === 'tool_execution_end' && e.toolName === toolName, `${prompt} result`, { from: badStart });
    assert.equal(bad.isError, true);
    assert.match(pi.toolText(bad), /Validation failed|Invalid tool parameters/);
    await pi.waitFor(e => e.type === 'agent_settled', `${prompt} settled`, { from: badStart });
  }

  const offFrom = pi.events.length;
  await pi.prompt('/memory-tools off');
  await pi.waitFor(e => e.type === 'extension_ui_request' && e.method === 'notify' && /^Memory tools disabled for this session\.$/.test(e.message), 'disabled notify', { from: offFrom });
  const offStart = await pi.prompt(`EVAL_SEARCH ${marker}`);
  const afterOff = await pi.waitFor(e => e.type === 'tool_execution_end' && e.toolName === 'memory_search', 'after-off result', { from: offStart });
  assert.equal(afterOff.isError, true);
  const afterOffText = pi.toolText(afterOff);
  assert.match(afterOffText, /not found|disabled|unavailable/i);
  assert.ok(!afterOffText.includes(marker));
  await pi.waitFor(e => e.type === 'agent_settled', 'after-off settled', { from: offStart });

  assert.deepEqual(fs.readFileSync(recordFile), recordBefore, 'evaluation must not mutate stored records');
  assert.deepEqual(fs.readFileSync(taskFile), taskBefore, 'evaluation must not mutate source report');
  assert.equal(fs.readdirSync(path.dirname(recordFile)).length, 1);
  assert.doesNotMatch(pi.stderr, /Extension error|Uncaught|TypeError|ReferenceError/i);
  pi.child.stdin.end();
  await pi.closed;
});
