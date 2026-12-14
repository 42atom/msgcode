import { afterEach, describe, expect, it, mock } from "bun:test";
import * as childProcess from "node:child_process";
import * as fsPromises from "node:fs/promises";

function createFreshBinaryUrl(): string {
  const base = new URL("../src/tmux/binary.ts", import.meta.url).href;
  return `${base}?tk-r39-binary=${Date.now()}-${Math.random()}`;
}

function createFreshSessionUrl(): string {
  const base = new URL("../src/tmux/session.ts", import.meta.url).href;
  return `${base}?tk-r39-session=${Date.now()}-${Math.random()}`;
}

function createExecFileMock(
  handler: (file: string, args: readonly string[]) => { stdout?: string; stderr?: string; error?: Error },
) {
  return (
    file: string,
    args: readonly string[],
    optionsOrCallback: unknown,
    maybeCallback?: (error: Error | null, stdout: string, stderr: string) => void,
  ) => {
    const callback = typeof optionsOrCallback === "function"
      ? optionsOrCallback as (error: Error | null, stdout: string, stderr: string) => void
      : maybeCallback as (error: Error | null, stdout: string, stderr: string) => void;
    const result = handler(file, args);
    queueMicrotask(() => callback(result.error ?? null, result.stdout ?? "", result.stderr ?? ""));
    return { pid: 1, kill() {} };
  };
}

describe("r39: tmux binary path and install hint", () => {
  afterEach(() => {
    mock.restore();
  });

  it("应优先解析 Homebrew tmux 路径，不依赖当前 PATH", async () => {
    const accessMock = mock(async (filePath: string) => {
      if (filePath === "/opt/homebrew/bin/tmux") {
        return;
      }
      throw new Error(`missing ${filePath}`);
    });

    const execFileMock = mock(createExecFileMock(() => ({
      error: new Error("fallback should not run"),
    })));

    mock.module("node:fs/promises", () => ({
      ...fsPromises,
      access: accessMock,
    }));
    mock.module("node:child_process", () => ({
      ...childProcess,
      execFile: execFileMock,
    }));

    const { resolveTmuxBinaryPath } = await import(createFreshBinaryUrl());
    const resolved = await resolveTmuxBinaryPath();

    expect(resolved).toBe("/opt/homebrew/bin/tmux");
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("tmux 未安装时应给出 brew install tmux 提示", async () => {
    const accessMock = mock(async () => {
      throw new Error("not installed");
    });

    const execFileMock = mock(createExecFileMock(() => ({
      error: new Error("tmux not found"),
    })));

    mock.module("node:fs/promises", () => ({
      ...fsPromises,
      access: accessMock,
    }));
    mock.module("node:child_process", () => ({
      ...childProcess,
      execFile: execFileMock,
    }));

    const { TmuxSession } = await import(createFreshSessionUrl());

    await expect(
      TmuxSession.start("r39-missing", "/tmp", "tmux", "codex"),
    ).rejects.toThrow("brew install tmux");
  });
});
