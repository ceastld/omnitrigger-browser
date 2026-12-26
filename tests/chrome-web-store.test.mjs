import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { publishExtension, storeAccessToken } from '../scripts/chrome-web-store.mjs';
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

const oauth = { CWS_AUTH: 'oauth', CWS_CLIENT_ID: 'example-client', CWS_CLIENT_SECRET: 'example-secret', CWS_REFRESH_TOKEN: 'example-refresh' };

test('OAuth 只向 Google 刷新一次令牌，无授权时不发请求，OIDC 不回退到 OAuth', async () => {
  let requests = 0;
  const request = async (url, init) => {
    requests++;
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(Object.fromEntries(init.body), {
      grant_type: 'refresh_token', client_id: oauth.CWS_CLIENT_ID,
      client_secret: oauth.CWS_CLIENT_SECRET, refresh_token: oauth.CWS_REFRESH_TOKEN,
    });
    return Response.json({ access_token: 'temporary' });
  };
  assert.equal(await storeAccessToken(oauth, request), 'temporary');
  assert.equal(await storeAccessToken({ CWS_AUTH: 'oidc', CWS_ACCESS_TOKEN: 'oidc' }, request), 'oidc');
  await assert.rejects(storeAccessToken({ ...oauth, CWS_CLIENT_ID: '' }, request), /缺少/);
  await assert.rejects(storeAccessToken({ ...oauth, CWS_AUTH: 'oidc' }, request), /缺少/);
  assert.equal(requests, 1);
});

test('OAuth 失败不输出响应体和凭据，不返回空令牌', async () => {
  const request = async () => Response.json(oauth, { status: 400 });
  await assert.rejects(storeAccessToken(oauth, request), error =>
    /HTTP 400/.test(error.message) && !error.message.includes('example-'));
  await assert.rejects(storeAccessToken(oauth, async () => Response.json({})), /未返回访问令牌/);
});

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

test('只读检查仅查询受固定公钥约束的扩展，拒绝其他条目和无权限响应', async () => {
  for (const reply of [{}, { itemId: 'b'.repeat(32) }, { publicKey: 'YQ==' }, new Response('private', { status: 403 })]) {
    const h = harness(reply);
    const result = h.run({ checkAccess: true });
    if (reply instanceof Response) await assert.rejects(result, e => /HTTP 403/.test(e.message) && !e.message.includes('private'));
    else if (Object.keys(reply).length) await assert.rejects(result, /身份/);
    else assert.match(await result, /未上传或提交/);
    assert.deepEqual(h.calls, ['fetchStatus']);
  }
});

test('只读检查区分当前版、待审版与测试版，仅输出已知状态和数字版本', async () => {
  const h = harness({ publishedItemRevisionStatus: revision('PUBLISHED', '0.2.9'), ...waiting });
  assert.match(await h.run({ checkAccess: true }), /已发布 0\.2\.9.*审核中 0\.2\.10/);
  assert.deepEqual(h.calls, ['fetchStatus']);
  const testers = harness({ publishedItemRevisionStatus: revision('PUBLISHED_TO_TESTERS') });
  assert.match(await testers.run(), /仅测试人员.*未重复/);
  const unknown = harness({ submittedItemRevisionStatus: revision('unexpected response') });
  assert.doesNotMatch(await unknown.run({ checkAccess: true }), /unexpected response/);
  const invalid = harness({ submittedItemRevisionStatus: revision('PENDING_REVIEW', 'secret') });
  await assert.rejects(invalid.run({ checkAccess: true }), /版本格式无效/);
});

test('下架条目可只读核验，修复仅上传更高版本的草稿，绝不自动送审', async () => {
  const { key: publicKey } = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url)));
  const removed = { takenDown: true, publicKey, publishedItemRevisionStatus: revision('PUBLISHED', '0.1.0') };
  const read = harness(removed);
  assert.match(await read.run({ checkAccess: true }), /已下架/);
  assert.deepEqual(read.calls, ['fetchStatus']);
  const draft = harness(removed, uploaded);
  assert.match(await draft.run({ recoveryDraft: true }), /未提请审核/);
  assert.deepEqual(draft.calls, ['fetchStatus', 'upload']);
  for (const change of [{ takenDown: false }, { publicKey: undefined }, { publicKey: 'YQ==' },
    live, { submittedItemRevisionStatus: revision('PENDING_REVIEW', '0.2.9') }]) {
    const h = harness({ ...removed, ...change });
    await assert.rejects(h.run({ recoveryDraft: true }));
    assert.deepEqual(h.calls, ['fetchStatus']);
  }
});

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
