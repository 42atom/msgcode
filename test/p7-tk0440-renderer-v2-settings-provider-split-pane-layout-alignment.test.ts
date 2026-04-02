import { describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";

describe("tk0440: renderer-v2 settings provider split-pane layout alignment", () => {
  it("turns the provider editor into a continuous split-pane workbench", async () => {
    const editorPath = path.join(process.cwd(), "src/renderer-v2/src/lib/components/settings/settings-providers-editor.svelte");
    const listPath = path.join(process.cwd(), "src/renderer-v2/src/lib/components/settings/settings-selection-list.svelte");
    const source = await fs.readFile(editorPath, "utf8");
    const listSource = await fs.readFile(listPath, "utf8");

    expect(source).toContain('data-surface="settings-provider-split-pane"');
    expect(source).toContain('data-pane="provider-list"');
    expect(source).toContain('data-pane="provider-detail"');
    expect(source).toContain('data-pane="provider-catalog"');
    expect(source).toContain("Popover.Root");
    expect(source).toContain("Popover.Content");
    expect(source).toContain("Dialog.Root");
    expect(source).toContain("手动添加模型");
    expect(source).toContain('grid-cols-[168px_minmax(0,1fr)]');
    expect(source).toContain('min-h-screen');
    expect(source).not.toContain('min-h-[calc(100vh-48px)]');
    expect(source).not.toContain('min-h-[calc(100vh-96px)]');
    expect(source).not.toContain('max-w-[1180px]');
    expect(source).not.toContain('px-6 py-6');
    expect(source).toContain("SettingsSelectionList");
    expect(listSource).toContain("RadioGroupPrimitive.Root");
    expect(listSource).toContain("RadioGroupPrimitive.Item");
    expect(listSource).toContain("rounded-none");
    expect(source).toContain('class="min-h-0 flex-1 overflow-y-auto px-0 py-0"');
  });

  it("keeps a compact provider-only list pane and trims provider-only detail noise", async () => {
    const editorPath = path.join(process.cwd(), "src/renderer-v2/src/lib/components/settings/settings-providers-editor.svelte");
    const source = await fs.readFile(editorPath, "utf8");

    expect(source).toContain("添加 provider");
    expect(source).toContain('aria-label="删除 provider"');
    expect(source).toContain('aria-label="启用 provider"');
    expect(source).toContain("Switch");
    expect(source).toContain("搜索 provider");
    expect(source).toContain("协议类型");
    expect(source).toContain("模型清单");
    expect(source).toContain('grid-cols-[minmax(0,1fr)_56px_40px]');
    expect(source).toContain("aria-label={`删除模型 ${model.id}`}");
    expect(source).toContain("模型名称");
    expect(source).not.toContain("已配置");
    expect(source).not.toContain("Nickname");
    expect(source).not.toContain("保存 provider");
    expect(source).not.toContain("左栏只放已配置 provider；主流与 custom 从 catalog 加入。");
    expect(source).not.toContain("真相文件");
    expect(source).not.toContain("nickname / modelId 直接写回 providers.json");
    expect(source).not.toContain("先测通，再决定 fallback 和模型清单。");
    expect(source).not.toContain("默认 provider");
    expect(source).not.toContain("基础参数");
    expect(source).not.toContain("默认模型");
    expect(source).not.toContain("Fallback Text Model");
    expect(source).not.toContain("当前 thread model override 不会回写这里");
    expect(source).not.toContain("未连接成功");
    expect(source).not.toContain("已关闭");
    expect(source).toContain("获取模型");
    expect(source).toContain("手动添加");
    expect(source).toContain("未连接");
    expect(source).toContain("selectedProviderDirty");
    expect(source).toContain('disabled={saveState === "saving" || !selectedProviderDirty}');
  });
});
