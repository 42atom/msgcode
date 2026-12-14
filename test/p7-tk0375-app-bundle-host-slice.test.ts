import { afterEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildAppBundle } from "../src/runtime/build-app-bundle.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-app-bundle-"));
}

async function writeFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

async function writeExecutable(filePath: string, content: string): Promise<void> {
  await writeFile(filePath, content);
  await fs.chmod(filePath, 0o755);
}

async function createFakeElectronApp(electronAppPath: string): Promise<void> {
  await writeFile(
    path.join(electronAppPath, "Contents", "Info.plist"),
    [
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
      "<plist version=\"1.0\">",
      "<dict>",
      "  <key>CFBundleDisplayName</key>",
      "  <string>Electron</string>",
      "  <key>CFBundleIdentifier</key>",
      "  <string>com.github.electron</string>",
      "  <key>CFBundleIconFile</key>",
      "  <string>electron.icns</string>",
      "  <key>CFBundleName</key>",
      "  <string>Electron</string>",
      "  <key>CFBundleShortVersionString</key>",
      "  <string>1.0.0</string>",
      "  <key>CFBundleVersion</key>",
      "  <string>1.0.0</string>",
      "</dict>",
      "</plist>",
      "",
    ].join("\n"),
  );
  await writeExecutable(
    path.join(electronAppPath, "Contents", "MacOS", "Electron"),
    "#!/bin/sh\nexit 0\n",
  );
}

async function createDesktopAssets(rootPath: string): Promise<{ iconPath: string; trayIconPath: string }> {
  const iconPath = path.join(rootPath, "assets", "desktop", "app-icon.icns");
  const trayIconPath = path.join(rootPath, "assets", "desktop", "tray", "topbar-icon.svg");
  const trayPngPath = path.join(rootPath, "assets", "desktop", "tray", "topbar-icon.png");
  const tray2xPngPath = path.join(rootPath, "assets", "desktop", "tray", "topbar-icon@2x.png");
  const tray3xPngPath = path.join(rootPath, "assets", "desktop", "tray", "topbar-icon@3x.png");
  await writeFile(iconPath, "fake icns");
  await writeFile(trayPngPath, "fake png");
  await writeFile(tray2xPngPath, "fake png 2x");
  await writeFile(tray3xPngPath, "fake png 3x");
  await writeFile(trayIconPath, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\"></svg>\n");
  return { iconPath, trayIconPath };
}

async function createFakeBundleRoot(bundleRoot: string): Promise<void> {
  await writeFile(path.join(bundleRoot, "runtime", "dist", "electron", "main.js"), "export {};\n");
  await writeFile(path.join(bundleRoot, "runtime", "dist", "electron", "main.d.ts"), "export {};\n");
  await writeFile(path.join(bundleRoot, "runtime", "dist", "electron", "main.js.map"), "{}\n");
  await writeExecutable(path.join(bundleRoot, "runtime", "node", "bin", "node"), "#!/bin/sh\nexit 0\n");
  await writeExecutable(path.join(bundleRoot, "bootstrap", "install-appliance.sh"), "#!/bin/sh\nexit 0\n");
  await createFakeElectronApp(
    path.join(bundleRoot, "runtime", "node_modules", "electron", "dist", "Electron.app"),
  );
  await writeFile(path.join(bundleRoot, "runtime", "node_modules", "bun", "index.js"), "export {};\n");
  await writeFile(path.join(bundleRoot, "runtime", "node_modules", "typescript", "lib", "tsc.js"), "export {};\n");
  await writeFile(path.join(bundleRoot, "runtime", "node_modules", "@types", "fake", "index.d.ts"), "export {};\n");
  await writeFile(path.join(bundleRoot, "runtime", "node_modules", "@cucumber", "cucumber", "index.js"), "export {};\n");
  await writeFile(
    path.join(bundleRoot, "appliance.manifest"),
    [
      "MSGCODE_APPLIANCE_MANIFEST_VERSION=1",
      "MSGCODE_APPLIANCE_APP_VERSION=2.4.0-test",
      "MSGCODE_APPLIANCE_RUNTIME_DIR=runtime",
      "MSGCODE_APPLIANCE_LAUNCHER_REL=bin/msgcode",
      "",
    ].join("\n"),
  );
}

describe("app bundle host slice", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("应复制 Electron.app 并写出包内 bootstrap 主入口合同", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const bundleRoot = path.join(root, "bundle-root");
    const outputPath = path.join(root, "Agata.app");
    await createFakeBundleRoot(bundleRoot);
    const desktopAssets = await createDesktopAssets(root);

    const result = await buildAppBundle({
      bundleRoot,
      outputPath,
      iconPath: desktopAssets.iconPath,
      trayIconPath: desktopAssets.trayIconPath,
      signer: async () => {},
    });

    expect(result.appPath).toBe(outputPath);
    expect(result.launcherPath).toBe(path.join(outputPath, "Contents", "MacOS", "Electron"));
    expect(existsSync(path.join(outputPath, "Contents", "PkgInfo"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "appliance.manifest"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "dist", "electron", "main.js"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "MacOS", "Electron"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "dist", "electron", "main.d.ts"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "dist", "electron", "main.js.map"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "node_modules", "electron"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "node_modules", "bun"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "node_modules", "typescript"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "node_modules", "@types"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "bundle-root", "runtime", "node_modules", "@cucumber"))).toBe(false);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "app-icon.icns"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "topbar-icon.png"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "topbar-icon@2x.png"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "topbar-icon@3x.png"))).toBe(true);
    expect(existsSync(path.join(outputPath, "Contents", "Resources", "topbar-icon.svg"))).toBe(true);

    const packageJson = await fs.readFile(path.join(outputPath, "Contents", "Resources", "app", "package.json"), "utf8");
    expect(packageJson).toContain("\"main\": \"bootstrap.mjs\"");

    const bootstrap = await fs.readFile(path.join(outputPath, "Contents", "Resources", "app", "bootstrap.mjs"), "utf8");
    expect(bootstrap).toContain("process.env.MSGCODE_APP_BUNDLE_ROOT = process.env.MSGCODE_APP_BUNDLE_ROOT || bundleRoot;");
    expect(bootstrap).toContain("process.env.MSGCODE_ELECTRON_MAIN_ENTRY = process.env.MSGCODE_ELECTRON_MAIN_ENTRY || \"1\";");
    expect(bootstrap).toContain("process.env.MSGCODE_RUNTIME_ROOT = process.env.MSGCODE_RUNTIME_ROOT || runtimeRoot;");
    expect(bootstrap).toContain("await import(pathToFileURL(entryPath).toString());");

    const plist = await fs.readFile(path.join(outputPath, "Contents", "Info.plist"), "utf8");
    expect(plist).toContain("<string>Agata</string>");
    expect(plist).toContain("<string>ai.msgcode.desktop</string>");
    expect(plist).toContain("<string>app-icon.icns</string>");
    expect(plist).toContain("<string>2.4.0-test</string>");
  });

  it("缺少 appliance.manifest 时应直接失败", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const bundleRoot = path.join(root, "bundle-root");
    await writeFile(path.join(bundleRoot, "runtime", "dist", "electron", "main.js"), "export {};\n");
    await createFakeElectronApp(
      path.join(bundleRoot, "runtime", "node_modules", "electron", "dist", "Electron.app"),
    );
    await writeExecutable(path.join(bundleRoot, "bootstrap", "install-appliance.sh"), "#!/bin/sh\nexit 0\n");

    await expect(buildAppBundle({
      bundleRoot,
      outputPath: path.join(root, "Agata.app"),
      signer: async () => {},
    })).rejects.toThrow("Missing appliance manifest");
  });
});
