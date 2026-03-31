import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readWorkspaceTreeSurface } from "../src/runtime/workspace-tree-surface.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-settings-workspace-"));
}

describe("tk0428: renderer-v2 settings workspace first slice", () => {
  const tempRoots: string[] = [];
  const originalWorkspaceRoot = process.env.WORKSPACE_ROOT;
  const originalBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;

  afterEach(async () => {
    process.env.WORKSPACE_ROOT = originalWorkspaceRoot;
    process.env.MSGCODE_ENV_BOOTSTRAPPED = originalBootstrapped;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("reads the global workspace root from the existing workspace-tree truth", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const workspaceRoot = path.join(root, "workspaces");

    await fs.mkdir(path.join(workspaceRoot, "default"), { recursive: true });
    await fs.mkdir(path.join(workspaceRoot, "family"), { recursive: true });

    process.env.WORKSPACE_ROOT = workspaceRoot;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    const envelope = await readWorkspaceTreeSurface();

    expect(envelope.warnings).toEqual([]);
    expect(envelope.data.workspaceRoot).toBe(workspaceRoot);
    expect(envelope.data.workspaces.map((workspace) => workspace.name)).toEqual([
      "default",
      "family",
    ]);
  });

  it("keeps the workspace page on the bridge side and scoped to global directory actions only", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/workspace/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('from "$lib/bridge.js"');
    expect(source).toContain('command: "workspace-tree"');
    expect(source).toContain("项目默认根目录");
    expect(source).toContain("把其他目录加入工作空间候选");
    expect(source).toContain("添加");
    expect(source).not.toContain("readWorkspaceSettings");
    expect(source).not.toContain("patchWorkspaceSettings");
    expect(source).not.toContain("mainWindow.selectedWorkspacePath");
    expect(source).not.toContain("provider.local");
    expect(source).not.toContain("provider.api");
    expect(source).not.toContain("runtime.kind");
    expect(source).not.toContain("agent.conflictMode");
    expect(source).not.toContain("memory.injectEnabled");
    expect(source).not.toContain("/config/workspace");
    expect(source).not.toContain("/runtime/");
    expect(source).not.toContain("Soul");
    expect(source).not.toContain("能力包");
    expect(source).not.toContain("定时任务");
  });

  it("keeps the workspace page bound to the global root instead of the current project workspace", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/workspace/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain("workspaceRoot");
    expect(source).not.toContain("workspaceFile.workspacePath");
    expect(source).not.toContain("workspace/.msgcode/config.json");
  });
});
