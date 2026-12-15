import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { publishExtension } from '../scripts/chrome-web-store.mjs';
import { readExtensionIdentity } from '../scripts/extension-identity.mjs';

const { extensionId: itemId } = readExtensionIdentity();
const publisher = 'test-publisher';
const name = `publishers/${publisher}/items/${itemId}`;
const zip = Buffer.from('synthetic test data');
const config = { publisher, version: '0.2.10', token: 'test', zip, sha256: createHash('sha256').update(zip).digest('hex') };
const uploaded = { uploadState: 'SUCCEEDED', crxVersion: config.version };
const revision = (state, crxVersion = config.version) => ({ state, distributionChannels: [{ crxVersion }] });
const waiting = { submittedItemRevisionStatus: revision('PENDING_REVIEW') };
const live = { publishedItemRevisionStatus: revision('PUBLISHED') };

function harness(...messages) {
  const calls = [];
  const send = async (url, init) => {
    const method = url.split(':').at(-1);
    calls.push(method);
    const root = method === 'upload' ? '/upload/v2/' : '/v2/';
    assert.equal(url, `https://chromewebstore.googleapis.com${root}${name}:${method}`);
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer test');
    assert.equal(init.method, method === 'fetchStatus' ? 'GET' : 'POST');
    if (method === 'upload') {
      assert.deepEqual(init.body, zip);
      assert.equal(init.headers['Content-Type'], 'application/zip');
    }
    if (method === 'publish') assert.deepEqual(JSON.parse(init.body), { publishType: 'DEFAULT_PUBLISH' });
    assert.ok(messages.length, '不应额外请求商店');
    const message = messages.shift();
    if (message instanceof Error) throw message;
    return message instanceof Response ? message : Response.json({ name, itemId, ...message });
  };
  return { calls, run: (overrides = {}) => publishExtension({ ...config, ...overrides }, send, async () => {}) };
}

test('直接上传成功后只提交一次，并读回审核中的准确版本', async () => {
  const h = harness({ publishedItemRevisionStatus: revision('PUBLISHED', '0.2.9') }, uploaded,
    { state: 'PENDING_REVIEW' }, {}, waiting);
  assert.match(await h.run(), /已提交商店审核/);
  assert.deepEqual(h.calls, ['fetchStatus', 'upload', 'publish', 'fetchStatus', 'fetchStatus']);
});

test('异步上传必须轮询到 SUCCEEDED，已发布与待审核分开报告', async () => {
  const h = harness({}, { uploadState: 'IN_PROGRESS' }, { lastAsyncUploadState: 'IN_PROGRESS' },
    { lastAsyncUploadState: 'SUCCEEDED' }, { state: 'PUBLISHED' }, live);
  assert.match(await h.run(), /商店已发布/);
  assert.deepEqual(h.calls, ['fetchStatus', 'upload', 'fetchStatus', 'fetchStatus', 'publish', 'fetchStatus']);
});

test('同版已发布或正在审核时不重复上传', async () => {
  for (const message of [live, waiting]) {
    const h = harness(message);
    assert.match(await h.run(), /未重复/);
    assert.deepEqual(h.calls, ['fetchStatus']);
  }
});

test('身份不符、待发布、传输中、下架或降级均在写入前停止', async () => {
  for (const message of [
    { itemId: 'a'.repeat(32) }, { name: 'other' }, { publicKey: 'eA==' }, { takenDown: true },
    { lastAsyncUploadState: 'IN_PROGRESS' }, { submittedItemRevisionStatus: revision('STAGED') },
    { submittedItemRevisionStatus: revision('PENDING_REVIEW', '0.2.9') },
    { publishedItemRevisionStatus: revision('PUBLISHED', '0.3.1') },
  ]) {
    const h = harness(message);
    await assert.rejects(h.run());
    assert.deepEqual(h.calls, ['fetchStatus']);
  }
  for (const overrides of [{ token: '' }, { publisher: 'bad/id' }, { sha256: 'wrong' }]) {
    const h = harness();
    await assert.rejects(h.run(overrides));
    assert.deepEqual(h.calls, []);
  }
});

test('上传失败、版本不符或超时不会提交，不重试写操作', async () => {
  for (const message of [
    { uploadState: 'FAILED' }, { uploadState: 'SUCCEEDED' }, { ...uploaded, crxVersion: '1.0' },
    new Error('timeout'), new Response('not for logs', { status: 403 }),
  ]) {
    const h = harness({}, message);
    await assert.rejects(h.run(), error => !error.message.includes('not for logs'));
    assert.deepEqual(h.calls, ['fetchStatus', 'upload']);
  }
  const timeout = harness({}, { uploadState: 'IN_PROGRESS' }, ...Array(36).fill({ lastAsyncUploadState: 'IN_PROGRESS' }));
  await assert.rejects(timeout.run(), /未确认上传/);
  assert.equal(timeout.calls.filter(m => m !== 'fetchStatus').length, 1);
});

test('提交断线、拒绝或回读到其他版本，不自动重发或误报成功', async () => {
  const other = { submittedItemRevisionStatus: revision('PENDING_REVIEW', '1.0') };
  for (const result of [new Error('timeout'), { state: 'REJECTED' }, { state: 'PENDING_REVIEW' }]) {
    const h = harness({}, uploaded, result, ...Array(6).fill(other));
    await assert.rejects(h.run());
    assert.deepEqual(h.calls.filter(m => m !== 'fetchStatus'), ['upload', 'publish']);
  }
});
