import { writeFileSync } from "@toonflow/file";
import { resolve } from "node:path";
import { formatWithOptions } from "node:util";

if (process.platform === "win32") {
  const logPath = resolve("app.log");
  const printError = console.error.bind(console);
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    const print = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      try {
        writeFileSync(logPath, `[${new Date().toISOString()}] [${method}] ${formatWithOptions({ colors: false }, ...args)}\n`, { flag: "a", mode: 0o600 });
      } catch (error) {
        printError("桌面日志写入失败：", error);
      }
      print(...args);
    };
  }
  console.info("桌面进程启动：", process.platform, process.arch, process.versions.bun, process.pid);
}

// ACT: Windows 无控制台，闪退只能靠 app.log；统一记录未捕获异常和退出原因，避免"窗口直接消失"无从查起。
process.on("uncaughtException", (error) => {
  console.error("未捕获异常：", error);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  console.error("未处理的 Promise 拒绝：", reason);
});
process.on("exit", (code) => {
  console.info("桌面进程退出：", code);
});

// ACT: 日志先于桌面依赖初始化，依赖加载异常也能留下完整错误。
try { await import("./index"); }
catch (error) {
  console.error("桌面入口加载失败：", error);
  process.exit(1);
}
