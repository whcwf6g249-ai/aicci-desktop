import { mkdirSync } from "@toonflow/file";
import { join } from "node:path";
import { createApp } from "@/app";

const publicDir = join(import.meta.dir, "..", "public");
mkdirSync(publicDir, { recursive: true });
const app = createApp(publicDir);
const host = process.env.HOST?.trim() || "127.0.0.1";
const port = Number(process.env.PORT) || 8091;
app.listen(port, host, () => {
  console.log(`更新服务器：http://${host}:${port}/`);
  console.log(`静态更新目录：${publicDir}`);
  console.log(`鉴权：${(process.env.UPDATE_TOKEN ?? process.env.AICCI_UPDATE_TOKEN ?? "").trim() ? "Bearer 已开启" : "公开（未设置 UPDATE_TOKEN）"}`);
});
