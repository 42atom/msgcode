import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import * as childProcess from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify as nodePromisify } from "node:util";
import * as routesStore from "../src/routes/store.js";

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFreshRunnerProbeUrl(): string {
  const base = new URL("../src/probe/probes/runner.ts", import.meta.url).href;
  return `${base}?tk0413-runner=${Date.now()}-${Math.random()}`;
}

function mockCodexInstalledAndLoggedIn(): void {
  const mockedExec = (
    command: string,
    _options: unknown,
    callback: (error: Error | null, stdout: string, stderr: string) => void,
  ) => {
    if (command === "codex --version") {
      callback(null, "codex 0.99.0\n", "");
      return { pid: 1, kill() {} };
    }

    if (command === "codex login status") {
      callback(null, "Logged in as test-user\n", "");
      return { pid: 2, kill() {} };
    }

    callback(new Error(`unexpected command: ${command}`), "", "");
    return { pid: 3, kill() {} };
  };

  mockedExec[nodePromisify.custom] = async (command: string) => {
    if (command === "codex --version") {
      return { stdout: "codex 0.99.0\n", stderr: "" };
    }

    if (command === "codex login status") {
      return { stdout: "Logged in as test-user\n", stderr: "" };
    }

    throw new Error(`unexpected command: ${command}`);
  };

  mock.module("node:child_process", () => ({
    ...childProcess,
    exec: mockedExec,
  }));
}

describe("tk0413: runner probe truth bath", () => {
  let workspacePath = "";

  beforeEach(() => {
    workspacePath = createTempDir("msgcode-runner-probe-");
    mockCodexInstalledAndLoggedIn();
    mock.module("../src/routes/store.js", () => ({
      ...routesStore,
      getActiveRoutes: () => [{ workspacePath }],
    }));
  });

  afterEach(() => {
    mock.restore();
    fs.rmSync(workspacePath, { recursive: true, force: true });
  });

  it("应基于 runtime 真相展示当前执行臂，而不是 runner.default", async () => {
    fs.mkdirSync(path.join(workspacePath, ".msgcode"), { recursive: true });
    fs.writeFileSync(
      path.join(workspacePath, ".msgcode", "config.json"),
      JSON.stringify({
        "policy.mode": "local-only",
        "runtime.kind": "tmux",
        "tmux.client": "codex",
      }, null, 2),
    );

    const { probeCodex } = await import(createFreshRunnerProbeUrl());
    const result = await probeCodex();

    expect(result.status).toBe("error");
    expect(result.message).toContain("执行臂: tmux:codex");
    expect(result.fixHint).toContain("/policy on");
    expect(result.details?.currentExecution).toBe("tmux:codex");
  });

  it("workspace config 损坏时应显式告警，不准静默当默认值", async () => {
    fs.mkdirSync(path.join(workspacePath, ".msgcode"), { recursive: true });
    fs.writeFileSync(
      path.join(workspacePath, ".msgcode", "config.json"),
      "{\n  \"runtime.kind\": \"agent\",\n",
    );

    const { probeCodex } = await import(createFreshRunnerProbeUrl());
    const result = await probeCodex();

    expect(result.status).toBe("warning");
    expect(result.fixHint).toContain("工作区配置读取失败");
    expect(String(result.details?.workspaceConfigError || "")).toContain("解析失败");
    expect(result.message).toContain("执行臂: local:agent-backend");
  });
});
