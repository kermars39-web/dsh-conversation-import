import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { apply } from '../index.js';

// Only ping. No session lookup, state writes or use of a personal profile.
function client(t, connection, inject = false) {
  let route;
  const ctx = {
    get(key) {
      if (key === 'connection') return connection;
      if (key === 'webServer') return { register(r) { route = r; return () => {}; } };
    },
    effect(start) { t.after(start()); },
  };
  if (inject) ctx.inject = (names, cb) => cb(ctx);
  apply(ctx);
  assert.equal(route.auth, 'required');
  assert.equal(route.path, '/codex-importer');
  return (peer, headers = {}) => new Promise((resolve, reject) => {
    const req = Object.assign(Readable.from([]), {
      method: 'GET', url: '/codex-importer/ping', headers,
    });
    const res = {
      setHeader() {},
      writeHead(status) { this.statusCode = status; },
      end(text) {
        try {
          const data = JSON.parse(text);
          assert.equal(data.ok, this.statusCode === 200);
          if (this.statusCode !== 200) assert.equal(data.codexHome, undefined);
          resolve(this.statusCode);
        } catch (error) { reject(error); }
      },
    };
    route.handler(req, res, peer);
  });
}

test('0.3 requires the live owner supplied by WebServer', async t => {
  const call = client(t, { admit() { throw Error('do not authenticate twice'); } }, true);
  const controller = new AbortController();
  const signal = controller.signal;
  const owner = { principal: { kind: 'owner' }, signal };
  assert.equal(await call(owner), 200);
  assert.equal(await call({ principal: { kind: 'guest' }, signal }), 403);
  assert.equal(await call({ signal }), 403);
  assert.equal(await call({ principal: owner.principal }), 503);
  assert.equal(await call(undefined, { 'x-peer': 'owner' }), 503);
  controller.abort();
  assert.equal(await call(owner), 503);
});

test('0.3 never admits a missing Peer through a legacy fallback', async t => {
  const call = client(t, { admit() {}, requestRejection: () => null });
  assert.equal(await call(), 503);
  const missing = client(t, null);
  assert.equal(await missing(), 503);
  assert.equal(await missing({ principal: { kind: 'owner' }, signal: new AbortController().signal }), 503);
});

test('0.2 still delegates to Connection and propagates refusals', async t => {
  for (const result of [null, 401, 403, 503]) {
    const call = client(t, { requestRejection: () => result });
    assert.equal(await call(), result ?? 200);
  }
  assert.equal(await client(t, { requestRejection() { throw Error('unavailable'); } })(), 503);
  assert.equal(await client(t, {})(), 503);
});
