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
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0459-"));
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

describe("tk0459: main base health home first slice", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("renders the base page as a health home instead of a packs-only shell", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('t("main.base.vitalsPanel")');
    expect(source).toContain('t("main.base.capabilityPanel")');
    expect(source).toContain('t("main.base.assetsPanel")');
    expect(source).toContain('t("main.base.resourcesPanel")');
    expect(source).toContain("mainWindow.shared?.data?.hall?.assets");
    expect(source).toContain("baseCapabilityCards()");
    expect(source).toContain("baseAssetCards()");
    expect(source).toContain("isBaseWideLayout()");
    expect(source).toContain('<main class:hidden={isBaseWideLayout()} class="flex min-h-0 flex-col bg-white">');
  });

  it("extends appliance hall with stable asset cards for the base home", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const homeRoot = path.join(root, "home");
    const workspaceRoot = path.join(root, "workspaces");
    const workspacePath = path.join(workspaceRoot, "alpha");
    await fs.mkdir(path.join(homeRoot, ".config", "msgcode"), { recursive: true });
    await bootstrapConfig(homeRoot, workspaceRoot);
    await fs.mkdir(path.join(workspacePath, ".msgcode"), { recursive: true });
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "ORG.md"),
      ["# 机构信息", "", "- 名称：Alpha", "- 位置城市：Singapore", ""].join("\n"),
      "utf8",
    );

    const { stdout } = await execFileAsync("node", [
      "--import",
      "tsx",
      "src/cli.ts",
      "appliance",
      "hall",
      "--workspace",
      "alpha",
      "--json",
    ], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        HOME: homeRoot,
        WORKSPACE_ROOT: workspaceRoot,
      },
    });

    const payload = JSON.parse(stdout);
    const assetIds = payload.data.assets.map((entry: { id: string }) => entry.id);

    expect(assetIds).toEqual(["qwen-tts", "whisper", "lmstudio", "codex"]);
    expect(payload.data.assets.every((entry: { status: string }) => ["installed", "missing", "broken"].includes(entry.status))).toBe(true);
  });
});
