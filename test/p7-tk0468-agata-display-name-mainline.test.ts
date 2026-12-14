import { describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";

describe("tk0468: agata display name mainline", () => {
  it("switches user-visible desktop naming to Agata while keeping internal msgcode identifiers", async () => {
    const electronMainPath = path.join(process.cwd(), "src/electron/main.ts");
    const buildReleasePath = path.join(process.cwd(), "src/runtime/build-release.ts");
    const buildAppBundlePath = path.join(process.cwd(), "src/runtime/build-app-bundle.ts");
    const rendererLayoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/+layout.svelte");
    const settingsLayoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte");
    const mainPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const configRootPath = path.join(process.cwd(), "src/config/config-root.ts");
    const packageJsonPath = path.join(process.cwd(), "package.json");

    const [
      electronMainSource,
      buildReleaseSource,
      buildAppBundleSource,
      rendererLayoutSource,
      settingsLayoutSource,
      mainPageSource,
      configRootSource,
      packageJsonSource,
    ] = await Promise.all([
      fs.readFile(electronMainPath, "utf8"),
      fs.readFile(buildReleasePath, "utf8"),
      fs.readFile(buildAppBundlePath, "utf8"),
      fs.readFile(rendererLayoutPath, "utf8"),
      fs.readFile(settingsLayoutPath, "utf8"),
      fs.readFile(mainPagePath, "utf8"),
      fs.readFile(configRootPath, "utf8"),
      fs.readFile(packageJsonPath, "utf8"),
    ]);

    expect(electronMainSource).toContain('title: "Agata"');
    expect(electronMainSource).toContain('title: "Agata Settings"');
    expect(electronMainSource).toContain('label: "重启 Agata"');
    expect(electronMainSource).toContain('label: "停止 Agata"');
    expect(electronMainSource).toContain('daemonTray.setToolTip("Agata")');
    expect(electronMainSource).toContain('dialog.showErrorBox("Agata 启动失败", message);');
    expect(buildReleaseSource).toContain('options.appName?.trim() || "Agata"');
    expect(buildAppBundleSource).toContain('options.appName?.trim() || "Agata"');
    expect(rendererLayoutSource).toContain("<title>Agata</title>");
    expect(settingsLayoutSource).toContain("<title>Agata Settings</title>");
    expect(mainPageSource).toContain(">Agata</p>");
    expect(packageJsonSource).toContain('"name": "msgcode"');
    expect(configRootSource).toContain('".config", "msgcode"');
    expect(configRootSource).not.toContain('".config", "Agata"');
  });
});
