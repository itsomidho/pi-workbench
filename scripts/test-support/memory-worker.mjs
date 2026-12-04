// Synthetic subprocess fixture only. Never imported by the production CLI.
import fs from 'node:fs';
import { initializeMemory, enrollProject, writeDraft, confirmForget } from '../memory-store.mjs';

const options = JSON.parse(process.argv[2]);
if (options.checkpoint) {
  const rename = fs.renameSync;
  const halt = () => {
    fs.writeFileSync(options.marker, 'checkpoint', { mode: 0o600 });
    process.kill(process.pid, 'SIGSTOP');
  };
  fs.renameSync = (from, to) => {
    if (to === options.target && options.checkpoint === 'before') halt();
    const result = rename(from, to);
    if (to === options.target && options.checkpoint === 'after') halt();
    return result;
  };
}
process.send?.({ ready: true });
process.once('message', async () => {
  try {
    if (options.action === 'write') await writeDraft(options.root, options.projectId, options.record, options.expectedRevision);
    else if (options.action === 'forget') await confirmForget(options.root, options.projectId, options.recordId, options.approvalDigest);
    else if (options.action === 'enroll') await enrollProject(options.root, options.identity);
    else if (options.action === 'init') await initializeMemory(options.root);
    else throw new Error('Unknown fixture action');
    process.send({ ok: true }, () => process.disconnect());
  } catch (error) {
    process.exitCode = 1;
    process.send({ ok: false, error: error.message }, () => process.disconnect());
  }
});
