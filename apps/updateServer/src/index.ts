import { mkdirSync } from "@toonflow/file";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "@/app";

// ACT: Bun 提供 import.meta.dir，Node 只有 dirname(fileURLToPath(...))；构建目录里的入口在两种运行时都要能用。
const here = (import.meta as { dir?: string }).dir ?? dirname(fileURLToPath(import.meta.url));
const publicDir = process.env.UPDATE_PUBLIC_DIR?.trim() || join(here, "..", "public");
mkdirSync(publicDir, { recursive: true });
const app = createApp(publicDir);
const host = process.env.HOST?.trim() || "127.0.0.1";
const port = Number(process.env.PORT) || 8091;
app.listen(port, host, () => {
  console.log(`更新服务器：http://${host}:${port}/`);
  console.log(`静态更新目录：${publicDir}`);
  console.log(`鉴权：${(process.env.UPDATE_TOKEN ?? process.env.AICCI_UPDATE_TOKEN ?? "").trim() ? "Bearer 已开启" : "公开（未设置 UPDATE_TOKEN）"}`);
});
