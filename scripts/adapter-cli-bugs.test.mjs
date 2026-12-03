import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseProviderEnv } from './provider-env.mjs';

const cli = new URL('./adapter.mjs', import.meta.url).pathname;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin'), adapter = path.join(root, 'adapter');
  const config = path.join(root, 'config'), temp = path.join(root, 'tmp'), log = path.join(root, 'calls');
  for (const dir of [bin, adapter, temp]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(adapter, 'manifest.json'), JSON.stringify({ id: 'example', packageName: 'pi-example',
    baseUrlEnv: 'EXAMPLE_BASE_URL', apiKeyEnv: 'EXAMPLE_API_KEY', caCertEnv: 'EXAMPLE_CA_CERT' }));
  fs.writeFileSync(path.join(adapter, 'original'), 'preserve source');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: root, TMPDIR: temp,
    PI_WORKBENCH_CONFIG_DIR: config, CALL_LOG: log };
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), '#!/bin/bash\nset -e\n' + body, { mode: 0o755 });
  stub('npm', `echo "npm $*" >> "$CALL_LOG"
if [[ $1 == pack ]]; then
  dest=$TMPDIR
  while [[ $# -gt 0 ]]; do
    if [[ $1 == --pack-destination ]]; then dest=$2; break; fi
    shift
  done
  printf fresh > "$dest/pi-example-0.10.0.tgz"
fi
`);
  stub('pi', 'echo "pi $*" >> "$CALL_LOG"\n');
  const run = (action, options = {}) => spawnSync(process.execPath, [cli, action, adapter], {
    env, encoding: 'utf8', timeout: 5000, ...options,
  });
  return { root, adapter, config, temp, log, stub, run, env };
}

test('failed Pi install restores original source before propagating failure', t => {
  const f = fixture(t);
  f.stub('pi', 'rm -rf "$2"\nexit 17\n');
  const result = f.run('install');
  assert.equal(result.status, 17, result.stderr);
  assert.equal(fs.readFileSync(path.join(f.adapter, 'original'), 'utf8'), 'preserve source');
  assert.equal(fs.readdirSync(f.root).some(name => name.includes('.pi-install-preserved')), false);
  assert.deepEqual(fs.readdirSync(f.temp), []);
});

test('check runs manifest validation after tests and propagates validation failure', t => {
  const f = fixture(t);
  f.stub('npm', 'echo "npm $*" >> "$CALL_LOG"\nif [[ $1 == run && $2 == check ]]; then exit 19; fi\n');
  const result = f.run('check');
  assert.equal(result.status, 19, result.stderr);
  assert.equal(fs.readFileSync(f.log, 'utf8'), 'npm test\nnpm run check\n');
});

test('check stops when tests fail', t => {
  const f = fixture(t);
  f.stub('npm', 'echo "npm $*" >> "$CALL_LOG"\nexit 18\n');
  assert.equal(f.run('check').status, 18);
  assert.equal(fs.readFileSync(f.log, 'utf8'), 'npm test\n');
});

test('both successful checks complete', t => {
  const f = fixture(t);
  assert.equal(f.run('check').status, 0);
  assert.equal(fs.readFileSync(f.log, 'utf8'), 'npm test\nnpm run check\n');
});

test('npm install failure preserves source and cleans packed files', t => {
  const f = fixture(t);
  f.stub('npm', `echo "npm $*" >> "$CALL_LOG"
if [[ $1 == pack ]]; then printf fresh > "$3/pi-example-0.10.0.tgz"; fi
if [[ $1 == install ]]; then exit 23; fi
`);
  assert.equal(f.run('install').status, 23);
  assert.equal(fs.readFileSync(path.join(f.adapter, 'original'), 'utf8'), 'preserve source');
  assert.deepEqual(fs.readdirSync(f.temp), []);
  assert.doesNotMatch(fs.readFileSync(f.log, 'utf8'), /^pi /m);
});

test('piped answers are preserved, escaped and never printed', t => {
  const f = fixture(t);
  const secret = 'fixture-\\n-"quoted"-\\\\key';
  const cert = path.join(f.root, 'test-cert.pem');
  fs.writeFileSync(cert, 'test certificate path only');
  const result = f.run('configure', { input: `https://example.test\n${secret}\n${cert}\n` });
  assert.equal(result.status, 0, result.stderr);
  const file = path.join(f.config, 'example.env');
  assert.deepEqual(parseProviderEnv(fs.readFileSync(file, 'utf8')), {
    EXAMPLE_BASE_URL: 'https://example.test', EXAMPLE_API_KEY: secret, EXAMPLE_CA_CERT: cert,
  });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!result.stdout.includes(secret));
});

for (const command of ['health', 'models']) {
  test(`${command} by adapter path loads credentials from its manifest id`, t => {
    const f = fixture(t);
    fs.mkdirSync(f.config);
    fs.writeFileSync(path.join(f.config, 'example.env'), 'EXAMPLE_API_KEY="fixture-key"\n');
    fs.mkdirSync(path.join(f.adapter, 'src'));
    fs.writeFileSync(path.join(f.adapter, 'src/cli.mjs'), `
      if (process.env.EXAMPLE_API_KEY !== 'fixture-key') process.exit(7);
      console.log('loaded saved credentials');
    `);
    const result = f.run(command);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /loaded saved credentials/);
    assert.doesNotMatch(result.stdout, /fixture-key/);
  });
}

for (const stage of ['BASE_URL', 'API_KEY', 'HISTORY']) {
  test(`multiline terminal paste at ${stage} never echoes the key`, t => {
    const f = fixture(t);
    const secret = 'FAKE-MULTILINE-SECRET';
    const result = spawnSync('python3', ['-c', String.raw`
import os, pty, select, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execvpe(sys.argv[1], sys.argv[1:5], os.environ)
buf = b''
def pump():
    global buf
    if select.select([fd], [], [], 0.05)[0]:
        try:
            buf += os.read(fd, 65536)
        except OSError:
            pass
def wait_for(value):
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        if value in buf: return
        pump()
    os.kill(pid, 9)
    os.waitpid(pid, 0)
    sys.exit(8)
wait_for(b'BASE_URL')
enter = bytes([13])
secret = sys.argv[6].encode()
if sys.argv[5] == 'BASE_URL':
    os.write(fd, b'https://example.test' + enter + secret + enter + enter)
else:
    os.write(fd, b'https://example.test' + enter)
    wait_for(b'API_KEY')
    if sys.argv[5] == 'HISTORY':
        os.write(fd, secret + enter)
        wait_for(b'CA_CERT')
        os.write(fd, bytes([27, 91, 65]) + enter)
    else:
        os.write(fd, secret + enter + enter)
deadline = time.monotonic() + 3
while time.monotonic() < deadline:
    pump()
    done, status = os.waitpid(pid, os.WNOHANG)
    if done:
        if secret in buf: sys.exit(9)
        sys.exit(os.waitstatus_to_exitcode(status))
os.kill(pid, 9)
os.waitpid(pid, 0)
sys.exit(10)
`, process.execPath, cli, 'configure', f.adapter, stage, secret], {
      env: { ...f.env, PI_ADAPTERS_DIR: path.join(f.root, 'unused') },
      encoding: 'utf8', timeout: 10000,
    });
    // Pass an explicit adapter directory rather than resolving installed adapters.
    assert.equal(result.status, 0, result.stderr);
    assert.equal(parseProviderEnv(fs.readFileSync(path.join(f.config, 'example.env'), 'utf8')).EXAMPLE_API_KEY, secret);
  });
}

test('piped empty optional certificate is accepted', t => {
  const f = fixture(t);
  const result = f.run('configure', { input: 'https://example.test\nfixture-key\n\n' });
  assert.equal(result.status, 0, result.stderr);
});

for (const input of ['', 'https://example.test\n', 'https://example.test\nfixture-key\n']) {
  test(`incomplete input fails cleanly (${input.split('\n').length - 1} answers)`, t => {
    const f = fixture(t);
    // Existing credentials must survive incomplete reconfiguration.
    fs.mkdirSync(f.config);
    const file = path.join(f.config, 'example.env');
    fs.writeFileSync(file, 'existing credentials');
    const result = f.run('configure', { input });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Input ended before configuration was complete/);
    assert.doesNotMatch(result.stderr, /unsettled/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'existing credentials');
  });
}

test('install selects only the fresh tarball and cleans temporary files', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.temp, 'pi-example-0.9.0.tgz'), 'stale');
  const result = f.run('install');
  assert.equal(result.status, 0, result.stderr);
  const calls = fs.readFileSync(f.log, 'utf8');
  assert.match(calls, /npm install -g --force .*pi-adapter-pack-.*\/pi-example-0\.10\.0\.tgz/);
  assert.doesNotMatch(calls, /npm install.*0\.9\.0/);
  assert.deepEqual(fs.readdirSync(f.temp), ['pi-example-0.9.0.tgz']);
});
