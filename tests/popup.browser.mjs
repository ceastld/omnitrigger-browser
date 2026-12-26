// Run explicitly with Playwright's Chromium. No daily browser, native connector or clipboard.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
const { extensionId } = JSON.parse(readFileSync('extension/identity.json', 'utf8'));
const output = resolve('.local', 'popup-check');
mkdirSync(output, { recursive: true });
const dir = mkdtempSync(join(output, 'extension-'));

// The native transport is replaced before loading the production service worker.
// The release package has an explicit file list and never contains this fixture.
function fixture() {
  for (const file of ['background.mjs', 'current-tab.mjs', 'api-modes.mjs', 'rpc.mjs',
    'popup.html', 'popup.mjs', 'popup.css', 'identity.json', 'icons']) {
    cpSync(join('extension', file), join(dir, file), { recursive: true });
  }
  manifest.background.service_worker = 'fixture.mjs';
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'fixture.mjs'), "import './port.mjs'; import './background.mjs';");
  writeFileSync(join(dir, 'port.mjs'), `
    function event() {
      const listeners = [];
      return {
        addListener(fn) { listeners.push(fn); },
        fire(message) { for (const fn of listeners) fn(message); }
      };
    }
    function fake(host) {
      if (host !== 'com.omnitrigger.browser') throw Error('Unexpected native host');
      if (globalThis.offline) throw Error('Specified native messaging host not found.');
      const onMessage = event(), onDisconnect = event();
      globalThis.drop = () => onDisconnect.fire();
      return {
        onMessage, onDisconnect, disconnect() {},
        postMessage(message) {
          if (message.type === 'hello') queueMicrotask(() => onMessage.fire({v:1,type:'hello',ok:true}));
        },
      };
    }
    chrome.runtime.connectNative = fake;
    if (chrome.runtime.connectNative !== fake) throw Error('Mock transport unavailable');
  `);
}

async function until(condition, message) {
  for (let i = 0; i < 80; i++) {
    if (await condition()) return;
    await sleep(60);
  }
  throw Error('Timeout: ' + message);
}

// A toolbar popup is a separate Chromium target, not a normal page in context.pages().
async function openPopup(worker, cdp) {
  await worker.evaluate(() => chrome.action.openPopup());
  let target;
  await until(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    target = targetInfos.find(t => t.url === 'chrome-extension://' + extensionId + '/popup.html');
    return target;
  }, 'toolbar popup');
  const { sessionId } = await cdp.send('Target.attachToTarget', {targetId: target.targetId, flatten: false});
  let nextId = 0;
  function send(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      function cleanup() {
        clearTimeout(timer);
        cdp.off('Target.receivedMessageFromTarget', listener);
      }
      function listener(event) {
        if (event.sessionId !== sessionId) return;
        const reply = JSON.parse(event.message);
        if (reply.id !== id) return;
        cleanup();
        if (reply.error) reject(Error(reply.error.message));
        else resolve(reply.result);
      }
      const timer = setTimeout(() => { cleanup(); reject(Error('Timeout: ' + method)); }, 5000);
      cdp.on('Target.receivedMessageFromTarget', listener);
      const message = JSON.stringify({ id, method, params });
      cdp.send('Target.sendMessageToTarget', { sessionId, message }).catch(error => { cleanup(); reject(error); });
    });
  }
  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? 'Popup error');
    return reply.result.value;
  }
  const wait = expression => until(() => evaluate(expression), expression);
  const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  async function capture(name, theme = 'light') {
    await send('Emulation.setEmulatedMedia', {features: [
      {name: 'prefers-color-scheme', value: theme}, {name: 'prefers-reduced-motion', value: 'reduce'},
    ]});
    await sleep(250); // Let Chrome resize the popup after the panel changes.
    const [width, height, content, text] = await evaluate(
      '[innerWidth, innerHeight, document.documentElement.scrollWidth, document.body.innerText]');
    assert.ok(width >= 380 && width <= 398 && content <= width, 'Unexpected popup width: ' + width);
    assert.ok(height <= 600);
    assert.doesNotMatch(text, /OmniTrigger|fixtures#|#two/);
    const { data } = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(output, name + '.png'), Buffer.from(data, 'base64'));
    console.log(name, width, height);
  }
  return {evaluate, wait, click, capture};
}

async function run(context) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', {timeout: 10000});
  assert.ok(worker.url().startsWith('chrome-extension://' + extensionId + '/'));
  await until(() => worker.evaluate(async () =>
    (await chrome.storage.session.get('bridgeStatus')).bridgeStatus?.state === 'connected'), 'mock handshake');
  await context.route('**/*', route => route.request().url().startsWith('https://demo.invalid/')
    ? route.fulfill({contentType: 'text/html', body: '<meta charset="utf-8"><title>Reflex 使用指南 · 浏览器动作</title>'})
    : route.abort());
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto('https://demo.invalid/home?q=fixtures#one');
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
    const group = await chrome.tabs.group({tabIds:[tab.id]});
    await chrome.tabGroups.update(group, {title:'项目资料', color:'blue'});
  });
  const cdp = await context.newCDPSession(page);
  const { evaluate, wait, click, capture } = await openPopup(worker, cdp);
  await wait(`document.querySelector('#state')?.textContent === '已连接' && !document.querySelector('#actions').hidden`);
  assert.equal(await evaluate("document.querySelector('#group').textContent"), '项目资料');
  assert.equal(await evaluate("document.querySelector('#page-site').textContent"), 'demo.invalid');
  assert.equal(await worker.evaluate(() => chrome.action.getTitle({})), 'Reflex Browser');
  await capture('light');
  await capture('dark', 'dark');

  await evaluate(`Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async value => { window.copied = value; }}
  }); true`);
  await click('#copy-link');
  await wait("window.copied === 'https://demo.invalid/home?q=fixtures#one'");
  await wait("document.querySelector('#copy-link span').textContent === '复制成功'");
  await click('#profile summary');
  await capture('settings');
  await click('#copy-id');
  await wait('window.copied === chrome.runtime.id');
  await evaluate(`document.querySelector('#name').value = '工作 · Chrome';
    document.querySelector('#name').dispatchEvent(new Event('input')); true`);
  await click('#toggle');
  await wait("document.querySelector('#state').textContent === '已暂停' && !document.querySelector('#save').disabled");
  assert.equal(await evaluate("document.querySelector('#name').value"), '工作 · Chrome');
  await click('#save');
  await wait("document.querySelector('#profile-name').textContent === '工作 · Chrome' && !document.querySelector('#toggle').disabled");
  assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('bridgeEnabled')).bridgeEnabled), false);
  await capture('paused');
  await click('#toggle');
  await wait("document.querySelector('#state').textContent === '已连接'");
  await click('#permissions summary');
  await capture('permissions', 'dark');
  await click('#permissions summary');

  await page.evaluate(() => history.pushState(null, '', '#two'));
  await click('#copy-link');
  await wait("!document.querySelector('#reload-page').hidden");
  assert.equal(await evaluate('window.copied'), extensionId);
  await click('#reload-page');
  await wait("!document.querySelector('#actions').hidden");
  await click('#copy-link');
  await wait("window.copied.endsWith('#two')");

  await worker.evaluate(() => { globalThis.offline = true; globalThis.drop(); });
  await wait("!document.querySelector('#retry').hidden");
  await capture('disconnected');
  await worker.evaluate(() => { globalThis.offline = false; });
  await click('#retry');
  await wait("document.querySelector('#state').textContent === '已连接'");

  // Verify one user request even when the incognito window API returns no object.
  await evaluate(`window.requests = 0;
    chrome.windows.create = async options => { if (options.incognito) ++window.requests; };
    true`);
  await click('#open-private');
  await wait("document.querySelector('#page-result').textContent.includes('已发出')");
  await click('#open-private');
  assert.equal(await evaluate('window.requests'), 1);
  assert.equal(await evaluate("document.querySelector('#open-private').disabled"), true);

  await evaluate("chrome.tabs.query = async () => [{id: 1, windowId: 2, url:'chrome://settings/'}]; true");
  await click('#copy-link');
  await wait("!document.querySelector('#reload-page').hidden");
  await click('#reload-page');
  await wait("document.querySelector('#page-title').textContent === '当前页不支持此操作'");
  assert.equal(await evaluate("document.querySelector('#actions').hidden"), true);
  await capture('restricted');
}

fixture();
try {
  const context = await chromium.launchPersistentContext('', {
    executablePath: process.env.CHROMIUM_EXECUTABLE || chromium.executablePath(),
    headless: true, viewport: { width: 1280, height: 920 },
    args: ['--disable-sync', '--disable-background-networking', '--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try { await run(context); } finally { await context.close(); }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('Reflex Browser popup passed');
