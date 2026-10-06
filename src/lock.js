// One writer per cache file across processes: an exclusive lockfile next to the cache.
import { writeFileSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hostname } from 'node:os';

export class LockBusy extends Error {}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

export function acquireLock(cachePath, { warn = () => {} } = {}) {
  const path = `${cachePath}.lock`;
  const me = { pid: process.pid, startedAt: new Date().toISOString(), host: hostname() };
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, JSON.stringify(me) + '\n', { flag: 'wx' });
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        try { if (JSON.parse(readFileSync(path, 'utf8')).pid === me.pid) unlinkSync(path); } catch { /* already gone */ }
        process.off('exit', release);
      };
      process.on('exit', release);
      return release;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let held;
    try { held = JSON.parse(readFileSync(path, 'utf8')); } catch { held = null; }
    if (!held || !Number.isInteger(held.pid)) {
      throw new LockBusy(`cache lock ${path} is unreadable; if no run is active, delete it`);
    }
    // Stale only when we can prove it: same host and the pid is gone.
    if (held.host === me.host && !alive(held.pid)) {
      try { unlinkSync(path); } catch { /* raced */ }
      warn(`removed a stale cache lock left by pid ${held.pid} (started ${held.startedAt})`);
      continue;
    }
    throw new LockBusy(`cache ${cachePath} is in use by another waterfall run (pid ${held.pid}, started ${held.startedAt}${held.host === me.host ? '' : ` on ${held.host}`}); wait for it, or use a different --cache`);
  }
  throw new LockBusy(`could not take the cache lock ${path}`);
}
