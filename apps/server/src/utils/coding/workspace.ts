import type { Request } from "express";
import { isAbsolute, resolve } from "node:path";
import { realpath, stat } from "@toonflow/file";
import { assertAppRequest } from "@/utils/mcp/control";
import { getWorkspaceRoot, isLocalWorkspaceRequest, resolveWorkspace } from "@/utils/workspace";
import { isWithin } from "@/utils/workspace/files";
import { getConfiguredProviders } from "@/utils/ai/provider";
import { isAicciProvider } from "@/utils/credential";

export function assertCodingRequest(req: Request) {
  assertAppRequest(req);
  if (!isLocalWorkspaceRequest(req) && req.res?.locals.multiTenantUser?.role !== "admin") {
    throw Object.assign(new Error("编码台仅向本机客户端或已登录的管理员开放"), { status: 403 });
  }
}

export async function resolveCodingWorkspace(req: Request, cwd: string | undefined, configuredRoot: string | undefined) {
  if (!configuredRoot && cwd && isAbsolute(cwd)) return resolveWorkspace(req, cwd);
  const root = configuredRoot ? await realpath(resolve(configuredRoot)) : await getWorkspaceRoot(req);
  const target = resolve(root, cwd || ".");
  const directory = isWithin(root, target) ? await realpath(target) : undefined;
  if (!directory || !isWithin(root, directory)) {
    throw Object.assign(new Error("只能在服务器工作区内运行"), { status: 403 });
  }
  if (!(await stat(directory)).isDirectory()) {
    throw Object.assign(new Error("工作目录不是文件夹"), { status: 400 });
  }
  return directory;
}

export function listCodingModelIds() {
  const ids = new Set<string>();
  for (const provider of getConfiguredProviders()) {
    if (!isAicciProvider(provider?.id) || !Array.isArray(provider.models)) continue;
    for (const model of provider.models) if (typeof model?.id === "string" && model.id.trim()) ids.add(model.id);
  }
  return [...ids];
}
