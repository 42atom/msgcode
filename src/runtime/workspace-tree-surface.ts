import { existsSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { saveWorkspaceConfig } from "../config/workspace.js";
import { getWorkspaceRootFromEnvOrDefault } from "../config/workspace-root.js";
import type { Diagnostic } from "../memory/types.js";
import { ensureWorkspaceIdentity } from "./workspace-locator.js";
import { readWorkspaceThreadSummaries } from "./workspace-thread-surface.js";

export interface WorkspaceTreeThreadItem {
  threadId: string;
  title: string;
  source: string;
  lastTurnAt: string;
}

export interface WorkspaceTreeWorkspaceItem {
  name: string;
  path: string;
  threads: WorkspaceTreeThreadItem[];
}

export interface WorkspaceTreeSurfaceData {
  workspaceRoot: string;
  workspaceArchiveRoot: string;
  workspaces: WorkspaceTreeWorkspaceItem[];
}

export interface CreateWorkspaceRequest {
  workspaceRoot?: string;
  name?: string;
}

export function getWorkspaceRootPath(): string {
  return getWorkspaceRootFromEnvOrDefault();
}

export function getWorkspaceRootArchivePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".archive");
}

function normalizeWorkspaceName(name: string): string {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error("createWorkspace requires a non-empty name");
  }
  if (normalized.includes("/") || normalized.includes("\\")) {
    throw new Error("createWorkspace rejects path separators in workspace name");
  }
  return normalized;
}

async function allocateWorkspaceName(workspaceRoot: string, requestedName?: string): Promise<string> {
  if (requestedName?.trim()) {
    const name = normalizeWorkspaceName(requestedName);
    if (existsSync(path.join(workspaceRoot, name))) {
      throw new Error(`createWorkspace cannot overwrite existing workspace: ${name}`);
    }
    return name;
  }

  let index = 1;
  while (true) {
    const candidate = `workspace-${index}`;
    if (!existsSync(path.join(workspaceRoot, candidate))) {
      return candidate;
    }
    index += 1;
  }
}

export async function createWorkspace(
  request: CreateWorkspaceRequest = {},
): Promise<WorkspaceTreeWorkspaceItem> {
  const workspaceRoot = request.workspaceRoot?.trim() || getWorkspaceRootPath();
  await mkdir(workspaceRoot, { recursive: true });

  const name = await allocateWorkspaceName(workspaceRoot, request.name);
  const workspacePath = path.join(workspaceRoot, name);
  await mkdir(path.join(workspacePath, ".msgcode", "threads"), { recursive: true });
  ensureWorkspaceIdentity(workspacePath, name);
  await saveWorkspaceConfig(workspacePath, {});

  return {
    name,
    path: workspacePath,
    threads: [],
  };
}

export async function readWorkspaceTreeSurface(
  workspaceRoot = getWorkspaceRootPath(),
): Promise<{ data: WorkspaceTreeSurfaceData; warnings: Diagnostic[] }> {
  const warnings: Diagnostic[] = [];
  const workspaces = await readWorkspaceTreeWorkspaces(workspaceRoot, warnings);

  return {
    data: {
      workspaceRoot,
      workspaceArchiveRoot: getWorkspaceRootArchivePath(workspaceRoot),
      workspaces,
    },
    warnings,
  };
}

async function readWorkspaceTreeWorkspaces(
  workspaceRoot: string,
  warnings: Diagnostic[],
): Promise<WorkspaceTreeWorkspaceItem[]> {
  if (!existsSync(workspaceRoot)) {
    return [];
  }

  const entries = (await readdir(workspaceRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .filter((entry) => !entry.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

  const workspaces: WorkspaceTreeWorkspaceItem[] = [];
  for (const entry of entries) {
    const workspacePath = path.join(workspaceRoot, entry.name);
    const threads = await readWorkspaceThreadSummaries(workspacePath, warnings);
    workspaces.push({
      name: entry.name,
      path: workspacePath,
      threads: threads.map((thread) => ({
        threadId: thread.threadId,
        title: thread.title,
        source: thread.source,
        lastTurnAt: thread.lastTurnAt,
      })),
    });
  }

  return workspaces;
}
