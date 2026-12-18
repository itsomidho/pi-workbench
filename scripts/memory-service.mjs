import { inspectRepository, resolveIdentity } from './memory-identity.mjs';
import { listProjects, requireReadableProject } from './memory-store.mjs';
import { searchMemory } from './memory-search.mjs';
import { showMemoryRecord } from './memory-show.mjs';

// Shared Pi-independent read-only memory surface. Project context is resolved
// only from the working directory and enrolled identities; callers never supply
// a project ID, path, or revision override.
function requireString(value, name) {
  if (typeof value !== 'string' || !value) throw new Error(`${name} is required`);
}

export function resolveMemoryProject(root, cwd) {
  requireString(root, 'Memory root');
  requireString(cwd, 'Working directory');
  let identity;
  try {
    identity = inspectRepository(cwd);
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('Working directory does not exist');
    throw error;
  }
  let projects;
  try {
    projects = listProjects(root);
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('Local memory storage is not initialized');
    throw error;
  }
  const match = resolveIdentity(projects, identity);
  if (match.status === 'matched') {
    requireReadableProject(root, match.projectId);
    return { projectId: match.projectId, identity };
  }
  if (match.status === 'ambiguous') throw new Error('Ambiguous memory project mapping for this repository');
  if (match.status === 'confirmation-required') {
    throw new Error('Repository identity requires explicit project mapping; run piw memory inspect and piw memory init --attach');
  }
  throw new Error('Repository is not enrolled in local memory; run piw memory init <repository> --yes');
}

export async function searchMemoryForCwd(root, tasksRoot, cwd, query) {
  const { projectId } = resolveMemoryProject(root, cwd);
  return searchMemory(root, tasksRoot, projectId, query);
}

export function readMemoryRecordForCwd(root, tasksRoot, cwd, recordId) {
  const { projectId } = resolveMemoryProject(root, cwd);
  return showMemoryRecord(root, tasksRoot, projectId, recordId);
}
