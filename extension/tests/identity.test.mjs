import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deriveExtensionIdentity, readExtensionIdentity, verifyExtensionIdentity } from '../../scripts/extension-identity.mjs';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const identity = JSON.parse(readFileSync(new URL('../identity.json', import.meta.url), 'utf8'));

test('Reflex Browser 名称、版本、固定商店身份与权限保持一致', () => {
  const sdk = JSON.parse(readFileSync(new URL('../../sdk-js/package.json', import.meta.url), 'utf8'));
  const cargo = readFileSync(new URL('../../Cargo.toml', import.meta.url), 'utf8');
  const popup = readFileSync(new URL('../popup.html', import.meta.url), 'utf8');
  assert.equal(manifest.name, 'Reflex Browser');
  assert.equal(manifest.action.default_title, manifest.name);
  assert.ok(popup.includes(`<title>${manifest.name}</title>`));
  assert.equal(sdk.name, '@reflex/browser');
  assert.equal(sdk.version, manifest.version);
  assert.ok(cargo.includes(`[package]\nname = "reflex-browser"\nversion = "${manifest.version}"`));
  assert.equal(identity.extensionId, 'ocebifdpabhodfndkajodapkkacfapcc');
  assert.deepEqual(manifest.permissions, ['nativeMessaging', 'tabs', 'tabGroups', 'bookmarks', 'favicon', 'storage', 'alarms']);
  assert.equal(manifest.host_permissions, undefined);
});

test('工具栏和商店图标均为对应尺寸的 PNG', () => {
  for (const size of [16, 32, 48, 128]) {
    assert.equal(manifest.icons[size], `icons/${size}.png`);
    const bytes = readFileSync(new URL('../' + manifest.icons[size], import.meta.url));
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
});

test('公开公钥派生的扩展 ID 与固定身份一致，和安装目录无关', () => {
  assert.deepEqual(readExtensionIdentity(), identity);
  assert.deepEqual(deriveExtensionIdentity(manifest.key), identity);
  assert.match(identity.extensionId, /^[a-p]{32}$/);
  assert.match(identity.publicKeySha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(verifyExtensionIdentity({ ...manifest, name: '另一个目录下的相同扩展' }, identity), identity);
});

test('拒绝改动 ID、公钥摘要或身份字段，避免发布静默更换身份', () => {
  assert.throws(() => verifyExtensionIdentity(manifest, { ...identity, extensionId: 'a'.repeat(32) }), /不匹配/);
  assert.throws(() => verifyExtensionIdentity(manifest, { ...identity, publicKeySha256: '0'.repeat(64) }), /不匹配/);
  assert.throws(() => verifyExtensionIdentity(manifest, { ...identity, privateKey: '不能存储' }), /格式无效/);
  assert.throws(() => verifyExtensionIdentity({ ...manifest, key: undefined }, identity), /base64/);
});

test('拒绝非公钥、无效 DER 和非规范 base64', () => {
  for (const value of ['', null, 'not base64', 'aGVsbG8=', '-----BEGIN PRIVATE KEY-----', manifest.key + '\n', manifest.key + '=']) {
    assert.throws(() => deriveExtensionIdentity(value));
  }
  assert.throws(() => deriveExtensionIdentity(Buffer.concat([Buffer.from(manifest.key, 'base64'), Buffer.from([0])]).toString('base64')), /规范/);
});
