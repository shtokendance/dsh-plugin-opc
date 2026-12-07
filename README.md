# OPC 插件新手上手指南

通过 DeepSeek Harness（DSH）安装 `dsh-plugin-opc`，在右侧打开 **OPC 工作台**，即可进入企业知识库、技能、MCP 和应用。首次使用按 **安装插件 → 打开工作台 → 配置网关 → 企业登录 → 选择空间** 的顺序操作。

本文配图于 2026-11-19 从 DeepSeek Harness 桌面客户端采集。安装示例使用 OPC 插件 `0.1.23`，应用部署示例使用 `0.1.26`。企业空间和资源列表以当前账号的授权为准。

| 模块 | 可以做什么 |
| --- | --- |
| 知识库 | 查找企业文档，或在对话中让 AI 根据文档回答 |
| 技能 | 查找、安装和调用已开放的技能 |
| MCP | 查看企业服务和工具，按权限查询业务数据 |
| 应用 | 查看已部署应用，或导入本地源码部署新应用 |

## 一、按包名安装插件

1. 打开 DSH，点击左侧 **插件**，然后点击右上角 **添加插件** 旁的下拉箭头。

   ![DSH 插件页和右上角的添加插件按钮](docs/images/workbench/01-plugins.jpg)

2. 点击 **安装第三方插件**。

   ![添加插件菜单中的安装第三方插件选项](docs/images/workbench/02-install-menu.jpg)

3. 在 **包名或地址** 输入 `dsh-plugin-opc`，确认 **安装源** 为 **npm 官方源**，点击 **安装**。

   ![输入 dsh-plugin-opc，安装源为 npm 官方源](docs/images/workbench/03-install-package.jpg)

4. 等待弹窗显示 **已安装**，然后点击 **立即启用**。以结果弹窗中的版本为准。此次安装器显示新版仍在供应链观察期，按包名实际安装了 `0.1.23`。

   ![安装完成弹窗显示实际版本和立即启用按钮](docs/images/workbench/04-install-result.jpg)

5. 回到 **插件 → 已安装插件**，确认 `dsh-plugin-opc` 右侧开关已打开。已经装好的用户可在这里直接核对状态。有更新时，插件页会标记 **可更新**。

   ![已安装插件列表中 dsh-plugin-opc 的启用开关](docs/images/workbench/05-plugin-enabled.jpg)

## 二、打开 OPC 工作台

1. 点击左侧 **新会话**，再点客户端右上角的 **打开右侧边栏** 图标。

   ![新会话右上角的右侧边栏入口](docs/images/workbench/06-open-sidebar.jpg)

2. 在右侧 **开始** 页点击 **OPC 工作台**。右栏已有该标签时，直接点击 **OPC 工作台** 标签。

   ![右侧开始页中的 OPC 工作台入口](docs/images/workbench/07-workbench-entry.jpg)

## 三、配置正式网关并登录

1. 在 OPC 工作台点右上角 **设置**。如果还没登录，也可以点登录页上的 **平台设置**。
2. 在 **统一平台网关** 下，把 **网关服务地址 (Platform Base)** 填为 `https://aiwork.benlai.com`。
3. 点击 **测试连接**。看到 **连接成功（HTTP 200）** 后，点击 **保存并立即生效**，再点 **返回**。

   ![正式网关地址、连接测试结果和保存按钮](docs/images/workbench/09-platform-gateway.jpg)

4. 显示 **连接 OPC 工作空间** 时，点击 **企业微信 / SSO 登录**，在浏览器完成授权后回到 DSH。浏览器关闭时，可点 **重新打开授权页**。如果切换了平台网关，使用新平台的账号重新登录。

   ![OPC 工作台登录入口及当前正式网关](docs/images/workbench/17-app-platform-login.jpg)

5. 登录后，从工作台首页进入 **知识库、技能、MCP** 或 **应用**。点击面板左上角的 **当前模块名称及下拉箭头**，可以在同一个标签页内切换模块或返回首页。

   ![OPC 工作台首页的四个模块入口](docs/images/workbench/08-workbench-home.jpg)

   ![展开 OPC 工作台左上角的模块切换菜单](docs/images/workbench/10-switch-module.jpg)

6. 在知识库、技能或 MCP 页面，从右上角选择 **企业空间**。如列表未更新，点击 **刷新**。在 DSH 对话里提问时，还需要选择可用的模型，并按客户端提示完成模型登录。

## 四、使用企业知识库

从工作台首页或左上角菜单进入 **知识库**。

- **文档全文检索模式**用于找文档。选择检索范围，输入关键词，点击 **开始检索**。看到结果后点击文档标题，可打开正文。
- **知识库目录筛选模式**用于找库。按库名或描述筛选，在目标卡片上点击 **检索此库**，即可切回全文检索并选定该库。

![知识库全文检索模式与可见知识库列表](docs/images/workbench/11-knowledge-search.jpg)

![知识库目录筛选模式与可见知识库列表](docs/images/workbench/12-knowledge-catalog.jpg)

在 DSH 对话中使用知识库时，输入 `@` 和库名，在 **OPC 知识库** 候选中选中目标库，再继续输入问题。可试问「差旅报销需要准备哪些材料？请列出依据文档的名称」。如需让当前会话持续使用某个库，可在卡片上点 **限定问答范围**，使用完毕后点 **取消限定**。

选中的知识库在已发送消息中显示为 `@库名`，旧消息中的引用显示为 `@OPC 知识库`。

检索前可以先选择知识库，限定搜索范围；也可以保留 **全部可用知识库**。实际可见范围由当前账号权限决定。

![在知识库全文检索中选择单个知识库作为搜索范围](docs/images/workbench/13-knowledge-query-result.jpg)

## 五、安装并使用技能

1. 进入 **技能**，输入技能名称或关键词，点击 **立即检索**。可以用 **全部 / 已安装 / 未安装** 切换列表。
2. 有可用技能时，在技能卡片点 **下载安装**，等待卡片显示 **已启用**。
3. 回到 DSH 对话，输入 `/` 和技能名，从候选中选中它，再描述任务。例如安装了 `excel-compare` 后，输入 `/excel-compare`，上传两份表格并说明按哪一列比对。

![OPC 技能页的搜索、安装状态筛选和技能列表](docs/images/workbench/14-skills.jpg)

## 六、查看并调用 MCP 工具

1. 进入 **MCP**，按服务或工具名称搜索。可用 **全部 / 已连接 / 未挂载** 筛选状态。
2. 在可见服务的卡片上展开 **查看可用工具与调试**，核对工具名、用途和参数。选择已连接的只读工具做第一次查询。
3. 在 DSH 对话里说明要用哪个服务、哪个工具以及查询条件。需要排查单个工具时，可展开 **在线调试调用**，按工具定义输入 JSON，再点 **调用**。查看工具返回中的业务数据或实际错误。若客户端弹出审批，先阅读操作和参数。

![OPC MCP 页的服务列表、连接状态和工具入口](docs/images/workbench/15-mcp.jpg)

如果需要显式调用 `opc_mcp_invoke`，应提供准确的 `service_id`、`tool_name` 和 `arguments`。缺少服务 ID 时，可以向平台管理员查询。

**界面示例说明**：本页截图展示当前登录账号可见的知识库、技能和 MCP 服务。实际列表与数量会随账号权限、企业空间及资源配置变化；需要调用具体技能或工具时，请以页面显示的可用状态为准。

## 七、部署应用

以下以 `supplier-audit-tech-handoff` 源码文件夹为例。配图来自 DeepSeek Harness 的 OPC 插件 `0.1.26`，平台网关为 `https://aiwork.benlai.com`，演示应用标识为 `supplier-audit-doc-demo`。请根据自己的应用填写名称和唯一标识。

### 1. 选择应用和源码

在 **OPC 工作台 → 应用** 打开应用中心，点击 **新建应用**。填写应用名称和访问子域名，选择分析模型。选择 **源码文件夹** 或 **ZIP 压缩包**，也可输入本机完整路径。确认源码已选中，再点击 **创建并开始 AI 分析**。

![新建并部署应用向导中的源码文件夹与 ZIP 入口](docs/images/workbench/16-app-source.jpg)

![供应商审厂系统已选中本机源码，可以开始 AI 分析](docs/images/workbench/18-app-source-selected.jpg)

### 2. 与 AI 改造应用

OPC 在独立源码副本上分析应用。左侧分析会话显示 AI 的进展，右侧向导显示导入、方案校验和交付包准备状态。需要补充业务要求时，在左侧分析会话回复。看到 **交付包已生成，可以核对部署内容** 后，点击 **下一步：核对部署内容**。

![供应商审厂系统的源码副本已导入，AI 正在分析](docs/images/workbench/19-app-analysis.jpg)

如果页面显示 **有事项需要你决定**，先在左侧分析会话核对待确认项。例如，这份交接源码含开发演示账号，首次分析在确认管理员登录方式时暂停。部署演示应使用独立的账号配置，保留应用原有的权限检查。

![供应商审厂系统首次分析停在管理员登录方式确认](docs/images/workbench/20-app-review-waiting.jpg)

本例重新导入清除了默认管理员的交付副本，通过了方案及交付包检查。应用所需的管理员可按需在运行配置中初始化。原始交接目录保留原样。

![供应商审厂系统的交付包检查已完成](docs/images/workbench/21-app-package-ready.jpg)

### 3. 核对部署内容并发布

核对应用地址、容器端口、运行配置、数据卷和必填环境变量。带登录的应用应检查鉴权方式和初始账号来源。确认部署所需资源后，点击 **确认配置并发布上线**。

本例使用 Node.js 20、容器端口 `8080` 和默认本地存储。`/app/data`、`/app/uploads`、`/app/reports` 和 `/app/backups` 分别挂载持久化卷。管理员初始化变量留空，部署时保持登录保护，受保护功能待单独验收。

![发布前核对供应商审厂系统的运行配置、端口和持久化卷](docs/images/workbench/22-app-deploy-review.jpg)

### 4. 查看部署和验证结果

在 **部署与使用** 查看构建、启动和验证进度，可展开 **查看服务器部署日志**。若页面显示 **应用已运行 · 技能待验证**，可检查业务验证错误，再按向导提示重试。纯页面应用按提示打开应用并确认页面可用。若出现 **带鉴权凭据重新验证**，填写该应用的测试账号或会话后点击 **仅重试业务验证**。

![供应商审厂系统提交发布后，服务器正在构建镜像](docs/images/workbench/23-app-building.jpg)

本例已发布 `v1`。服务器日志显示镜像构建成功，应用首页探测返回 HTTP 200，应用中心显示 **运行中**。在浏览器中可以打开登录页，应用自带的 `/api/health` 返回 `ok: true`。

![浏览器打开服务器上的供应商审厂系统登录页](docs/images/workbench/25-app-login-page.jpg)

插件要求交付契约中的 `/healthz` 返回此应用的身份标识。本例通过部署域名访问 `/healthz` 时返回 `Not found`，向导显示 **应用健康身份验证失败** 和 **应用已运行 · 技能待验证**。实际验收完成到容器启动和登录页可访问，管理员登录、受保护业务接口和技能调用仍待验证。

![服务器构建和启动成功，插件仍提示健康身份验证失败](docs/images/workbench/24-app-verification.jpg)

业务验证通过且本地技能启用后，在 DSH 对话中输入 `/app-<应用标识>` 调用技能。普通 HTTP/JSON 接口可作为技能调用，写操作会触发 DSH 审批。应用卡片可启用或停用本地技能，升级和回滚会保留该设置。

### 管理已部署的应用

应用创建者可从应用卡片进入 **详情** 或 **版本与回退**，查看日志、版本和存储卷，下载历史制品、单卷备份或整应用备份。平台文件直接保存到运行 DSH 的电脑的下载目录。向导内导出的本地交付包仍有 64 MiB 单文件上限。配置变化后重新验证业务。回滚恢复应用版本和运行配置，保留卷中的业务数据。

## 八、常见问题

| 遇到的情况 | 处理方法 |
| --- | --- |
| 安装结果显示的版本比预期旧 | 查看安装器的版本说明。若提示 `minimumReleaseAge`，以安装结果及已安装插件详情显示的版本为准。 |
| 右侧找不到 OPC 工作台 | 核对 **插件 → 已安装插件** 的启用开关，再进入新会话打开右侧边栏。在 **开始** 页仍找不到入口时，完整退出 DSH 后重新打开。 |
| 企业授权页关闭了 | 点 **重新打开授权页**，或取消后重新发起企业登录。 |
| 登录后列表为空，或输入 `@` 找不到库 | 核对右上角的企业空间并刷新。如仍无资源，请管理员确认当前账号的资源授权。 |
| 知识库检索显示 `INVALID_REQUEST` | 确认列表中有可见知识库，选择具体库再检索。如果选库后仍报错，请提供操作时间、空间和错误码供管理员查看。 |
| MCP 返回 `INTEGRATION_ARGS_KEY_REQUIRED` | 把错误码和工具名交给平台管理员排查。 |
| 对话无法发送 | 检查 DSH 是否已选择可用模型，并按客户端提示完成模型登录。 |

## 九、管理员和开发者

### 平台配置与部署要求

插件通过公开接口接入 DSH。企业认证使用独立凭据命名空间，OPC 服务地址由 `platformBaseUrl` 配置。默认域名是 `https://aiwork.benlai.com`。参见[配置示例](config/overlay.example.yml)、[一期验收记录](docs/acceptance-matrix.md)。

应用部署需要支持 `/integration/v1/apps` 的 Platform。企微登录后即可部署，所有登录用户共享应用列表。部署资源由 Platform 的 `app_deploy.enterprise_deploy_resources` 配置提供。应用目录和部署任务独立于知识空间。DSH Desktop 使用自带 Python，独立 Web 运行需在 PATH 提供 Python 3.9 或更新版本。

### 本地开发

需要 Node.js 24.9 或更高版本、npm，以及一个已安装依赖、生成了 Host/Client 类型和 Web 构建的 DSH 源码目录。以下示例假定两个仓库位于同一父目录：

```sh
npm ci
node scripts/link-dsh.mjs ../deepseek-harness
node scripts/configure-dsh.mjs ../deepseek-harness
npm test
npm run typecheck
npx tsc -p tsconfig.client.json
npm run build
```

链接和类型配置都生成在插件目录内。重新执行 `npm ci` 后需要重新链接。开发时可通过 DSH CLI 的 `web --patch` 加载外部 YAML，把插件入口指向构建后的 `lib/index.js`。

### 发布到 npm

在无未提交文件的发布分支上执行，默认是 `release`。例如 npm 最新版是 `0.1.83`，则从已测试的 `0.1.84-beta` 发布 `0.1.84`。macOS 和 Windows 入口使用同一套参数。

**macOS 或 Linux**

```sh
./scripts/release-npm.sh --check --sync --version 0.1.84
./scripts/release-npm.sh --sync --version 0.1.84 --git-tag auto --push-tag
```

**Windows PowerShell**

```powershell
.\scripts\release-npm.ps1 --check --sync --version 0.1.84
.\scripts\release-npm.ps1 --sync --version 0.1.84 --git-tag auto --push-tag
```

正式执行会创建 `chore/release-<版本>`，更新版本和锁文件，构建并跑测试，再发布安装包。核对公开安装包和 npm 标签后，脚本推送正式版本提交；指定 `--push-tag` 时一并推送 Git Tag。已有版本的 `v*` Tag 触发 GitHub Actions 时，工作流会识别 npm 已发布的版本并跳过重复上传。

如果 npm 已接收但仍在处理，或验证后 Git 推送失败，留在发布分支，用原发布参数加 `--resume` 继续核对并同步 Git。只有 npm 明确拒绝发布且后来解决了原因，才使用 `--retry-publish`。构建或测试失败时，先查看输出并处理发布分支上的未提交修改。

#### 更换发布电脑

安装 Git、Node.js 24.9 或更新版本，以及 Python 3.9 或更新版本。测试会调用 `python3`，Windows 若没有该命令，可在 WSL 中用 `.sh` 入口。配置有发布分支写权限的 GitHub 账号。使用 GitHub CLI 时，可运行 `gh auth login` 和 `gh auth setup-git` 配置 HTTPS 凭据。

```sh
git clone --branch release https://github.com/shtokendance/dsh-plugin-opc.git
cd dsh-plugin-opc
```

```sh
./scripts/release-npm.sh --init --git-name "你的名字" --git-email "你的邮箱" --login
```

```powershell
.\scripts\release-npm.ps1 --init --git-name "你的名字" --git-email "你的邮箱" --login
```

初始化会写入当前仓库的 Git 提交身份并执行 `npm ci`。根据 npm 的提示，在浏览器用有 `dsh-plugin-opc` 发布权限的账号完成登录。凭据由 npm 用户配置管理。以后升级依赖时可重新执行 `npm ci`，或再次运行 `--init` 并省略 `--login`。

#### 参数

| 参数 | 用途和默认值 |
| --- | --- |
| `--version 0.1.84` | 核对预期正式版本。默认从当前 beta 推导，仍需符合补丁版本规则。 |
| `--remote origin`、`--branch release` | Git 远端和发布分支。 |
| `--sync` | 发布和预检前将当前发布分支快进到远端。 |
| `--git-tag auto`、`--push-tag` | `auto` 生成 `v<版本>`，也可传自定义 Tag。只指定 `--git-tag` 时 Tag 留在本地；`--push-tag` 单独使用时采用自动名称。 |
| `--npm-registry URL`、`--npm-tag latest` | 默认用 npm 官方 HTTPS registry 和 `latest`。自定义 npm 标签从该标签取版本基准，标签还不存在时用 `latest`。自定义 registry 若要推送 Git Tag，请使用非 `v` 开头的 Tag，以免触发官方 npm 工作流。 |
| `--npm-userconfig 路径` | 指定已有的 npm 用户配置文件，默认沿用 npm 本机配置。 |
| `--pack-dir 路径` | 默认输出到 `node_modules/.cache/opc-npm-releases`。自定义时可选仓库外目录或 Git 已忽略的目录。 |
| `--wait-seconds 600`、`--poll-seconds 10` | 验证 npm 公开状态的等待时间和检查间隔。 |
| `--init --git-name 名字 --git-email 邮箱` | 初始化当前仓库。可加 `--git-url URL` 设置 Git 远端、`--login` 登录 npm，或 `--skip-install` 跳过依赖安装。 |

两个入口都支持 `--help`。也可以用 `npm run release:npm -- <参数>` 执行相同操作。
