# AICCI 本地版维护手册

本仓库由 [HBAI-Ltd/Toonflow-app](https://github.com/HBAI-Ltd/Toonflow-app) 改造而来：全部模型调用指向 AICCI 网关，一份密钥驱动文本、图像、视频、语音与内置 Claude Code。

---

## 0. 先建立版本基线（只需做一次）

改造目前是**未提交的工作区改动**，`git pull` 或 `git checkout` 会直接覆盖。先落一个自己的分支：

```bash
cd /workspace/Toonflow-app
git checkout -b aicci
git add -A
git commit -m "feat: AICCI 本地版（统一密钥 + 内置 Claude Code + 纯本地化）"
```

之后：

| 分支 | 用途 |
| --- | --- |
| `master` | 只跟踪上游，不改 |
| `aicci` | 你的发行分支，所有改造提交在这里 |

内置 Claude Code（约 63 MB）已加入 `.gitignore`，不进入版本库，换机器时用脚本恢复（见 2.3）。

---

## 1. 改动的分布（改代码前先看这里）

| 能力 | 入口文件 |
| --- | --- |
| 文本模型清单 | `apps/server/resources/builtinProviders/language/aicci.ts` |
| 图像/视频/语音/音乐适配 | `apps/server/resources/builtinProviders/media/aicci.ts` |
| 统一密钥注入 | `apps/server/src/utils/credential.ts` |
| 供应商初始化 | `apps/server/src/utils/media/initializeProviders.ts` |
| Claude Code 后端 | `apps/server/src/routes/claudeCode/index.ts` |
| Claude Code 前端 | `apps/web/src/pages/claudeCode/index.vue` |
| 密钥面板 | `apps/web/src/components/settings/panels/credential/index.vue` |
| 网关地址（账号/插件等） | `apps/server/src/utils/channel/toonflow.ts` |
| 桌面端打包 | `electrobun.config.ts` |

运行时数据在 `data/`（已被 git 忽略）：`data/settings.json` 存配置与密钥，`data/providers/aicci.ts` 是**实际生效**的媒体适配器副本。

> 关键规则：改 `resources/builtinProviders/*` 只影响「新安装」；已运行过的实例读 `data/providers/aicci.ts` 和 `settings.customProviders`，必须再执行一次同步脚本。

---

## 2. 三个高频维护动作

### 2.1 网关新增/下线模型

```bash
# 只读 /v1/models，不发起生成，不消耗额度
bun scripts/aicci/check-models.mjs
```

输出会列出「本地缺少」和「本地多余」。补充步骤：

1. 文本模型：在 `language/aicci.ts` 的 `models` 数组里加 `{ "id": "...", "label": "...", "type": "text" }`
2. 媒体模型：在 `media/aicci.ts` 的 `models` 数组里加条目，至少包含 `id`、`label`、`type`，视频还需 `mode`、`durationResolutionMap`，图像需 `imageSizes`、`imageRatios`
3. 同步到运行时：

```bash
bun scripts/aicci/sync-provider.mjs
```

4. 重启后端，刷新界面确认模型数量。

媒体模型的能力参数可以从网关读取，不必手写猜测：

```bash
curl -s https://api.lolol1010.icu/v1/model-catalog/<模型ID>?compact=0 \
  -H "Authorization: Bearer $AICCI_API_KEY"
```

### 2.2 更换统一密钥

界面「设置 → API 密钥」填写后点验证（只会请求 `/v1/models`）。也可以直接改 `data/settings.json`：

```json
{ "settings": { "aicciApiKey": "sk-..." } }
```

规则：供应商或媒体配置里单独填的 Key 优先；留空则回落到统一密钥。改完重启后端。

### 2.3 安装 / 升级内置 Claude Code

Windows 构建机运行 `bun scripts/aicci/setup-claude-code.mjs`，下载并校验脚本内指定版本的原生 Claude Code，按构建机架构打包。用户没有安装 Git for Windows 时，原生 CLI 可使用系统自带的 Windows PowerShell。

macOS、Linux 和移动版的现有构建使用 `bun scripts/aicci/setup-claude-code.mjs --version 1.0.128`。两种安装方式都恢复至 `apps/server/resources/claude-code`，编码台从包内的 `package.json` 读取版本。

默认模型是 `ak-claude-sonnet-4-5`（轻量任务 `ak-claude-haiku-4-5`），可用环境变量覆盖：

| 变量 | 作用 |
| --- | --- |
| `TOONFLOW_CLAUDE_CODE_MODEL` | 默认对话模型 |
| `TOONFLOW_CLAUDE_CODE_SMALL_MODEL` | 后台小模型 |
| `TOONFLOW_CLAUDE_CODE_ROOT` | 允许操作的根目录（默认 `data/workspaces`） |
| `TOONFLOW_AICCI_BASE_URL` | 网关地址，默认 `https://api.lolol1010.icu` |

---

## 3. 构建与打包

```bash
# 开发（前端 5173 + 后端 3000）
bun run dev

# 全量构建：tools → ext → web → server
bun run build

# 只构建后端（产物 build/server）
bun run build:server

# 桌面端
bun run build:desktop      # 编译
bun run package:desktop    # 出安装包
```

打包配置在 `electrobun.config.ts`，已包含两条资源拷贝：

```
"apps/server/resources/builtinProviders": "builtinProviders",
"apps/server/resources/claude-code": "claudeCode",
```

**打包前务必确认 `apps/server/resources/claude-code` 存在**，否则安装包里没有 Claude Code。

---

## 3.1 自建更新服务器

发版不再依赖任何官方服务：构建产物发布到 `apps/updateServer/public`，上传到自己的服务器，客户端凭 API 密钥拉取。

```bash
appVersion=2.0.1 bun run package:desktop   # 打包，产物含 *-update.json
bun run publish:update <产物目录>            # 校验并写入 apps/updateServer/public
rsync -av --delete apps/updateServer/public/ user@server:/srv/aicci-updates/
```

服务器启动（`UPDATE_TOKEN` 为空则不鉴权）：

```bash
UPDATE_TOKEN='...' HOST=0.0.0.0 PORT=8091 bun apps/updateServer/build/index.js
```

客户端在「设置 → 关于 → 更新源」选择自定义并填地址；密钥在「设置 → 开发者」填写，留空自动复用统一 API 密钥。

完整协议、Nginx 配置、排错表见 [docs/update-server.md](docs/update-server.md)。

---

## 4. 跟进上游更新

### 策略 A：锁定版本（推荐）

纯本地版对外部功能依赖已切断，上游更新主要是 UI 修补。稳定使用就停在此版本，只做第 2 节的模型与 Claude Code 维护。

### 策略 B：合并上游

```bash
git fetch origin
git checkout aicci
git merge origin/master
```

冲突会集中在两类文件：

1. **域名/品牌替换过的文件**（约 250 个）——优先接受上游版本，再按下表重放替换
2. **改造过的核心文件**（`credential.ts`、`aicci.ts`、`claudeCode/`）——保留本地版本，手工吸收上游改动

重放替换时的对照表：

| 上游 | 本地 |
| --- | --- |
| `api.toonflow.net` | `api.lolol1010.icu` |
| `toonflow.net` | `api.lolol1010.icu` |
| `Toonflow`（品牌名） | `AICCI` |

**不要替换**：`HBAI-Ltd/Toonflow-app` 仓库地址、Bun / Mozilla / WebView2 / NuGet 等第三方下载链接、`toonflow.ts` 里的接口路径 `/web/toonflow/*`（路径属于网关契约，与品牌无关）。

合并后必跑：`bun run typecheck` 和 `bun run build`。

### 策略 C：整体重放

保留上游新代码，把本地改造按第 1 节的文件清单重新落一遍。适合上游大版本重构、合并冲突失控时。

---

## 5. 备份

只需要备份 `data/`，其中最关键的是：

| 路径 | 内容 |
| --- | --- |
| `data/settings.json` | 统一密钥、文本供应商、界面偏好 |
| `data/providers/aicci.ts` | 生效中的媒体适配器 |
| `data/nodes`、`data/tools`、`data/ext`、`data/skills` | 已安装的节点、工具、扩展、技能 |
| `data/workspaces` | 项目与生成产物 |

```bash
tar -czf aicci-data-$(date +%F).tar.gz data/
```

代码侧另存：`git bundle create aicci-$(date +%F).bundle --all`。

---

## 6. 改完后的自检清单

```bash
curl -s localhost:3000/api/ai/models | head -c 200          # 文本模型，应全为 aicci
curl -s localhost:3000/api/ai/media/models | head -c 200    # 媒体模型
curl -s localhost:3000/api/claudeCode                       # available: true
```

| 检查项 | 预期 |
| --- | --- |
| 设置 → 供应商 | 只有 AICCI，文本 144 个模型 |
| 设置 → 媒体模型 | 只有 AICCI，图像 11 / 视频 27 / 音频 2 |
| 不填密钥点生成 | 返回 400「请先填写统一 API 密钥」，不发出请求 |
| Claude Code 页面 | 版本 1.0.128，模型下拉为 `ak-claude-*` |
| 首页侧边栏 | 无插件市场，入口为 Claude Code |

**验证密钥或模型时只用 `/v1/models`**，不要用生成接口试错，避免消耗额度。

---

## 7. 已知边界

- **账号 / 钱包 / 插件市场**：接口路径仍是 `/web/toonflow/*`，AICCI 网关未提供，相关面板已移除；供应商列表请求失败会自动回落到本地 manifest。
- **模型价格**：适配器未实现 `getPrice`，界面按「以实际扣费为准」展示，不影响生成。
- **联网搜索工具**：默认 DuckDuckGo（免密钥），可选 DeepSeek / Tavily，需要各自单独的 Key。
- **Claude Code 权限**：以 `bypassPermissions` 运行，默认根目录限制在 `data/workspaces`；需要改源码时显式设置 `TOONFLOW_CLAUDE_CODE_ROOT`。
- **匿名统计**：默认关闭（`privacy.dataCollectionEnabled` 为 false 才上报），保持关闭即可。

### 互动剧导演工坊

`apps/idrama` 保留原互动剧页面与故事工作流。AICCI 的 Web 构建同时生成 `build/web/idrama`，随桌面资源一起打包。桌面独立模式从主页打开「互动剧导演工坊」。项目、改编草稿和素材保存在用户数据目录的 `idrama` 下。旧独立版的工程可通过项目中心的备份导入迁移。

剧本和视频复用 AICCI 的统一密钥。视频从当前模型目录选择参数并使用 AICCI 媒体任务；成片验证使用 AICCI 的 FFmpeg 设置。视频预算按可用的人民币报价估算，实际账单以中转站记录为准。
