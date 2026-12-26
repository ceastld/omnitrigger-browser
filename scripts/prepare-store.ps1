#requires -Version 7.0
$ErrorActionPreference = 'Stop'
$tag = $env:RELEASE_TAG
if ($tag -cnotmatch '^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw '需要三段数字版本标签。' }
$version = $tag.Substring(1)
$repo = 'ceastld/omnitrigger-browser'
$expected = $env:EXPECTED_SHA256
if ($env:GITHUB_EVENT_NAME -eq 'push' -and $expected -cnotmatch '^[a-f0-9]{64}$') {
    throw '缺少 GitHub 发布作业核验过的扩展摘要。'
}

# 补发时也只读已公开的发行包，绝不运行所选旧标签或压缩包里的代码。
$release = gh api "repos/$repo/releases/tags/$tag" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $release.draft -or !$release.published_at -or $release.tag_name -cne $tag) {
    throw '找不到已公开的指定版本。'
}
# Older releases use the original file prefix. Accept exactly one known name.
$names = @("Reflex-Browser-Extension-$version.zip", "OmniTrigger-Browser-Extension-$version.zip")
$candidates = @($release.assets | Where-Object { $_.name -cin $names })
if ($candidates.Count -ne 1) { throw '找不到唯一的浏览器扩展 ZIP。' }
$fileName = $candidates[0].name
$out = Join-Path $env:RUNNER_TEMP 'chrome-store'
$null = New-Item -ItemType Directory -Path $out
gh release download $tag --repo $repo --pattern $fileName --pattern 'release-manifest.json' --dir $out
if ($LASTEXITCODE -ne 0) { throw '下载发行包失败。' }
foreach ($name in @($fileName, 'release-manifest.json')) {
    $asset = @($release.assets | Where-Object name -CEQ $name)
    $file = Get-Item -LiteralPath (Join-Path $out $name)
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($asset.Count -ne 1 -or $asset[0].size -ne $file.Length -or $asset[0].digest -cne "sha256:$hash") {
        throw "GitHub 资产大小或 SHA-256 不符：$name"
    }
    if ($name -ceq $fileName) { $sha = $hash; $zip = $file }
}
$manifest = Get-Content -Raw -LiteralPath (Join-Path $out 'release-manifest.json') | ConvertFrom-Json
$extension = $manifest.artifacts.extension
$identity = node "$PSScriptRoot/extension-identity.mjs" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $manifest.schemaVersion -ne 1 -or $manifest.protocolVersion -ne 1 -or
    $manifest.repository -cne $repo -or $manifest.version -cne $version -or
    $manifest.extensionId -cne $identity.extensionId -or $extension.fileName -cne $fileName -or
    $extension.sha256 -cne $sha -or $extension.sizeBytes -ne $zip.Length -or ($expected -and $expected -cne $sha)) {
    throw '发行清单、扩展 ID 或构建摘要不一致。'
}
$archive = [IO.Compression.ZipFile]::OpenRead($zip.FullName)
try {
    $entries = @($archive.Entries | Where-Object FullName -CEQ 'manifest.json')
    if ($entries.Count -ne 1 -or $entries[0].Length -gt 65536) { throw 'ZIP 中的扩展清单无效。' }
    $reader = [IO.StreamReader]::new($entries[0].Open())
    try { $package = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    $source = Get-Content -Raw -LiteralPath "$PSScriptRoot/../extension/manifest.json" | ConvertFrom-Json
    if ($package.version -cne $version -or $package.manifest_version -ne 3 -or $package.key -cne $source.key) {
        throw 'ZIP 内的版本或公钥与发布目标不一致。'
    }
    if (!$package.icons.'128' -or !$archive.GetEntry($package.icons.'128')) {
        throw '此发行包缺少 128 像素商店图标，请使用 v0.1.6 或更新的版本。'
    }
} finally { $archive.Dispose() }

Copy-Item -LiteralPath $zip.FullName -Destination (Join-Path $out 'extension.zip') -ErrorAction Stop
$message = "已验证 $tag 的 $fileName，SHA-256 为 $sha。"
Write-Output $message
$message >> $env:GITHUB_STEP_SUMMARY
"sha256=$sha" >> $env:GITHUB_OUTPUT
# 这里只接收凭据是否存在的标志，不让下载发行包的进程接触 OAuth 凭据。
$oauth = @(@($env:HAS_CLIENT_ID, $env:HAS_CLIENT_SECRET, $env:HAS_REFRESH_TOKEN) | Where-Object { $_ -eq 'true' })
$oidc = @(@($env:CWS_SERVICE_ACCOUNT, $env:CWS_WORKLOAD_IDENTITY_PROVIDER) | Where-Object { $_ })
$operation = if ($env:CHECK_ACCESS -eq 'true') { 'check' }
             elseif ($env:GITHUB_EVENT_NAME -eq 'push' -or $env:DRY_RUN -eq 'false') { 'submit' }
             else { 'dry' }
if ($oidc.Count -eq 2) {
    $auth = 'oidc'
} elseif ($oidc.Count -eq 0 -and $oauth.Count -eq 3) {
    $auth = 'oauth'
} else {
    $auth = $null
}
if (!$auth -or !$env:CWS_PUBLISHER_ID) {
    $reason = '未提交商店。请核对 CWS_PUBLISHER_ID 和完整的 OAuth 或 OIDC 配置。'
    $reason >> $env:GITHUB_STEP_SUMMARY
    if ($operation -ne 'dry') { throw $reason }
    Write-Output "::warning::$reason"
} elseif ($operation -eq 'dry') {
    "仅校验。$auth 配置齐全，未请求 Google 令牌或提交。" >> $env:GITHUB_STEP_SUMMARY
} else {
    "auth=$auth" >> $env:GITHUB_OUTPUT
    "operation=$operation" >> $env:GITHUB_OUTPUT
}
