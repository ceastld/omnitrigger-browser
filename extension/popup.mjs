import { isCurrentPage, openPrivate, previewPage } from './current-tab.mjs';

const $ = selector => document.querySelector(selector);
const name = $('#name');
const save = $('#save');
const toggle = $('#toggle');
const retry = $('#retry');
const settingsNote = $('#settings-note');
const connectionResult = $('#connection-result');
const pageResult = $('#page-result');
const openButton = $('#open-private');
const copyButton = $('#copy-link');

$('#extension-id').textContent = chrome.runtime.id;
$('#version').textContent = 'v' + chrome.runtime.getManifest().version;

function feedback(element, text = '', error = false) {
  element.textContent = text;
  element.dataset.error = String(error);
}

async function askBridge(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (!result) throw new Error('未收到连接器状态，请稍后重试。');
  if (result.error) throw new Error(result.error);
  return result;
}

const views = {
  connected: ['已连接', '本机应用可以使用此浏览器。'],
  connecting: ['连接中', '正在连接本机的浏览器连接器…'],
  disabled: ['已暂停', '本机连接已暂停，仍可使用当前页操作。'],
  disconnected: ['未连接', '请在 Reflex 的「扩展」中启动浏览器连接器。'],
  error: ['连接异常', '请检查本机连接器，或查看安装指南。'],
};

let enabled;
let savedName = '';
let pending = '';
let lastRead = 0;

function updateControls() {
  toggle.disabled = !!pending || enabled === undefined;
  retry.disabled = !!pending;
  name.disabled = enabled === undefined;
  save.disabled = !!pending || name.disabled || !name.value.trim() || name.value.trim() === savedName;
  save.textContent = pending === 'rename' ? '保存中' : '保存';
}

function renderState(phase, detail = '') {
  const [label, description] = views[phase];
  $('#connection').dataset.state = phase;
  $('#state').textContent = label;
  $('#status').textContent = enabled === undefined ? '无法读取扩展状态，请重新读取。' : description;
  const showIssue = phase === 'disconnected' || phase === 'error';
  $('#diagnostics').hidden = !showIssue || !detail;
  $('#diagnostic').textContent = showIssue ? detail : '';
  if (!showIssue) $('#diagnostics').open = false;
  retry.hidden = !showIssue;
  retry.querySelector('span').textContent = enabled === undefined ? '重试' : '重连';
  toggle.hidden = enabled === undefined;
  toggle.querySelector('span').textContent = enabled ? '暂停连接' : '恢复连接';
  toggle.querySelector('use').setAttribute('href', enabled ? '#pause' : '#play');
}

async function refreshConnection() {
  const ticket = ++lastRead;
  try {
    const { status, settings } = await askBridge({ type: 'bridge.status' });
    // A late status read must not roll back an edit or a newer connection event.
    if (ticket !== lastRead) return;
    enabled = settings.bridgeEnabled;
    const phase = !enabled ? 'disabled' : Object.hasOwn(views, status.state) ? status.state : 'error';
    renderState(phase, status.message);
    if (name.value === savedName) name.value = settings.browserName;
    savedName = settings.browserName;
    $('#profile-name').textContent = savedName;
    $('#profile-name').title = savedName;
  } catch (error) {
    if (ticket !== lastRead) return;
    enabled = undefined;
    renderState('error', error.message);
  } finally {
    if (ticket === lastRead) updateControls();
  }
}

async function change(action, values = {}) {
  if (pending) return;
  pending = action;
  lastRead++;
  updateControls();
  const note = action === 'rename' ? settingsNote : connectionResult;
  feedback(note);
  try {
    if (action !== 'refresh') await askBridge({ type: 'bridge.' + action, ...values });
    if (action === 'rename' && name.value.trim() === values.name) {
      name.value = values.name;
      feedback(settingsNote, '名称已保存。');
    }
    await refreshConnection();
  } catch (error) {
    feedback(note, error.message || '操作失败，请重试。', true);
    await refreshConnection();
  } finally {
    pending = '';
    updateControls();
  }
}

toggle.addEventListener('click', () => {
  if (enabled !== undefined) void change('enable', { enabled: !enabled });
});
retry.addEventListener('click', () => void change(enabled === undefined ? 'refresh' : 'reconnect'));
$('#connection-settings').addEventListener('submit', event => {
  event.preventDefault();
  if (!save.disabled) void change('rename', { name: name.value.trim() });
});
name.addEventListener('input', () => {
  const blank = !name.value.trim();
  feedback(settingsNote, blank ? '名称不能为空。' : '', blank);
  updateControls();
});
$('#copy-id').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(chrome.runtime.id);
    feedback(settingsNote, '已复制扩展 ID。');
  } catch {
    feedback(settingsNote, '复制失败，请选中上方 ID 手动复制。', true);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === 'session' && changes.bridgeStatus) ||
      (area === 'local' && (changes.browserName || changes.bridgeEnabled))) void refreshConnection();
});
void refreshConnection();

async function showIncognitoAccess() {
  const label = $('#incognito-status');
  const note = $('#incognito-note');
  try {
    const allowed = await chrome.extension.isAllowedIncognitoAccess();
    label.textContent = allowed ? '无痕访问已开启' : '无痕访问未开启';
    note.textContent = allowed
      ? '已允许复用无痕窗口。连接的本机应用也能读取无痕标签页的标题和网址，可在扩展设置中关闭。'
      : '无需开启无痕访问即可新建无痕窗口。如需复用窗口，请在扩展设置中开启“在无痕模式下启用”。开启后，本机应用也能读取无痕标签页的标题和网址。';
  } catch {
    label.textContent = '无痕状态未知';
    note.textContent = '请在扩展设置中查看无痕访问权限。';
  }
}
$('#incognito-settings').addEventListener('click', async () => {
  try {
    await chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  } catch {
    $('#incognito-note').textContent = '请打开 chrome://extensions，进入 Reflex Browser 的详情页。';
  }
});
void showIncognitoAccess();

// Only one settings pane needs space in the popup at a time.
for (const panel of document.querySelectorAll('details')) {
  panel.addEventListener('toggle', () => {
    if (panel.open) {
      if (panel.closest('.panels')) $('#diagnostics').open = false;
      requestAnimationFrame(() => panel.scrollIntoView({ block: 'nearest' }));
    }
  });
}

let page;
let pageBusy = false;
let sent = false;
let copyTimer;

function resetCopy() {
  clearTimeout(copyTimer);
  copyButton.querySelector('span').textContent = '复制链接';
}

async function showPage() {
  resetCopy();
  $('#actions').hidden = true;
  $('#reload-page').hidden = true;
  $('#group').hidden = true;
  $('#page-site').textContent = '';
  $('#page-title').textContent = '正在读取当前标签页…';
  $('#page-title').removeAttribute('title');
  const icon = $('#favicon');
  icon.hidden = true;
  icon.removeAttribute('src');
  feedback(pageResult);
  page = await previewPage(chrome).catch(() => null);
  if (!page?.url) {
    $('#page-title').textContent = page?.incognito ? '当前页已在无痕窗口中' : '当前页不支持此操作';
    $('#page-site').textContent = '请在普通 HTTP 或 HTTPS 网页中使用';
    $('#reload-page').hidden = !!page?.incognito;
    return;
  }
  $('#page-title').textContent = page.title;
  $('#page-title').title = page.title;
  $('#page-site').textContent = page.host;
  if (page.group) {
    $('#group').textContent = page.group;
    $('#group').hidden = false;
  }

  // Resolve icons through Chrome's local cache only. Never fetch from the site.
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', page.url);
  url.searchParams.set('size', '32');
  icon.onload = () => { if (icon.src === url.href) icon.hidden = false; };
  icon.src = url.href;
  sent = false;
  openButton.disabled = copyButton.disabled = false;
  $('#actions').hidden = false;
}

const outcomes = {
  created: '已在新无痕窗口中打开，原标签页会保留。',
  reused: '已在现有无痕窗口中打开，原标签页会保留。',
  requested: '已发出打开请求，请查看无痕窗口。',
  unfocused: '已打开标签页，请切换到无痕窗口。',
  changed: '标签页或窗口已变化，请重新读取。',
  failed: '无法确认打开结果，请先检查无痕窗口和浏览器策略。',
};

async function actOnPage(action) {
  if (pageBusy || !page?.url || (action === 'open' && sent)) return;
  pageBusy = true;
  resetCopy();
  openButton.disabled = copyButton.disabled = true;
  feedback(pageResult);
  try {
    if (action === 'copy') {
      if (await isCurrentPage(chrome, page)) {
        await navigator.clipboard.writeText(page.url);
        copyButton.querySelector('span').textContent = '复制成功';
        copyTimer = setTimeout(resetCopy, 1800);
        return;
      }
    } else {
      // A lost reply doesn't prove that a window wasn't created.
      sent = true;
      const result = await openPrivate(chrome, page).catch(() => 'failed');
      if (result !== 'changed') {
        feedback(pageResult, outcomes[result], result === 'failed');
        return;
      }
    }
    $('#actions').hidden = true;
    $('#reload-page').hidden = false;
    feedback(pageResult, outcomes.changed, true);
  } catch {
    feedback(pageResult, '未能复制链接，请重新打开弹窗后重试。', true);
  } finally {
    pageBusy = false;
    openButton.disabled = sent;
    copyButton.disabled = false;
  }
}
$('#reload-page').addEventListener('click', () => void showPage());
openButton.addEventListener('click', () => void actOnPage('open'));
copyButton.addEventListener('click', () => void actOnPage('copy'));
void showPage();
