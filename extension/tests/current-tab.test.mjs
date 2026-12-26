import test from 'node:test';
import assert from 'node:assert/strict';
import { isCurrentPage, openPrivate, previewPage } from '../current-tab.mjs';

const url = 'https://example.org/path?a=1&b=2#anchor';
const privateWindow = { type: 'normal', incognito: true, id: 3 };
function fixture(...targets) {
  const writes = [];
  const tab = { url, title: '示例网页', groupId: 11, id: 5, windowId: 7, incognito: false };
  const source = { type: 'normal', id: 7, incognito: false, focused: true };
  const api = {
    tabs: {
      async query(options) {
        assert.deepEqual(options, { active: true, currentWindow: true });
        return [tab];
      },
      async create(options) { writes.push(options); return { ...options, incognito: true }; },
    },
    tabGroups: { async get(id) { assert.equal(id, 11); return { title: '工作' }; } },
    windows: {
      async getAll(options) { assert.deepEqual(options, { windowTypes: ['normal'] }); return [source, ...targets]; },
      async get(id) { return targets.find(w => w.id === id); },
      async create(options) { writes.push(options); return privateWindow; },
      async update(id, options) { writes.push({ id, ...options }); return { id, ...options }; },
    },
  };
  return { tab, source, writes, api };
}

test('弹窗读取当前页标题、主机和标签组，保留完整网址并新建无痕窗口', async () => {
  const { api, writes } = fixture();
  const page = await previewPage(api);
  assert.equal(page.title, '示例网页');
  assert.equal(page.host, 'example.org');
  assert.equal(page.group, '工作');
  assert.equal(await openPrivate(api, page), 'created');
  assert.deepEqual(writes, [{ url, incognito: true, focused: true, type: 'normal' }]);
});

test('优先复用可见无痕窗口并聚焦，聚焦失败也不重复创建', async () => {
  for (const failed of [false, true]) {
    const { api, writes } = fixture({ ...privateWindow, id: 1, state: 'minimized' }, privateWindow);
    if (failed) api.windows.update = async () => { throw Error('关闭'); };
    assert.equal(await openPrivate(api, await previewPage(api)), failed ? 'unfocused' : 'reused');
    assert.deepEqual(writes, [{ windowId: 3, active: true, url }, ...(failed ? [] : [{ id: 3, focused: true }])]);
  }
});

test('浏览器不返回新无痕窗口时仅说明已请求，不重发', async () => {
  const { api, writes } = fixture();
  api.windows.create = async options => { writes.push(options); };
  assert.equal(await openPrivate(api, await previewPage(api)), 'requested');
  assert.equal(writes.length, 1);
});

test('内置页、凭据、缺少网址、正在导航和已有无痕标签均不打开', async () => {
  for (const change of [{ url: 'chrome://settings' }, { url: 'file:///test' }, { url: undefined }, { id: -1 }, { windowId: -1 },
    { url: 'https://user:password@example.org/' }, { incognito: true }, { pendingUrl: 'https://example.com/' }]) {
    const { api, tab, writes } = fixture();
    Object.assign(tab, change);
    const page = await previewPage(api);
    assert.equal(page?.url, undefined);
    assert.equal(await openPrivate(api, page), 'changed');
    assert.deepEqual(writes, []);
  }
});

test('复制前重新确认页面身份，地址、窗口、加载状态和隐私状态变化均拒绝', async () => {
  for (const update of [{ url: url + '2' }, { id: 6 }, { windowId: 8 }, { incognito: true },
    { pendingUrl: 'https://example.org/next' }]) {
    const { api, tab, writes } = fixture();
    const preview = await previewPage(api);
    assert.equal(await isCurrentPage(api, preview), true);
    Object.assign(tab, update);
    assert.equal(await isCurrentPage(api, preview), false);
    assert.deepEqual(writes, []);
  }
});

test('预览后页面、焦点或目标窗口变化时停止，不向普通窗口写入', async () => {
  for (const change of ['focus', 'target', 'url', 'tab']) {
    const { api, source, tab, writes } = fixture(privateWindow);
    const page = await previewPage(api);
    if (change === 'focus') source.focused = false;
    if (change === 'target') api.windows.get = async () => ({ ...privateWindow, incognito: false });
    if (change === 'url') tab.url += '2';
    if (change === 'tab') tab.id++;
    assert.equal(await openPrivate(api, page), 'changed');
    assert.deepEqual(writes, []);
  }
});
