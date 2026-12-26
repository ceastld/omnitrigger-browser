// 只为弹窗读取当前窗口的活动页，不保存或发送预览内容。
async function activePage(chrome) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tabs.length !== 1 || !Number.isInteger(tabs[0].id) || !Number.isInteger(tabs[0].windowId)) return null;
  const tab = tabs[0];
  if (tab.id < 0 || tab.windowId < 0) return null;
  if (tab.incognito) return { incognito: true };
  if (!tab.url || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return null;
  let url;
  try { url = new URL(tab.url); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return { id: tab.id, windowId: tab.windowId, url: tab.url, title: tab.title || url.hostname,
    host: url.host, groupId: tab.groupId };
}

export async function previewPage(chrome) {
  const page = await activePage(chrome);
  if (page?.groupId >= 0) {
    try { page.group = (await chrome.tabGroups.get(page.groupId)).title; }
    catch { /* 标签组可在读取期间消失，不影响网页本身。 */ }
  }
  return page;
}

export async function isCurrentPage(chrome, preview) {
  if (!preview?.url) return false;
  const current = await activePage(chrome);
  return !!current?.url && current.id === preview.id && current.windowId === preview.windowId &&
    current.url === preview.url;
}

export async function openPrivate(chrome, preview) {
  if (!preview?.url) return 'changed';
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const source = windows.find(w => w.id === preview.windowId && !w.incognito && w.focused);
  if (!source) return 'changed';
  const targets = windows.filter(w => w.incognito && w.type === 'normal' && Number.isInteger(w.id));
  const target = targets.find(w => w.state !== 'minimized') ?? targets[0];
  if (target) {
    const destination = await chrome.windows.get(target.id);
    if (destination?.id !== target.id || destination.type !== 'normal' || !destination.incognito) return 'changed';
  }
  if (!await isCurrentPage(chrome, preview)) return 'changed';

  // 创建操作最多发出一次。未开启无痕访问时，Chrome 可能不返回新窗口对象。
  if (!target) {
    const created = await chrome.windows.create({ incognito: true, focused: true, type: 'normal', url: preview.url });
    return created?.incognito ? 'created' : 'requested';
  }
  const tab = await chrome.tabs.create({ windowId: target.id, url: preview.url, active: true });
  if (tab?.windowId !== target.id || !tab.incognito) return 'requested';
  try {
    const focused = await chrome.windows.update(target.id, { focused: true });
    return focused?.focused ? 'reused' : 'unfocused';
  } catch { return 'unfocused'; }
}
