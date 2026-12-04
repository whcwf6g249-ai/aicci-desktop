# 自建更新服务器

客户端不连接任何官方服务，更新包由你自己的服务器分发，凭 API 密钥鉴权。整条链路是：

```
构建机（打包）  →  publish  →  apps/updateServer/public  →  上传到你的服务器
                                                              ↑
客户端「检查更新」 ── HTTPS + Bearer 密钥 ─────────────────────┘
```

> 客户端拉取的是**构建产物**（`*-update.json` + `.tar.zst` + `.patch` + 安装包），不是源码。源码在构建机上编译，服务器只负责托管文件。

---

## 1. 服务端部署

```bash
# 构建更新服务
bun run --cwd apps/updateServer build     # 产物在 apps/updateServer/build

# 启动（TOKEN 必填才会开启鉴权）
UPDATE_TOKEN='你的更新密钥' \
HOST=0.0.0.0 \
PORT=8091 \
bun apps/updateServer/build/index.js
```

| 环境变量 | 说明 |
| --- | --- |
| `UPDATE_TOKEN` / `AICCI_UPDATE_TOKEN` | 更新密钥；留空则**公开可下载**，仅建议本机测试 |
| `HOST` | 监听地址，默认 `127.0.0.1`；对外服务用 `0.0.0.0` |
| `PORT` | 默认 `8091` |

探活接口 `GET /healthz` 不需要鉴权，返回 `{ ok: true, auth: "bearer" }`。

### Nginx 反代（推荐）

```nginx
location /desktopUpdates/ {
    proxy_pass http://127.0.0.1:8091/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    client_max_body_size 512m;
}
```

注意：更新服务只认**根路径下的平铺文件名**（`stable-macos-arm64-update.json`），反代不要改写路径，也不要在前面加子目录重写。

---

## 2. 发版流程

### ① 改版本号并打包

```bash
# 版本号来自 appVersion，未设置时为 2.0.0
appVersion=2.0.1 bun run package:desktop
```

产物在 `electrobun.config.ts` 的 `build.artifactFolder`，其中必须包含且仅包含一个：

```
stable-<platform>-<arch>-update.json
```

以及它引用的 `.tar.zst`、历史 `.patch`、macOS `.pkg` 或 Linux `.deb`。

### ② 发布到本地公开目录

```bash
bun run publish:update <产物目录>
```

脚本会校验清单版本、hash、归档、安装包摘要，然后写入 `apps/updateServer/public/`。
平台目录映射：`macX64` / `macArm64` / `linuxX64` / `linuxArm64` / （Windows x64 用根目录）。

### ③ 同步到服务器

```bash
rsync -av --delete apps/updateServer/public/ user@your-server:/srv/aicci-updates/
```

`--delete` 会移除旧版本文件；要保留历史修补包就不要加。

### ④ 验证

```bash
curl -s https://updates.example.com/desktopUpdates/healthz
curl -s -o /dev/null -w '%{http_code}\n' \
  https://updates.example.com/desktopUpdates/stable-macos-arm64-update.json
# 期望 401（未带密钥）
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer $UPDATE_TOKEN" \
  https://updates.example.com/desktopUpdates/stable-macos-arm64-update.json
# 期望 200
```

---

## 3. 客户端配置

两处入口等价，改任意一处即可：

**设置 → 关于 → 更新源**：选择「自定义」，填入服务器地址。

**设置 → 开发者 → 自定义更新源**：填地址与密钥。

| 字段 | 值 |
| --- | --- |
| 地址 | `https://updates.example.com/desktopUpdates` |
| 密钥 | 与服务器 `UPDATE_TOKEN` 一致；**留空则自动使用统一 API 密钥** |

密钥会随每次清单与安装包请求发送：`Authorization: Bearer <密钥>`。重定向时同样保留。

配置存在 `data/settings.json`：

```json
{
  "settings": {
    "desktopUpdateSource": "custom",
    "desktopUpdateCustomUrl": "https://updates.example.com/desktopUpdates",
    "desktopUpdateToken": "sk-..."
  }
}
```

---

## 4. 常见问题

| 现象 | 原因 |
| --- | --- |
| 检查更新提示 HTTP 401 | 客户端密钥为空或与 `UPDATE_TOKEN` 不一致 |
| 提示「更新源版本早于当前版本」 | 打包时 `appVersion` 小于客户端版本，已阻止降级 |
| 提示「更新清单不匹配当前应用」 | 清单的 identifier/channel/platform/arch 与客户端不一致，检查是否用错了平台的产物 |
| 提示「桌面安装标识无效」 | `version.json` 的 identifier 必须是 `icu.lolol1010.aicci`，与 `electrobun.config.ts` 保持一致 |
| 下载完成但安装失败 | macOS PKG 摘要校验失败或包名不匹配，确认 `publish` 校验通过后再上传 |
| `/healthz` 正常但清单 404 | 反代路径被重写，或 `public/` 没有同步 |

---

## 5. 安全建议

- 生产环境只走 HTTPS；客户端会拒绝 302 跳转到 HTTP。
- `UPDATE_TOKEN` 至少 32 位随机字符，定期轮换（客户端改一次即刻生效）。
- 不要把 `public/` 目录暴露成可列目录的静态站点，只允许按文件名访问。
- 更新包只由 `publish:update` 产出并上传，避免手工改名导致清单与文件不一致。
