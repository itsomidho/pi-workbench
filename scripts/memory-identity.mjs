import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function normalizeRemote(value) {
  if (!value) return null;
  let host, port = '', pathname;
  const scp = value.match(/^(?:[^@/:\s]+@)?([^/:\s]+):([^\s?#]+)$/);
  if (scp && !value.includes('://')) { host = scp[1]; pathname = scp[2]; }
  else {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (!['https:', 'http:', 'ssh:'].includes(url.protocol) || url.search || url.hash || !url.hostname) return null;
    host = url.hostname; port = url.port; pathname = url.pathname.replace(/^\/+/, '');
  }
  pathname = pathname.replace(/\.git\/?$/, '').replace(/\/$/, '');
  if (!pathname || pathname.split('/').some(segment => !segment || segment === '.' || segment === '..')) return null;
  return `${host.toLowerCase()}${port ? ':' + port : ''}/${pathname}`;
}
function git(cwd, args, optional = false) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 5000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (result.status !== 0) { if (optional) return null; throw new Error('Cannot inspect local Git repository'); }
  return result.stdout.trim();
}
export function inspectRepository(directory) {
  const cwd = fs.realpathSync(directory);
  const root = fs.realpathSync(git(cwd, ['rev-parse', '--show-toplevel']));
  const common = git(cwd, ['rev-parse', '--git-common-dir']);
  const commonDir = fs.realpathSync(path.resolve(cwd, common));
  const raw = git(cwd, ['config', '--local', '--get', 'remote.origin.url'], true);
  const remote = normalizeRemote(raw);
  if (raw && !remote) throw new Error('Unsupported or unsafe origin remote; project identity cannot be verified');
  return { root, commonDir, remote };
}
// Same Git common directory identifies worktrees. A matching remote is only a
// candidate, never a reason to merge independent clones or forks.
export function resolveIdentity(projects, identity) {
  const changedRoot = projects.filter(p => p.identities.some(i => (i.root === identity.root && i.commonDir !== identity.commonDir) ||
    (i.commonDir === identity.commonDir && i.remote !== identity.remote)));
  if (changedRoot.length) return { status: 'ambiguous', candidates: changedRoot.map(p => p.id) };
  const exact = projects.filter(p => p.identities.some(i => i.commonDir === identity.commonDir));
  if (exact.length > 1) return { status: 'ambiguous', candidates: exact.map(p => p.id) };
  if (exact.length === 1) return { status: 'matched', projectId: exact[0].id };
  const candidates = identity.remote ? projects.filter(p => p.identities.some(i => i.remote === identity.remote)).map(p => p.id) : [];
  return { status: candidates.length ? 'confirmation-required' : 'new', candidates };
}
