import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { close } from "../src/runtime/thread-store.js";
import { createThread, resolveWritableThreadTarget, sendThreadInput } from "../src/runtime/thread-input.js";
import { createWorkspace, readWorkspaceTreeSurface } from "../src/runtime/workspace-tree-surface.js";
import { readWorkspaceThreadDetailSurface } from "../src/runtime/workspace-thread-surface.js";

describe("tk0431: desktop workspace and thread creation mainline", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    close();
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("creates a workspace in the workspace-root truth and exposes it to the tree surface", async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-workspace-create-"));
    tempRoots.push(workspaceRoot);

    const created = await createWorkspace({ workspaceRoot });
    const tree = await readWorkspaceTreeSurface(workspaceRoot);

    expect(created.name).toBe("workspace-1");
    expect(created.path).toBe(path.join(workspaceRoot, "workspace-1"));
    expect(await fs.readFile(path.join(created.path, ".msgcode", "config.json"), "utf8")).toContain("{}");
    expect(await fs.readFile(path.join(created.path, ".msgcode", "workspace.json"), "utf8")).toContain('"label": "workspace-1"');
    expect(tree.data.workspaces).toEqual([
      {
        name: "workspace-1",
        path: created.path,
        threads: [],
      },
    ]);
  });

  it("creates a web/electron thread that is immediately visible, readable and writable", async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-thread-create-"));
    tempRoots.push(workspaceRoot);

    const workspace = await createWorkspace({ workspaceRoot });
    const createdThread = await createThread({ workspacePath: workspace.path });
    const tree = await readWorkspaceTreeSurface(workspaceRoot);
    const detail = await readWorkspaceThreadDetailSurface(workspace.path, createdThread.threadId);
    const writableTarget = await resolveWritableThreadTarget(workspace.path, createdThread.threadId);

    expect(createdThread.chatId.startsWith("web:")).toBe(true);
    expect(tree.data.workspaces[0]?.threads[0]).toMatchObject({
      threadId: createdThread.threadId,
      title: "新线程",
      source: "web",
    });
    expect(detail.found).toBe(true);
    expect(detail.readable).toBe(true);
    expect(detail.data.thread).toMatchObject({
      threadId: createdThread.threadId,
      title: "新线程",
      source: "web",
      writable: true,
      messages: [],
    });
    expect(writableTarget).toMatchObject({
      threadId: createdThread.threadId,
      source: "web",
      writable: true,
    });
  });

  it("treats desktop writable as explicit truth instead of hard-binding it to source", async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-thread-writable-"));
    tempRoots.push(workspaceRoot);

    const workspace = await createWorkspace({ workspaceRoot });
    const threadsDir = path.join(workspace.path, ".msgcode", "threads");
    await fs.mkdir(threadsDir, { recursive: true });
    await fs.writeFile(
      path.join(threadsDir, "2026-03-31_takeover.md"),
      [
        "---",
        "threadId: thread-takeover",
        "chatId: feishu:oc_takeover",
        "title: 外部线程接管",
        "transport: feishu",
        "desktopWritable: true",
        `workspacePath: ${workspace.path}`,
        "createdAt: 2026-03-31T08:00:00.000Z",
        "---",
        "",
        "## Turn 1 - 2026-03-31T08:00:00.000Z",
        "",
        "### User",
        "请在桌面接着处理",
        "",
      ].join("\n"),
      "utf8",
    );

    const target = await resolveWritableThreadTarget(workspace.path, "thread-takeover");
    const detail = await readWorkspaceThreadDetailSurface(workspace.path, "thread-takeover");

    expect(target.source).toBe("feishu");
    expect(target.writable).toBe(true);
    expect(detail.data.thread?.source).toBe("feishu");
    expect(detail.data.thread?.writable).toBe(true);
  });

  it("appends desktop takeover input to the original non-web thread instead of forking a new file", async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-thread-takeover-send-"));
    tempRoots.push(workspaceRoot);

    const workspace = await createWorkspace({ workspaceRoot });
    const threadsDir = path.join(workspace.path, ".msgcode", "threads");
    const originalThreadPath = path.join(threadsDir, "2026-03-31_takeover.md");
    await fs.mkdir(threadsDir, { recursive: true });
    await fs.writeFile(
      originalThreadPath,
      [
        "---",
        "threadId: thread-takeover",
        "chatId: feishu:oc_takeover",
        "title: 外部线程接管",
        "transport: feishu",
        "desktopWritable: true",
        `workspacePath: ${workspace.path}`,
        "createdAt: 2026-03-31T08:00:00.000Z",
        "---",
        "",
        "## Turn 1 - 2026-03-31T08:00:00.000Z",
        "",
        "### User",
        "请在桌面接着处理",
        "",
      ].join("\n"),
      "utf8",
    );

    await sendThreadInput({
      workspacePath: workspace.path,
      threadId: "thread-takeover",
      text: "桌面继续",
    });

    const fileNames = await fs.readdir(threadsDir);
    const originalContent = await fs.readFile(originalThreadPath, "utf8");

    expect(fileNames).toEqual(["2026-03-31_takeover.md"]);
    expect(originalContent).toContain("### User\n桌面继续");
  });

  it("renders left-rail creation actions and auto-switches after creating a thread", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('from "$lib/assets/icons/new-thread.svg"');
    expect(source).toContain('from "$lib/assets/icons/new-workspace.svg"');
    expect(source).toContain("async function createWorkspaceFromHeader()");
    expect(source).toContain("async function createThreadFromWorkspace(workspace: WorkspaceTreeItem)");
    expect(source).toContain("await bridge.createWorkspace<CreatedWorkspaceResult>()");
    expect(source).toContain("await bridge.createThread<CreatedThreadResult>({ workspacePath: workspace.path })");
    expect(source).toContain("await refreshWorkspaceTree({");
    expect(source).toContain("selectedThreadId: created.threadId");
    expect(source).toContain('aria-label="新建 workspace"');
    expect(source).toContain('aria-label={`${workspace.name} 新建线程`}');
  });
});
