import os from "node:os";
import path from "node:path";
import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { resolveRuntimeGlobalConfig } from "./user-config.js";

//// 工作空间根目录真相

export const DEFAULT_WORKSPACE_ROOT_DIRNAME = "msgcode_works";
export const DEFAULT_WORKSPACE_DIRNAME = "default";

export function getDefaultWorkspaceRootPath(): string {
  return path.join(os.homedir(), DEFAULT_WORKSPACE_ROOT_DIRNAME);
}

export function getWorkspaceRootFromEnvOrDefault(): string {
  ensureEnvBootstrapped();
  const raw = resolveRuntimeGlobalConfig().workspaceRoot;
  if (raw) {
    return path.resolve(raw);
  }
  return getDefaultWorkspaceRootPath();
}
