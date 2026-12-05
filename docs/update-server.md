# 自建更新服务器

桌面端更新不经过任何第三方：包由你自己的服务器托管，凭 API 密钥鉴权下载。

```
构建机                    你的服务器 <your-server>
bun run package:desktop   ┌──────────────────────────────────────┐
  → publish:update        │ nginx  /desktopUpdates/ → 127.0.0.1:8091
  → rsync ───────────────▶│ aicci-update.service (node)          │
                          │   /root/aicci-update/public/         │
客户端「检查更新」─────────▶│   鉴权：固定密钥 或 网关 API 密钥      │
                          └──────────────────────────────────────┘
```

> 客户端拉取的是**构建产物**（`*-update.json` + `.tar.zst` + `.patch` + 安装包），不是源码。服务器只负责托管和鉴权。

## 1. 线上部署现状

| 项 | 值 |
| --- | --- |
| 更新源地址 | `https://api.lolol1010.icu/desktopUpdates` |
| 服务器 | `root@<your-server>`（Ubuntu 22.04，nginx 1.30.7） |
| 服务单元 | `aicci-update.service`（systemd，开机自启，`Restart=always`） |
| 监听 | `127.0.0.1:8091`，仅本机，由 nginx 反代 |
| 程序目录 | `/root/aicci-update/app/index.js`（Node 单文件，无需依赖） |
| 公开目录 | `/root/aicci-update/public/` |
| 配置文件 | `/root/aicci-update/.env`（权限 600） |
| 部署密钥 | `~/.ssh/aicci_deploy`（已装到服务器 authorized_keys） |

常用运维命令：

```bash
ssh root@<your-server>
systemctl status aicci-update        # 运行状态
systemctl restart aicci-update       # 重启
journalctl -u aicci-update -n 50     # 日志
ls -lh /root/aicci-update/public/    # 当前分发的包
```

### 磁盘自动清理

每次发版会新增约 160 MB（deb + 补丁包），发布脚本已内置清理，无需手工干预：

| 位置 | 策略 |
| --- | --- |
| 服务器 `public/` | 安装包按版本号保留最近 3 个版本（`AICCI_KEEP_VERSIONS` 可调） |
| 服务器 `public/` | `.patch` 增量包保留最近 5 个 |
| 本地 `releases/` | 每个平台的版本快照保留最近 3 个 |
| 清单 / 校验文件 / `.tar.zst` | 永不删除（体积固定，客户端必需） |

规则说明：

- **按版本号排序，不按时间**，所以 `1.10.0` 不会被 `1.9.0` 挤掉。
- **当前清单引用的文件强制保留**——回滚发布旧版本时，旧包不会被后续清理误删。
- 同版本多平台（deb + pkg）整体保留，不会出现切在版本边界上删掉一半的情况。
- 只匹配 `aicci-<version>-<platform>-<arch>.{deb,pkg}`，目录里的其他文件不碰。

调大保留版本数：

```bash
AICCI_KEEP_VERSIONS=5 ./scripts/aicci/publish-to-server.sh build/desktop/artifacts/linuxX64
```

当前占用：本地 158 MB + 服务器 158 MB，单版本运行时不再无限增长。

换机器或重装时，服务器只需要 Node 18+，不需要 Bun：

```bash
bun run --cwd apps/updateServer build:node          # 产出 build/node/index.js（约 0.9 MB）
scp apps/updateServer/build/node/index.js root@新服务器:/root/aicci-update/app/index.js
```

## 2. 鉴权：一个 API 密钥通用

服务端有两道校验，满足任一即可下载：

| 方式 | 环境变量 | 用途 |
| --- | --- | --- |
| 固定密钥 | `UPDATE_TOKEN` | 应急、运维脚本、给不带 API 密钥的场景兜底 |
| 网关密钥 | `UPDATE_VERIFY_URL` | 客户端填的任意有效 AICCI API 密钥 |

`UPDATE_VERIFY_URL` 指向网关的 `/v1/models`，服务端用请求里的 Bearer 去问一次：

- 200 → 放行，并把结果缓存 5 分钟（同一密钥后续下载不再回源）
- 401 → 拒绝

**对用户来说只需要填一个 API 密钥**：客户端 `desktopUpdateToken` 留空时自动回落到 `settings.aicciApiKey`，也就是聊天、生图用的那一个密钥。无需额外配置。

当前 `.env`：

```ini
UPDATE_TOKEN=<48 位随机串，见服务器 /root/aicci-update/.env>
UPDATE_VERIFY_URL=http://127.0.0.1:13000/v1/models
```

改完执行 `systemctl restart aicci-update` 生效。

## 3. 客户端下载页

对外地址：

| 地址 | 说明 |
| --- | --- |
| `https://api.lolol1010.icu/download` | 短链，301 到下载页 |
| `https://api.lolol1010.icu/desktopUpdates/` | 下载页本体 |
| `https://api.lolol1010.icu/desktopUpdates/downloads.json` | 机器可读的安装包索引 |

页面由更新服务直接渲染（`apps/updateServer/src/downloads.ts`），**不需要密钥**，可以直接发给新用户。服务启动时实时扫描 `public/` 目录：

- 只识别打包脚本产出的安装包：`aicci-<版本>-linux-<arch>.deb`、`aicci-<版本>-macos-<arch>.pkg`、`aicci-<版本>[-win-<arch>]-Setup.exe`
- 同一平台同一架构只展示最高版本，旧包继续留在磁盘上供增量更新
- 没有安装包的平台显示“暂未提供”

公开与鉴权的边界：

| 路径 | 鉴权 | 用途 |
| --- | --- | --- |
| `/`、`/downloads.json`、`/download/<安装包>` | 公开 | 新用户首次安装 |
| `*-update.json`、`*.tar.zst`、`*.patch` | Bearer | 应用内更新 |

安装包支持 Range（`206`）与 `Content-Disposition: attachment`，可直接用浏览器或下载工具续传。

发新版本后无需改页面：`scripts/aicci/publish-to-server.sh` 把新包同步进 `public/`，刷新页面即可看到新版本号。Windows / macOS 安装包目前未产出，补齐后会自动出现在对应卡片。

## 4. 发版

### ① 打包

```bash
appVersion=2.0.1 bun run package:desktop
```

产物在 `electrobun.config.ts` 的 `build.artifactFolder`，必须包含且仅包含一个 `*-update.json`，以及它引用的 `.tar.zst`、历史 `.patch`、macOS `.pkg` 或 Linux `.deb`。

> 打包必须在目标平台本机执行：macOS 包在 Mac 上打，Windows 包在 Windows 上打。

### ② 一条命令发布上线

```bash
scripts/aicci/publish-to-server.sh <产物目录>
```

脚本做三件事：校验清单与摘要 → 写入 `apps/updateServer/public/` → rsync 到服务器并验证。

加 `--dry-run` 只看会传哪些文件。

手工等价操作：

```bash
bun run publish:update <产物目录>
rsync -avz apps/updateServer/public/ root@<your-server>:/root/aicci-update/public/
```

不要加 `--delete`，历史 `.patch` 修补包要留着给老版本增量更新。

### ③ 验证

```bash
# 探活（免鉴权）
curl -s https://api.lolol1010.icu/desktopUpdates/healthz
# {"ok":true,"auth":"bearer"}

# 不带密钥：期望 401
curl -s -o /dev/null -w '%{http_code}\n' \
  https://api.lolol1010.icu/desktopUpdates/stable-linux-x64-update.json

# 带 API 密钥：期望 200
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer sk-你的密钥" \
  https://api.lolol1010.icu/desktopUpdates/stable-linux-x64-update.json
```

## 5. 客户端配置

正常情况**什么都不用配**：默认更新源已指向 `https://api.lolol1010.icu/desktopUpdates`，密钥自动用统一 API 密钥。

需要改时：

| 入口 | 字段 |
| --- | --- |
| 设置 → 关于 → 更新源 | 选「自定义」填地址 |
| 设置 → 开发者 → 自定义更新源 | 地址 + 密钥 |

对应 `data/settings.json`：

```json
{
  "settings": {
    "desktopUpdateSource": "custom",
    "desktopUpdateCustomUrl": "https://api.lolol1010.icu/desktopUpdates",
    "desktopUpdateToken": ""
  }
}
```

`desktopUpdateToken` 留空即回落 `aicciApiKey`。

## 6. 反代与网络

nginx 片段在 `/etc/nginx/conf.d/api-resource-cloud.conf`，标记为 `>>> AICCI_UPDATE >>>`：

```nginx
location ^~ /desktopUpdates/ {
    proxy_pass http://127.0.0.1:8091/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    client_max_body_size 0;
    add_header Cache-Control "no-store" always;
}
location = /desktopUpdates { return 301 /desktopUpdates/; }
```

要点：

- `proxy_pass` 末尾的 `/` 会剥掉 `/desktopUpdates` 前缀，让请求落到服务的根路径
- 关闭缓冲 + 放长超时，避免几百 MB 的包传到一半被 nginx 掐断
- `Cache-Control: no-store` 防止 Cloudflare 缓存旧清单

`api.lolol1010.icu` 走 Cloudflare 橙云。实测 120 MB 包下载完整、sha256 一致、速度约 3 MB/s，Range 请求返回 206，`cf-cache-status: DYNAMIC` 表示未被缓存。

如果要绕开 Cloudflare（更快、更稳），可以给 `update.lolol1010.icu` 加一条**灰云** A 记录指向源站，单独签证书后把客户端地址换成它，服务端不用改。

## 7. 排错

| 现象 | 原因 |
| --- | --- |
| 401 | 密钥为空、非 AICCI 有效密钥，且不等于 `UPDATE_TOKEN` |
| 404 且文件名正常 | 文件名必须字母或数字开头（下划线开头会被拒），且不含路径分隔符 |
| 404 清单不存在 | 还没发布过该平台的包 |
| 「更新源版本早于当前版本」 | 打包时 `appVersion` 小于客户端版本，已阻止降级 |
| 「更新清单不匹配当前应用」 | 清单的 identifier/channel/platform/arch 与客户端不一致，多半用错了平台的产物 |
| 「桌面安装标识无效」 | `version.json` 的 identifier 必须是 `icu.lolol1010.aicci` |
| 下载完成但安装失败 | 安装包摘要校验失败，确认 `publish:update` 通过后再上传 |
| `/healthz` 正常但清单 404 | 反代路径被改写，或 `public/` 没同步 |
| 502 | `aicci-update` 服务没起来，`systemctl status aicci-update` 看日志 |

## 8. 安全边界

- 只走 HTTPS，客户端拒绝 302 跳转到 HTTP。
- 服务只按白名单文件名返回文件，不解码 URL、不跟随符号链接、不列目录。
- `UPDATE_TOKEN` 至少 48 位随机串，轮换后客户端无需改动（走 API 密钥那条路）。
- 更新包只由 `publish:update` 产出并上传，不要手工改名，否则清单里的 hash 对不上。
