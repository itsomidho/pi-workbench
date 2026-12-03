import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { parseProviderEnv, serializeProviderEnv } from './provider-env.mjs';
import { loadCatalog } from '../adapters/adapter-template/src/catalog.mjs';

test('credentials round-trip quotes, slashes, literal newline sequences without executing data', () => {
  const values = { API_KEY: 'a\\n\\"b\\\\c', CA_CERT: 'C:\\new\\cert.pem', BASE_URL: 'https://example.test' };
  assert.deepEqual(parseProviderEnv(serializeProviderEnv(values)), values);
  assert.equal(parseProviderEnv('KEY="literal\\n"').KEY, 'literal\\n');
  assert.throws(() => serializeProviderEnv({ KEY: 'line\nbreak' }));
});

test('catalog deadline, private fallback, credential isolation and cancellation', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let slow = false;
  const server = http.createServer((_req, res) => {
    if (!slow) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'example-model' }] })); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const warnings = [];
  const options = { provider: 'example', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'fixture-secret',
    normalize: raw => ({ id: raw.id }), env: { XDG_STATE_HOME: dir }, timeoutMs: 100, warn: message => warnings.push(message) };
  // Allow extra time for the very first connection on loaded CI workers.
  const models = await loadCatalog({ ...options, timeoutMs: 2000 });
  slow = true;
  const start = Date.now();
  assert.deepEqual(await loadCatalog(options), models);
  assert.ok(Date.now() - start < 2000);
  assert.match(warnings.at(-1), /stale.*inference health is unverified/);
  const cacheDir = path.join(dir, 'pi-workbench/catalogs');
  const file = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(options.apiKey));
  await assert.rejects(loadCatalog({ ...options, apiKey: 'different' }), /no usable cached catalog/);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(loadCatalog({ ...options, signal: controller.signal }), /cancelled/);
  fs.writeFileSync(file, '{broken');
  await assert.rejects(loadCatalog(options), /no usable cached catalog/);
});
