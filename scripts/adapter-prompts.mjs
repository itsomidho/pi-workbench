import readline from 'node:readline';
import { Writable } from 'node:stream';

// One reader keeps answers arriving together in a pipe from being discarded.
export function createAdapterPrompts(input = process.stdin, output = process.stdout) {
  const terminal = Boolean(input.isTTY);
  const wasRaw = Boolean(input.isRaw);
  let muted = false, ended = false, pending, failure;
  const answers = [];
  const sink = new Writable({ write(chunk, encoding, done) {
    if (!muted) output.write(chunk, encoding);
    done();
  } });
  sink.isTTY = terminal;
  sink.columns = output.columns || 80;
  // Never allow a later visible prompt to recall the API key with ArrowUp.
  const rl = readline.createInterface({ input, output: sink, terminal, historySize: 0 });
  function error(message, code) { return Object.assign(new Error(message), { code }); }
  function restore() {
    if (terminal && input.isRaw !== wasRaw) input.setRawMode(wasRaw);
  }
  function deliver() {
    if (!pending) return;
    if (failure) { const waiter = pending; pending = undefined; waiter.reject(failure); }
    else if (answers.length) { const waiter = pending; pending = undefined; waiter.resolve(answers.shift().trim()); }
    else if (ended) { const waiter = pending; pending = undefined; waiter.reject(error('Input ended before configuration was complete.', 'ERR_CONFIG_EOF')); }
  }
  function cancel() {
    failure = error('Configuration cancelled.', 'ERR_CONFIG_CANCELLED');
    output.write('\n');
    close();
    deliver();
  }
  function close() {
    rl.close();
    restore();
    process.removeListener('SIGINT', cancel);
  }
  rl.on('line', answer => {
    // readline processes a pasted chunk synchronously. Silence the rest of that
    // chunk now, before async ask() can advance to the hidden API-key prompt.
    if (terminal) muted = true;
    answers.push(answer);
    deliver();
  });
  rl.on('close', () => { ended = true; restore(); process.removeListener('SIGINT', cancel); deliver(); });
  rl.on('SIGINT', cancel);
  process.on('SIGINT', cancel);
  return {
    async ask(question, hidden = false) {
      muted = terminal && hidden;
      output.write(question);
      try {
        return await new Promise((resolve, reject) => { pending = { resolve, reject }; deliver(); });
      } finally {
        if (terminal && hidden) output.write('\n');
        // Keep unsolicited/queued terminal input muted between prompts.
        muted = terminal;
      }
    },
    close,
  };
}
