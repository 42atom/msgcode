import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";

const execFileAsync = promisify(execFile);

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-appliance-hall-"));
}

async function bootstrapConfig(homeRoot: string, workspaceRoot: string): Promise<void> {
  const configDir = path.join(homeRoot, ".config", "msgcode");
  process.env.MSGCODE_CONFIG_DIR = configDir;
  await writeProvidersConfig(buildDefaultProvidersConfig(), process.env);
  await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig(), process.env);
  await writeRuntimeGlobalConfig({
    ...buildDefaultRuntimeGlobalConfig(),
    workspace: {
      root: workspaceRoot,
      defaultDir: "default",
    },
  }, process.env);
}

describe("appliance hall contract", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("应输出 Electron 壳可消费的门厅 JSON", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const homeRoot = path.join(root, "home");
    const workspaceRoot = path.join(root, "workspaces");
    const workspacePath = path.join(workspaceRoot, "acme", "ops");
    await fs.mkdir(path.join(homeRoot, ".config", "msgcode"), { recursive: true });
    await bootstrapConfig(homeRoot, workspaceRoot);
    await fs.mkdir(path.join(workspacePath, ".msgcode"), { recursive: true });
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "ORG.md"),
      [
        "# 机构信息",
        "",
        "- 名称：Acme Studio",
        "- 交税地：新加坡",
        "- 统一社会信用代码：91350211MA12345678",
        "",
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "sites.json"),
      JSON.stringify({
        sites: [
          {
            id: "family-calendar",
            title: "家庭日历站",
            entry: "/sites/family-calendar/index.html",
            kind: "sidecar",
          },
        ],
      }, null, 2),
      "utf8"
    );

    const { stdout } = await execFileAsync("node", [
      "--import",
      "tsx",
      "src/cli.ts",
      "appliance",
      "hall",
      "--workspace",
      "acme/ops",
      "--json",
    ], {
      cwd: "/Users/admin/GitProjects/msgcode",
      env: {
        ...process.env,
        HOME: homeRoot,
        WORKSPACE_ROOT: workspaceRoot,
      },
    });

    const payload = JSON.parse(stdout);
    expect(payload.command).toContain("msgcode appliance hall");
    expect(payload.exitCode).toBe(0);
    expect(payload.data.workspacePath).toBe(workspacePath);
    expect(payload.data.org.name).toBe("Acme Studio");
    expect(payload.data.org.taxRegion).toBe("新加坡");
    expect(payload.data.org.uscc).toBe("91350211MA12345678");
    expect(Array.isArray(payload.data.runtime.categories)).toBe(true);
    expect(Array.isArray(payload.data.packs.builtin)).toBe(true);
    expect(Array.isArray(payload.data.packs.user)).toBe(true);
    expect(Array.isArray(payload.data.sites)).toBe(true);
    expect(payload.data.sites).toHaveLength(1);
    expect(payload.data.sites[0].id).toBe("family-calendar");
  });

  it("应兼容新 ORG 字段位置城市，且不再要求统一社会信用代码", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const homeRoot = path.join(root, "home");
    const workspaceRoot = path.join(root, "workspaces");
    const workspacePath = path.join(workspaceRoot, "family");
    await fs.mkdir(path.join(homeRoot, ".config", "msgcode"), { recursive: true });
    await bootstrapConfig(homeRoot, workspaceRoot);
    await fs.mkdir(path.join(workspacePath, ".msgcode"), { recursive: true });
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "ORG.md"),
      [
        "# 机构信息",
        "",
        "- 名称：Family Workspace",
        "- 位置城市：Singapore",
        "",
      ].join("\n"),
      "utf8",
    );

    const { stdout } = await execFileAsync("node", [
      "--import",
      "tsx",
      "src/cli.ts",
      "appliance",
      "hall",
      "--workspace",
      "family",
      "--json",
    ], {
      cwd: "/Users/admin/GitProjects/msgcode",
      env: {
        ...process.env,
        HOME: homeRoot,
        WORKSPACE_ROOT: workspaceRoot,
      },
    });

    const payload = JSON.parse(stdout);
    expect(payload.exitCode).toBe(0);
    expect(payload.data.org.name).toBe("Family Workspace");
    expect(payload.data.org.taxRegion).toBe("Singapore");
    expect(payload.data.org.uscc).toBe("");
    expect(payload.warnings.some((item: { code?: string }) => item.code === "APPLIANCE_ORG_INCOMPLETE")).toBe(false);
  });
});
