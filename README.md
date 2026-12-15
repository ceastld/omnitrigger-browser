# OmniTrigger Browser

本地调用 Chrome API 的 Windows 开发原型。扩展执行真实 `chrome.*`，本地通过持久连接取得原始结果；首先打通书签读取，不依赖 OmniTrigger 动作 UI。

```javascript
import { connect } from './sdk-js/index.mjs';

const browser = await connect(); // 仅一个连接时自动选择；多 profile 时显式指定 profile ID。
try {
  const tree = await browser.chrome.bookmarks.getTree();
  const matches = await browser.chrome.bookmarks.search({ query: 'Rust' });
  console.log(tree.length, matches.length);
} finally {
  browser.close();
}
```

## 当前实现

- MV3 扩展、Native Messaging Host、Windows Named Pipe 桥接服务。
- 通用 `method + args` 调用和 JavaScript `chrome.*` Proxy；Rust 客户端与通用 CLI。
- 请求关联、多 profile 路由、结构化 Chrome 错误、有界并发、断线和超时处理。
- 256 KiB 单帧、最多 32 MiB 完整结果、逐块 ACK 背压，可传输大书签树。
- `bookmarks.*` Promise 方法及其他已验证的 Promise / 同步 API；实际支持目录见 [`extension/api-modes.mjs`](extension/api-modes.mjs)，运行时 `profiles` 返回可用方法。

目前没有事件订阅、callback-only 适配或对象句柄转发。未适配的方法明确报错，不通过重复调用猜测返回模式。桥接不会绕过 Chrome 的权限、上下文或用户手势要求。

## 下载与插件安装

[OmniTrigger Browser 隐私政策](https://ceastld.github.io/omnitrigger/browser-privacy/)说明了数据在浏览器和本机程序之间的流向及控制方式。

ClipHost 的「超级菜单 → 书签 → 扩展安装指南」指向本节。请使用 **0.1.1 或更新的扩展**读取书签和网站图标。

1. 从 [OmniTrigger Browser 0.1.8](https://github.com/ceastld/omnitrigger-browser/releases/tag/v0.1.8) 下载 **OmniTrigger-Browser-Extension-0.1.8.zip**，解压到准备长期保留的本机目录。在要连接的 Chrome 配置里打开「管理扩展程序」，启用「开发者模式」，用「加载已解压的扩展程序」选择包含 manifest.json 的目录。从 0.1.7 起，解压版和商店版共用固定 ID。0.1.6 及以前的解压版使用另一 ID，升级时请先停用旧版，将新版解压到新目录后单独加载。请勿同时启用两份扩展。
   在普通网页点击扩展图标，可查看当前标签页的标题、域名和标签组，点击「在无痕窗口打开当前页」可保留原标签并重新打开网址。这个入口不依赖本机连接器。复用已有无痕窗口需要在 Chrome 中单独允许无痕访问。

2. 启动本机连接器。使用 OmniTrigger 时请升级到 0.3.7 或更高版本，在动作库安装并启动「浏览器连接器」。旧的默认注册会在启动时添加商店版 ID。独立使用 ClipHost 时，在同一 Release 下载并完整解压 Windows 连接器 ZIP，在解压目录打开 PowerShell，执行：

   ~~~powershell
   $id = (Get-Content -Raw .\connector.json | ConvertFrom-Json).extensionId
   .\installer\install.ps1 -ExtensionId $id
   & "$env:LOCALAPPDATA\OmniTriggerBrowser\omnitrigger-browser.exe" serve
   ~~~

   保持连接器运行。点击 Chrome 工具栏中的「OmniTrigger Browser 连接」，确认弹窗显示「已连接」。首次安装后也可重新加载扩展，让它立即重连。
3. 回到 ClipHost，重新打开「超级菜单 → 书签」。同时连接多个浏览器配置时，在书签齿轮菜单选择来源。

扩展通过 Chrome 读取当前配置的书签树和本地缓存的网站图标。已有缓存可离线读取，缺失图标时显示通用书签图标。连接器包内含程序、SDK、注册脚本和许可，无需安装 Rust 或 Node。发行包校验与下载契约见[发布说明](docs/RELEASING.md)。

## 标签页、标签组与无痕窗口

从 0.1.5 起，扩展声明 `tabs` 和 `tabGroups` 权限。连接的本机应用可以读取标签页网址和标题，使用 `tabs.group` 和 `tabs.ungroup` 管理分组，使用 `tabGroups.query/get/update/move` 查找、修改和移动标签组。查询、创建和聚焦窗口使用 `windows.*`，Chrome 不需要单独的 `windows` 权限。升级时如 Chrome 提示新增访问权限，请核对后确认。

默认情况下，本机应用可以请求新建无痕窗口，但看不到其中的标签页，也无法复用已有无痕窗口。若希望复用，请在扩展弹窗展开「标签页、标签组与窗口」，点击「打开扩展设置」，在 Chrome 详情页开启「在无痕模式下启用」。该开关由 Chrome 管理。打开后，同一个本机连接也可以读取无痕标签页的网址和标题以及操作无痕窗口。可随时在原处关闭，切换时扩展会重新连接。

开发者可用 `extension.isAllowedIncognitoAccess` 查询授权状态。调用 `windows.create` 时可传入 `{ incognito: true, url }`。若 Chrome 未返回窗口对象，请勿重试创建。企业策略也可能禁止使用无痕模式。

## 从源码运行

需要 Windows、Rust 1.90 或更新的 MSVC 工具链、PowerShell 7、Chrome 120 或更新版本；JS SDK 和测试需要 Node.js 22 或更新版本。优先在独立的 Chrome profile 试用。扩展不需要 npm 安装或编译。

1. 构建本机程序：

   ```powershell
   cargo build --locked
   ```

2. 打开 Chrome 的 `chrome://extensions`，启用开发者模式，“加载已解压的扩展程序”选择本仓的 `extension` 文件夹，记录页面显示的 32 位扩展 ID。

3. 安装当前用户的 Native Host 注册，将下例 ID 替换为实际 ID：

   ```powershell
   .\installer\install.ps1 -ExtensionId '此处替换为实际扩展ID'
   ```

   脚本构建并复制程序到 `%LOCALAPPDATA%\OmniTriggerBrowser`，写入自身 HKCU 注册项与 `connection.json`。不要求管理员权限；更新时先关闭旧桥接服务和扩展连接。`-SkipBuild` 仅使用本仓 `target\debug` 已构建产物。

4. 保持桥接服务运行，再重新加载扩展或在扩展弹窗启用连接：

   ```powershell
   & "$env:LOCALAPPDATA\OmniTriggerBrowser\omnitrigger-browser.exe" serve
   ```

5. 在另一个终端调用：

   ```powershell
   .\target\debug\omnitrigger-browser.exe profiles
   .\target\debug\omnitrigger-browser.exe call bookmarks.getTree '[]'
   .\target\debug\omnitrigger-browser.exe call bookmarks.search '[{"query":"Rust"}]'
   ```

完整结果以 JSON 输出到 stdout，诊断和错误走 stderr；可通过 PowerShell 保存结果文件。多个 profile 同时连接时，使用 `--profile <browser_instance_id>`；省略时返回目标不明确，不猜测。`--pipe` 用于显式选择测试或开发服务，`--timeout-ms` 默认 10000，最高 60000。

JS SDK 也支持 `connect({ profile, pipe, configPath, timeoutMs })`，详见 [SDK 说明](sdk-js/README.md)。Rust 可通过本 crate 的 `client::BrowserClient` 连接；当前 Rust 客户端每个连接顺序调用，JS 客户端支持并发。

## 运行边界

本机服务默认按当前用户 SID 命名 pipe，DACL 限制为当前用户与 SYSTEM，并拒绝远程客户端。它是同一用户信任范围内的开发工具，不是本机代码沙盒；尚未隔离同一用户的多个 Windows 登录会话。Native Host 校验调用扩展 ID，安装器不覆盖其他位置的同名 host 注册。

桥接服务退出后需要重新启动；扩展会退避重连。每次重新连接产生新会话，正在等待的调用失败，不自动重放。已进入 Chrome 的操作不能由本地超时或取消回滚，断线后的修改结果可能未知。

书签和已缓存的网站图标使用 `bookmarks` 和 `favicon`。扩展还使用 `nativeMessaging`、`storage` 和 `alarms` 维持本机连接，不注入网页，不请求所有站点访问权。示例中的 API 是真实调用，修改类 API 会实际改变所选 profile 数据。

卸载前关闭服务并停用扩展连接，再执行：

```powershell
.\installer\uninstall.ps1
```

卸载器只删除自身注册与指定安装文件，不删除 Chrome profile 或书签。

## 验证

```powershell
cargo fmt --check
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
node --test extension/tests/*.test.mjs tests/*.test.mjs
```

`tests/bridge.integration.test.mjs` 启动真实 Rust bridge 并模拟扩展对端；先运行 `cargo build --locked`，缺少 EXE 时该组会跳过。`tests/extension-sdk.integration.test.mjs` 验证实际扩展 dispatcher 与实际 SDK 的协议交互。两者均不等同真实 Chrome 验证。

本地已在隔离 Chrome 155.0.8059.86 完成真实验证：两条合成书签的整树读取、搜索、子目录、同步与 Promise API、6 个并发请求、760072 字节 Unicode 结果、Chrome 错误及 CLI 读取。同一路径重新加载开发扩展后，新 Native 会话可继续读取。实验 CDP 安装下调用 `runtime.reload()` 会使该测试安装变为 disabled，因此没有将这一条件写成自动恢复已通过；需要显式重新加载开发扩展。

协议、限制与已实现范围见 [PROTOCOL](protocol/PROTOCOL.md)。本项目自身采用 [MIT](LICENSE)，发行依赖通知见 [第三方通知](THIRD_PARTY_NOTICES.md)。发行包为 Windows x64 开发预览版。可查阅[扩展隐私说明](docs/PRIVACY.md)和[商店发布流程](docs/RELEASING.md#chrome-应用商店)。
