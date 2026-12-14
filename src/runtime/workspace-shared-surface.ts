import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Diagnostic } from "../memory/types.js";
import type { ProbeResult, StatusReport } from "../probe/types.js";
import { getVersionInfo } from "../version.js";
import { readWorkspaceCapabilitySurface, type WorkspaceCapabilitySurfaceData } from "./workspace-capabilities.js";
import { readWorkspaceNeighborSurface, type WorkspaceNeighborSurfaceData } from "./workspace-neighbor.js";
import { readWorkspacePackRegistry, type WorkspacePackSurfaceData } from "./workspace-packs.js";
import { readWorkspaceProfileSurface, type WorkspaceProfileSurfaceData } from "./workspace-profile.js";

export interface WorkspaceHallSurfaceData {
  workspacePath: string;
  org: {
    path: string;
    exists: boolean;
    name: string;
    taxRegion: string;
    uscc: string;
  };
  runtime: {
    appVersion: string;
    configPath: string;
    logPath: string;
    summary: {
      status: string;
      warnings: number;
      errors: number;
    };
    categories: Array<{
      key: string;
      name: string;
      status: string;
      message: string;
      fixHint?: string;
    }>;
  };
  assets: Array<{
    id: string;
    title: string;
    source: string;
    status: "installed" | "missing" | "broken";
    summary: string;
    hint: string;
    action: "none" | "configure" | "install";
  }>;
  packs: WorkspacePackSurfaceData;
  sites: Array<{
    id: string;
    title: string;
    entry: string;
    kind: "sidecar" | "external";
    description?: string;
    sourcePath: string;
  }>;
}

export interface WorkspaceSharedSurfaceData {
  workspacePath: string;
  profile: WorkspaceProfileSurfaceData;
  capabilities: WorkspaceCapabilitySurfaceData;
  hall: WorkspaceHallSurfaceData;
  neighbor: WorkspaceNeighborSurfaceData;
}

//////// Workspace shared read model

export async function readWorkspaceSharedSurface(
  workspacePath: string,
): Promise<{ data: WorkspaceSharedSurfaceData; warnings: Diagnostic[] }> {
  //// fan-in existing runtime surfaces
  const [profile, capabilities, hall, neighbor] = await Promise.all([
    readWorkspaceProfileSurface(workspacePath),
    readWorkspaceCapabilitySurface(workspacePath),
    readWorkspaceHallSurface(workspacePath),
    readWorkspaceNeighborSurface(workspacePath),
  ]);

  //// flatten warnings into one runtime read model
  const warnings = [
    ...profile.warnings,
    ...capabilities.warnings,
    ...hall.warnings,
    ...neighbor.warnings,
  ];

  return {
    data: {
      workspacePath,
      profile: profile.data,
      capabilities: capabilities.data,
      hall: hall.data,
      neighbor: neighbor.data,
    },
    warnings,
  };
}

export async function readWorkspaceHallSurface(
  workspacePath: string,
): Promise<{ data: WorkspaceHallSurfaceData; warnings: Diagnostic[] }> {
  const warnings: Diagnostic[] = [];

  //// collect hall subsections from their existing truth sources
  const { org, warnings: orgWarnings } = await readOrgCard(workspacePath);
  warnings.push(...orgWarnings);

  const { data: packs, warnings: packWarnings } = await readWorkspacePackRegistry(workspacePath);
  warnings.push(...packWarnings);

  const { sites, warnings: siteWarnings } = await readSitesRegistry(workspacePath);
  warnings.push(...siteWarnings);

  const report = await readRuntimeReport();
  const runtime = buildRuntimeSurface(report);
  const assets = buildBaseAssets(report);

  return {
    data: {
      workspacePath,
      org,
      runtime,
      assets,
      packs,
      sites,
    },
    warnings,
  };
}

//// Hall internals

async function readOrgCard(
  workspacePath: string,
): Promise<{
  org: WorkspaceHallSurfaceData["org"];
  warnings: Diagnostic[];
}> {
  const orgPath = path.join(workspacePath, ".msgcode", "ORG.md");
  const warnings: Diagnostic[] = [];

  if (!existsSync(orgPath)) {
    warnings.push({
      code: "APPLIANCE_ORG_MISSING",
      message: "工作区缺少 ORG.md",
      hint: "先运行 msgcode init --workspace <path> 或手工补机构卡片",
      details: { orgPath },
    });
    return {
      org: {
        path: orgPath,
        exists: false,
        name: "",
        taxRegion: "",
        uscc: "",
      },
      warnings,
    };
  }

  const content = await readFile(orgPath, "utf8");
  const taxRegion = parseOrgField(content, "位置城市") || parseOrgField(content, "交税地");
  const org = {
    path: orgPath,
    exists: true,
    name: parseOrgField(content, "名称"),
    taxRegion,
    uscc: parseOrgField(content, "统一社会信用代码"),
  };

  if (!org.name || !org.taxRegion) {
    warnings.push({
      code: "APPLIANCE_ORG_INCOMPLETE",
      message: "ORG.md 缺少机构卡片字段",
      hint: "至少补齐 名称 和 位置城市（兼容旧字段 交税地）",
      details: { orgPath },
    });
  }

  return { org, warnings };
}

async function readRuntimeReport(): Promise<StatusReport> {
  try {
    const { runAllProbes } = await import("../probe/index.js");
    return await runAllProbes();
  } catch (error) {
    return {
      version: "1.0",
      timestamp: new Date().toISOString(),
      summary: {
        status: "error",
        warnings: 0,
        errors: 1,
      },
      categories: {
        runtime: {
          name: "运行时",
          status: "error",
          probes: [
            {
              name: "runtime",
              status: "error",
              message: error instanceof Error ? error.message : String(error),
            },
          ],
        },
      },
    };
  }
}

function buildRuntimeSurface(report: StatusReport): WorkspaceHallSurfaceData["runtime"] {
  const versionInfo = getVersionInfo();
  return {
    appVersion: versionInfo.appVersion,
    configPath: versionInfo.configPath,
    logPath: path.join(os.homedir(), ".config/msgcode/log/msgcode.log"),
    summary: {
      status: report.summary.status,
      warnings: report.summary.warnings,
      errors: report.summary.errors,
    },
    categories: Object.entries(report.categories).map(([key, category]) => ({
      key,
      name: category.name,
      status: category.status,
      message: category.probes[0]?.message ?? "",
      fixHint: category.probes[0]?.fixHint ?? "",
    })),
  };
}

function buildBaseAssets(report: StatusReport): WorkspaceHallSurfaceData["assets"] {
  const depsProbe = findCategoryProbe(report, "deps");
  const ttsProbe = findCategoryProbe(report, "tts");
  const runnerProbe = findCategoryProbe(report, "runner");

  const lmstudio = findDependencyCheck(depsProbe, "lmstudio");
  const mlxWhisper = findDependencyCheck(depsProbe, "mlx_whisper");
  const whisperModel = findDependencyCheck(depsProbe, "whisper_model");
  const qwenHealth = readQwenHealth(ttsProbe);
  const qwenReady = qwenHealth.rootOk && qwenHealth.pythonOk && qwenHealth.customModelOk;
  const qwenPresent = [qwenHealth.rootOk, qwenHealth.pythonOk, qwenHealth.customModelOk].filter(Boolean).length;
  const whisperReady = mlxWhisper?.available === true && whisperModel?.available === true;
  const whisperPresent = [mlxWhisper?.available === true, whisperModel?.available === true].filter(Boolean).length;
  const runnerDetails = asRecord(runnerProbe?.details);
  const codexInstalled = runnerDetails?.installed === true;
  const codexLoggedIn = runnerDetails?.loggedIn === true;

  return [
    {
      id: "qwen-tts",
      title: "Qwen TTS",
      source: "local",
      status: qwenReady ? "installed" : qwenPresent === 0 ? "missing" : "broken",
      summary: qwenReady ? "语音输出资产可用" : qwenPresent === 0 ? "语音输出资产未安装" : "语音输出资产不完整",
      hint: describeQwenGap(qwenHealth, ttsProbe?.fixHint),
      action: qwenReady ? "none" : "install",
    },
    {
      id: "whisper",
      title: "Whisper",
      source: "local",
      status: whisperReady ? "installed" : whisperPresent === 0 ? "missing" : "broken",
      summary: whisperReady ? "听觉识别资产可用" : whisperPresent === 0 ? "听觉识别资产未安装" : "听觉识别资产不完整",
      hint: describeWhisperGap(mlxWhisper, whisperModel),
      action: whisperReady ? "none" : "install",
    },
    {
      id: "lmstudio",
      title: "LM Studio",
      source: "service",
      status: lmstudio?.available === true ? "installed" : "missing",
      summary: lmstudio?.available === true ? "本地模型服务已连接" : "本地模型服务未连接",
      hint: lmstudio?.available === true
        ? "当前本地模型接口可达"
        : lmstudio?.error || "打开 LM Studio，并确认 API 地址可访问",
      action: lmstudio?.available === true ? "none" : "configure",
    },
    {
      id: "codex",
      title: "Codex",
      source: "runner",
      status: codexInstalled && codexLoggedIn ? "installed" : !codexInstalled ? "missing" : "broken",
      summary: codexInstalled && codexLoggedIn ? "Codex 执行臂可用" : !codexInstalled ? "Codex CLI 未安装" : "Codex 执行臂未就绪",
      hint: runnerProbe?.fixHint || runnerProbe?.message || "当前执行臂状态未知",
      action: codexInstalled && codexLoggedIn ? "none" : codexInstalled ? "configure" : "install",
    },
  ];
}

function findCategoryProbe(report: StatusReport, key: string): ProbeResult | undefined {
  return report.categories[key]?.probes?.[0];
}

function findDependencyCheck(
  probe: ProbeResult | undefined,
  dependencyId: string,
): { available?: boolean; error?: string } | null {
  const details = asRecord(probe?.details);
  const buckets = [
    Array.isArray(details?.requiredForStart) ? details.requiredForStart : [],
    Array.isArray(details?.requiredForJobs) ? details.requiredForJobs : [],
    Array.isArray(details?.optional) ? details.optional : [],
  ];

  for (const bucket of buckets) {
    const match = bucket.find((entry) => {
      const record = asRecord(entry);
      return record?.dependencyId === dependencyId;
    });
    if (match) {
      const record = asRecord(match);
      return {
        available: record?.available === true,
        error: typeof record?.error === "string" ? record.error : "",
      };
    }
  }

  return null;
}

function readQwenHealth(probe: ProbeResult | undefined): {
  rootOk: boolean;
  pythonOk: boolean;
  customModelOk: boolean;
  cloneModelOk: boolean;
} {
  const details = asRecord(probe?.details);
  const health = asRecord(details?.qwenHealth);
  return {
    rootOk: health?.rootOk === true,
    pythonOk: health?.pythonOk === true,
    customModelOk: health?.customModelOk === true,
    cloneModelOk: health?.cloneModelOk === true,
  };
}

function describeQwenGap(
  health: {
    rootOk: boolean;
    pythonOk: boolean;
    customModelOk: boolean;
    cloneModelOk: boolean;
  },
  fixHint?: string,
): string {
  const missing: string[] = [];
  if (!health.rootOk) missing.push("Qwen TTS 根目录");
  if (!health.pythonOk) missing.push("Qwen TTS Python");
  if (!health.customModelOk) missing.push("CustomVoice 模型");
  if (!health.cloneModelOk) missing.push("Clone 模型");
  if (missing.length === 0) {
    return "当前语音输出链路已可用";
  }
  return [missing.join(" / "), fixHint || ""].filter(Boolean).join("；");
}

function describeWhisperGap(
  binary: { available?: boolean; error?: string } | null,
  model: { available?: boolean; error?: string } | null,
): string {
  const missing: string[] = [];
  if (binary?.available !== true) missing.push("mlx-whisper");
  if (model?.available !== true) missing.push("Whisper 模型");
  if (missing.length === 0) {
    return "当前听觉识别链路已可用";
  }
  return [missing.join(" / "), binary?.error || "", model?.error || ""].filter(Boolean).join("；");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

async function readSitesRegistry(
  workspacePath: string,
): Promise<{
  sites: WorkspaceHallSurfaceData["sites"];
  warnings: Diagnostic[];
}> {
  const sourcePath = path.join(workspacePath, ".msgcode", "sites.json");
  const warnings: Diagnostic[] = [];

  if (!existsSync(sourcePath)) {
    return { sites: [], warnings };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(sourcePath, "utf8"));
  } catch (error) {
    warnings.push({
      code: "APPLIANCE_SITES_INVALID_JSON",
      message: "sites.json 不是合法 JSON",
      hint: "修正 .msgcode/sites.json，或先移走它",
      details: { sourcePath, error: error instanceof Error ? error.message : String(error) },
    });
    return { sites: [], warnings };
  }

  const rawSites = isRecord(parsed) && Array.isArray(parsed.sites) ? parsed.sites : [];
  const sites: WorkspaceHallSurfaceData["sites"] = [];

  for (const [index, raw] of rawSites.entries()) {
    if (!isRecord(raw)) {
      warnings.push({
        code: "APPLIANCE_SITE_INVALID_ENTRY",
        message: "sites.json 含有非法站点项",
        hint: "每个站点项都必须是对象",
        details: { sourcePath, index },
      });
      continue;
    }

    const id = normalizeCell(raw.id);
    const title = normalizeCell(raw.title);
    const entry = normalizeCell(raw.entry);
    const kind = raw.kind === "external" ? "external" : "sidecar";
    const description = normalizeCell(raw.description) || undefined;

    if (!id || !title || !entry) {
      warnings.push({
        code: "APPLIANCE_SITE_INCOMPLETE",
        message: "sites.json 含有缺字段站点项",
        hint: "每个站点至少包含 id / title / entry",
        details: { sourcePath, index, id, title, entry },
      });
      continue;
    }

    sites.push({
      id,
      title,
      entry,
      kind,
      description,
      sourcePath,
    });
  }

  return { sites, warnings };
}

//// Shared helpers

function parseOrgField(content: string, label: string): string {
  const match = content.match(new RegExp(`^- ${label}：(.+)$`, "m"));
  return match?.[1]?.trim() ?? "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeCell(value: unknown): string {
  return String(value ?? "").trim();
}
