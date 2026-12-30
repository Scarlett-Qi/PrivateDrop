// Loaded only by the disposable integration-test server. Never touch the host disk limits.
import fs from 'node:fs';
import { basename } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

const remove = fs.rmSync;
fs.rmSync = (path, options) => {
  if (basename(path) === process.env.FAIL_DELETE)
    throw Object.assign(Error('Test deletion failure'), { code: 'EACCES' });
  return remove(path, options);
};
const write = fs.writeFileSync;
fs.writeFileSync = (path, ...args) => {
  if (basename(path) === '0.tmp') throw Object.assign(Error('Test full volume'), { code: 'ENOSPC' });
  return write(path, ...args);
};
syncBuiltinESMExports();
