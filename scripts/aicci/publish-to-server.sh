#!/usr/bin/env bash
# 把桌面端更新包发布到自建更新服务器。
#
# 用法：
#   scripts/aicci/publish-to-server.sh <产物目录> [--dry-run]
#
# 产物目录来自 apps/desktop 的打包输出（含 *-update.json、*.tar.zst、*.patch、*.pkg/*.deb）。
# 环境变量：
#   AICCI_UPDATE_HOST   必填，形如 root@your-server
#   AICCI_UPDATE_DIR    服务器上的公开目录，默认 /root/aicci-update/public
#   AICCI_SSH_KEY       免密私钥，默认 ~/.ssh/aicci_deploy
#   AICCI_UPDATE_URL    验证地址，默认 https://api.lolol1010.icu/desktopUpdates
#   AICCI_KEEP_VERSIONS 服务器保留的安装包版本数，默认 3
set -euo pipefail

cd "$(dirname "$0")/../.."

if [[ $# -lt 1 ]]; then
  echo "用法：$0 <产物目录> [--dry-run]" >&2
  exit 64
fi

ARTIFACT_DIR="$1"
DRY_RUN="${2:-}"
HOST="${AICCI_UPDATE_HOST:?请设置 AICCI_UPDATE_HOST}"
REMOTE_DIR="${AICCI_UPDATE_DIR:-/root/aicci-update/public}"
SSH_KEY="${AICCI_SSH_KEY:-$HOME/.ssh/aicci_deploy}"
UPDATE_URL="${AICCI_UPDATE_URL:-https://api.lolol1010.icu/desktopUpdates}"

[[ -d "$ARTIFACT_DIR" ]] || { echo "产物目录不存在：$ARTIFACT_DIR" >&2; exit 66; }
[[ -f "$SSH_KEY" ]] || { echo "缺少免密私钥：$SSH_KEY" >&2; exit 66; }

echo "==> 1/4 校验并写入本地公开目录"
bun run publish:update "$ARTIFACT_DIR"

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o BatchMode=yes)
RSYNC_OPTS=(-avz --human-readable --chmod=D755,F644)
[[ "$DRY_RUN" == "--dry-run" ]] && RSYNC_OPTS+=(--dry-run)

echo "==> 2/4 同步到 $HOST:$REMOTE_DIR"
ssh "${SSH_OPTS[@]}" "$HOST" "mkdir -p '$REMOTE_DIR'"
# 不加 --delete：保留历史 .patch 修补包，客户端增量更新仍会用到。
rsync "${RSYNC_OPTS[@]}" -e "ssh ${SSH_OPTS[*]}" apps/updateServer/public/ "$HOST:$REMOTE_DIR/"

if [[ "$DRY_RUN" == "--dry-run" ]]; then
  echo "==> dry-run 结束，未改动服务器"
  exit 0
fi

echo "==> 3/4 清理服务器上的过期安装包"
# 服务器目录是累积的（rsync 不带 --delete），按版本号保留最近 $KEEP_VERSIONS 个。
# 当前清单引用的文件一律保护，避免回滚发布旧版本时被误删。
ssh "${SSH_OPTS[@]}" "$HOST" bash -s -- "$REMOTE_DIR" "${AICCI_KEEP_VERSIONS:-3}" <<'REMOTE'
set -euo pipefail
dir="$1"
keep="$2"
[[ -d "$dir" ]] || exit 0
cd "$dir"

declare -A protected=()
for manifest in ./*-update.json; do
  [[ -f "$manifest" ]] || continue
  while IFS= read -r name; do
    [[ -n "$name" ]] && protected["$name"]=1
  done < <(grep -o '"file":"[^"]*"' "$manifest" | sed 's/"file":"//; s/"$//')
done

shopt -s nullglob
packages=(aicci-*.deb aicci-*.pkg)
patches=(*.patch)

declared=$(printf '%s\n' "${packages[@]:-}" | sed -E 's/^aicci-(.+)-(win|macos|linux)-(x64|arm64)\.(deb|pkg)$/\1/' | grep -E '^[0-9]' | sort -Vu | tail -n "$keep")
declare -A keepVersion=()
while IFS= read -r version; do
  [[ -n "$version" ]] && keepVersion["$version"]=1
done <<< "$declared"

removed=0
for name in "${packages[@]:-}"; do
  [[ -f "$name" ]] || continue
  version=$(sed -E 's/^aicci-(.+)-(win|macos|linux)-(x64|arm64)\.(deb|pkg)$/\1/' <<< "$name")
  [[ -n "${keepVersion[$version]:-}" ]] && continue
  [[ -n "${protected[$name]:-}" ]] && { echo "保护：$name"; continue; }
  rm -f -- "$name"
  echo "清理旧安装包：$name"
  removed=$((removed + 1))
done

if (( ${#patches[@]} > 5 )); then
  while IFS= read -r name; do
    rm -f -- "$name"
    echo "清理旧补丁：$name"
  done < <(ls -1t -- "${patches[@]}" | tail -n +6)
fi

echo "清理前安装包 ${#packages[@]} 个，本次清理 $removed 个"
REMOTE

echo "==> 4/4 验证"
ssh "${SSH_OPTS[@]}" "$HOST" "curl -s --max-time 8 http://127.0.0.1:8091/healthz" || true
echo
MANIFEST=$(ls apps/updateServer/public/ | grep -E -- '-update\.json$' | head -1 || true)
if [[ -n "${MANIFEST:-}" ]]; then
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$UPDATE_URL/$MANIFEST" || true)
  echo "清单 $MANIFEST 未带密钥访问：HTTP $CODE（期望 401）"
fi
echo "完成。客户端「检查更新」应能看到新版本。"
