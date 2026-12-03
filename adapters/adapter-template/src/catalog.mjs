import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';

// Cache normalized model metadata only, never responses, URLs, or credentials.
export async function loadCatalog({ provider, baseUrl, apiKey, catalogPath = '/models', protocol,
  normalize, signal, timeoutMs = 5000, fetchImpl = fetch, env = process.env, warn = console.warn }) {
  const state = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME : path.join(env.HOME || os.homedir(), '.local/state');
  const dir = path.join(state, 'pi-workbench', 'catalogs');
  const digest = createHash('sha256').update(JSON.stringify([provider, baseUrl, apiKey, catalogPath, protocol])).digest('hex');
  const file = path.join(dir, `${digest}.json`);
  const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetchImpl(`${baseUrl}${catalogPath}`, {
      headers: { Authorization: `Bearer ${apiKey}`, 'x-api-key': apiKey }, redirect: 'error', signal: bounded,
    });
    if (!response.ok) throw new Error('Catalog unavailable');
    const payload = await response.json();
    const models = Array.isArray(payload?.data) ? payload.data.map(normalize).filter(Boolean) : [];
    if (!models.length) throw new Error('Empty catalog');
    let temp;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      temp = `${file}.${randomUUID()}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), models }), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, file);
    } catch { warn(`Could not cache ${provider} model catalog.`); }
    finally { if (temp) fs.rmSync(temp, { force: true }); }
    return models;
  } catch {
    // Explicit cancellation is never converted into a successful cache refresh.
    if (signal?.aborted) throw signal.reason;
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Invalid cache');
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (cached.version !== 1 || !Array.isArray(cached.models) || !cached.models.length ||
          cached.models.some(model => !model || typeof model.id !== 'string')) throw new Error('Invalid cache');
      warn(`Using stale ${provider} model catalog from ${cached.savedAt}; inference health is unverified.`);
      return cached.models;
    } catch {
      throw new Error(`Could not discover ${provider} models; no usable cached catalog (request limit ${timeoutMs} ms).`);
    }
  }
}
