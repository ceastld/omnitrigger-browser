# Reflex Browser 商店资料

## 更新原条目

从 [GitHub Releases](https://github.com/ceastld/omnitrigger-browser/releases) 获取已发布的扩展 ZIP。自 0.1.9 起文件名以 `Reflex-Browser-Extension-` 开头。更名时按扩展 ID 在[开发者后台](https://chrome.google.com/webstore/devconsole)核对原条目，避免重复创建。

商店 ID 为 `ocebifdpabhodfndkajodapkkacfapcc`，须与 [extension/identity.json](../../extension/identity.json) 一致。修复下架条目时，按[发布说明](../RELEASING.md#下架条目的修复)在原条目处理并检查草稿版本。

- [128 像素图标](../../extension/icons/128.png)已包含在扩展包中。
- [浅色截图](tabs-1280x800.png)和[深色截图](bookmarks-1280x800.png)使用 Chromium 工具栏弹窗、示例网页和模拟本机连接，均为 1280 × 800。
- [小型宣传图](promo-440x280.png)为 440 × 280。
- [隐私说明](https://github.com/ceastld/omnitrigger-browser/blob/main/docs/PRIVACY.md)与[支持入口](https://github.com/ceastld/omnitrigger-browser/issues)。

## 商店描述

在 Chrome 工具栏打开 Reflex Browser（原 OmniTrigger Browser），查看当前网页的标题、域名和标签组。点击「复制链接」可将完整网址写入系统剪贴板，也可以在无痕窗口中打开当前网页，保留原标签页。这两项操作无需安装本机连接器。

想用桌面快捷键切换标签页、整理标签组或搜索书签，可以在 Reflex 的「扩展」中启动浏览器连接器，或从项目发布页安装独立的 Windows 连接器。弹窗会显示连接状态，可以暂停、恢复或重连。使用多个 Chrome 配置时，可为它们分别命名，方便在本机应用中选择。

扩展支持新建无痕窗口。需要复用已有无痕窗口时，可在 Chrome 的扩展详情中单独开启无痕访问。开启后，连接的本机程序也可以读取无痕标签页的网址和标题。无痕窗口不会继承普通窗口的登录状态。

扩展通过 Chrome 原生消息接口与本机程序通信。连接后，同一 Windows 用户下能访问连接器的程序可以请求读取网页标题、网址、网站图标和书签，也可以修改书签或操作标签页。请只使用可信的应用和动作脚本。扩展不会将这些数据上传到开发者服务器。

## 用途和权限说明

单一用途是为用户选用的本机动作提供 Chrome 浏览器操作接口。扩展随包提供方法目录和执行代码，通过 Native Messaging 接收结构化方法名和参数。

| 权限 | 用途 |
| --- | --- |
| `nativeMessaging` | 与已注册的本机连接器建立通信并返回浏览器操作结果。 |
| `tabs` | 通过 chrome.tabs.query 读取标题和网址，显示当前页、复制完整网址或在无痕窗口打开。桌面快捷键还需要在没有点击扩展图标的情况下读取活动页网址，activeTab 无法覆盖这类调用。 |
| `tabGroups` | 在弹窗中显示当前页的标签组名称，并通过本机动作查找、修改和移动标签组。 |
| `bookmarks` | 在本机应用中浏览、搜索、打开和整理书签。 |
| `favicon` | 为当前标签页和书签显示 Chrome 已缓存的网站图标。 |
| `storage` | 保存连接偏好、配置标识、名称和会话状态。 |
| `alarms` | 连接中断时唤醒后台服务并恢复连接。 |

提交时按实际数据流填写隐私和分发信息，注意网页网址、标题、书签与本机程序的共享。审核说明可附上 [Windows 连接器安装步骤](https://github.com/ceastld/omnitrigger-browser#下载与插件安装)，并说明可以在扩展弹窗中确认连接状态、暂停和恢复。
