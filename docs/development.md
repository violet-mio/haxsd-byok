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

## 合并上游后保留或重建供应商密钥查看功能

下面的提示词面向贡献者，用于在当前源码中保留或重建“查看供应商密钥”功能。功能规范覆盖界面入口与计数、服务端分组与读取、桌面访问凭证、安全修复、演示数据、本地化、测试和用户说明；即使原功能分支与提交已不可用，也应能仅凭本文和目标源码重建。历史版本号提升不属于功能要求，未来重建应沿用目标源码的版本，不照搬旧版本号或旧依赖。

默认任务从已完成上游合并的源码开始，只授权本地实现与验证；本节本身不授权获取远端、合并分支、暂存、提交、推送或发布。需要执行上游同步时，先另行确认目标仓库、分支与授权，再使用本节验收该功能。

```text
请基于当前源码，保留或恢复「模型库 → 供应商密钥」功能，直接修改代码并完成必要验证，不只给方案。先阅读仓库规则和本文，核对 Git 状态、当前分支、已有功能与测试；分支名、版本号和目录以实际源码为准，不依赖旧聊天或固定提交。

### 合并与实现原则
- 优先复用上游已有的等效实现，只补缺失行为；以最新上游业务代码、目录、依赖和锁文件为基础，避免重复模块或整份覆盖共享文件，也不要反复套用旧补丁。
- 遇到用户未提交改动或未完成合并，保留现场并说明重叠范围；不能自行丢弃、stash 或提交。存在无法解释的行为冲突时先报告，不能整份选择 ours/theirs 或无条件以旧分支为准。
- 只实现下述查看功能，不改模型配置的保存与请求语义，不新增供应商表、数据库迁移或旧版兼容层；保留原有模型增删改、发现、测试、插件及免安装构建能力。
- 不修改 Cursor、Devin、Codex、Claude Desktop 的接管、协议、模型目录或推理行为。确需触及这些边界时，先按仓库规则核实对应版本官方实现，证据不足则停止该部分改动。
- 默认只授权本地源码、测试和产品文档修改及验证，不暂存、不提交、不推送、不创建标签、不发布 Release，不擅自升版本或修改数据目录、产品标识、更新公钥与更新源。
- 公开文档只保留产品与贡献者需要的规范；内部方案、审查记录、真实凭据和机器信息按仓库规则存放，不写入公开源码或日志。

### 数据与 API
- 当前完整路径为 `GET /__byok-api__/api/provider-keys` 和 `GET /__byok-api__/api/provider-keys/{key_id}`；前端共享请求函数已添加 `/__byok-api__/api` 前缀。上游路径变化时按当前结构适配，不新增旧路径兼容。
- 从现有模型配置读取数据，不额外保存一份密钥。服务端仅按原始 `base_url` 去除首尾空白和末尾 `/` 后分组，不按脱敏后的显示地址分组。因此两个仅查询参数不同的地址仍是两组，即使显示地址相同。
- 每组返回 `id`、`label`、`address`、`address_redacted`、`model_count`、`credentials[]`；组内完全相同的非空密钥去重，不同密钥分别列出。密钥引用只有 `id` 和 `usage_count`；空白密钥不计入密钥数量，但对应模型仍计入 `model_count`。现实现使用模型记录的 `model_hash` 作为组和密钥读取句柄，不用原始 URL 或密钥值作前端标识。
- 分组只覆盖现有模型库记录的 `base_url` 和 `api_key`，不把插件账号、客户端登录凭据或自定义请求头扩展成可查看密钥。按模型存储返回的顺序保留分组和密钥首次出现的顺序；组标签优先用该组首条模型非空的 `group_name`，否则取脱敏地址的主机名，再否则使用显示地址。密钥仅按原字符串完全相等去重，trim 只用于判断是否为空，不修改读取值。
- `address` 只用于展示：去掉 URL 用户名、密码、查询参数和片段；解析失败显示 `—`，并设置 `address_redacted`。分组元数据不含密钥值、模型名称或模型 ID，原始地址仅用于服务端分组和原有模型请求，不能被展示脱敏逻辑改写。现有脱敏不保证清除 URL 路径中人为嵌入的秘密，不能宣称任意地址均已完全脱敏。
- 明文接口先验证请求头 `x-haxsd-byok-provider-key-access`，缺失或错误返回 403，通过后才按句柄从现有存储取一把非空密钥，返回 `{ api_key }`；记录不存在或未配置密钥应返回错误，不扩展普通模型列表来返回明文。
- 访问凭证由 `ControlService` 为本次服务实例随机生成，生命周期随实例结束，不是 60 秒短时令牌。经 `App` 交给桌面运行时，通过 Tauri 初始化脚本注入 `window.__HAXSD_BYOK_PROVIDER_KEY_ACCESS__`；只有页面 origin 严格等于本次绑定地址的 origin，且路径以 `/__byok-api__/` 开头时才注入。复用窗口保持同一实例凭证，重建窗口仍由桌面运行时注入，不通过普通 HTTP 接口、静态资源或持久化存储发放凭证。
- 凭证生成复用现有 UUID v4 随机能力（现实现为无连字符的十六进制串），服务状态克隆沿用同一值，服务端校验完整值而非前缀；不要改成固定值、可预测值或仅由模型句柄推导。初始化脚本只读、不可重新配置地定义该窗口属性，继续保留窗口导航限制；这是注入约束，不代表可抵御受信页面中的恶意脚本。
- 前端校验分组响应的字符串字段、布尔字段、非负安全整数 `model_count`、密钥引用数组及其中正安全整数 `usage_count`，坏组按现有 API 规则丢弃，避免页面崩溃。明文请求对句柄进行 URL 编码，无访问凭证直接失败，并验证响应 `api_key` 是非空字符串；列表校验或错误日志不能输出原始密钥响应。
- 列表和明文请求使用 `cache: "no-store"`；处理函数的成功、拒绝和业务错误响应均设置 `Cache-Control: no-store`，同时保留已有跨站来源检查。仅靠同源限制或随机句柄不足以阻止其他本机进程直接请求明文。
- 普通浏览器或独立服务模式没有桌面注入凭证，应拒绝明文读取，不为方便调试增加绕过。演示模式只使用虚构数据和演示凭证，不能把演示凭证用于真实服务。该保护不能抵御能读取同用户进程内存、控制 WebView 或在受信页面执行脚本的攻击者。

### 界面行为
- 模型库保留「模型列表」，增加独立「供应商密钥」视图，不列出模型名称，也不增加密钥编辑功能。卡片未展开时就分别显示“不同密钥数”和“模型数”，不能把模型数当密钥数；无密钥显示 0，展开后提示“未配置”。同地址多把密钥按“密钥 1、密钥 2”分别查看，不展示各自对应的模型。
- 默认进入「模型列表」。供应商密钥视图独立读取分组元数据，读取列表不得同时抓取所有明文；进入时加载，失败可重试，空列表提示先在模型库添加配置。一次最多展开一个服务商，切回模型列表卸载密钥组件；保留模型页原工具栏、导入入口、编辑与测试流程，并适配页面高度估算和滚动，不能只添加一个无法正常展示的 Tab。
- 默认密钥遮蔽，显示为 `••••••••••••••••`；点击“查看 API Key”才读取一把，同一时间只显示一把，点眼睛图标可隐藏。
- 密钥成功显示后开始 60 秒倒计时；到期、手动隐藏、折叠或切换服务商、切回模型列表时清除当前明文。组件卸载时取消请求和计时器，不保留可复用的明文状态；这不等于对进程内存进行可靠擦除。
- 清除或切换时中止正在进行的明文请求，并使用请求代次等机制忽略迟到响应，防止隐藏之后旧请求又把密钥显示出来。提供加载、失败重试与空状态，不在日志、浏览器持久化存储或全局缓存中保存明文。
- 密钥显示期间可点击复制，使用桌面剪贴板助手；复制内容不随页面隐藏自动清除，剪贴板历史或同步可能继续留存。60 秒只限制界面显示，不撤销已复制内容。
- 查看请求期间对应按钮禁用并显示加载图标，失败显示读取错误，复制成功与失败使用既有消息提示。折叠按钮保留 `aria-expanded` / `aria-controls`，查看、隐藏、复制按钮提供可翻译的可访问名称；复用项目主题与排版，长地址和密钥省略显示，密钥不作为 title 或可选中文本暴露，完整复制仅通过显示期间的复制按钮。
- 地址栏下方若地址被脱敏，显示“出于安全考虑，部分地址信息已隐藏”。复用当前 UI 与剪贴板依赖，补齐 zh-CN、en-US、ru-RU 翻译，并用项目扫描命令生成本地化目录，不整份覆盖生成文件。

### 验收与交付
- 先核对当前 npm scripts、Rust workspace 与平台依赖。现有 `npm --prefix apps/desktop run check` 已包含两项类型检查、测试和前端构建，无需再重复运行整套 `npm run test`；改动翻译时先运行 `npm --prefix apps/desktop run i18n:scan`。
- 快速定向检查：`node --test apps/desktop/tests/providerKeys.test.mjs apps/desktop/tests/demo-contract.test.mjs`；后端：`cargo test --locked --manifest-path server/Cargo.toml provider_key`，以及实际受影响的来源限制测试。按项目要求运行 `cargo fmt --all -- --check`、`cargo clippy --locked --workspace --all-targets -- -D warnings` 和受影响的桌面测试。环境不足时明确报告，不能删除测试、放宽鉴权或升级依赖来绕过失败。
- 测试覆盖同地址同密钥去重、同地址不同密钥、空白密钥、模型数与密钥数分离、仅末尾斜杠不同的地址、脱敏后看起来相同但原始参数不同的地址不合组，以及元数据不含密钥和 URL 凭据。明文鉴权应覆盖缺失、错误及正确凭证，业务错误与 no-store；不能只验证错误响应构造函数。
- 演示数据至少包含同地址同密钥的复用与同地址不同密钥两种情况，列表不带明文，读取按句柄返回虚构密钥，并模拟无效凭证拒绝、不存在记录及 no-store。同步更新 demo 合约测试对动态明文路由的识别，不能用“未支持接口”排除来绕过覆盖。用户指南同步说明入口、计数、去重、显示与复制、安全限制。
- 用虚构数据验收计数：同一地址三条模型分别用 `demo-key-a`、`demo-key-a`、`demo-key-b`，折叠卡片显示“2 把不同密钥”和“3 个模型”，展开后两把分别可查看与复制；没有配置密钥的另一地址显示“0 把不同密钥”和“未配置”。显示第二把时第一把立即隐藏，不需等待第一把倒计时结束。
- 现有 `providerKeys.test.mjs` 主要检查源码文本，Rust 用例覆盖分组与部分响应构造；这些检查不能替代真实接口鉴权、WebView 注入、计时与异步竞争验证。缺少行为测试时按仓库现有测试工具补充，至少在真实桌面环境验收：折叠态计数、逐把显示、复制、60 秒隐藏、切换视图清理，以及请求未完成就折叠后迟到响应不会恢复明文。
- 在具备 Windows/MSVC 和 Tauri 依赖时，可运行 release 构建：`npm --prefix apps/desktop run tauri:build -- --no-bundle --config ../../.github/tauri-build-unsigned.json -- --locked`。这是 release 构建，不是调试构建；需要免安装 ZIP 时另按 docs/portable-build.md 操作，构建失败不能使用旧 EXE 打包。
- 只使用虚构密钥与独立测试数据，不修改真实模型、客户端接管或证书配置。真实桌面注入与普通无凭证 HTTP 请求的对照必须分别验收，不能把 demo 页面可用当作桌面安全验证通过。
- 最终报告修改文件和原因、实际命令与结果，并分别标注静态核对、自动化测试、桌面构建、真实桌面操作；未运行项明确标为未验证。审查最终差异，仅保留本功能所需内容。
```

当前实现的定位入口如下；它们是代码导航，不要求未来上游保持相同目录。上游已有等效职责时在新位置适配，不新增旧路径兼容，也不把本清单当作整文件覆盖清单。

- `server/src/control/mod.rs`：注册两条供应商密钥路由，沿用管理面的来源限制。
- `server/src/control/provider_keys.rs`：列表与明文 HTTP 响应、凭证校验及 no-store。
- `server/src/control/service/provider_keys.rs`：从现有模型存储分组、去重、脱敏及单把读取。
- `server/src/control/service/mod.rs`：生成、持有和校验服务实例凭证。
- `server/src/app.rs`：向桌面壳提供与管理服务相同的凭证；桌面运行时由桌面壳持有，不属于此模块。
- `apps/desktop/src-tauri/src/desktop.rs`：持有运行时凭证并在受信页面初始化时注入；保留窗口、托盘与服务生命周期。
- `apps/desktop/src/shared/api.ts`：元数据类型、响应校验、按需明文请求与既有剪贴板助手；只有明文请求携带访问凭证，列表请求不带。
- `apps/desktop/src/demo/api.ts`：虚构分组、凭证与读取行为；与真实 API 合约一致。
- `apps/desktop/src/features/models/ModelLibraryPage.tsx`：模型列表与供应商密钥视图切换。
- `apps/desktop/src/features/models/provider-keys/ProviderKeysTab.tsx` 与同目录 `ProviderKeysTab.module.scss`：计数、折叠、显示、复制、计时和异步清理界面。
- `apps/desktop/src/i18n/locales/` 与 `apps/desktop/src/i18n/generated/catalog.json`：三种语言文案及扫描生成的目录。
- `apps/desktop/tests/providerKeys.test.mjs`、`apps/desktop/tests/demo-contract.test.mjs` 及相关 Rust 模块内测试：现有定向回归入口，覆盖范围需按上文补齐。
- `docs/user-guide.md`：用户可见行为和安全边界；本文：贡献者重建规范。

冲突解决以最新上游结构和上述可验收行为为依据。上游已提供更安全的等效读取方式时优先复用；不能为保留旧代码放宽保护，也不能无条件用当前分支覆盖上游。

## 发布

1. 同步 `apps/desktop/package.json`、`apps/desktop/src-tauri/Cargo.toml`、`tauri.conf.json` 的版本，同时更新两个 lock 文件的对应条目。
2. 验证并提交到本仓库 `main`。
3. 创建并推送产品标签，例如 `haxsd-byok-v1.0.18`；每次代码发布使用递增版本。
4. `release.yml` 构建 Windows 安装包和免安装 ZIP、签署 Tauri 更新、生成清单并公开发布。
5. 验证流程成功、Release 非草稿、清单匿名可读、版本一致、公钥可验证签名；再验证覆盖安装、启动和配置保留。

正式产物包含 `x64-setup.exe`、`.exe.sig`、`latest.json` 与 `haxsd-byok-<版本>-windows-x64.zip`。手动触发 `release.yml` 只产生 Actions 中的免安装 ZIP 和未签署更新的安装包，不发布正式 Release；独立 `portable-release.yml` 则按上文规则公开发布 ZIP 和校验文件。签名私钥不得进入源码、日志或反馈。

上游同步见 [UPSTREAM.md](../UPSTREAM.md)。两产品不互相移植；与上游历史没有共同祖先，不可直接合并上游 main。
