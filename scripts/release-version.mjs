import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha256 = text => createHash('sha256').update(text).digest('hex');
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parts(version) {
  if (typeof version !== 'string' || !semver.test(version) || version === '0.0.0' ||
      version.split('.').some(n => Number(n) > 65535)) throw Error('无效的扩展发行版本。');
  return version.split('.').map(Number);
}

export function planVersion(current, latest, changed) {
  const next = parts(current);
  if (!latest) return current;
  const previous = parts(latest);
  for (let i = 0; i < 3; i++) {
    if (next[i] < previous[i]) throw Error('仓库版本低于最新发行标签，拒绝降级。');
    if (next[i] > previous[i]) return current;
  }
  if (!changed) return null;
  if (next[2] === 65535) throw Error('补丁版本已达上限，请手动递增次版本。');
  next[2]++;
  return next.join('.');
}

// 仅替换本项目的版本和锁文件摘要，避免重排依赖、改写换行或掩盖许可索引过期。
export function updateVersions(files, from, to) {
  parts(from);
  parts(to);
  const result = {};
  function replace(path, pattern, expected = from, value = to) {
    const matches = [...files[path].matchAll(pattern)];
    if (matches.length !== 1 || matches[0][2] !== expected) throw Error(path + ' 与当前发行信息不一致。');
    result[path] = files[path].replace(pattern, (_, prefix) => prefix + value);
  }
  for (const path of ['extension/manifest.json', 'sdk-js/package.json']) {
    replace(path, /^( *"version": *")([^"]+)(?=")/gm);
  }
  replace('Cargo.toml', /^(\[package\]\r?\nname = "reflex-browser"\r?\nversion = ")([^"]+)(?=")/gm);
  replace('Cargo.lock', /^(\[\[package\]\]\r?\nname = "reflex-browser"\r?\nversion = ")([^"]+)(?=")/gm);
  replace('third-party/index.json', /^( *"cargo_lock_sha256": *")([a-f0-9]+)(?=")/gm,
    sha256(files['Cargo.lock']), sha256(result['Cargo.lock']));
  return result;
}

function main() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const tag = git('tag', '--sort=-version:refname', '--list', 'v*')
    .split('\n').find(t => semver.test(t.slice(1)));
  if (tag) git('merge-base', '--is-ancestor', tag, 'HEAD');
  const inventory = 'release/extension-files.json';
  const filesInZip = JSON.parse(readFileSync(inventory, 'utf8'));
  const changed = !tag || git('diff', '--name-only', tag, 'HEAD', '--',
    inventory, ...filesInZip.map(name => 'extension/' + name));
  const paths = ['extension/manifest.json', 'sdk-js/package.json', 'Cargo.toml', 'Cargo.lock', 'third-party/index.json'];
  const files = Object.fromEntries(paths.map(path => [path, readFileSync(path, 'utf8')]));
  const current = JSON.parse(files['extension/manifest.json']).version;
  const target = planVersion(current, tag?.slice(1), changed);
  if (!target) return;
  const updated = updateVersions(files, current, target);
  if (target !== current) {
    for (const [path, text] of Object.entries(updated)) writeFileSync(path, text);
  }
  console.log(target);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
