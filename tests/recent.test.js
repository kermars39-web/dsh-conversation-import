import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { apply } from '../index.js';

const id = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function picker(t, entries) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'picker-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const root = path.join(home, '.codex');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'session_index.jsonl'),
    ['invalid', ...entries.map(row => JSON.stringify(row))].join('\n'));
  t.mock.method(os, 'homedir', () => home);
  let handler;
  apply({
    effect(start) { t.after(start()); },
    get(service) {
      if (service === 'connection') return { requestRejection: () => null };
      if (service === 'webServer') return { register(route) { handler = route.handler; return () => {}; } };
    },
  });
  return {
    async add(n, cwd, archive = false, seconds = 100) {
      const dir = path.join(root, archive ? 'archived_sessions' : 'sessions/2026/01/02');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `rollout-${id(n)}.jsonl`);
      await fs.writeFile(file, JSON.stringify({ type: 'session_meta', payload: { cwd } }));
      await fs.utimes(file, seconds, seconds);
    },
    async recent() {
      const req = Object.assign(Readable.from([]), { method: 'POST', url: '/codex-importer/recent' });
      const { status, body } = await new Promise(resolve => {
        handler(req, { setHeader() {}, end(data) { resolve({ status: this.statusCode, body: JSON.parse(data) }); } });
      });
      assert.equal(status, 200);
      return body.threads;
    },
  };
}

test('stat only displayed threads and their duplicates, even with gaps and repeated titles', async t => {
  const entries = Array.from({ length: 40 }, (_, n) => ({ id: id(n), thread_name: 'Thread ' + n }));
  entries.push({ id: id(39), thread_name: 'Latest' }, { id: id(101), thread_name: 'Missing' });
  for (let i = 0; i < 25; i++) entries.push({ id: id(102), thread_name: 'Scheduled task' });
  const { add, recent } = await picker(t, entries);
  for (let i = 0; i < 40; i++) await add(i, '/work');
  await add(102, '/ignored');
  await add(103, '/not-indexed');
  await add(39, '/newer', true, 200);
  await add(38, '/tie', true);
  const stats = t.mock.method(fs, 'stat');
  const result = await recent();
  assert.deepEqual(result.map(r => r.threadId), Array.from({ length: 12 }, (_, i) => id(39 - i)));
  assert.equal(result[0].title, 'Latest');
  assert.equal(result[0].cwd, '/newer');
  assert.equal(result[1].cwd, '/work');
  assert.equal(stats.mock.callCount(), 14);
});

test('an empty or unreadable index needs no rollout traversal', async t => {
  const { add, recent } = await picker(t, []);
  await add(1, '/work');
  const reads = t.mock.method(fs, 'readdir');
  assert.deepEqual(await recent(), []);
  assert.equal(reads.mock.callCount(), 0);
});

test('a failed stat retains the zero-time fallback and does not hide other threads', async t => {
  const { add, recent } = await picker(t, [{ id: id(1), thread_name: 'A' }, { id: id(2), thread_name: 'B' }]);
  await add(1, '/a');
  await add(2, '/b');
  const stat = fs.stat;
  t.mock.method(fs, 'stat', async file => {
    if (file.includes(id(2))) throw new Error('unavailable');
    return stat(file);
  });
  assert.deepEqual((await recent()).map(row => [row.cwd, row.updatedAt]), [['/b', 0], ['/a', 100000]]);
});
