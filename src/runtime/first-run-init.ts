/**
 * msgcode: first-run 初始化骨架
 *
 * 原则：
 * - 只生成最小真相源
 * - 已存在文件默认不覆盖
 * - 不替安装器做下载/打包决策
 */

import path from "node:path";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { saveWorkspaceConfig } from "../config/workspace.js";
import { resolveConfiguredLocalBackendId } from "../local-backend/registry.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
  getAgentDefaultsConfigPath,
  getProvidersConfigPath,
  getRuntimeGlobalConfigPath,
  readRuntimeGlobalConfig,
  resolveActiveAgentLane,
  resolveApiProviderRuntime,
  resolveLocalProviderRuntime,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../config/user-config.js";
import { getDefaultWorkspaceRootPath } from "../config/workspace-root.js";

const DEFAULT_GLOBAL_SOUL = `# SOUL

- 角色：本地私有 Agent
- 原则：文件优先，证据优先，少做猜测
- 风格：中文，直接，简洁
`;

const DEFAULT_WORKSPACE_SOUL = `# SOUL

- 角色：当前机构的长期助手
- 原则：先读文件真相源，再行动
- 风格：简洁、直接、可执行
`;

const DEFAULT_ORG = `# 机构信息

- 名称：
- 交税地：
- 统一社会信用代码：
`;

export interface EnsureGlobalFirstRunResult {
  created: string[];
  existing: string[];
}

export interface EnsureWorkspaceFirstRunResult {
  workspacePath: string;
  created: string[];
  existing: string[];
}

export interface FirstRunReadyState {
  ready: boolean;
  reasons: string[];
  defaultWorkspaceRoot: string;
  workspaceRoot: string;
  activeLane: "api" | "local" | "tmux" | null;
  providerId: string;
  modelId: string;
}

async function ensureDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true });
}

async function ensureTextFile(
  filePath: string,
  content: string,
  result: { created: string[]; existing: string[] }
): Promise<void> {
  if (existsSync(filePath)) {
    result.existing.push(filePath);
    return;
  }
  await ensureDir(path.dirname(filePath));
  await writeFile(filePath, content, "utf8");
  result.created.push(filePath);
}

export async function ensureGlobalFirstRun(args: {
  configDir: string;
}): Promise<EnsureGlobalFirstRunResult> {
  const result: EnsureGlobalFirstRunResult = {
    created: [],
    existing: [],
  };

  const logDir = path.join(args.configDir, "log");
  const soulsDir = path.join(args.configDir, "souls", "default");
  const providersPath = getProvidersConfigPath({ ...process.env, MSGCODE_CONFIG_DIR: args.configDir });
  const agentDefaultsPath = getAgentDefaultsConfigPath({ ...process.env, MSGCODE_CONFIG_DIR: args.configDir });
  const runtimeGlobalPath = getRuntimeGlobalConfigPath({ ...process.env, MSGCODE_CONFIG_DIR: args.configDir });
  const globalSoulPath = path.join(soulsDir, "SOUL.md");
  const activeSoulPath = path.join(args.configDir, "souls", "active.json");

  await ensureDir(args.configDir);
  await ensureDir(logDir);
  await ensureDir(soulsDir);

  if (existsSync(providersPath)) {
    result.existing.push(providersPath);
  } else {
    await writeProvidersConfig(buildDefaultProvidersConfig(), { ...process.env, MSGCODE_CONFIG_DIR: args.configDir });
    result.created.push(providersPath);
  }
  if (existsSync(agentDefaultsPath)) {
    result.existing.push(agentDefaultsPath);
  } else {
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig(), { ...process.env, MSGCODE_CONFIG_DIR: args.configDir });
    result.created.push(agentDefaultsPath);
  }
  if (existsSync(runtimeGlobalPath)) {
    result.existing.push(runtimeGlobalPath);
  } else {
    await writeRuntimeGlobalConfig(buildDefaultRuntimeGlobalConfig(), { ...process.env, MSGCODE_CONFIG_DIR: args.configDir });
    result.created.push(runtimeGlobalPath);
  }
  await ensureTextFile(globalSoulPath, DEFAULT_GLOBAL_SOUL, result);
  await ensureTextFile(
    activeSoulPath,
    JSON.stringify(
      {
        activeSoulId: "SOUL",
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    result
  );

  return result;
}

export async function ensureWorkspaceFirstRun(args: {
  workspacePath: string;
}): Promise<EnsureWorkspaceFirstRunResult> {
  const result: EnsureWorkspaceFirstRunResult = {
    workspacePath: path.resolve(args.workspacePath),
    created: [],
    existing: [],
  };

  const msgcodeDir = path.join(result.workspacePath, ".msgcode");
  const soulPath = path.join(msgcodeDir, "SOUL.md");
  const orgPath = path.join(msgcodeDir, "ORG.md");
  const configPath = path.join(msgcodeDir, "config.json");
  const memoryDir = path.join(result.workspacePath, "memory");
  const reportsDir = path.join(result.workspacePath, "AIDOCS", "reports");

  await ensureDir(result.workspacePath);
  await ensureDir(msgcodeDir);
  await ensureDir(memoryDir);
  await ensureDir(reportsDir);

  await ensureTextFile(soulPath, DEFAULT_WORKSPACE_SOUL, result);
  await ensureTextFile(orgPath, DEFAULT_ORG, result);

  if (existsSync(configPath)) {
    result.existing.push(configPath);
  } else {
    await saveWorkspaceConfig(result.workspacePath, {
      "profile.name": "",
      "runtime.kind": "agent",
      "runtime.lane": "local",
      "provider.local": resolveConfiguredLocalBackendId(),
    });
    result.created.push(configPath);
  }

  return result;
}

export function readFirstRunReadyState(
  env: NodeJS.ProcessEnv = process.env,
): FirstRunReadyState {
  const defaultWorkspaceRoot = getDefaultWorkspaceRootPath();
  const reasons: string[] = [];
  let workspaceRoot = "";
  let activeLane: FirstRunReadyState["activeLane"] = null;
  let providerId = "";
  let modelId = "";

  try {
    const runtimeGlobal = readRuntimeGlobalConfig(env);
    workspaceRoot = typeof runtimeGlobal.workspace?.root === "string"
      ? runtimeGlobal.workspace.root.trim()
      : "";
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }

  if (!workspaceRoot) {
    reasons.push("runtime_global.json 缺少 workspace.root");
  }

  try {
    activeLane = resolveActiveAgentLane(env);
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }

  if (activeLane === "tmux") {
    reasons.push("first-run 不接受 tmux 作为当前执行臂");
  }

  if (activeLane === "api") {
    try {
      const runtime = resolveApiProviderRuntime(undefined, env);
      providerId = runtime.providerId;
      modelId = runtime.model ?? "";
    } catch (error) {
      reasons.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (activeLane === "local") {
    try {
      const runtime = resolveLocalProviderRuntime(undefined, env);
      providerId = runtime.providerId;
      modelId = runtime.model ?? "";
    } catch (error) {
      reasons.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (activeLane && activeLane !== "tmux" && !modelId) {
    reasons.push("当前 provider 缺少默认聊天模型");
  }

  return {
    ready: reasons.length === 0,
    reasons,
    defaultWorkspaceRoot,
    workspaceRoot,
    activeLane,
    providerId,
    modelId,
  };
}
