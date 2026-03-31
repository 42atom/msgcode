import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureEnvBootstrapped, getEnvConfigPathInfo } from "../src/config/env-bootstrap.js";

const ENV_KEYS = [
  "MSGCODE_CONFIG_DIR",
  "MSGCODE_ENV_BOOTSTRAPPED",
  "OPENAI_API_KEY",
  "AGENT_BACKEND",
] as const;

function restoreEnv(snapshot: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>): void {
  for (const key of ENV_KEYS) {
    const value = snapshot[key];
    if (value === undefined) {
      delete process.env[key];
      continue;
    }
    process.env[key] = value;
  }
}

describe("P5.7-R6d: env bootstrap precedence", () => {
  const cleanupPaths: string[] = [];
  let envSnapshot: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  afterEach(() => {
    restoreEnv(envSnapshot);
    envSnapshot = {};
    for (const target of cleanupPaths.splice(0)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  });

  it("bootstrap 不应再把用户 .env secrets 注进进程", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-env-bootstrap-"));
    const configDir = path.join(tempRoot, "config");
    cleanupPaths.push(tempRoot);
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, ".env"), "OPENAI_API_KEY=user-key\nAGENT_BACKEND=openai\n", "utf8");

    envSnapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    process.env.OPENAI_API_KEY = "shell-key";
    process.env.AGENT_BACKEND = "shell-backend";

    ensureEnvBootstrapped(tempRoot);

    expect(getEnvConfigPathInfo(tempRoot)).toEqual({
      path: path.join(configDir, ".env"),
      exists: true,
      source: "user",
    });
    expect(process.env.OPENAI_API_KEY).toBe("shell-key");
    expect(process.env.AGENT_BACKEND).toBe("shell-backend");
    expect(process.env.MSGCODE_ENV_BOOTSTRAPPED).toBe("1");
  });

  it("缺用户 .env 时只报告路径，不再从项目 .env 注入关键配置", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-env-bootstrap-fallback-"));
    const configDir = path.join(tempRoot, "config");
    const projectDir = path.join(tempRoot, "project");
    cleanupPaths.push(tempRoot);
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, ".env"), "OPENAI_API_KEY=project-key\n", "utf8");

    envSnapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    delete process.env.OPENAI_API_KEY;
    delete process.env.AGENT_BACKEND;

    ensureEnvBootstrapped(projectDir);

    expect(getEnvConfigPathInfo(projectDir)).toEqual({
      path: path.join(projectDir, ".env"),
      exists: true,
      source: "project",
    });
    expect(process.env.OPENAI_API_KEY).toBeUndefined();
    expect(process.env.AGENT_BACKEND).toBeUndefined();
  });
});
