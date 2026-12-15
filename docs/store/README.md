# OmniTrigger Browser 商店资料

## 更新原条目

从 [GitHub Releases](https://github.com/ceastld/omnitrigger-browser/releases) 下载 0.1.8 或更新版本的扩展 ZIP，文件名以 `OmniTrigger-Browser-Extension-` 开头。核对[开发者后台](https://chrome.google.com/webstore/devconsole)中是否已有同名条目。已有条目时只更新原条目。

商店 ID 为 `ocebifdpabhodfndkajodapkkacfapcc`，须与 [extension/identity.json](../../extension/identity.json) 一致。修复下架条目时，按[发布说明](../RELEASING.md#下架条目的修复)在原条目处理并检查草稿版本。

- [128 像素图标](../../extension/icons/128.png)已包含在扩展包中。
- [浅色截图](tabs-1280x800.png)和[深色截图](bookmarks-1280x800.png)使用扩展弹窗、示例连接状态和通用浏览器名称生成，均为 1280 × 800。
- [小型宣传图](promo-440x280.png)为 440 × 280。
- [隐私说明](https://ceastld.github.io/omnitrigger/browser-privacy/)与[支持入口](https://github.com/ceastld/omnitrigger-browser/issues)。

## 商店描述

在普通网页打开扩展弹窗，就能查看网页标题、域名和所属标签组，点击「在无痕窗口打开当前页」即可保留原标签并重新打开网址。这个入口无需安装本机连接器。通过 OmniTrigger Browser，你可以在本机应用中查找书签、打开当前网页、切换标签页，或按需要整理标签组和窗口。

请先安装并启动 OmniTrigger 的浏览器连接器，再打开扩展弹窗确认已连接。如果同时使用多个 Chrome 配置，可以分别命名，方便在本机应用中选择。随时可以在弹窗中暂停或恢复连接。

扩展支持新建无痕窗口。需要复用已有无痕窗口时，可在 Chrome 的扩展详情中单独开启无痕访问。开启后，连接的本机程序也可以读取无痕标签页的网址和标题。

本机动作需要配套的 Windows 本机连接器。请只使用可信的应用和动作脚本。

## 用途和权限说明

单一用途是为用户选用的本机动作提供 Chrome 浏览器操作接口。扩展随包提供方法目录和执行代码，通过 Native Messaging 接收结构化方法名和参数。

| 权限 | 用途 |
| --- | --- |
| `nativeMessaging` | 与已注册的本机连接器建立通信并返回浏览器操作结果。 |
| `tabs` | 通过 chrome.tabs.query 读取标题和网址，显示当前页并在无痕窗口打开。桌面快捷键还需要在没有点击扩展图标的情况下读取活动页网址，activeTab 无法覆盖这类调用。 |
| `tabGroups` | 在弹窗中显示当前页的标签组名称，并通过本机动作查找、修改和移动标签组。 |
| `bookmarks` | 在本机应用中浏览、搜索、打开和整理书签。 |
| `favicon` | 为书签显示 Chrome 已缓存的网站图标。 |
| `storage` | 保存连接偏好、配置标识、名称和会话状态。 |
| `alarms` | 连接中断时唤醒后台服务并恢复连接。 |

提交时按实际数据流填写隐私和分发信息，注意网页网址、标题、书签与本机程序的共享。审核说明可附上 [Windows 连接器安装步骤](https://github.com/ceastld/omnitrigger-browser#下载与插件安装)，并说明可以在扩展弹窗中确认连接状态、暂停和恢复。
