import { openPrivate, previewPage } from './current-tab.mjs';

const status = document.querySelector('#status');
const state = document.querySelector('#state');
const toggle = document.querySelector('#toggle');
const name = document.querySelector('#name');
const profileName = document.querySelector('#profile-name');
const settingsForm = document.querySelector('#connection-settings');
const save = document.querySelector('#save');
const settingsNote = document.querySelector('#settings-note');
let enabled;
let changingConnection = false;
let savedName = '';

document.querySelector('#extension-id').textContent = chrome.runtime.id;

const incognitoStatus = document.querySelector('#incognito-status');
const incognitoNote = document.querySelector('#incognito-note');
async function showIncognitoAccess() {
  try {
    const allowed = await chrome.extension.isAllowedIncognitoAccess();
    incognitoStatus.textContent = allowed ? '已允许无痕访问' : '无痕访问未开启';
    incognitoNote.textContent = allowed
      ? '本机应用也能读取无痕标签页的网址和标题，并复用已有无痕窗口。可在扩展设置中关闭。'
      : '如需复用已有无痕窗口，请在扩展设置中开启“在无痕模式下启用”。开启后，本机应用也能读取无痕标签页的网址和标题。';
  } catch {
    incognitoStatus.textContent = '无痕状态未知';
    incognitoNote.textContent = '请在扩展设置中查看无痕访问权限。';
  }
}

document.querySelector('#incognito-settings').addEventListener('click', async () => {
  try {
    await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  } catch {
    incognitoNote.textContent = '请打开 chrome://extensions，进入 OmniTrigger Browser 的详情页。';
  }
});
void showIncognitoAccess();

const openButton = document.querySelector('#open-private');
const pageTitle = document.querySelector('#page-title');
const pageSite = document.querySelector('#page-site');
const pageResult = document.querySelector('#page-result');

async function showPage() {
  const page = await previewPage(chrome).catch(() => null);
  if (!page?.url) {
    pageTitle.textContent = page?.incognito ? '当前页已在无痕窗口中' : '请在普通 HTTP 或 HTTPS 网页中使用';
    return;
  }
  pageTitle.textContent = page.title;
  pageSite.textContent = [page.host, page.group].filter(Boolean).join(' · ');
  openButton.disabled = false;
  openButton.addEventListener('click', async () => {
    openButton.disabled = true;
    const result = await openPrivate(chrome, page).catch(() => 'failed');
    const outcomes = {
      created: '已新建无痕窗口。',
      reused: '已在已有无痕窗口打开。',
      requested: '已发出打开请求，请查看无痕窗口。',
      unfocused: '已打开标签页，请切换到无痕窗口。',
      changed: '页面或窗口已变化，请重新打开弹窗。',
      failed: '无法确认结果，请检查无痕窗口及浏览器策略。',
    };
    showFeedback(pageResult, outcomes[result], result === 'failed' || result === 'changed');
  }, { once: true });
}
void showPage();

const connectionViews = {
  connected: ['已连接', 'ClipHost 和 OmniTrigger 可以使用此浏览器。'],
  connecting: ['连接中', '正在连接本机 Windows 连接器。'],
  disconnected: ['未连接', '启动本机连接器后，扩展会自动重连。'],
  disabled: ['已暂停', '恢复后，本机应用可再次使用此浏览器。'],
};

function showConnection(phase, message) {
  const [label, description] = connectionViews[phase];
  state.dataset.state = phase;
  state.textContent = label;
  status.textContent = message || description;
}

function showFeedback(element, message, error = false) {
  element.textContent = message;
  element.dataset.error = String(error);
}

async function askBridge(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (!result) throw new Error('无法读取扩展状态，请重新打开弹窗。');
  if (result.error) throw new Error(result.error);
  return result;
}

async function refreshConnection() {
  try {
    const result = await askBridge({ type: 'bridge.status' });
    enabled = result.settings.bridgeEnabled;
    const phase = result.status.state;
    const phaseKnown = Object.hasOwn(connectionViews, phase);
    const diagnostic = !phaseKnown || phase === 'disconnected' ? result.status.message : undefined;
    showConnection(phaseKnown ? phase : 'disconnected', diagnostic);
    profileName.textContent = result.settings.browserName;
    if (name.value === savedName) name.value = result.settings.browserName;
    savedName = result.settings.browserName;
    toggle.textContent = enabled ? '暂停连接' : '恢复连接';
  } catch (error) {
    enabled = undefined;
    showConnection('disconnected', error.message);
  } finally {
    toggle.disabled = changingConnection || enabled === undefined;
  }
}

toggle.addEventListener('click', async () => {
  if (changingConnection || enabled === undefined) return;
  changingConnection = true;
  toggle.disabled = true;
  try {
    await askBridge({ type: 'bridge.enable', enabled: !enabled });
    await refreshConnection();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    changingConnection = false;
    toggle.disabled = enabled === undefined;
  }
});

settingsForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (save.disabled) return;
  const updatedName = name.value.trim();
  if (!updatedName) {
    showFeedback(settingsNote, '请输入浏览器名称。', true);
    return;
  }
  save.disabled = true;
  showFeedback(settingsNote, '');
  try {
    await askBridge({ type: 'bridge.rename', name: updatedName });
    if (name.value.trim() === updatedName) name.value = updatedName;
    await refreshConnection();
    showFeedback(settingsNote, '名称已保存。');
  } catch (error) {
    showFeedback(settingsNote, error.message, true);
  } finally {
    save.disabled = false;
  }
});

name.addEventListener('input', () => showFeedback(settingsNote, ''));
chrome.storage.onChanged.addListener((_, area) => {
  if (area === 'session') void refreshConnection();
});
void refreshConnection();
