#!/usr/bin/env node
import { workbenchPaths } from './workbench-paths.mjs';
import { inspectRepository, resolveIdentity } from './memory-identity.mjs';
import { initializeMemory, listProjects, enrollProject, memoryStorageStatus, sqliteCapability, previewForget, confirmForget } from './memory-store.mjs';
import { previewImport, confirmImport } from './memory-import.mjs';
import { searchMemory } from './memory-search.mjs';
import { showMemoryRecord } from './memory-show.mjs';
import { previewProposal, confirmProposal, previewAcceptance, confirmAcceptance } from './memory-knowledge.mjs';

const [action, ...args] = process.argv.slice(2);
const root = workbenchPaths().memory;
const usage = 'Usage: piw memory inspect <repository> | init <repository> --yes [--attach <project-id>] | import <task-id> --project <project-id> [--confirm <preview-digest>] | search <query> --project <project-id> | show <record-id> --project <project-id> | propose <evidence-id> --project <project-id> --type <type> --claim <claim> [--confirm <preview-digest>] | accept <note-id> --project <project-id> [--confirm <preview-digest>] | forget <record-id> --project <project-id> [--confirm <preview-digest>] | projects | doctor';
try {
  if (!action || action === 'help' || action === '--help') console.log(usage);
  else if (action === 'doctor' && args.length === 0) {
    const storage = memoryStorageStatus(root);
    const sqlite = await sqliteCapability();
    console.log(JSON.stringify({ memoryPath: root, storage, sqlite, phase: 2, searchAvailable: storage.initialized && storage.enabled && !storage.writerLockPresent && sqlite.fts5 }, null, 2));
    if (storage.problems.length) process.exitCode = 1;
  } else if (action === 'projects' && args.length === 0) {
    console.log(JSON.stringify(listProjects(root), null, 2));
  } else if (action === 'inspect' && args.length === 1) {
    const identity = inspectRepository(args[0]);
    let projects = [];
    try { projects = listProjects(root); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    console.log(JSON.stringify({ identity, match: resolveIdentity(projects, identity) }, null, 2));
  } else if (action === 'import' && args[0] && args[1] === '--project' && args[2] && (args.length === 3 || (args.length === 5 && args[3] === '--confirm'))) {
    const result = args.length === 3
      ? previewImport(root, workbenchPaths().tasks, args[2], args[0])
      : await confirmImport(root, workbenchPaths().tasks, args[2], args[0], args[4]);
    console.log(JSON.stringify(result, null, 2));
  } else if (action === 'search' && args.length === 3 && args[0] && args[1] === '--project' && args[2]) {
    console.log(JSON.stringify(await searchMemory(root, workbenchPaths().tasks, args[2], args[0])));
  } else if (action === 'show' && args.length === 3 && args[0] && args[1] === '--project' && args[2]) {
    console.log(JSON.stringify(showMemoryRecord(root, workbenchPaths().tasks, args[2], args[0])));
  } else if (action === 'propose' && args[0] && args[1] === '--project' && args[2] && args[3] === '--type' && args[5] === '--claim' &&
      (args.length === 7 || (args.length === 9 && args[7] === '--confirm'))) {
    const input = [root, workbenchPaths().tasks, args[2], args[0], args[4], args[6]];
    console.log(JSON.stringify(args.length === 7 ? previewProposal(...input) : await confirmProposal(...input, args[8]), null, 2));
  } else if (action === 'accept' && args[0] && args[1] === '--project' && args[2] &&
      (args.length === 3 || (args.length === 5 && args[3] === '--confirm'))) {
    const input = [root, workbenchPaths().tasks, args[2], args[0]];
    console.log(JSON.stringify(args.length === 3 ? previewAcceptance(...input) : await confirmAcceptance(...input, args[4]), null, 2));
  } else if (action === 'forget' && args[0] && args[1] === '--project' && args[2] && (args.length === 3 || (args.length === 5 && args[3] === '--confirm'))) {
    const result = args.length === 3 ? previewForget(root, args[2], args[0]) : await confirmForget(root, args[2], args[0], args[4]);
    console.log(JSON.stringify(result, null, 2));
  } else if (action === 'init' && args[0] && args.includes('--yes')) {
    const attachAt = args.indexOf('--attach');
    const expected = attachAt < 0 ? 2 : 4;
    if (args.length !== expected || (attachAt >= 0 && (attachAt !== 2 || !args[3])) || args[1] !== '--yes') throw new Error(usage);
    const identity = inspectRepository(args[0]);
    await initializeMemory(root);
    const projectId = await enrollProject(root, identity, { attachTo: attachAt < 0 ? undefined : args[3] });
    console.log(JSON.stringify({ projectId, identity, memoryPath: root, automaticRecall: false, modelContextSharing: false }, null, 2));
  } else throw new Error(usage);
} catch (error) {
  console.error(`Memory error: ${error.message}`);
  process.exitCode = 1;
}
