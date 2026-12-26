import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readExtensionIdentity } from './extension-identity.mjs';

const api = 'https://chromewebstore.googleapis.com';
const published = new Set(['PUBLISHED', 'PUBLISHED_TO_TESTERS']);

export async function storeAccessToken(env, request = fetch) {
  if (env.CWS_AUTH === 'oidc' && env.CWS_ACCESS_TOKEN) return env.CWS_ACCESS_TOKEN;
  const client = env.CWS_CLIENT_ID?.trim();
  const secret = env.CWS_CLIENT_SECRET?.trim();
  const refresh = env.CWS_REFRESH_TOKEN?.trim();
  if (env.CWS_AUTH !== 'oauth' || !client || !secret || !refresh) {
    throw Error('缺少商店发布授权，请核对发布环境中的密钥。');
  }
  // 仅传给 Google 的令牌端点，不写入命令行、步骤输出或文件。
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({
      grant_type: 'refresh_token', client_id: client, client_secret: secret, refresh_token: refresh,
    }),
  });
  if (!response.ok) throw Error(`Google OAuth 刷新失败（HTTP ${response.status}），请核对客户端和刷新令牌。`);
  const { access_token: token } = await response.json();
  if (typeof token !== 'string' || !token.trim()) throw Error('Google OAuth 未返回访问令牌。');
  return token;
}

function versionNumber(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+){0,3}$/.test(value)) throw Error('商店版本格式无效。');
  const parts = value.split('.').map(Number);
  if (parts.some(n => n > 65535)) throw Error('商店版本号超过限制。');
  while (parts.length < 4) parts.push(0);
  return parts.reduce((n, part) => n * 65536n + BigInt(part), 0n);
}

function versions(revision) {
  const channels = revision?.distributionChannels;
  if (!Array.isArray(channels) || !channels.length) throw Error('无法核对商店版本，请查看开发者后台。');
  return channels.map(channel => versionNumber(channel.crxVersion));
}

function describeRevision(revision) {
  if (!revision) return '无';
  const states = new Map([
    ['PUBLISHED', '已发布'], ['PUBLISHED_TO_TESTERS', '仅测试人员'],
    ['PENDING_REVIEW', '审核中'], ['STAGED', '待发布'],
    ['REJECTED', '已拒绝'], ['CANCELLED', '已取消'],
  ]);
  const label = states.get(revision.state) ?? '状态未知';
  if (!revision.distributionChannels?.length) return label;
  versions(revision); // 只输出经过校验的版本号，避免将原始 API 响应写入日志。
  const numbers = new Set(revision.distributionChannels.map(channel => channel.crxVersion));
  return label + ' ' + [...numbers].join('、');
}

export async function publishExtension({ publisher, token, version, zip, sha256, checkAccess = false, recoveryDraft = false }, request = fetch, sleep = delay) {
  const { extensionId, publicKeySha256 } = readExtensionIdentity();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(publisher ?? '') || !token) throw Error('缺少有效的发布者身份或商店授权。');
  if (createHash('sha256').update(zip).digest('hex') !== sha256) throw Error('待上传 ZIP 的摘要已变化。');
  const target = versionNumber(version);
  const name = `publishers/${publisher}/items/${extensionId}`;

  async function call(method, body, contentType) {
    const path = method === 'upload' ? '/upload/v2/' : '/v2/';
    const headers = { Authorization: `Bearer ${token}` };
    if (contentType) headers['Content-Type'] = contentType;
    const response = await request(`${api}${path}${name}:${method}`, {
      headers, method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(45000),
    });
    // 不输出 API 原始正文、授权头或第三方错误文本。
    if (method === 'fetchStatus' && [403, 404].includes(response.status)) {
      throw Error(`商店条目 ${extensionId} 访问失败（HTTP ${response.status}）。请核对发布者权限、首次上传和商店分配的 ID。`);
    }
    if (!response.ok) throw Error(`商店 ${method} 返回 HTTP ${response.status}，请在后台核对条目、授权及审核状态。`);
    const result = await response.json();
    if (result.name !== name || result.itemId !== extensionId) throw Error('商店返回了其他扩展的身份。');
    return result;
  }

  const before = await call('fetchStatus');
  if (before.publicKey) {
    const key = before.publicKey.replace(/-----[^-]+-----|\s/g, '');
    if (createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex') !== publicKeySha256) {
      throw Error('商店公钥与 Native Host 绑定的扩展身份不符。');
    }
  }
  if (checkAccess) {
    const verified = '已确认商店条目读取权限及扩展身份，未上传或提交。';
    if (before.takenDown) return verified + '条目已下架，须在后台修正后重新送审。';
    return verified + '当前版本（' + describeRevision(before.publishedItemRevisionStatus) +
      '），提交版本（' + describeRevision(before.submittedItemRevisionStatus) + '）。';
  }
  if (recoveryDraft) {
    if (before.takenDown !== true || !before.publicKey) throw Error('修复草稿仅用于已核对商店公钥的下架条目。');
  } else if (before.takenDown) {
    throw Error('商店已下架此条目，请先在开发者后台处理。');
  }
  if (before.lastAsyncUploadState === 'IN_PROGRESS') throw Error('上一次商店上传尚未完成。');
  const live = before.publishedItemRevisionStatus;
  if (live) {
    const current = versions(live);
    if (current.some(v => v > target)) throw Error('商店已有更高版本，拒绝降级。');
    if (recoveryDraft && current.includes(target)) throw Error('修复草稿须使用比下架版本更高的版本号。');
    if (published.has(live.state) && current.includes(target)) {
      return '该版本' + describeRevision(live) + '，未重复上传。';
    }
  }
  const pending = before.submittedItemRevisionStatus;
  if (pending && !['REJECTED', 'CANCELLED'].includes(pending.state)) {
    if (pending.state === 'PENDING_REVIEW' && versions(pending).every(v => v === target)) {
      return '该版本正在审核，未重复提交。';
    }
    throw Error('商店已有其他提交或待发布版本，请先在后台核对。');
  }

  const uploaded = await call('upload', zip, 'application/zip');
  if (uploaded.crxVersion && uploaded.crxVersion !== version) throw Error('商店识别的上传版本不一致。');
  let state = uploaded.uploadState;
  if (state === 'SUCCEEDED' && !uploaded.crxVersion) throw Error('商店未确认上传版本。');
  // 异步上传完成时 fetchStatus 只返回状态，不提供未提交草稿的版本。
  for (let poll = 0; state === 'IN_PROGRESS' && poll < 36; poll++) {
    await sleep(5000);
    state = (await call('fetchStatus')).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw Error('未确认上传完成，未提交审核。');
  if (recoveryDraft) return '已上传下架修复草稿，未提请审核。请在开发者后台核对版本和修复内容后送审。';

  const submission = await call('publish', JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }), 'application/json');
  if (submission.state !== 'PENDING_REVIEW' && !published.has(submission.state)) {
    throw Error('商店未确认提交审核或发布，请查看开发者后台。');
  }
  for (let poll = 0; poll < 6; poll++) {
    if (poll) await sleep(3000);
    const after = await call('fetchStatus');
    const current = after.publishedItemRevisionStatus;
    const review = after.submittedItemRevisionStatus;
    if (published.has(current?.state) && versions(current).includes(target)) {
      return current.state === 'PUBLISHED' ? '商店已发布。' : '商店已向测试人员发布。';
    }
    if (review?.state === 'PENDING_REVIEW' && versions(review).every(v => v === target)) {
      return '已提交商店审核，审核通过后按现有可见范围自动发布。';
    }
  }
  throw Error('已调用发布接口，但尚未读回该版本。请核对商店状态，勿重复提交。');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  try {
    if (!/^v\d+\.\d+\.\d+$/.test(env.RELEASE_TAG)) throw Error('发行标签无效。');
    if (!['check', 'submit'].includes(env.CWS_OPERATION)) throw Error('必须明确指定商店操作。');
    const version = env.RELEASE_TAG.slice(1);
    const zip = readFileSync(join(env.RUNNER_TEMP, 'chrome-store', 'extension.zip'));
    const result = await publishExtension({
      publisher: env.CWS_PUBLISHER_ID, token: await storeAccessToken(env), version, zip,
      sha256: env.EXTENSION_SHA256, checkAccess: env.CWS_OPERATION === 'check',
      recoveryDraft: env.CWS_RECOVERY_TAG === env.RELEASE_TAG,
    });
    const message = `Reflex Browser v${version}：${result}`;
    console.log(message);
    appendFileSync(env.GITHUB_STEP_SUMMARY, message + '\n');
  } catch (error) {
    console.error(error instanceof TypeError || error instanceof SyntaxError ? '商店连接或回执异常，请查看后台状态。' : error.message);
    process.exitCode = 1;
  }
}
