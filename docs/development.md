# 开发与发布指南

修改与推送前核对 `git remote -v` 和 `git branch --show-current`。本仓库只服务于 haxsd byok。

## 结构与主流程

```text
apps/desktop/
├─ plugins/             # Vite 本地化转换及 Monaco 消毒器依赖解析
├─ tests/               # 前端行为与实际打包路径回归
├─ src/                 # React 界面、API 调用、状态与教程
└─ src-tauri/           # 桌面启动、托盘、更新、服务生命周期
server/
├─ src/local_app/       # Cursor（Grok Build）代理、CA、配置与退出清理
├─ src/cursor/          # Cursor（Grok Build）协议、会话、工具与传输
├─ src/devin/           # Devin 网关、模型绑定、设置写入与按端点设置结构识别的扩展补丁
├─ src/codex/           # Codex 网关、模型目录与 config.toml 接管
├─ src/anthropic/       # 入站 Anthropic Messages 网关，把客户端请求投影成共享模型调用
├─ src/claude_client/   # Claude Desktop 的配置接管、还原与受管策略检测
├─ src/control/         # 配置、模型与统计管理 API
├─ src/provider/        # OpenAI / Anthropic 请求适配
├─ src/run/             # 模型运行、重试、取消与工具轮次
├─ src/store/           # SQLite、内容存储与清理
├─ src/plugin/          # 插件环境与协议
└─ migrations/          # 数据库版本迁移
crates/semble-core/     # 代码索引与搜索
.github/workflows/      # CI、构建与签名发布
```

桌面启动服务 → 四条接入链路接收客户端请求 → 解析模型与会话 → Provider 请求 → 流式结果回到客户端 → Store 保存调用与统计。界面经本机 API 读取和修改配置。

| 链路 | 入口 | 边界 |
| --- | --- | --- |
| Cursor（Grok Build） | `local_app` + `cursor` | 本机代理、CA 与账号接管；Cursor 协议、会话、工具与传输 |
| Devin | `devin` | 三个回环端口上的 Devin 网关、模型绑定、设置写入与按端点设置结构识别的扩展补丁 |
| Codex | `codex` | 本机网关与 `config.toml` 模型路由；任务循环留在原版客户端 |
| Claude | `anthropic` + `claude_client` | 入站 Anthropic Messages 网关；Claude Desktop profile 接管 |

## 构建与验证

需要 Node.js 22.12 或更新的兼容版本、Rust stable 及 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。Windows 正式构建使用 MSVC 与 WebView2。

```bash
npm --prefix apps/desktop ci
npm --prefix apps/desktop run check
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --all-targets
npm --prefix apps/desktop run tauri:build -- --bundles nsis
```

Windows 正式构建和本地测试均使用 MSVC 工具链；Windows CI 默认执行桌面单元测试。GNU 工具链出现原生依赖链接或加载器错误时，应区分环境问题与代码失败，不能以排除桌面后的检查代替桌面验证。

## Windows 免安装包

免安装构建的文件职责、完整打包脚本、独立自动构建参考、合并后恢复步骤和验收标准见 [免安装实现与重建规范](portable-build.md)。该规范包含功能重建任务及 [同步原作者代码并保留免安装功能的提示词](portable-build.md#8-同步原作者代码并保留免安装功能的提示词)；其中独立 `portable.yml` 是重建模板，不代表当前仓库已启用该入口。

免安装包用于解压后直接启动桌面应用，不需要运行 NSIS 安装程序。它仍然依赖目标电脑上的 Microsoft Edge WebView2 Runtime，也仍然把配置、数据库和 CA 保存在用户数据目录中；“免安装”不表示所有数据都保存在 EXE 旁边，也不表示安装 CA 无需管理员权限。

### GitHub 云端构建与公开下载

需要让未登录用户下载时，使用新增的 **Publish Windows portable ZIP**：仓库所有者在 Actions 点击 **Run workflow**，选择 `green-version`，填写与当前应用版本匹配的唯一标签，例如 `portable-v1.9.1-1`。工作流从源码构建并校验 ZIP，再自动上传到公开 Release，无需手动上传。普通推送不会触发发布。

该入口仅用于公开分叉仓库 `violet-mio/haxsd-byok`。首次接入只需把 `.github/workflows/portable-release.yml` 这一个文件合入默认分支 `main`，Actions 才会列出该工作流并显示 `Run workflow`；不要把 `green-version` 整体合并到 `main`，`main` 保持上游镜像，完整构建文件放在 `green-version`。之后每次只需确认目标代码已推送，在 Actions 选择 **Publish Windows portable ZIP → Run workflow → green-version**，填入唯一标签并运行。工作流使用内置 `GITHUB_TOKEN`，无需更新签名私钥；ZIP 发布不设为 Latest，也不改变安装包更新机制。完整的首次接入与每次发布步骤见 [公开免安装 ZIP 发布](portable-build.md#9-手动构建并自动发布公开免安装-zip)。

以下原有入口仍用于只构建、不公开发布的验证；其 Actions Artifacts 下载要求登录 GitHub。

`release.yml` 在 GitHub 托管的 `windows-latest` 环境中安装 Node.js 和 Rust、编译前后端，同时生成 NSIS 安装包和免安装 ZIP。EXE 来自本次云端构建，WebView2 加载器来自已提交的 `apps/desktop/src-tauri/webview2/WebView2Loader.dll`；不读取本地的“免安装包”文件夹，也不需要上传本地编译产物。

1. 将工作流、打包脚本和源码提交并推送到 GitHub。工作流需要先存在于默认分支，Actions 页面才会显示手动运行入口。
2. 由仓库所有者进入 **Actions → Release haxsd byok desktop app → Run workflow**，选择需要构建的分支并运行。
3. 成功后打开该次运行，在 **Artifacts** 中下载 `portable-windows-x64`。解开 Actions 下载的外层压缩包后，可以得到 `haxsd-byok-<版本>-windows-x64.zip`；再将这个免安装 ZIP 解压到独立目录，启动 EXE。
4. 安装包单独位于 `manual-installer-windows` 产物中。手动运行不会发布 GitHub Release，也不要求配置更新签名私钥；它会关闭本次构建的更新签名产物生成。

正式标签发布仍要求配置 `TAURI_SIGNING_PRIVATE_KEY` 等现有发布条件。安装包、更新签名与 `latest.json` 按原流程生成，免安装 ZIP 作为额外附件上传到同一草稿 Release，并在检查包内文件后才转为公开发布。

免安装 ZIP 用于手动下载和解压，不是免安装原地自动更新包。应用内更新仍使用安装包；需要保持免安装使用方式时，退出程序后手动解压新版并替换 EXE 和 DLL，用户数据目录保持不动。

### 本地构建（可选）

本地验证和云端使用同一个打包脚本。在仓库根目录执行（先按上文安装构建依赖）：

```powershell
npm --prefix apps/desktop ci
if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败' }
npm --prefix apps/desktop run tauri:build -- --no-bundle -- --locked
if ($LASTEXITCODE -ne 0) { throw '桌面构建失败，请勿使用旧产物打包' }
$version = (Get-Content -LiteralPath apps/desktop/package.json -Raw | ConvertFrom-Json).version
& ./.github/scripts/package-portable.ps1 -Version $version
```

`tauri:build` 会先构建前端并将页面编入桌面应用；`--no-bundle` 跳过安装程序打包。不要只复制开发模式的 EXE，也不需要额外分发前端 `dist` 或独立的服务端程序。

打包脚本只接受以下两个文件，并将它们放在 ZIP 根目录：

- `target/release/haxsd-byok-desktop.exe`：本次 release 构建的桌面程序，包含前端与本地服务。
- `apps/desktop/src-tauri/webview2/WebView2Loader.dll`：仓库内的 Windows x64 WebView2 加载器，与 EXE 放在同一目录。

生成的文件位于 `target/portable/haxsd-byok-<版本>-windows-x64.zip`。如果显式指定了 Rust target 或 `CARGO_TARGET_DIR`，通过脚本的 `-Executable` 指定实际 EXE 路径。输入缺失或为空时脚本直接失败，不会生成半套包；打包回归测试由 Windows CI 执行。

不要把数据库、日志、API Key、`ca.key`、用户数据目录或整个构建目录打进包里。生成的 EXE、DLL 和 ZIP 是分发产物，不是源码文件。

### 目标电脑的 WebView2 依赖

`WebView2Loader.dll` 只是加载器，不能替代 WebView2 Runtime。若启动时提示 `Could not find the WebView2 Runtime`，请从 [微软 WebView2 下载页](https://developer.microsoft.com/microsoft-edge/webview2/#download-section) 下载 **Evergreen Standalone Installer → x64**，在运行应用的那台电脑或沙盒内安装，再启动 EXE。主系统安装了运行时，不代表 Windows 沙盒里也已安装。

### 首次 CA 与权限

- 普通权限启动软件即可；初始化 CA 只生成本地证书和私钥。
- 安装并信任 CA 会写入 Windows“本地计算机 → 受信任的根证书颁发机构”，需要管理员权限。点击“打开终端”后，软件通过 `runas` 请求提升证书安装进程的权限，主程序无需一直以管理员身份运行。
- 是否显示用户账户控制（UAC）确认窗口取决于系统设置和进程当前权限。UAC 关闭、管理员提权设置为无需提示，或调用进程本来已提权时，都可能只看到安装窗口一闪而过。没有弹窗不代表没有使用管理员权限。
- 手动执行界面提供的 `certutil -addstore -f Root ...` 命令时，应使用管理员 PowerShell 或 CMD。

### 干净环境验收

使用 Windows 沙盒或干净虚拟机；Windows 沙盒需要受支持的系统版本、硬件虚拟化以及已启用对应 Windows 功能。先安装 WebView2 Runtime，再复制免安装包并测试：

1. 首次启动时，CA 应未初始化；初始化后应提示安装并信任证书。
2. 安装成功后应显示“CA 已就绪”；若出现 UAC 提示，分别验证取消后仍未信任、重试并授权后成功。
3. 对比本地 `ca.crt` 与 `Cert:\LocalMachine\Root` 中证书的指纹，确认安装的是本次生成的同一份证书，而不是仅检查同名证书。
4. 完全退出应用（含托盘）后重新启动，CA 应仍为已就绪。

默认数据目录为 `%USERPROFILE%\.haxsd-byok-devin-v3`，证书位于其中的 `ca\ca.crt`。检查 UAC 策略可在测试环境中逐行执行以下只读命令：

```powershell
reg.exe query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" /v EnableLUA
reg.exe query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" /v ConsentPromptBehaviorAdmin
```

`EnableLUA = 0x0` 表示 UAC 未启用；启用 UAC 时，`ConsentPromptBehaviorAdmin = 0x0` 表示管理员提权无需提示。沙盒中的设置应实际检查，不能把沙盒是否弹窗直接作为普通用户电脑的验收结论。证书安装成功、应用重启识别成功、授权提示与取消行为应分别记录，未执行的项目不算通过。

关闭 Windows 沙盒会清除其中安装的运行时、证书和应用数据，请先保存必要的脱敏截图与错误信息。无需为测试删除主系统的 CA 或修改主系统 UAC 策略。

## 本地热更新开发

安装版运行时，直接 `npm run dev:web` 会和它争同一个数据目录的 `app.lock`。开发服务改用独立数据目录，安装版可以继续运行，避免关闭应用打断正在进行的会话：

```powershell
$env:HAXSD_BYOK_DATA_DIR = Join-Path $env:TEMP "haxsd-byok-dev-data"
npm --prefix apps/desktop run dev:web
```

打开 `http://127.0.0.1:3000/__byok-api__/`。Rust 服务监听 `3000`，Vite 监听 `1420` 并提供 HMR；前端改动直接在浏览器刷新验证。

- 前端改动：保存后由 Vite 热更新，不需要重新构建安装包。
- Rust 改动：重启 `dev:web` 即可，不需要覆盖安装。
- 需要真实统计或设置数据时，用 SQLite backup 把正式库复制到开发目录，不要直接复制正在写入的 `.db`、`-wal`、`-shm` 文件。
- 开发副本如果启用了 Devin、Codex 或 Claude 网关，要先关闭这些网关，避免和正在运行的安装版抢回环端口。
- 只有阶段完成、需要通过安装包验收或发布时才执行 `tauri:build` 并覆盖安装，不要每改一处就重建。

Monaco 当前版本内置一份 DOMPurify 源码。两个 Vite 配置通过 `plugins/monaco-dompurify-plugin.ts` 将该内部导入统一解析到项目锁定的 DOMPurify；开发模式将 Monaco（含子路径导入）排除在依赖预打包外，并处理导入路径上的版本查询参数，避免绕过解析规则。仅更新 npm override 不会替换内置源码。`npm run test` 会检查开发配置与版本化导入，并实际构建 Monaco 消毒入口检查版本。升级 Monaco 或 DOMPurify 时，同步核对这条解析路径与测试。

Windows 检出保持 LF，避免 CRLF 改变提示词前缀。可设置 `git config core.autocrlf false` 与 `git config core.eol lf`；不要为了改行尾覆盖工作区修改。

## 发布

1. 同步 `apps/desktop/package.json`、`apps/desktop/src-tauri/Cargo.toml`、`tauri.conf.json` 的版本，同时更新两个 lock 文件的对应条目。
2. 验证并提交到本仓库 `main`。
3. 创建并推送产品标签，例如 `haxsd-byok-v1.0.18`；每次代码发布使用递增版本。
4. `release.yml` 构建 Windows 安装包和免安装 ZIP、签署 Tauri 更新、生成清单并公开发布。
5. 验证流程成功、Release 非草稿、清单匿名可读、版本一致、公钥可验证签名；再验证覆盖安装、启动和配置保留。

正式产物包含 `x64-setup.exe`、`.exe.sig`、`latest.json` 与 `haxsd-byok-<版本>-windows-x64.zip`。手动触发 `release.yml` 只产生 Actions 中的免安装 ZIP 和未签署更新的安装包，不发布正式 Release；独立 `portable-release.yml` 则按上文规则公开发布 ZIP 和校验文件。签名私钥不得进入源码、日志或反馈。

上游同步见 [UPSTREAM.md](../UPSTREAM.md)。两产品不互相移植；与上游历史没有共同祖先，不可直接合并上游 main。
