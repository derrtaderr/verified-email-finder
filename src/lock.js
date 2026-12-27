// One writer per cache file, and one run per out dir, across processes: an exclusive lockfile.
import { writeFileSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hostname } from 'node:os';

export class LockBusy extends Error {}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Breaking a stale lock is serialized by a second exclusive file, <lock>.break. Inside it the lock
// is re-read and removed only if it is still the same stale holder, so a racing run can never
// remove the fresh lock another run just took. Returns true if this call removed the stale lock.
function breakStale(path, held, me, label) {
  const brk = `${path}.break`;
  for (let i = 0; i < 200; i++) {
    try {
      writeFileSync(brk, JSON.stringify(me) + '\n', { flag: 'wx' });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const b = readJson(brk);
      if (b && b.host === me.host && Number.isInteger(b.pid) && !alive(b.pid)) {
        throw new LockBusy(`${label} lock ${brk} was left by a crashed run (pid ${b.pid}); if no verified-email-finder run is active, delete it`);
      }
      pause(5);
      continue;
    }
    try {
      const now = readJson(path);
      if (now && now.pid === held.pid && now.startedAt === held.startedAt && now.host === held.host) {
        unlinkSync(path);
        return true;
      }
      return false;
    } finally {
      try { unlinkSync(brk); } catch { /* gone */ }
    }
  }
  // Breaking takes microseconds. A break file still there after a second (an empty one from a kill
  // between create and write, or one whose holder hung) is a leftover.
  throw new LockBusy(`${label} lock ${brk} has been held for over a second (left by a killed run, or unreadable); if no verified-email-finder run is active, delete it`);
}

// Defaults describe the cache lock (<cache>.lock). The out-dir lock passes its own path and words.
export function acquireLock(cachePath, { warn = () => {}, path = `${cachePath}.lock`, label = 'cache', subject = `cache ${cachePath}`, hint = 'use a different --cache' } = {}) {
  const me = { pid: process.pid, startedAt: new Date().toISOString(), host: hostname() };
  mkdirSync(dirname(path), { recursive: true });
  let broke = 0;
  for (let attempt = 0; attempt < 60; attempt++) {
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
    // Another run may be between creating its lock and writing it: wait a moment before calling
    // the file unreadable, so a racing run hears "in use", never "delete it".
    let held = null;
    let gone = false;
    for (let i = 0; i < 40; i++) {
      try { held = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { held = null; if (e.code === 'ENOENT') { gone = true; break; } }
      if (held && Number.isInteger(held.pid)) break;
      pause(5);
    }
    if (gone) continue; // released meanwhile: try to take it
    if (!held || !Number.isInteger(held.pid)) {
      throw new LockBusy(`${label} lock ${path} is unreadable; if no run is active, delete it`);
    }
    // Stale only when we can prove it: same host and the pid is gone.
    if (held.host === me.host && !alive(held.pid)) {
      if (++broke > 2) break;
      if (breakStale(path, held, me, label)) warn(`removed a stale ${label} lock left by pid ${held.pid} (started ${held.startedAt})`);
      continue;
    }
    throw new LockBusy(`${subject} is in use by another verified-email-finder run (pid ${held.pid}, started ${held.startedAt}${held.host === me.host ? '' : ` on ${held.host}`}); wait for it, or ${hint}; if no verified-email-finder run is active (a pid can be reused after a reboot), delete ${path}`);
  }
  throw new LockBusy(`could not take the ${label} lock ${path}`);
}
