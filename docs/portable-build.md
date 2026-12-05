# Windows 免安装构建：实现与重建规范

本文是面向贡献者和 AI 编程工具的功能规范。即使只拿到本文和一份更新后的上游源码，也可以据此重新实现 Windows x64 免安装构建，无需依赖聊天记录、旧提交编号或开发者本机的编译产物。

**核心实现：用 Tauri 构建正式模式的桌面 EXE，将它与同架构的 WebView2 加载器放在 ZIP 根目录；无需运行安装程序，不改变应用运行逻辑。**

本文区分三种情况：

- **原有验证与安装包发布**：ZIP 已接入 `.github/workflows/release.yml`，支持手动验证构建，以及正式发布时附加 ZIP。
- **分叉仓库公开 ZIP 发布**：`.github/workflows/portable-release.yml` 是手动触发的独立入口，构建后自动发布到公开 Release，供未登录用户下载。使用步骤和验证边界见第 9 节；代码接入不代表已经完成真实发布验收。
- **推送自动构建参考实现**：第 4 节的 `portable.yml` 仍是重建模板，不表示已启用分支推送自动构建。

首次运行、WebView2 和证书权限的用户操作见 [开发指南](development.md#windows-免安装包)。

## 1. 功能边界与产物契约

### 必须实现

1. 在 Windows x64 MSVC 环境，从当前检出的源码构建桌面应用，前端页面编入 EXE。
2. 生成 `haxsd-byok-<应用版本>-windows-x64.zip`。
3. ZIP 根目录恰好包含两个非空文件：

   ```text
   haxsd-byok-<应用版本>-windows-x64.zip  # 供用户解压启动的分发包
   ├── haxsd-byok-desktop.exe           # 本次源码构建的应用，包含前端和本地服务
   └── WebView2Loader.dll              # Windows x64 加载器，不是 WebView2 Runtime
   ```

4. 不包含绝对路径或多余目录，不打包数据库、日志、API Key、CA 私钥、用户配置或整个 `target`。
5. 任一输入不存在、为空，或构建失败时，整个任务失败，不能继续拿旧 EXE 打包。
6. 普通验证构建不需要更新签名私钥，不创建标签或 Release；第 9 节的公开 ZIP 发布是单独授权的手动入口，同样不需要更新签名私钥。
7. 依赖使用提交的锁文件：前端 `npm ci`，Rust 构建 `--locked`。

### 保持原样的行为

- 使用上游当前应用版本；不为了生成 ZIP 就修改版本号、产品标识、公钥或更新源。
- 配置、数据库和证书继续保存在应用原有的数据目录。免安装不表示数据写在 EXE 旁边。
- 目标电脑仍需安装 Microsoft Edge WebView2 Runtime；加载器 DLL 不能替代运行时。
- CA 信任安装仍受 Windows 权限约束；打 ZIP 不应改变证书或客户端接管行为。
- 应用内更新仍遵循上游机制。当前 ZIP 不实现免安装原地自动更新；手动更新须先完全退出应用，包括托盘，再替换程序文件并保留用户数据。
- Tauri 更新签名与 Windows 代码签名是两回事。普通 ZIP 构建不因此获得 Windows 受信任发布者身份。

## 2. 文件职责与现有接入点

### 现有源码结构

```text
.github/                                      # 构建入口与打包工具
├── scripts/                                  # 由 CI 或开发者调用的脚本
│   ├── package-portable.ps1                   # 输入检查、ZIP 生成与结构校验
│   └── package-portable.test.mjs              # 打包行为测试与工作流接入检查
├── workflows/                                # GitHub Actions 工作流
│   ├── release.yml                           # 当前的手动构建、标签发布和 ZIP 上传
│   └── ci.yml                                # 当前的 Windows 打包测试入口
└── tauri-build-unsigned.json                  # 仅关闭本次构建的更新签名产物
apps/desktop/                                 # 桌面应用源码及前端构建入口
├── package.json                              # 前端命令及桌面应用版本
└── src-tauri/                                # Tauri 配置及原生应用
    ├── tauri.conf.json                       # 前端嵌入、资源映射、应用标识与更新配置
    ├── Cargo.toml                            # 桌面 Rust 包与版本
    └── webview2/                             # 已跟踪的分发依赖
        └── WebView2Loader.dll                # Windows x64 加载器
THIRD_PARTY_NOTICES.md                         # 加载器的来源及许可说明
```

完整数据流与边界：

```text
当前源码 + Cargo.lock + package-lock.json + 已跟踪的加载器
    → Tauri 构建（先构建前端，再编译 Rust 桌面应用）
    → target/release/haxsd-byok-desktop.exe
    → package-portable.ps1（只读取指定 EXE 和 DLL）
    → target/portable/haxsd-byok-<版本>-windows-x64.zip
    → Actions Artifacts（或经授权附加到正式 Release）
    → 用户解压并启动（读取目标电脑的 WebView2 Runtime 与原有用户数据）
```

构建目录是临时产物；应用数据目录不是打包输入。显式 Rust target、`CARGO_TARGET_DIR` 或上游包名变化时，调整 EXE 输入路径，不能通过递归搜索取任意一个同名文件。

### 现有工作流的行为

- `release.yml` 当前只有 `workflow_dispatch` 和 `haxsd-byok-v*` 标签入口；普通分支推送不会自动打包。
- `prepare` 校验版本、锁文件和触发者身份。手动运行目前也要求触发者是仓库所有者。
- `publish` 在 `windows-latest` 构建。当前参数为 `--bundles nsis -- --locked`，因此同时生成安装包和供 ZIP 使用的 EXE。
- 手动构建合并 `.github/tauri-build-unsigned.json`，不需要签名私钥，不发布 Release。
- `Package Windows portable ZIP` 调用打包脚本；`Upload Windows portable artifact` 上传 `portable-windows-x64`。
- 正式发布时还会把 ZIP 上传到草稿 Release，`finalize` 检查 ZIP 条目、非空与 CRC，保留原有安装包签名验收后才发布。
- 手动安装包另存为 `manual-installer-windows`。Artifacts 下载可能带外层 ZIP，里面才是应用免安装 ZIP。
- 当前测试不仅检查打包，还检查 `release.yml`、`ci.yml`；`apps/desktop/package.json` 的测试命令也引用了该测试。

现有各版本清单须一致：`apps/desktop/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/desktop/package-lock.json` 的顶层及根包条目，以及 `Cargo.lock` 中桌面包条目。不要连带修改独立服务端包的版本。

## 3. 最小可重建实现

本节给出完整打包脚本和构建参数；即使旧脚本已丢失，也可直接重建。恢复前先读上游当前的 Tauri 配置、依赖版本和构建命令；本文的文件名与路径是当前约定，不应覆盖上游已有的新实现。

### 3.1 准备加载器

优先复用上游已提交的 `apps/desktop/src-tauri/webview2/WebView2Loader.dll`，并保留 `THIRD_PARTY_NOTICES.md` 的来源及许可说明。当前资源映射为：

```json
{
  "bundle": {
    "resources": {
      "webview2/WebView2Loader.dll": "WebView2Loader.dll"
    }
  }
}
```

该映射是现有 Tauri 配置的一部分，不是完整配置；修改时只合并需要的字段，不能用它覆盖整个 `tauri.conf.json`。ZIP 脚本直接读取源码内 DLL，不依赖安装包资源复制步骤。

若上游已移除 DLL，先核实当前 WebView2 依赖需要的架构和微软 SDK 分发来源，恢复合法可分发的 x64 加载器及许可记录。不要下载来源不明的 DLL，也不要把缺失文件作为可忽略警告。不能以一个非空文件代替有效 DLL；测试须检查 PE 签名和 x64 machine 值 `0x8664`。

### 3.2 关闭本次构建的更新签名产物

创建 `.github/tauri-build-unsigned.json`：

```json
{
  "bundle": {
    "createUpdaterArtifacts": false
  }
}
```

这个文件通过 Tauri CLI 的 `--config` 合并，不修改正式配置中的更新源、公钥或签名政策。

### 3.3 重建打包脚本

保存以下内容为 `.github/scripts/package-portable.ps1`。输入默认路径以脚本目录定位，因此从任意工作目录调用都能找到仓库文件。

```powershell
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$Executable = (Join-Path $PSScriptRoot '../../target/release/haxsd-byok-desktop.exe'),
    [string]$Loader = (Join-Path $PSScriptRoot '../../apps/desktop/src-tauri/webview2/WebView2Loader.dll'),
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../target/portable')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($Version -cnotmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$') {
    throw "Invalid version: $Version"
}

$files = @(
    @{ Source = $Executable; Name = 'haxsd-byok-desktop.exe' },
    @{ Source = $Loader; Name = 'WebView2Loader.dll' }
)
foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath $file.Source -PathType Leaf)) {
        throw "Missing portable package input: $($file.Source)"
    }
    if ((Get-Item -LiteralPath $file.Source).Length -eq 0) {
        throw "Empty portable package input: $($file.Source)"
    }
    $file.Source = (Resolve-Path -LiteralPath $file.Source).Path
}

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$output = [System.IO.Directory]::CreateDirectory($OutputDirectory).FullName
$destination = Join-Path $output "haxsd-byok-$Version-windows-x64.zip"
$temporary = Join-Path $output ('.portable-' + [guid]::NewGuid().ToString('N') + '.zip')

try {
    $archive = [System.IO.Compression.ZipFile]::Open(
        $temporary, [System.IO.Compression.ZipArchiveMode]::Create
    )
    try {
        foreach ($file in $files) {
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $file.Source, $file.Name,
                [System.IO.Compression.CompressionLevel]::Optimal
            )
        }
    }
    finally {
        $archive.Dispose()
    }

    $archive = [System.IO.Compression.ZipFile]::OpenRead($temporary)
    try {
        $entries = @($archive.Entries | Sort-Object FullName)
        if ($entries.Count -ne 2 -or
            $entries[0].FullName -cne 'haxsd-byok-desktop.exe' -or
            $entries[1].FullName -cne 'WebView2Loader.dll' -or
            $entries[0].Length -eq 0 -or $entries[1].Length -eq 0) {
            throw 'Portable archive must contain exactly the executable and loader at its root'
        }
    }
    finally {
        $archive.Dispose()
    }

    Move-Item -LiteralPath $temporary -Destination $destination -Force
    Write-Output $destination
}
finally {
    if (Test-Path -LiteralPath $temporary) {
        Remove-Item -LiteralPath $temporary -Force
    }
}
```

该脚本先检查输入，再写临时 ZIP，关闭后重新检查条目，最后替换目标 ZIP，并清理临时文件。它不会自动证明输入 EXE 来自本次构建；调用方必须检查构建退出码。CRC 和内容字节一致性由工作流或回归测试补充验证。

### 3.4 本地构建与打包

需要 Windows x64、MSVC、Node.js 22.12 或更新的兼容版本、Rust stable 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。在仓库根目录运行：

```powershell
npm --prefix apps/desktop ci
if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败' }
npm --prefix apps/desktop run tauri:build -- --no-bundle --config ../../.github/tauri-build-unsigned.json -- --locked
if ($LASTEXITCODE -ne 0) { throw '桌面构建失败，请勿使用旧产物打包' }
$version = (Get-Content -LiteralPath apps/desktop/package.json -Raw | ConvertFrom-Json).version
& ./.github/scripts/package-portable.ps1 -Version $version
```

`tauri:build` 在当前项目中运行 `tauri build`，其 `beforeBuildCommand` 构建前端。`--no-bundle` 跳过安装包；额外配置关闭更新签名产物；最后一个 `--` 后的 `--locked` 传给 Cargo。不要用开发模式 EXE，也不要只运行 `cargo build` 就假定前端已正确构建和嵌入。

更改 target 或输出目录时，通过 `-Executable` 传入实际 EXE；保留固定的 ZIP 内文件名。包名、嵌入资源或动态依赖发生变化时，先核实新的运行依赖，再同步修改产物契约及测试，不能继续假定两个文件一定足够。

## 4. 独立自动构建入口（重建模板，尚未接入）

重新接入上游源码时，建议新增 `.github/workflows/portable.yml`，不要把普通免安装构建绑定到作者的正式发布权限、签名和标签条件。目标结构与第 2 节相比，新增独立入口，保留脚本与无签名配置；将相关测试的工作流断言迁移到独立入口，不要求再修改作者的 `release.yml`、`ci.yml` 或 npm 测试命令。

以下模板使用当前目录约定，需结合上游版本核对并实际运行后验收。它会调用 `package-portable.test.mjs`；须先按第 5 节恢复测试并适配接入断言，不能原样沿用旧测试中对 `release.yml` 的强制要求。

```yaml
name: Build Windows portable ZIP

on:
  push:
    branches:
      - green-version
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: portable-${{ github.ref }}
  cancel-in-progress: true

jobs:
  portable:
    runs-on: windows-latest
    timeout-minutes: 90
    defaults:
      run:
        shell: pwsh
    steps:
      - uses: actions/checkout@v4

      - uses: dtolnay/rust-toolchain@stable

      - uses: Swatinem/rust-cache@v2
        with:
          workspaces: ". -> target"

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: apps/desktop/package-lock.json

      - name: Verify version and lockfile
        id: version
        run: |
          $package = Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json
          $tauri = Get-Content apps/desktop/src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
          $lockVersionsJson = node -p "JSON.stringify([require('./apps/desktop/package-lock.json').version, require('./apps/desktop/package-lock.json').packages[''].version])"
          if ($LASTEXITCODE -ne 0) { throw 'Cannot read npm lockfile versions' }
          $lockVersions = $lockVersionsJson | ConvertFrom-Json
          $metadataJson = cargo metadata --locked --format-version 1
          if ($LASTEXITCODE -ne 0) { throw 'Cargo lockfile verification failed' }
          $metadata = $metadataJson | ConvertFrom-Json
          $desktop = @($metadata.packages | Where-Object name -eq 'haxsd-byok-desktop')
          $version = $package.version
          if ($desktop.Count -ne 1 -or $version -cnotmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$') {
            throw 'Invalid desktop package or version'
          }
          foreach ($other in @($tauri.version, $lockVersions[0], $lockVersions[1], $desktop[0].version)) {
            if ($other -cne $version) { throw 'Desktop versions differ' }
          }
          "version=$version" >> $env:GITHUB_OUTPUT

      - name: Install frontend dependencies
        working-directory: apps/desktop
        run: npm ci

      - name: Test portable packaging
        run: node --test .github/scripts/package-portable.test.mjs

      - name: Check frontend
        working-directory: apps/desktop
        run: npm run check

      - name: Build desktop without installer or updater signatures
        working-directory: apps/desktop
        run: npm run tauri:build -- --no-bundle --config ../../.github/tauri-build-unsigned.json -- --locked

      - name: Package Windows portable ZIP
        env:
          APP_VERSION: ${{ steps.version.outputs.version }}
        run: ./.github/scripts/package-portable.ps1 -Version $env:APP_VERSION

      - name: Verify archive integrity
        env:
          APP_VERSION: ${{ steps.version.outputs.version }}
        run: |
          $zip = "target/portable/haxsd-byok-$env:APP_VERSION-windows-x64.zip"
          python -c "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert sorted(z.namelist()) == ['WebView2Loader.dll', 'haxsd-byok-desktop.exe']; assert all(e.file_size > 0 for e in z.infolist()); assert z.testzip() is None; z.close()" $zip
          if ($LASTEXITCODE -ne 0) { throw 'ZIP validation failed' }
          Get-FileHash -LiteralPath $zip -Algorithm SHA256

      - name: Upload portable ZIP
        uses: actions/upload-artifact@v4
        with:
          name: portable-windows-x64-${{ github.sha }}
          path: target/portable/haxsd-byok-${{ steps.version.outputs.version }}-windows-x64.zip
          if-no-files-found: error
          compression-level: 0
          retention-days: 30
```

注意事项：

- GitHub Windows 托管 runner 提供 Python；自托管 runner 须自行准备，或实现等效 CRC 检查。
- `--locked` 失败时在源码中解决依赖与锁文件差异，不让工作流自动更新锁文件。
- 模板不使用发布私钥或 `gh release`。Artifact 保留期受仓库策略限制，不能当作永久公开发布渠道。
- 手动运行入口要求工作流先存在于默认分支；推送入口匹配 `green-version`。按实际分支名修改，不要顺带改变默认分支。
- 原正式发布流程已有 ZIP 时，可暂时保留；迁移完成并验证独立入口后，再逐项移除旧的免安装接入，不能一开始就删除可用路径。
- 若用户另行要求 ZIP 附加到正式 Release，沿用现有草稿上传、ZIP 检查和原有安装包签名检查；普通分支构建仍不发布。实际发布须获得仓库规定的授权。

## 5. 必须恢复的回归测试

保留或重建 `.github/scripts/package-portable.test.mjs`，使用 Node.js 内置 `node:test` 和 Windows PowerShell 调用真实脚本。不需要新增测试框架。若没有旧测试文件，按下面的行为重新编写即可：

1. 用临时目录创建非空 EXE、DLL，实际打包并解包比较字节；ZIP 条目恰好是规定的两个文件。
2. 源文件旁放置 `ca.key`、`settings.db`，输出目录放置旧文件，确认这些文件不进入 ZIP。
3. 同一版本重复打包，确认 ZIP 被新内容替换，不混入旧文件，成功后没有临时 ZIP 残留。
4. 分别测试缺失 EXE、缺失 DLL、空 EXE、空 DLL，均须非零退出；在全新的输出目录上失败时不生成成品。
5. 接受带版本后缀的安全文件名，例如 `1.2.3-beta.1`；拒绝 `../escape`、路径分隔符等非法版本输入。
6. 测试含空格和方括号的路径，并从仓库以外的工作目录调用，证明默认路径以 `$PSScriptRoot` 为准，路径按字面处理。
7. 检查实际跟踪的加载器是有效 PE x64 文件，而不是文本、空文件或其他架构。
8. 接入测试按选择的工作流编写：构建先于打包，使用锁文件，无签名覆盖配置仅用于普通构建，成品缺失时报错；分支构建没有发布操作。

当前旧测试将 `release.yml` 和 `ci.yml` 的文本结构作为断言。迁到 `portable.yml` 时须改写这些断言，不能仅为了通过旧断言而改坏作者发布流程，也不能删除打包行为测试来绕过失败。

在仓库根目录运行：

```powershell
node --test .github/scripts/package-portable.test.mjs
if ($LASTEXITCODE -ne 0) { throw '免安装打包测试失败' }
npm --prefix apps/desktop run check
if ($LASTEXITCODE -ne 0) { throw '前端检查失败' }
```

Windows 专用打包测试在非 Windows 上跳过不代表它们已通过。测试夹具中的假 EXE 只能验证归档逻辑，不代表应用真的可以运行。

## 6. 上游合并或全新源码上的恢复顺序

1. 阅读当前仓库规则，检查 Git 状态、Tauri/Node/Rust 版本、工作流和上游是否已提供免安装能力。有等效功能就复用，不再增加第二套。
2. 若需合并，先确认当前定制分支与指定上游存在共同祖先。README 提及的项目来源不等于可直接合并的 Git 上游；无共同历史时直接在新源码实现本规范，不能强行合并无关历史。
3. 保留作者最新业务代码、依赖、锁文件、应用版本、产品标识和更新配置，不整份覆盖共享文件。
4. 根据第 3 节恢复加载器、无签名覆盖配置和打包脚本，先让一次本地构建及打包成功。
5. 根据第 5 节恢复回归测试，再根据第 4 节接入独立工作流。已有且继续使用的 `release.yml` 接入则按第 2 节保留对应行为，不强制迁移。
6. 对比差异，确认免安装构建没有夹带版本升级、客户端行为变化或自动发布；避免复制旧的 `package.json`、`Cargo.lock`、`build.rs` 或整个 `release.yml`。
7. 运行自动检查，随后在 GitHub 验证手动构建；若启用分支入口，再验证一次真实推送触发。只有实际运行成功才记录为通过。
8. 下载实际 ZIP，在安装 WebView2 Runtime 的干净 Windows 环境解压启动，验证界面、本地服务与原有数据读写。完全退出后重启，确认正常；需要 CA/客户端链路验收时另按开发指南执行。

`src-tauri/build.rs` 中用于把 DLL 复制到测试 EXE 目录的逻辑不属于 ZIP 打包必需项。遇到 `WebView2Loader.dll` 复制警告时，先核实实际 `OUT_DIR`、Cargo 布局和依赖行为；不要固定复制旧版的祖先层数或目录探测逻辑。没有警告也不等于 DLL 已复制到正确位置。

验收结果分开报告：静态核对、自动化测试、GitHub 构建、真实 Windows 启动。未运行、被跳过或无法访问的项目须明确标为未验证。

## 7. 可直接交给 AI 的实现任务

将本文和目标源码一起提供给 AI，可直接使用以下指令；默认授权仅为本地实现与验证，不包含提交、推送或正式发布：

```text
请基于这份《Windows 免安装构建：实现与重建规范》和当前源码，恢复 Windows x64 免安装 ZIP 构建。

先遵守目标仓库规则并检查当前实现。保留上游最新业务代码、版本、依赖和锁文件，不回退到旧版源码，不修改客户端行为、数据目录、产品标识、更新公钥或更新源。

优先复用已存在的等效功能。缺失时按文档恢复打包脚本、合法的 x64 WebView2 加载器、无签名构建覆盖配置和有意义的回归测试。默认采用独立 portable.yml：green-version 推送和手动触发，构建当前源码，不生成安装包、不要求签名私钥、不发布 GitHub Release。

ZIP 根目录只包含本次构建的桌面 EXE 和 WebView2Loader.dll。构建、输入检查或测试失败必须停止，不能拿旧 EXE 继续打包。版本从当前上游清单读取，依赖使用 npm ci 和 Cargo --locked。

若目录、包名、依赖或构建方式发生变化，先核实当前官方构建机制，再做最小适配；不要整份覆盖上游共享文件，也不要保留不必要的旧路径兼容。

提供实际修改文件、运行命令和验收结果。区分静态检查、自动测试、GitHub 构建和真实 Windows 启动；未运行项明确说明。未经另外授权，不提交、不推送、不创建标签、不发布 Release。
```

## 8. 同步原作者代码并保留免安装功能的提示词

第 7 节适合在一份新源码上重建功能；本节适合已有定制分支的日常上游同步。使用时，将下面完整提示词交给 AI；其中包含未来这次同步所需的合并、提交和普通推送授权。仅阅读本文、编辑本文或引用本节，不代表用户已经要求执行同步。

默认目标是将原作者 `main` 合并到当前仓库的 `green-version`。上游地址须先核实，不能把 README 中任意一个被引用的项目当作直接 Git 上游。执行期间以抓取时确定的上游提交为目标，避免把“最新”解释成无限追赶持续变化的远端。

```text
请执行一次“同步原作者最新代码，并保留当前仓库 Windows 免安装构建功能”的完整任务，不要只给方案或命令。

目标与授权：
- 目标分支为 green-version，推送目标为当前仓库已有的 origin。
- 原作者仓库默认候选为 https://github.com/haxsd/haxsd-byok.git，目标为 main；若我另行指定了上游，以我指定的地址和分支为准。先核实仓库身份和共同祖先，不把 leookun/cursor-byok 或其他项目来源直接当作本次 Git 上游。
- 我授权本次获取远端更新、将上游合并到 green-version、解决有明确依据的冲突、恢复免安装功能、运行验证、创建必要的合并或修复提交，并普通推送到 origin/green-version。
- 这不是重写历史的授权：不使用 reset --hard、强推、rebase、删除分支或标签，不覆盖远端新提交，不跳过提交钩子，不修改 Git 配置，不创建或发布 GitHub Release，也不改 main。遵守目标仓库的其他安全及发布规则。

一、确认起点
1. 先读仓库规则、docs/portable-build.md 和当前的工作流、打包脚本、测试、Tauri 配置；核对 git status、当前分支、远端地址和提交历史。
2. 工作区有未提交修改、已有未完成合并或存在身份不明的远端时，保留现场并停止说明原因，不擅自提交、暂存、stash 或丢弃这些修改。
3. 确认本地 green-version，并获取 origin/green-version 的更新。远端已有新提交时正常合并保留，不能覆盖它们。
4. 记录同步前定制分支的提交编号，作为之后核验定制历史仍被保留的依据。

二、核实并抓取上游
1. 优先使用地址已核实的 upstream；没有该远端时，可直接从核实后的上游 URL fetch，并记录 FETCH_HEAD，无需为了同步修改 Git 配置或远端地址。
2. 记录本次抓取的上游 main 的完整提交编号。通过共同祖先和源码结构确认是正确项目；没有共同历史时停止，不使用 --allow-unrelated-histories，也不自动把当前分支替换成一份新源码。
3. 网络失败时先检查代理和连接，必要时在用户现有可用代理上使用仅对该命令生效的参数。不要硬编码旧机器的代理端口、永久修改配置或关闭证书验证。认证失败时不输出凭据，不反复盲重试。

三、合并并保留免安装功能
1. 使用保留历史的 merge 合并本次确定的上游提交，不每次重新 cherry-pick 旧补丁。优先把合并保留在可检查、可测试的未提交状态，避免未验证就生成最终同步提交。
2. 以作者最新业务代码、依赖、锁文件、版本、产品标识和构建方式为基础，按本次实际差异解决冲突。不要整份文件选 ours/theirs，不用旧版 package.json、Cargo.lock、build.rs 或 release.yml 覆盖作者新版。
3. 按 docs/portable-build.md 恢复或保留打包脚本、无签名构建配置、合法且同架构的 WebView2 加载器、打包回归测试和可用工作流入口。
4. 原作者已有等效免安装功能时复用它，避免重复实现。独立 portable.yml 只是可选接入方式；现有入口可用时，不为了同步强制迁移工作流，也不顺带启用之前未启用的自动发布或新功能。
5. ZIP 根目录仅包含本次 release 构建的 haxsd-byok-desktop.exe 和 WebView2Loader.dll。输入缺失、为空或构建失败必须停止，不能拿旧 EXE 冒充本次产物。
6. 不夹带本地数据库、日志、API Key、CA 私钥、机器路径或执行记录。不改变客户端接管、数据目录和应用内更新行为；不为了重新打 ZIP 擅自提升版本或改公钥、更新源。
7. 遇到需要改变产品行为、判断不出双方代码含义、缺少官方版本证据或无法确定运行依赖的冲突，保留现场并报告阻塞；不要靠猜测完成合并。

四、检查和验收
1. 先检查版本清单一致，使用 npm ci 与 Cargo --locked，不自动升级依赖。
2. 执行 node --test .github/scripts/package-portable.test.mjs，以及当前项目的前端检查、必要的 Rust 格式、静态检查和受影响测试。若上游改了入口，采用核实后的等效检查，不通过删除测试或关闭门禁绕过失败。
3. 在具备 Windows/MSVC 构建依赖时，运行文档中的无安装包、无更新签名产物的 Tauri 构建，再用真实 EXE 打 ZIP，验证条目、非空和 CRC。构建命令失败立即停止打包。
4. 发现失败时先区分上游原有问题、本次合并引入的问题和环境问题。修复本次相关问题，不顺带大范围重构；不把测试夹具打包通过当作真实应用构建或启动通过。
5. 必需检查失败时，不推送这次更新。环境缺少依赖而无法完成必需检查时，先报告缺口；未得到进一步授权，不把未验证结果当作可交付结果推送。

五、提交、普通推送及远端确认
1. 合并和本地必需检查通过后，审查完整差异，只包含上游同步及保留免安装功能所需的修改。按仓库约定创建必要提交；已经包含本次上游且没有需要修复的差异时，不创建空提交。
2. 确认本次抓取的上游提交、同步前定制分支提交，均为最终 HEAD 的祖先，证明同时保留上游和原有定制历史；仍须通过测试证明功能没有在冲突处理中被移除。
3. 普通推送 origin/green-version。若远端有并发更新导致拒绝，重新获取、正常合并并重新验证，不改用强推。
4. 查询远端真实分支提交编号，确认与本次推送结果一致；若又有并发变化，明确报告，不声称远端仍等于本地。
5. 已有无发布副作用的自动免安装工作流时，跟踪本次提交对应的运行结果。没有自动入口时，仅在确认符合仓库授权规则且不会发布 Release 后，触发已有的纯验证构建；不能擅自重跑正式发布流程。
6. 若 GitHub 构建可执行，检查本次产物是否存在并校验 ZIP；若推送后云端失败，继续诊断本次相关问题，修复后重新验证并普通推送，不把首次推送成功作为全部完成。
7. 需要人工登录、客户端启动或缺少 GitHub 工具时明确报告，不把未执行的云端检查或真实 Windows 启动记为通过。

最终简洁报告：
- 上游地址、分支、本次同步的完整提交编号。
- 定制分支同步前后提交编号及是否成功推送。
- 冲突及处理理由、免安装相关修改。
- 本地检查、GitHub 构建、ZIP 验证、真实 Windows 启动分别执行了什么，哪些未验证。
- 有构建时给出运行链接和产物名称；有阻塞时给出原因及准确的下一步。
```

上面的“尽量自动完成”以已知规则、明确依据和验证结果为边界。正常无冲突或可明确处理的同步无需重复询问；脏工作区、无共同祖先、凭据问题或涉及产品行为决策的冲突必须停止报告，不能为追求自动化覆盖用户代码或放宽发布权限。

## 9. 手动构建并自动发布公开免安装 ZIP

### 入口与权限

`Publish Windows portable ZIP`（`.github/workflows/portable-release.yml`）仅用于公开分叉仓库 `violet-mio/haxsd-byok`，要求仓库所有者手动选择 `green-version` 运行。普通 push 不触发公开发布，原有 `release.yml` 的行为不变。

构建任务只有 `contents: read`，发布任务单独获得 `contents: write`，使用 GitHub 自动提供的 `GITHUB_TOKEN`。不需要个人访问令牌或原作者签名私钥；组织/仓库策略若禁止写入，须由管理员允许此工作流发布，不能通过关闭验证绕过权限限制。

这是分叉仓库的独立发布规则：公开 Release 不是草稿、不是 prerelease，且显式设置 `latest: false`。它不要求提交属于 `main`，不替代原作者签名安装包发布，也不修改公钥、更新源或生成 `latest.json`。应用的“检查更新”仍不用于更新这个 ZIP。

### 首次接入（只做一次）

1. 只把 `.github/workflows/portable-release.yml` **这一个文件**合入默认分支 `main`，PR 合并或直接提交均可。GitHub 只在默认分支存在该 `workflow_dispatch` 文件时才在 Actions 左侧列出该工作流并显示 **Run workflow**；合并前该工作流不会出现，也无法手动触发。
   - 不要为了这个入口把 `green-version` 整体合并到 `main`。`main` 保持上游镜像，用于接收原作者更新；免安装改造的完整代码只在 `green-version`，入口文件在两边保持一致即可。
2. 将完整构建文件集推送到 `green-version`：发布工作流、发布脚本及测试、现有免安装打包脚本和测试、`.github/tauri-build-unsigned.json`、WebView2 加载器。第一次发布前先确认仓库是公开仓库，Actions 允许工作流使用 `GITHUB_TOKEN` 发布 Release。
3. 确认当前账号是仓库所有者。工作流仅允许所有者在 `green-version` 手动发布；不需要设置个人访问令牌或 Tauri 更新签名私钥。

> 后续如果修改了工作流定义，把更新后的同一个文件再次合入 `main`，完整代码推送到 `green-version`；不必重复仓库公开和令牌权限设置，除非仓库设置发生变化。若 `main` 已有该文件但 Actions 仍不显示入口，先确认该文件确实在 `main` 的最新提交里（默认分支上被删除或被回退都会让入口消失）。

### 每次发布（每次都做）

1. 确认这次要发布的源码已提交并推送到 `green-version`。在 Actions 页面选择该分支，构建使用所选分支的提交，而不是自动选默认分支。
2. 打开 **Actions → Publish Windows portable ZIP → Run workflow**，在 **Use workflow from** 下拉框中改成 `green-version`。默认预选的是 `main`，留在 `main` 只会让构建任务按分支限制被跳过，不会构建也不会发布。
3. 在 `release_tag` 中填写唯一标签，格式为 `portable-v<当前应用版本>-<正整数构建号>`。应用版本从当前源码清单读取，例如当前版本是 `1.9.1` 时第一次填 `portable-v1.9.1-1`，同一版本再次发布填 `portable-v1.9.1-2`；应用版本升到 `1.9.2` 后使用 `portable-v1.9.2-1`。不要为了 ZIP 修改应用版本。
4. 点击 **Run workflow** 并等待结束。工作流会自动测试、编译、打包 ZIP、检查压缩包并生成 SHA-256，然后自动发布；你不需要手动上传 ZIP。
5. 成功后打开公开 Release，确认包含 `haxsd-byok-<版本>-windows-x64.zip` 和对应的 `.sha256` 文件，再分享该 Release 或 ZIP 链接。公开仓库中的 Release 附件无需登录即可下载；此 ZIP Release 不设为 Latest，也不参与应用内更新。
6. 如果该标签已存在，工作流会拒绝覆盖。若发布失败且留下草稿，先检查失败原因；修复后使用新的构建号重新发布，不要复用或删除旧标签/草稿。

Release 页面：`https://github.com/violet-mio/haxsd-byok/releases`。直链格式如下；将示例标签和版本替换为本次值：

```text
https://github.com/violet-mio/haxsd-byok/releases/download/portable-v1.9.1-1/haxsd-byok-1.9.1-windows-x64.zip
```

Release 附件为免安装 ZIP 和同名追加 `.sha256` 的校验文件。校验文件按 `<小写 SHA-256>  <ZIP 文件名>` 加 LF 换行保存，不放进应用 ZIP 内。工作流 Artifacts 仅用于中间传递并保留 30 天；正式公开下载使用 Release 附件，不受这个 Artifact 保留期限制。

### 文件与恢复要求

- `.github/workflows/portable-release.yml`：手动输入、所有者/仓库/分支限制、源码提交固定、Windows 构建、ZIP 检查、任务隔离与发布调用。
- `.github/scripts/publish-portable-release.mjs`：输入校验、重名检查、草稿创建、附件下载校验及公开发布，所有 GitHub 操作显式指定仓库。
- `.github/scripts/publish-portable-release.test.mjs`：使用模拟 GitHub 调用检查发布顺序、重名/权限/损坏文件拒绝及工作流接入；测试本身不会创建真实 Release。
- 复用现有 `package-portable.ps1`、其测试、无签名配置和 x64 加载器，保留第 1 节的 ZIP 契约。
- 合并上游时保留这条已存在的独立发布能力及测试。第 7、8 节默认禁止实际发布，表示同步或重建任务不能擅自启动它，不表示要删除它。只有用户明确要求公开发布时才运行此入口。

在仓库根目录验证：

```powershell
node --test .github/scripts/package-portable.test.mjs .github/scripts/publish-portable-release.test.mjs
if ($LASTEXITCODE -ne 0) { throw '免安装打包或发布测试失败' }
```

### 失败与验收

发布流程不覆盖已有标签或 Release，不使用 `--clobber`。发布前失败时不转正草稿，已创建的失败草稿留待检查；自动重跑同一标签也会拒绝。修复原因后改用新的构建号，不能自动删除旧草稿、移动标签或覆盖已公开附件。

本地测试通过只能证明测试覆盖的归档行为与发布控制逻辑，不能证明 GitHub 权限、真实编译或匿名下载已通过。首次运行后应分别验收：GitHub 工作流成功、Release 为公开且非 prerelease/非 Latest、附件与校验值一致，以及未登录窗口能下载指定 ZIP。真实 Windows 启动另按开发指南验收。
