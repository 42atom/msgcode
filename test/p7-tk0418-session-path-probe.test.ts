import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { probeSessionPath } from "../src/probe/probes/session-path.js";

describe("tk0418: session path probe", () => {
  let workspacePath = "";
  let eventsPath = "";
  let envBackup = "";

  beforeEach(async () => {
    workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0418-workspace-"));
    const eventsDir = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0418-events-"));
    eventsPath = path.join(eventsDir, "run-events.jsonl");
    envBackup = process.env.MSGCODE_RUN_EVENTS_FILE_PATH || "";

    await fs.mkdir(path.join(workspacePath, ".msgcode", "evidence"), { recursive: true });
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "evidence", "tk0418.json"),
      JSON.stringify({
        taskId: "tk0418",
        ok: true,
        exitCode: 0,
        timestamp: new Date().toISOString(),
        commands: [],
      }, null, 2),
      "utf-8",
    );

    await fs.writeFile(
      eventsPath,
      [
        JSON.stringify({
          eventId: "evt-1",
          runId: "run-1",
          sessionKey: "session-tk0418",
          source: "task",
          type: "run:start",
          timestamp: 1000,
          workspacePath,
          taskId: "tk0418",
        }),
        JSON.stringify({
          eventId: "evt-2",
          runId: "run-1",
          sessionKey: "session-tk0418",
          source: "task",
          type: "run:tool",
          timestamp: 2000,
          workspacePath,
          taskId: "tk0418",
        }),
        JSON.stringify({
          eventId: "evt-3",
          runId: "run-1",
          sessionKey: "session-tk0418",
          source: "task",
          type: "run:end",
          status: "completed",
          timestamp: 3000,
          workspacePath,
          taskId: "tk0418",
        }),
      ].join("\n"),
      "utf-8",
    );

    process.env.MSGCODE_RUN_EVENTS_FILE_PATH = eventsPath;
  });

  afterEach(async () => {
    if (envBackup) {
      process.env.MSGCODE_RUN_EVENTS_FILE_PATH = envBackup;
    } else {
      delete process.env.MSGCODE_RUN_EVENTS_FILE_PATH;
    }
    await fs.rm(path.dirname(eventsPath), { recursive: true, force: true });
    await fs.rm(workspacePath, { recursive: true, force: true });
  });

  it("只传 session-key 时也应命中验证证据并补出验证阶段", async () => {
    const result = await probeSessionPath({
      workspacePath,
      sessionKey: "session-tk0418",
    });

    expect(result.status).toBe("pass");
    expect(result.details?.taskId).toBe("tk0418");
    expect(result.details?.actualPath).toEqual(["交流", "实施", "验证", "提交"]);
    expect(result.details?.expectedPath).toEqual(["交流", "实施", "验证", "提交"]);
    expect(result.details?.diff).toEqual({
      actual: ["交流", "实施", "验证", "提交"],
      expected: ["交流", "实施", "验证", "提交"],
      missingSteps: [],
      extraSteps: [],
      orderMismatch: [],
    });
  });
});
