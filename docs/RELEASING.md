# Reflex Browser 扩展与连接器发布

扩展和 Windows 本机连接器分别打包，由同一版本标签发布到 GitHub Releases。Reflex 按插件安装连接器，Chrome 扩展由浏览器单独安装。完成[商店配置](#chrome-应用商店)后，新版本合入 `main` 时自动检查、打标签、公开 GitHub Release，并将同一份扩展 ZIP 提交给 Chrome 应用商店。

## 检查和产物

`.github/workflows/ci.yml` 在分支推送与 PR 上运行 Windows 检查，发布流程也复用它：

- Rust 1.90.0 的格式、测试、Clippy 和真实桥接服务构建。
- Node.js 22 的扩展、SDK 与跨进程 bridge 测试；缺少真实 EXE 或测试出现 skipped 项会失败。
- 锁定的 Windows 正常/构建依赖许可核验与扩展打包检查。

推送到 `main` 后，`.github/workflows/release.yml` 按[打包清单](../release/extension-files.json)比较最新版本标签和当前提交。只有文档、测试或扩展包以外的改动时跳过发行。手动运行默认只生成 Actions artifact。也支持直接推送 `v<版本>` 标签。每次发布包含四份发行资产。

扩展包内容变化且未升版时，工作流递增补丁号，同步 Cargo、扩展、SDK 和许可索引，以普通快进提交写回 `main`。已显式升版时使用指定版本。检查与打包固定到相同的提交，随后仅当该提交仍是主分支顶端时才创建标签。流程不依赖机器人推送触发新工作流。

| 文件 | 内容 |
| --- | --- |
| `Reflex-Browser-Extension-<版本>.zip` | ZIP 根包含扩展 manifest 和运行资源；不含测试、SDK、Native Host 或本机配置。 |
| `OmniTrigger-Browser-Connector-<版本>-windows-x86_64.zip` | 两个 Windows EXE、SDK、无需 Cargo 的安装注册脚本、连接器元数据与完整许可。 |
| `release-manifest.json` | schema/协议/版本、固定版本下载 URL、大小与 SHA-256。 |
| `SHA256SUMS.txt` | 两个 ZIP 与发行清单的 SHA-256。 |

发布作业先创建预发布草稿，上传后再下载资产并校验字节，全部一致才公开为预览版，不设为 Latest。同一版本已有 Release（含草稿）时拒绝覆盖；只有明确 HTTP 404 才按不存在处理，认证、权限与网络错误均停止。创建草稿和公开前分别通过 GitHub REST 解析轻量或带注释标签，确认其最终提交仍与打包作业的真实 HEAD 一致，避免构建途中移动标签后错发资产。

检查和打包只需 `contents: read`，只有 GitHub 发布作业有 `contents: write`。第三方 Actions 固定到已核对的提交 SHA。

## 本地打包

需要 PowerShell 7、Node.js 22、Windows x64 MSVC Rust 工具链和锁定依赖，运行：

```powershell
.\scripts\package-extension.ps1
.\scripts\package-windows.ps1 -Repository ceastld/omnitrigger-browser
```

Windows 脚本通过 Cargo 本次构建回执定位 EXE，不假定 `target` 目录位置。程序使用独立 Release 配置缩小体积；每个 ZIP 在写入后核验条目与解压后字节哈希。包内第三方文件严格取自锁文件对应的 `third-party/index.json`，不把旧目录额外文件带入发行包。发布流程还会解包连接器，用仅含系统目录的 PATH 验证无需 Cargo/Node 的安装、SDK/许可完整性及未提供扩展 ID 时不抢占注册。

产物默认位于 `dist`。脚本输出两个 ZIP 的精确字节数和两个 EXE 的未压缩大小，可用这组实际数值决定主程序是否需要内置；按需插件安装不受该决定影响。不会分发 PDB、测试数据、开发 profile、密钥或真实浏览记录。

## 插件下载契约

从 0.1.9 起，项目和扩展包使用 Reflex Browser 名称。Windows 连接器包名、两个 EXE、Native Messaging 注册名和发布仓库地址暂时沿用原值，供已安装的客户端继续核验。商店补发时仅接受对应版本的新版或旧版扩展 ZIP，若两者同时存在则中止。

清单遵循 `release/release-manifest.schema.json`，固定地址示例为：

```text
https://github.com/ceastld/omnitrigger-browser/releases/download/v0.1.0/release-manifest.json
```

`artifacts.connector` 与 `artifacts.extension` 分别提供 `fileName`、`url`、`sizeBytes` 和小写 `sha256`；连接器另有 `target: x86_64-pc-windows-msvc`。顶层 `extensionId` 来自已校验的固定公开身份，供 Reflex 一键安装时自动注册，无需用户输入 ID。下载方先核对清单的版本、协议和仓库，再校验 ZIP 的完整大小与哈希，不能把 latest 或变动 URL 当作固定版本。schema 主版本未知时拒绝安装。

连接器 ZIP 根的 `connector.json` 提供 `schemaVersion`、`protocolVersion`、`version`、`extensionId`、`target`、`hostName` 及固定相对 `entrypoints`。`entrypoints.cli` 为 `omnitrigger-browser.exe`，`entrypoints.nativeHost` 为 `omnitrigger-browser-host.exe`。ZIP 路径均为相对路径，无外层版本目录。Reflex 可自行注册经过校验的程序，无需执行下载包中的安装脚本。

扩展 `manifest.json` 内固定公开 `key`，其派生 ID 在 `extension/identity.json` 中记录；不同解压路径仍使用同一扩展 ID。打包前运行 `scripts/extension-identity.mjs` 验证公开 key、ID 和哈希，随后自动写入两个发行清单；CI 测试覆盖派生算法与身份不匹配。公开 key 不含私钥。改变它会改变扩展身份，不能作为普通更新随意替换。

私有仓库的 Release 不提供匿名下载；若连接器面向普通 Reflex 用户，发行资产必须对目标用户可访问。访问令牌不嵌入程序或清单。公开范围、提交、推送和标签创建仍由维护者授权后执行。

## 创建正式版本

1. 日常扩展更新可直接使用自动补丁版本。仅发布连接器、指定版本或变更主次版本时，同步 `Cargo.toml`、`Cargo.lock`、扩展 `manifest.json` 和 SDK 包版本，并更新 `third-party/index.json` 中的锁文件摘要。
2. 运行检查与本地打包，核对真实 API、安装/卸载、许可、产物体积和最终差异。源码与历史不得包含本机 `.local`、凭据或构建产物。
3. 审核后将版本改动合入 `main`，等待自动发布。不要同时手动推送相同标签。若构建期间 `main` 已变化，先核对构建提交，再为需要发布的提交单独推送标签。不要移动或重用已公开标签。
4. 确认 Actions 成功、Release 为预览版、四份资产大小/哈希正确、插件下载入口对目标用户可访问。

## Chrome 应用商店

### 一次性设置

1. 在 [Chrome 开发者后台](https://chrome.google.com/webstore/devconsole)核对条目。Google 的 [v2 API](https://developer.chrome.com/docs/webstore/using-api) 只能更新已有条目。首次需要在后台上传 ZIP，填写商店资料、隐私和分发设置，并完成首次发布。图标、截图、文案和权限说明见[商店资料](store/README.md)。
2. 商店条目固定为 `ocebifdpabhodfndkajodapkkacfapcc`。从 0.1.7 起清单使用该条目的[公开密钥](https://developer.chrome.com/docs/extensions/reference/manifest/key)，与 `extension/identity.json` 一起校验。0.1.6 及更早的解压版使用 `amgcemaohhmiopijabpaooapbkfokkjb`。OmniTrigger 0.3.7 起内置连接器默认兼容两种身份。
3. 在 GitHub 创建 `chrome-web-store` 发布环境，限制为 `main` 分支和 `v*` 版本标签。将开发者后台显示的发布者 ID 设为环境变量 `CWS_PUBLISHER_ID`。发布脚本从扩展身份文件读取目标 ID，不接受其他扩展的 ID 参数。
4. 选择以下一种授权方式。Google 授权可能覆盖同一发布者的其他条目，请限制工作流改动和创建发布标签的权限。

#### OAuth 刷新令牌

使用具有 [Chrome Web Store 写入授权](https://developer.chrome.com/docs/webstore/using-api)的客户端，在 `chrome-web-store` 环境的 Secrets 中配置 `CWS_CLIENT_ID`、`CWS_CLIENT_SECRET` 和 `CWS_REFRESH_TOKEN`。可复用已获得同一发布者授权的客户端。三个值应配套设置，禁止写入仓库或发布日志。发布进程临时换取访问令牌，仅向 Google 发送凭据。

在仓库目录执行以下命令即可核对配置名称。只有首次配置或轮换时才运行写入命令。通过交互提示输入值，避免在命令行历史中留下密钥。

```powershell
gh secret list --env chrome-web-store
gh variable list --env chrome-web-store --json name

# 仅在配置缺失或轮换时执行
gh secret set CWS_CLIENT_ID --env chrome-web-store
gh secret set CWS_CLIENT_SECRET --env chrome-web-store
gh secret set CWS_REFRESH_TOKEN --env chrome-web-store
gh variable set CWS_PUBLISHER_ID --env chrome-web-store
```

重新授权时，在 Google Cloud 启用 Chrome Web Store API，用拥有该条目发布权限的账号为同一 OAuth 客户端授予 `https://www.googleapis.com/auth/chromewebstore` 离线访问权。按[官方 OAuth 步骤](https://developer.chrome.com/docs/webstore/using-api)获取刷新令牌。发布者 ID 从商店开发者后台的发布者设置获取。

#### 服务账号与 OIDC

在 Google Cloud 项目启用 Chrome Web Store API 和 IAM Service Account Credentials API。按[官方说明](https://developer.chrome.com/docs/webstore/service-accounts)将服务账号邮箱关联至对应发布者。

按 [Google Cloud 部署流水线指南](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) 配置 GitHub OIDC 与 Workload Identity Federation。仅将该服务账号的 `roles/iam.workloadIdentityUser` 授予此仓库的联合身份。当前仓库可采用下列条件，另在 GitHub 限制创建和移动 `v*` 标签的权限。

```text
assertion.repository_id == '1437405474' &&
assertion.repository_owner_id == '61349137' &&
assertion.job_workflow_ref == 'ceastld/omnitrigger-browser/.github/workflows/chrome-web-store.yml@' + assertion.ref &&
((assertion.event_name == 'push' && (assertion.ref.startsWith('refs/tags/v') || assertion.ref == 'refs/heads/main')) ||
 (assertion.event_name == 'workflow_dispatch' && assertion.ref == 'refs/heads/main'))
```

使用此方式时填写以下三个变量。若设置了任一 OIDC 专用变量，必须补齐另一项，工作流不会自动改用个人刷新令牌。

| 变量 | 内容 |
| --- | --- |
| `CWS_PUBLISHER_ID` | 商店发布者 ID，和扩展 ID 是两个独立字段 |
| `CWS_SERVICE_ACCOUNT` | 已关联发布者的 Google 服务账号邮箱 |
| `CWS_WORKLOAD_IDENTITY_PROVIDER` | `projects/项目编号/locations/global/workloadIdentityPools/池名称/providers/提供方名称` |

### 发布与补发

检查、打包和 GitHub 发布全部成功才调用[商店工作流](../.github/workflows/chrome-web-store.yml)。普通分支检查和手动构建不会提交商店。发布工作流只在调用同仓库商店工作流时继承授权，OAuth 密钥保存在受限环境，不传给打包作业。工作流重新下载公开资产，核对 GitHub 摘要、发行清单、ZIP 中的版本、公钥和商店图标，自动发布时再核对上游作业输出的 SHA-256。

真实提交缺少授权时会明确失败，已经公开的 GitHub Release 保留。收到 HTTP 403 或 404 时，核对发布者是否拥有这个条目、首次上传是否完成、商店 ID 是否和本机连接器一致。配置完成后可从 `main` 单独补发，无需重建 GitHub Release。

```powershell
# 只核对发行包和配置，不取得 Google 令牌。
gh workflow run chrome-web-store.yml --ref main -f tag=v0.1.9 -f dry_run=true
# 经由自动发布使用的同一子工作流只读验证授权，跳过构建和发布。
gh workflow run release.yml --ref main -f check_store_tag=v0.1.9
# 直接只读检查 Google 授权和目标条目，优先于 dry_run，不上传。
gh workflow run chrome-web-store.yml --ref main -f tag=v0.1.9 -f check_access=true
# 真实上传并提交审核。
gh workflow run chrome-web-store.yml --ref main -f tag=v0.1.9 -f dry_run=false
```

将示例中的标签换成目标 GitHub Release。只读模式会报告当前版本、待审版本和状态。脚本依次调用 `fetchStatus`、`upload`、`publish` 和 `fetchStatus`。同版已发布或已在审核时不重复上传。遇到更高版本、另一份待审或待发布提交时停止。上传或提交后断线时，先只读核对状态。

商店长描述、截图、宣传图和隐私链接在[开发者后台](https://chrome.google.com/webstore/devconsole/)单独维护。需要变更时，先按[商店资料](store/README.md)保存到原条目草稿，再合入扩展更新。自动发布期间请勿替换草稿。

使用 [DEFAULT_PUBLISH](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/publish)，通过审核后按商店已有的可见范围自动发布。工作流会分别报告待审核、已向测试人员发布或已发布，不修改可见范围，不取消其他提交。

### 下架条目的修复

正常发布遇到下架状态会停止。先在原条目核查违规原因，完成修复后，在受限发布环境临时设置变量 `CWS_RECOVERY_TAG` 为确切的修复标签（如 `v0.1.8`）。该版本仅在原条目已下架且公钥一致时上传修复草稿，不自动送审。上传完成后移除变量，核对后台版本、[隐私政策](https://github.com/ceastld/omnitrigger-browser/blob/main/docs/PRIVACY.md)和权限说明，再通过原条目提请审核。其他版本仍使用正常发布流程。
