import path from "node:path";
import { getWorkspaceRootFromEnvOrDefault } from "../config/workspace-root.js";
import type { Diagnostic } from "../memory/types.js";
import { getVersionInfo } from "../version.js";
import {
  isLaunchdSupported,
  readLaunchAgentRuntime,
  resolveLaunchAgentLogPaths,
  resolveMsgcodeLogDir,
} from "./launchd.js";

export interface WorkspaceGeneralSurfaceData {
  workspacePath: string;
  workspaceRoot: string;
  log: {
    dir: string;
    filePath: string;
    stdoutPath: string;
    stderrPath: string;
  };
  startup: {
    mode: "launchd" | "manual";
    supported: boolean;
    label: string;
    installed: boolean;
    status: "running" | "stopped" | "missing" | "unknown";
    plistPath: string;
  };
}

export async function readWorkspaceGeneralSurface(
  workspacePath: string,
): Promise<{ data: WorkspaceGeneralSurfaceData; warnings: Diagnostic[] }> {
  const warnings: Diagnostic[] = [];
  const launchRuntime = await readLaunchAgentRuntime(process.env);
  const launchLogs = resolveLaunchAgentLogPaths(process.env);
  const logDir = resolveMsgcodeLogDir(process.env);
  const workspaceRoot = getWorkspaceRootFromEnvOrDefault();

  return {
    data: {
      workspacePath,
      workspaceRoot,
      log: {
        dir: logDir,
        filePath: path.join(logDir, "msgcode.log"),
        stdoutPath: launchLogs.stdoutPath,
        stderrPath: launchLogs.stderrPath,
      },
      startup: {
        mode: isLaunchdSupported() ? "launchd" : "manual",
        supported: isLaunchdSupported(),
        label: launchRuntime.label,
        installed: launchRuntime.installed,
        status: launchRuntime.status,
        plistPath: launchRuntime.plistPath,
      },
    },
    warnings,
  };
}
