import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertMemorySchema } from './memory-schema.mjs';

const MAX_BYTES = 1024 * 1024;
function privateEntry(stat, directory = false) {
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()) ||
      (!directory && stat.nlink !== 1) || (stat.mode & 0o077) !== 0 ||
      (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
    throw new Error('Unsafe memory permissions, ownership, or file type');
  }
}
// Never chmod an existing unrelated/public directory (e.g. /tmp) to make it a
// memory root. Refuse unsafe leaves and symlink components instead.
function walkDirectory(directory, create) {
  if (process.platform === 'win32') throw new Error('Private memory storage currently requires a POSIX filesystem');
  const full = path.resolve(directory), parsed = path.parse(full);
  if (full === parsed.root) throw new Error('Unsafe memory directory');
  let current = parsed.root;
  for (const component of full.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    if (create) {
      try { fs.mkdirSync(current, { mode: 0o700 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const stat = fs.lstatSync(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe memory directory');
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if ((uid !== null && stat.uid !== uid && stat.uid !== 0) ||
        ((stat.mode & 0o022) !== 0 && (stat.mode & 0o1000) === 0)) {
      throw new Error('Unsafe memory directory ancestor ownership or permissions');
    }
    if (current === full) privateEntry(stat, true);
  }
  return full;
}
export const ensureDirectory = directory => walkDirectory(directory, true);
export const existingDirectory = directory => walkDirectory(directory, false);
export function readJson(file, kind) {
  const before = fs.lstatSync(file);
  privateEntry(before);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    privateEntry(stat);
    if (stat.ino !== before.ino || stat.dev !== before.dev || stat.size > MAX_BYTES) throw new Error('Unsafe or oversized memory file');
    // Bounded even if a file grows after fstat. No stream, FIFO, or device reads.
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0, read;
    while (size < buffer.length && (read = fs.readSync(fd, buffer, size, buffer.length - size, size)) > 0) size += read;
    if (size !== stat.size || fs.fstatSync(fd).size !== stat.size) throw new Error('Memory file changed during read');
    let value;
    try { value = JSON.parse(buffer.subarray(0, size).toString('utf8')); }
    catch { throw new Error(`Invalid memory ${kind} JSON`); }
    return assertMemorySchema(kind, value);
  } finally { fs.closeSync(fd); }
}
export function syncDirectory(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
export function atomicJson(file, value, kind) {
  assertMemorySchema(kind, value);
  const text = JSON.stringify(value, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('Oversized memory write');
  existingDirectory(path.dirname(file));
  try { privateEntry(fs.lstatSync(file)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temp = path.join(path.dirname(file), `.memory-${randomUUID()}.tmp`);
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, file);
    syncDirectory(path.dirname(file));
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temp, { force: true });
  }
}
