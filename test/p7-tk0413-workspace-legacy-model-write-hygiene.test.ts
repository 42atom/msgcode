import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  getBackendLane,
  setExecutorModel,
  setResponderModel,
} from "../src/config/workspace.js";

function readWorkspaceConfigRaw(workspacePath: string): Record<string, unknown> {
  const configPath = path.join(workspacePath, ".msgcode", "config.json");
  return JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
}

describe("tk0413: workspace legacy model write hygiene", () => {
  it("setExecutorModel 只写 lane 文本槽位，不再扩散 model.executor", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-model-write-"));

    try {
      const lane = await getBackendLane(workspacePath);
      await setExecutorModel(workspacePath, "gpt-5-mini");
      const config = readWorkspaceConfigRaw(workspacePath);

      expect(config[`model.${lane}.text`]).toBe("gpt-5-mini");
      expect(Object.hasOwn(config, "model.executor")).toBeFalse();
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("setResponderModel 只写 lane 文本槽位，不再扩散 model.responder", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-model-write-"));

    try {
      const lane = await getBackendLane(workspacePath);
      await setResponderModel(workspacePath, "gpt-5");
      const config = readWorkspaceConfigRaw(workspacePath);

      expect(config[`model.${lane}.text`]).toBe("gpt-5");
      expect(Object.hasOwn(config, "model.responder")).toBeFalse();
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });
});
