import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
} from "../src/config/user-config.js";

describe("P5.7-R36: src/index.ts should be a thin mainline wrapper", () => {
  it("直接运行 src/index.ts 时应命中当前 startBot 主链，而不是旧 imsg-only 入口", () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-index-home-"));

    try {
      const configDir = path.join(tempHome, ".config", "msgcode");
      const workspaceRoot = path.join(tempHome, "workspaces");
      fs.mkdirSync(configDir, { recursive: true });
      fs.mkdirSync(workspaceRoot, { recursive: true });
      fs.writeFileSync(
        path.join(configDir, "providers.json"),
        `${JSON.stringify(buildDefaultProvidersConfig(), null, 2)}\n`,
        "utf-8",
      );
      fs.writeFileSync(
        path.join(configDir, "agent_defaults.json"),
        `${JSON.stringify(buildDefaultAgentDefaultsConfig(), null, 2)}\n`,
        "utf-8",
      );
      const runtimeGlobal = buildDefaultRuntimeGlobalConfig();
      runtimeGlobal.workspace.root = workspaceRoot;
      fs.writeFileSync(
        path.join(configDir, "runtime_global.json"),
        `${JSON.stringify(runtimeGlobal, null, 2)}\n`,
        "utf-8",
      );

      const env = {
        ...process.env,
        HOME: tempHome,
        MY_EMAIL: "user@example.com",
        WORKSPACE_ROOT: workspaceRoot,
        LOG_FILE: "false",
        NODE_OPTIONS: "--import tsx",
      };
      delete env.MSGCODE_TRANSPORTS;
      delete env.IMSG_PATH;
      delete env.FEISHU_APP_ID;
      delete env.FEISHU_APP_SECRET;

      const result = spawnSync("node", ["src/index.ts"], {
        cwd: "/Users/admin/GitProjects/msgcode",
        env,
        encoding: "utf-8",
        timeout: 3000,
        killSignal: "SIGKILL",
      });

      const output = `${result.stdout}\n${result.stderr}`;
      const readyPath = path.join(tempHome, ".config", "msgcode", "run", "msgcode.ready.json");

      expect(output).not.toContain("index.ts 入口仅支持 imsg");
      expect(output).toMatch(/msgcode 已启动（transports: (feishu|none)）/);
      expect(fs.existsSync(readyPath)).toBe(true);

      const readyState = JSON.parse(fs.readFileSync(readyPath, "utf8")) as {
        pid: number;
        transports: string[];
      };
      expect(typeof readyState.pid).toBe("number");
      expect(readyState.transports).toEqual([]);
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });
});
