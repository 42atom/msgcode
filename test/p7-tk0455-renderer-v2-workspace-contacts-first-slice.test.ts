import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultRuntimeGlobalConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0455-"));
}

async function loadElectronMain() {
  return import(`../src/electron/main.js?tk0455=${Date.now()}-${Math.random()}`);
}

describe("tk0455: renderer-v2 workspace contacts first slice", () => {
  const tempRoots: string[] = [];
  const originalWorkspaceRoot = process.env.WORKSPACE_ROOT;
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;

  afterEach(async () => {
    process.env.WORKSPACE_ROOT = originalWorkspaceRoot;
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    process.env.MSGCODE_ENV_BOOTSTRAPPED = originalBootstrapped;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("reads workspace-local contacts truth through the existing people bridge command", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);

    const workspaceRoot = path.join(root, "workspaces");
    const workspacePath = path.join(workspaceRoot, "family");
    const configDir = path.join(root, "config");
    const identityDir = path.join(workspacePath, ".msgcode", "character-identity");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    await fs.mkdir(identityDir, { recursive: true });
    const runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    await writeRuntimeGlobalConfig({
      ...runtimeGlobal,
      workspace: {
        ...runtimeGlobal.workspace,
        root: workspaceRoot,
      },
    });
    await fs.writeFile(
      path.join(identityDir, "feishu-oc_family.csv"),
      [
        "channel,chat_id,sender_id,alias,role,notes,first_seen_at,last_seen_at",
        "feishu,feishu:oc_family,ou_mom,妈妈,家人,负责接娃,2026-03-21T10:00:00Z,2026-03-21T11:00:00Z",
      ].join("\n"),
      "utf8",
    );
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "people-pending.json"),
      JSON.stringify({
        pending: [
          {
            channel: "feishu",
            chatId: "feishu:oc_family",
            senderId: "ou_grandpa",
            username: "grandpa",
            displayName: "爷爷",
            seenAt: "2026-03-21T12:00:00Z",
          },
        ],
      }, null, 2),
      "utf8",
    );

    const { runThreadSurfaceCommand } = await loadElectronMain();
    const payload = await runThreadSurfaceCommand({
      command: "people",
      workspace: "family",
    }) as {
      command?: string;
      status?: string;
      data?: {
        workspacePath?: string;
        counts?: { people?: number; pending?: number };
        people?: Array<{ alias?: string; senderId?: string }>;
        pending?: Array<{ displayName?: string; senderId?: string }>;
      };
    };

    expect(payload.command).toBe("msgcode appliance people --workspace family");
    expect(payload.status).toBe("pass");
    expect(payload.data?.workspacePath).toBe(workspacePath);
    expect(payload.data?.counts?.people).toBe(1);
    expect(payload.data?.counts?.pending).toBe(1);
    expect(payload.data?.people?.[0]).toMatchObject({
      alias: "妈妈",
      senderId: "ou_mom",
    });
    expect(payload.data?.pending?.[0]).toMatchObject({
      displayName: "爷爷",
      senderId: "ou_grandpa",
    });
  });

  it("keeps workspace contacts in the workspace shell instead of the global identity/settings boundary", async () => {
    const rootPageSource = await fs.readFile(
      path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte"),
      "utf8",
    );
    const stateSource = await fs.readFile(
      path.join(process.cwd(), "src/renderer-v2/src/lib/state.svelte.ts"),
      "utf8",
    );
    const contactsPanelSource = await fs.readFile(
      path.join(process.cwd(), "src/renderer-v2/src/lib/components/main/workspace-contacts-panel.svelte"),
      "utf8",
    );

    expect(rootPageSource).toContain('command: "people"');
    expect(rootPageSource).toContain("WorkspaceContactsPanel");
    expect(rootPageSource).toContain("mainWindow.people = people ?? null");
    expect(rootPageSource).not.toContain('command: "settings-identity"');
    expect(rootPageSource).not.toContain('route: "/settings/my-identity"');

    expect(stateSource).toContain("people: WorkspacePeopleEnvelope | null;");
    expect(stateSource).toContain("shared: SharedEnvelope | null;");

    expect(contactsPanelSource).toContain("已知人物 / 待关联人物");
    expect(contactsPanelSource).toContain("workspace-local 真相");
    expect(contactsPanelSource).not.toContain("我的身份");
  });

  it("refreshes workspace contacts through the same hydrate path when switching to another workspace thread", async () => {
    const rootPageSource = await fs.readFile(
      path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte"),
      "utf8",
    );

    const selectThreadStart = rootPageSource.indexOf(
      "async function selectThread(workspace: WorkspaceTreeItem, threadId: string): Promise<void> {",
    );
    const createWorkspaceStart = rootPageSource.indexOf(
      "async function createWorkspaceFromHeader(): Promise<void> {",
    );
    expect(selectThreadStart).toBeGreaterThan(-1);
    expect(createWorkspaceStart).toBeGreaterThan(selectThreadStart);

    const selectThreadSource = rootPageSource.slice(selectThreadStart, createWorkspaceStart);
    expect(selectThreadSource).toContain("mainWindow.people = null;");
    expect(selectThreadSource).toContain("await hydrateWorkspaceSurface(workspace.name, workspace.path, threadId);");
    expect(selectThreadSource).not.toContain('command: "thread"');
  });
});
