import { describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";

describe("tk0429: renderer-v2 main window main-normal layout alignment", () => {
  it("replaces the three-card wireframe with a continuous workbench shell", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).not.toContain('grid grid-cols-[248px_1fr_292px] gap-2.5 h-screen p-2.5 bg-white select-none');
    expect(source).not.toContain('rounded-[22px]');
    expect(source).not.toContain('shadow-[0_24px_80px_rgba(15,23,42,0.08)]');
    expect(source).toContain("SECTION_ITEMS");
    expect(source).toContain("isLeftPanelCollapsed");
    expect(source).toContain("isRightPanelCollapsed");
    expect(source).toContain("当前工作区");
    expect(source).toContain("当前线程");
  });

  it("uses the exported Sketch window control icons in the title bar", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('from "$lib/assets/icons/arrow-left-line.svg"');
    expect(source).toContain('from "$lib/assets/icons/arrow-right-line.svg"');
    expect(source).toContain("toggleLeftPanel");
    expect(source).toContain("toggleRightPanel");
    expect(source).toContain('aria-label={isLeftPanelCollapsed ? "展开左侧内容" : "收起左侧内容"}');
    expect(source).toContain('aria-label={isRightPanelCollapsed ? "展开右侧内容" : "收起右侧内容"}');
    expect(source).toContain("window-back-icon");
    expect(source).toContain("window-expand-icon");
  });

  it("keeps the workbench path in the center header with runtime status instead of the left rail header", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain("currentWorkbenchPath()");
    expect(source).toContain("runtimeSummaryLabel()");
    expect(source).not.toContain('{mainWindow.selectedWorkspace || "workspace"} / {sectionLabel()} / {currentThreadTitle()}');
  });

  it("turns the top bar into a draggable macOS workbench header and keeps the fold buttons clickable", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain("app-region-drag");
    expect(source).toContain("app-region-no-drag");
    expect(source).toContain('grid grid-cols-[148px_minmax(0,1fr)_292px]');
    expect(source).toContain('grid grid-cols-[148px_minmax(0,1fr)_40px]');
  });
});
