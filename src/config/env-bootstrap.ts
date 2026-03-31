import fs from "node:fs";
import path from "node:path";
import { getMsgcodeEnvPath } from "./config-root.js";

export interface EnvConfigPathInfo {
  path: string;
  exists: boolean;
  source: "user" | "project" | "missing-user";
}

function getProjectEnvPath(cwd: string = process.cwd()): string {
  return path.join(cwd, ".env");
}

//////// 环境注水主链

export function getEnvConfigPathInfo(cwd: string = process.cwd()): EnvConfigPathInfo {
  const userConfig = getMsgcodeEnvPath();
  const projectConfig = getProjectEnvPath(cwd);

  if (fs.existsSync(userConfig)) {
    return {
      path: userConfig,
      exists: true,
      source: "user",
    };
  }

  if (fs.existsSync(projectConfig)) {
    return {
      path: projectConfig,
      exists: true,
      source: "project",
    };
  }

  return {
    path: userConfig,
    exists: false,
    source: "missing-user",
  };
}

export function ensureEnvBootstrapped(cwd: string = process.cwd()): void {
  void cwd;
  if (process.env.MSGCODE_ENV_BOOTSTRAPPED === "1") {
    return;
  }
  process.env.MSGCODE_ENV_BOOTSTRAPPED = "1";
}
