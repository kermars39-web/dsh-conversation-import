import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { __testing as importer } from '../index.js';

const native = typeof zlib.zstdCompressSync === 'function' && typeof zlib.createZstdDecompress === 'function';
const meta = cwd => JSON.stringify({ type: 'session_meta', payload: { cwd } });

async function fixture(t, data, ext = 'zst') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'picker-head-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'rollout.jsonl.' + ext);
  await fs.writeFile(file, data);
  return { file, mtime: 1 };
}

test('native picker does not read or synchronously inflate the whole rollout', {skip: !native}, async t => {
  const text = meta('/work/中文') + '\n' + 'a'.repeat(4 * 1024 * 1024);
  const entry = await fixture(t, zlib.zstdCompressSync(text));
  const read = t.mock.method(fs, 'readFile');
  const inflate = t.mock.method(zlib, 'zstdDecompressSync');
  assert.equal(await importer.readRolloutCwd(entry), '/work/中文');
  assert.equal(read.mock.callCount(), 0);
  assert.equal(inflate.mock.callCount(), 0);
  assert.equal(await importer.readRolloutText(entry.file), text);
});

test('multi-byte text before cwd and metadata longer than the picker window', {skip: !native}, async t => {
  const cwd = '/work/"项目"';
  const text = JSON.stringify({ type: 'session_meta', payload: { name: '甲'.repeat(8000), cwd, instructions: 'a'.repeat(20000) } });
  const entry = await fixture(t, zlib.zstdCompressSync(text), 'zstd');
  assert.equal(await importer.readRolloutCwd(entry), cwd);
});

test('small frames, cache invalidation, and the non-streaming fallback', {skip: !native}, async t => {
  const entry = await fixture(t, zlib.zstdCompressSync(meta('/a')));
  assert.equal(await importer.readRolloutCwd(entry), '/a');
  await fs.writeFile(entry.file, zlib.zstdCompressSync(meta('/b')));
  assert.equal(await importer.readRolloutCwd(entry), '/a');
  const descriptor = Object.getOwnPropertyDescriptor(zlib, 'createZstdDecompress');
  try {
    Object.defineProperty(zlib, 'createZstdDecompress', {value: undefined});
    assert.equal(await importer.readRolloutCwd({...entry, mtime: 2}), '/b');
  } finally {
    Object.defineProperty(zlib, 'createZstdDecompress', descriptor);
  }
});

test('missing and invalid compressed files do not abort a picker request', {skip: !native}, async t => {
  const entry = await fixture(t, 'bad frame');
  assert.equal(await importer.readRolloutCwd(entry), null);
  assert.equal(await importer.readRolloutCwd({...entry, file: entry.file + '.missing.zst'}), null);
  await assert.rejects(importer.readRolloutText(entry.file));
});

test('a large multi-chunk frame is closed before the decoder consumes its tail', {skip: !native}, async t => {
  const tail = JSON.stringify({ text: randomBytes(1024 * 1024).toString('base64') });
  const compressed = zlib.zstdCompressSync(meta('/large') + '\n' + tail);
  const entry = await fixture(t, compressed);
  const descriptor = Object.getOwnPropertyDescriptor(zlib, 'createZstdDecompress');
  let decoder;
  try {
    Object.defineProperty(zlib, 'createZstdDecompress', {
      value(options) {
        decoder = descriptor.value(options);
        return decoder;
      },
    });
    assert.equal(await importer.readRolloutCwd(entry), '/large');
    assert.ok(decoder.destroyed);
    assert.ok(decoder.bytesWritten < compressed.length);
  } finally {
    Object.defineProperty(zlib, 'createZstdDecompress', descriptor);
  }
});
