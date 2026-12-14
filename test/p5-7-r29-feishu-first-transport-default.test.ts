import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
} from "../src/config/user-config.js";

const CONFIG_MODULE_URL = pathToFileURL(path.join(process.cwd(), "src/config.ts")).href;
const LOAD_MANIFEST_MODULE_URL = pathToFileURL(path.join(process.cwd(), "src/deps/load.ts")).href;
const BIN_PATH = path.join(process.cwd(), "bin", "msgcode");

function withIsolatedEnv<T>(
  overrides: Record<string, string | undefined>,
  fn: (ctx: { env: NodeJS.ProcessEnv; cwd: string; home: string }) => T
): T {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-feishu-only-home-"));
  const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-feishu-only-cwd-"));

  try {
    const configDir = path.join(tempHome, ".config", "msgcode");
    fs.mkdirSync(configDir, { recursive: true });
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
    fs.writeFileSync(
      path.join(configDir, "runtime_global.json"),
      `${JSON.stringify(buildDefaultRuntimeGlobalConfig(), null, 2)}\n`,
      "utf-8",
    );

    const env = { ...process.env };
    delete env.MSGCODE_TRANSPORTS;
    delete env.FEISHU_APP_ID;
    delete env.FEISHU_APP_SECRET;

    env.NODE_ENV = "test";
    env.HOME = tempHome;

    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) {
        delete env[key];
      } else {
        env[key] = value;
      }
    }

    return fn({ env, cwd: tempCwd, home: tempHome });
  } finally {
    fs.rmSync(tempHome, { recursive: true, force: true });
    fs.rmSync(tempCwd, { recursive: true, force: true });
  }
}

function readTransportsFromIsolatedProcess(overrides: Record<string, string | undefined>): string[] {
  return withIsolatedEnv(overrides, ({ env, cwd }) => {
    const script = `const mod = await import(${JSON.stringify(CONFIG_MODULE_URL)}); console.log(JSON.stringify(mod.config.transports));`;
    const result = spawnSync(process.execPath, ["--eval", script], {
      cwd,
      env,
      encoding: "utf-8",
    });

    if (result.status !== 0) {
      throw new Error(result.stderr || result.stdout || `child exit=${result.status}`);
    }

    return JSON.parse(result.stdout.trim());
  });
}

function readConfigErrorFromIsolatedProcess(overrides: Record<string, string | undefined>): string {
  return withIsolatedEnv(overrides, ({ env, cwd }) => {
    const script = `await import(${JSON.stringify(CONFIG_MODULE_URL)});`;
    const result = spawnSync(process.execPath, ["--eval", script], {
      cwd,
      env,
      encoding: "utf-8",
    });

    expect(result.status).not.toBe(0);
    return `${result.stdout}\n${result.stderr}`;
  });
}

function readManifestSummaryFromIsolatedProcess(
  overrides: Record<string, string | undefined>
): { requiredForStart: string[]; optional: string[] } {
  return withIsolatedEnv(overrides, ({ env, cwd }) => {
    const script = `
      const { loadManifest } = await import(${JSON.stringify(LOAD_MANIFEST_MODULE_URL)});
      const manifest = await loadManifest();
      console.log(JSON.stringify({
        requiredForStart: manifest.requiredForStart.map((dep) => dep.id),
        optional: manifest.optional.map((dep) => dep.id),
      }));
    `;
    const result = spawnSync(process.execPath, ["--eval", script], {
      cwd,
      env,
      encoding: "utf-8",
    });

    if (result.status !== 0) {
      throw new Error(result.stderr || result.stdout || `child exit=${result.status}`);
    }

    return JSON.parse(result.stdout.trim());
  });
}

function runPreflightFromIsolatedProcess(
  overrides: Record<string, string | undefined>
): { requiredForStart: string[]; optional: string[]; status: string } {
  return withIsolatedEnv(overrides, ({ env, cwd }) => {
    const result = spawnSync(BIN_PATH, ["preflight", "--json"], {
      cwd,
      env,
      encoding: "utf-8",
    });

    if (!result.stdout.trim()) {
      throw new Error(result.stderr || `child exit=${result.status}`);
    }

    const parsed = JSON.parse(result.stdout);
    return {
      status: parsed.status,
      requiredForStart: parsed.data.preflight.requiredForStart.map((dep: { dependencyId: string }) => dep.dependencyId),
      optional: parsed.data.preflight.optional.map((dep: { dependencyId: string }) => dep.dependencyId),
    };
  });
}

describe("P5.7-R29: Feishu-only transport defaults", () => {
  it("默认不启用 transport，直到 runtime_global.json 显式写入 feishu", () => {
    const transports = readTransportsFromIsolatedProcess({});
    expect(transports).toEqual([]);
  });

  it("runtime_global.json 显式启用 feishu 时，transport 应收口为 feishu", () => {
    const transports = withIsolatedEnv({}, ({ env, cwd, home }) => {
      const runtimeGlobalPath = path.join(home, ".config", "msgcode", "runtime_global.json");
      const runtimeGlobal = JSON.parse(fs.readFileSync(runtimeGlobalPath, "utf-8"));
      runtimeGlobal.transports.enabled = ["feishu"];
      fs.writeFileSync(runtimeGlobalPath, `${JSON.stringify(runtimeGlobal, null, 2)}\n`, "utf-8");

      const script = `const mod = await import(${JSON.stringify(CONFIG_MODULE_URL)}); console.log(JSON.stringify(mod.config.transports));`;
      const result = spawnSync(process.execPath, ["--eval", script], {
        cwd,
        env,
        encoding: "utf-8",
      });

      if (result.status !== 0) {
        throw new Error(result.stderr || result.stdout || `child exit=${result.status}`);
      }

      return JSON.parse(result.stdout.trim());
    });

    expect(transports).toEqual(["feishu"]);
  });

  it("有飞书凭据时，只影响 Feishu 配置可用性，不改变 transport 真相", () => {
    const transports = readTransportsFromIsolatedProcess({
      FEISHU_APP_ID: "cli_test",
      FEISHU_APP_SECRET: "secret_test",
    });

    expect(transports).toEqual([]);
  });

  it("启用 feishu 但缺凭据时，不应让 config.ts 在 import 阶段直接失败", () => {
    withIsolatedEnv({}, ({ env, cwd, home }) => {
      const configDir = path.join(home, ".config", "msgcode");
      const runtimeGlobalPath = path.join(configDir, "runtime_global.json");
      const runtimeGlobal = JSON.parse(fs.readFileSync(runtimeGlobalPath, "utf-8"));
      runtimeGlobal.transports.enabled = ["feishu"];
      fs.writeFileSync(runtimeGlobalPath, `${JSON.stringify(runtimeGlobal, null, 2)}\n`, "utf-8");

      const script = `const mod = await import(${JSON.stringify(CONFIG_MODULE_URL)}); console.log(JSON.stringify({ transports: mod.config.transports, hasFeishu: !!mod.config.feishu }));`;
      const result = spawnSync(process.execPath, ["--eval", script], {
        cwd,
        env,
        encoding: "utf-8",
      });

      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toEqual({
        transports: ["feishu"],
        hasFeishu: false,
      });
    });
  });

  it("runtime_global.json 写入 legacy imsg transport 时，应直接报 sunset 错误", () => {
    const output = withIsolatedEnv({}, ({ env, cwd, home }) => {
      const runtimeGlobalPath = path.join(home, ".config", "msgcode", "runtime_global.json");
      const runtimeGlobal = JSON.parse(fs.readFileSync(runtimeGlobalPath, "utf-8"));
      runtimeGlobal.transports.enabled = ["imsg"];
      fs.writeFileSync(runtimeGlobalPath, `${JSON.stringify(runtimeGlobal, null, 2)}\n`, "utf-8");
      const script = `await import(${JSON.stringify(CONFIG_MODULE_URL)});`;
      const result = spawnSync(process.execPath, ["--eval", script], {
        cwd,
        env,
        encoding: "utf-8",
      });

      expect(result.status).not.toBe(0);
      return `${result.stdout}\n${result.stderr}`;
    });

    expect(output).toContain("runtime_global.json.transports.enabled 已退役为 Feishu-only");
    expect(output).toContain("imsg");
  });

  it("依赖清单应把飞书凭据降为 optional，并移除 imsg/messages_db", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "src/deps/manifest.json"), "utf-8")
    ) as {
      requiredForStart: Array<{ id: string }>;
      optional: Array<{ id: string }>;
    };

    expect(manifest.requiredForStart.map((dep) => dep.id)).toEqual([]);
    expect(manifest.optional.map((dep) => dep.id)).toEqual(expect.arrayContaining([
      "feishu_app_id",
      "feishu_app_secret",
    ]));
    expect(manifest.optional.map((dep) => dep.id)).not.toContain("imsg");
    expect(manifest.optional.map((dep) => dep.id)).not.toContain("messages_db");
  });

  it("loadManifest 不再动态提升 iMessage 依赖，Feishu 凭据只保留在 optional", () => {
    const manifest = readManifestSummaryFromIsolatedProcess({});

    expect(manifest.requiredForStart).toEqual([]);
    expect(manifest.optional).toEqual(expect.arrayContaining([
      "feishu_app_id",
      "feishu_app_secret",
    ]));
    expect(manifest.optional).not.toContain("imsg");
    expect(manifest.optional).not.toContain("messages_db");
  });

  it("CLI preflight 在 Feishu-only 场景下不应再把 Feishu 凭据列为启动阻塞", () => {
    const preflight = runPreflightFromIsolatedProcess({});

    expect(preflight.requiredForStart).toEqual([]);
    expect(preflight.optional).toEqual(expect.arrayContaining([
      "feishu_app_id",
      "feishu_app_secret",
    ]));
    expect(preflight.optional).not.toContain("imsg");
    expect(preflight.optional).not.toContain("messages_db");
  });
});
