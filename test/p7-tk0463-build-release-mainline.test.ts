import { afterEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildRelease } from "../src/runtime/build-release.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-build-release-"));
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

async function createFakeProject(projectRoot: string): Promise<void> {
  await writeFile(
    path.join(projectRoot, "package.json"),
    JSON.stringify({ name: "msgcode", version: "9.9.9-release-test" }, null, 2),
  );
  await writeFile(
    path.join(projectRoot, "src", "deps", "manifest.json"),
    JSON.stringify({
      version: 1,
      requiredForStart: [],
      requiredForJobs: [],
      optional: [],
    }, null, 2),
  );
  await writeFile(path.join(projectRoot, "node_modules", "fake-dep", "index.js"), "export default 'ok';\n");
  await createFakeElectronApp(
    path.join(projectRoot, "node_modules", "electron", "dist", "Electron.app"),
  );
  await writeFile(path.join(projectRoot, "assets", "desktop", "app-icon.icns"), "fake icns");
  await writeFile(
    path.join(projectRoot, "assets", "desktop", "tray", "topbar-icon.png"),
    "fake png\n",
  );
  await writeFile(
    path.join(projectRoot, "assets", "desktop", "tray", "topbar-icon@2x.png"),
    "fake png 2x\n",
  );
  await writeFile(
    path.join(projectRoot, "assets", "desktop", "tray", "topbar-icon@3x.png"),
    "fake png 3x\n",
  );
  await writeFile(
    path.join(projectRoot, "assets", "desktop", "tray", "topbar-icon.svg"),
    "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\"></svg>\n",
  );

  for (const scriptName of [
    "install-appliance.sh",
    "doctor-appliance.sh",
    "first-run-init.sh",
    "upgrade-appliance.sh",
    "rollback-appliance.sh",
    "lib-appliance-preinstall.sh",
  ]) {
    await writeExecutable(path.join(projectRoot, "bootstrap", scriptName), `#!/bin/sh\necho ${scriptName}\n`);
  }
}

describe("build release mainline", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("应串起 runtime -> artifact -> app -> dmg 并写出 release manifest", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const projectRoot = path.join(root, "project");
    const outputRoot = path.join(root, "desktop");
    const operations: string[] = [];
    await createFakeProject(projectRoot);

    const result = await buildRelease({
      projectRoot,
      outputRoot,
      runtimeBuilder: async (runtimeProjectRoot) => {
        operations.push(`runtime:${runtimeProjectRoot}`);
        await writeFile(path.join(runtimeProjectRoot, "dist", "cli.js"), "console.log('cli');\n");
        await writeFile(path.join(runtimeProjectRoot, "dist", "daemon.js"), "console.log('daemon');\n");
        await writeFile(path.join(runtimeProjectRoot, "dist", "renderer-v2", "build", "index.html"), "<!doctype html>\n");
      },
      signer: async (appPath) => {
        operations.push(`sign:${appPath}`);
      },
      dmgCommandRunner: async (_file, args) => {
        operations.push("dmg");
        const outputPath = args[args.length - 1];
        if (!outputPath) {
          throw new Error("Missing dmg output path");
        }
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, "fake dmg", "utf8");
      },
      now: () => new Date("2026-04-03T12:00:00.000Z"),
    });

    expect(operations[0]).toBe(`runtime:${projectRoot}`);
    expect(operations[1]).toBe(`sign:${path.join(outputRoot, "Agata.app")}`);
    expect(operations[2]).toBe("dmg");
    expect(result.appVersion).toBe("9.9.9-release-test");
    expect(result.bundleRoot).toBe(path.join(outputRoot, "bundle-root"));
    expect(result.appPath).toBe(path.join(outputRoot, "Agata.app"));
    expect(result.dmgPath).toBe(path.join(outputRoot, "Agata.dmg"));
    expect(existsSync(result.releaseManifestPath)).toBe(true);
    expect(existsSync(result.appPath)).toBe(true);
    expect(existsSync(result.dmgPath)).toBe(true);
    expect(existsSync(path.join(result.appPath, "Contents", "Resources", "app-icon.icns"))).toBe(true);
    expect(existsSync(path.join(result.appPath, "Contents", "Resources", "topbar-icon.png"))).toBe(true);
    expect(existsSync(path.join(result.appPath, "Contents", "Resources", "topbar-icon@2x.png"))).toBe(true);
    expect(existsSync(path.join(result.appPath, "Contents", "Resources", "topbar-icon@3x.png"))).toBe(true);
    expect(existsSync(path.join(result.appPath, "Contents", "Resources", "topbar-icon.svg"))).toBe(true);

    const manifest = JSON.parse(await fs.readFile(result.releaseManifestPath, "utf8")) as {
      version: string;
      builtAt: string;
      appPath: string;
      dmgPath: string;
    };
    expect(manifest.version).toBe("9.9.9-release-test");
    expect(manifest.builtAt).toBe("2026-04-03T12:00:00.000Z");
    expect(manifest.appPath).toBe(result.appPath);
    expect(manifest.dmgPath).toBe(result.dmgPath);
  });

  it("应在 clean 模式下清掉桌面目录里的旧 MsgCode 产物", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const projectRoot = path.join(root, "project");
    const outputRoot = path.join(root, "desktop");
    await createFakeProject(projectRoot);
    await fs.mkdir(outputRoot, { recursive: true });
    await writeFile(path.join(outputRoot, "MsgCode.app", "Contents", "Info.plist"), "legacy\n");
    await writeFile(path.join(outputRoot, "MsgCode.dmg"), "legacy dmg\n");

    await buildRelease({
      projectRoot,
      outputRoot,
      runtimeBuilder: async (runtimeProjectRoot) => {
        await writeFile(path.join(runtimeProjectRoot, "dist", "cli.js"), "console.log('cli');\n");
        await writeFile(path.join(runtimeProjectRoot, "dist", "daemon.js"), "console.log('daemon');\n");
        await writeFile(path.join(runtimeProjectRoot, "dist", "renderer-v2", "build", "index.html"), "<!doctype html>\n");
      },
      signer: async () => {},
      dmgCommandRunner: async (_file, args) => {
        const outputPath = args[args.length - 1];
        if (!outputPath) {
          throw new Error("Missing dmg output path");
        }
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, "fake dmg", "utf8");
      },
    });

    expect(existsSync(path.join(outputRoot, "MsgCode.app"))).toBe(false);
    expect(existsSync(path.join(outputRoot, "MsgCode.dmg"))).toBe(false);
    expect(existsSync(path.join(outputRoot, "Agata.app"))).toBe(true);
    expect(existsSync(path.join(outputRoot, "Agata.dmg"))).toBe(true);
  });

  it("应让单独 build:app/build:dmg 的默认输出名也对齐 Agata", async () => {
    const buildAppScript = await fs.readFile(
      path.join(process.cwd(), "scripts", "build-app-bundle.ts"),
      "utf8",
    );
    const buildDmgScript = await fs.readFile(
      path.join(process.cwd(), "scripts", "build-dmg.ts"),
      "utf8",
    );

    expect(buildAppScript).toContain('path.join(process.cwd(), "artifacts", "desktop", "Agata.app")');
    expect(buildDmgScript).toContain('path.join(process.cwd(), "artifacts", "desktop", "Agata.app")');
    expect(buildDmgScript).toContain('path.join(process.cwd(), "artifacts", "desktop", "Agata.dmg")');
  });
});
