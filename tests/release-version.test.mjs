import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planVersion, updateVersions } from '../scripts/release-version.mjs';

const paths = ['extension/manifest.json', 'sdk-js/package.json', 'Cargo.toml', 'Cargo.lock', 'third-party/index.json'];
const files = Object.fromEntries(paths.map(path => [path, readFileSync(new URL('../' + path, import.meta.url), 'utf8')]));
const current = JSON.parse(files['extension/manifest.json']).version;

test('显式版本优先，同版本仅在发行内容变化时递增，重跑保持幂等', () => {
  assert.equal(planVersion('0.1.9', undefined, true), '0.1.9');
  assert.equal(planVersion('0.1.9', '0.1.8', true), '0.1.9');
  assert.equal(planVersion('0.1.9', '0.1.9', true), '0.1.10');
  assert.equal(planVersion('0.1.10', '0.1.10', false), null);
  assert.equal(planVersion('1.0.0', '0.1.10', true), '1.0.0');
  assert.throws(() => planVersion('0.1.9', '0.1.10', true), /降级/);
  assert.throws(() => planVersion('1.1.65535', '1.1.65535', true), /上限/);
  for (const bad of ['0.0.0', '0.1.09', '0.1.65536', '0.1.2.3', '1.0.1-beta']) {
    assert.throws(() => planVersion(bad, '0.1.9', true), /无效/);
  }
});

test('仅更新四处项目版本和锁文件摘要，不改依赖，拒绝掩盖不同步的版本或许可索引', () => {
  const target = '2.13.42';
  const updated = updateVersions(files, current, target);
  for (const path of paths.slice(0, 4)) assert.ok(updated[path].includes('"' + target + '"'));
  assert.equal(JSON.parse(updated['third-party/index.json']).cargo_lock_sha256,
    createHash('sha256').update(updated['Cargo.lock']).digest('hex'));
  assert.deepEqual(updateVersions(updated, target, current), files);
  for (const path of paths) {
    const broken = path === 'third-party/index.json' ? files[path].replace('cargo_lock_sha256', 'old_hash')
      : files[path].replace('"' + current + '"', '"9.8.7"');
    assert.throws(() => updateVersions({ ...files, [path]: broken }, current, target), /不一致/);
  }
});
