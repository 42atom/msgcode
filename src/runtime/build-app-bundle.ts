import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const EMBEDDED_RUNTIME_PRUNE_NODE_MODULES = [
  ["electron"],
  ["bun"],
  ["typescript"],
  ["bun-types"],
  ["@cucumber"],
  ["@types"],
] as const;
const EMBEDDED_RUNTIME_PRUNE_DIST_SUFFIXES = [".map", ".d.ts"] as const;

export interface BuildAppBundleOptions {
  bundleRoot: string;
  outputPath: string;
  appName?: string;
  bundleIdentifier?: string;
  executableName?: string;
  iconPath?: string;
  trayIconPath?: string;
  clean?: boolean;
  signer?: (appPath: string) => Promise<void>;
}

export interface BuildAppBundleResult {
  appPath: string;
  contentsPath: string;
  resourcesPath: string;
  embeddedBundleRoot: string;
  launcherPath: string;
  plistPath: string;
  appVersion: string;
}

interface DesktopAssetFiles {
  appIconPath: string | null;
  appIconFileName: string | null;
  trayIconFiles: Array<{
    sourcePath: string;
    fileName: string;
  }>;
}

function resolveRequiredPath(label: string, targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!existsSync(resolved)) {
    throw new Error(`Missing ${label}: ${resolved}`);
  }
  return resolved;
}

function resolveTrayIconFiles(trayIconPath?: string): Array<{
  sourcePath: string;
  fileName: string;
}> {
  if (!trayIconPath) {
    return [];
  }

  const resolved = resolveRequiredPath("tray icon", trayIconPath);
  const dirPath = path.dirname(resolved);
  const parsed = path.parse(resolved);
  const baseName = parsed.name.replace(/@(?:2|3)x$/, "");
  const candidateNames = [
    `${baseName}.png`,
    `${baseName}@2x.png`,
    `${baseName}@3x.png`,
    `${baseName}.svg`,
  ];

  const files: Array<{ sourcePath: string; fileName: string }> = [];
  const seen = new Set<string>();

  for (const fileName of candidateNames) {
    const sourcePath = path.join(dirPath, fileName);
    if (!existsSync(sourcePath) || seen.has(fileName)) {
      continue;
    }
    seen.add(fileName);
    files.push({ sourcePath, fileName });
  }

  if (!files.some((item) => item.sourcePath === resolved)) {
    files.unshift({
      sourcePath: resolved,
      fileName: path.basename(resolved),
    });
  }

  return files;
}

async function readManifestValue(manifestPath: string, key: string): Promise<string> {
  const content = await readFile(manifestPath, "utf8");
  const line = content
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${key}=`));
  const value = line?.slice(key.length + 1).trim();
  if (!value) {
    throw new Error(`Missing manifest key ${key}: ${manifestPath}`);
  }
  return value;
}

function escapePlist(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}

function replacePlistStringValue(plist: string, key: string, value: string): string {
  const pattern = new RegExp(`(<key>${key}<\\/key>\\s*<string>)([^<]*)(<\\/string>)`);
  if (!pattern.test(plist)) {
    throw new Error(`Missing plist key ${key}`);
  }
  return plist.replace(pattern, `$1${escapePlist(value)}$3`);
}

function patchElectronInfoPlist(plist: string, params: {
  appName: string;
  bundleIdentifier: string;
  appVersion: string;
  iconFile?: string;
}): string {
  let next = plist;
  next = replacePlistStringValue(next, "CFBundleDisplayName", params.appName);
  next = replacePlistStringValue(next, "CFBundleIdentifier", params.bundleIdentifier);
  if (params.iconFile) {
    next = replacePlistStringValue(next, "CFBundleIconFile", params.iconFile);
  }
  next = replacePlistStringValue(next, "CFBundleName", params.appName);
  next = replacePlistStringValue(next, "CFBundleShortVersionString", params.appVersion);
  next = replacePlistStringValue(next, "CFBundleVersion", params.appVersion);
  return next;
}

function buildDesktopHostPackageJson(): string {
  return JSON.stringify({
    name: "msgcode-desktop-host",
    private: true,
    type: "module",
    main: "bootstrap.mjs",
  }, null, 2);
}

function buildDesktopHostBootstrap(): string {
  return `import path from "node:path";
import { pathToFileURL } from "node:url";

const bundleRoot = path.join(process.resourcesPath, "bundle-root");
const runtimeRoot = path.join(bundleRoot, "runtime");
const entryPath = path.join(runtimeRoot, "dist", "electron", "main.js");

process.env.MSGCODE_APP_BUNDLE_ROOT = process.env.MSGCODE_APP_BUNDLE_ROOT || bundleRoot;
process.env.MSGCODE_ELECTRON_MAIN_ENTRY = process.env.MSGCODE_ELECTRON_MAIN_ENTRY || "1";
process.env.MSGCODE_RUNTIME_ROOT = process.env.MSGCODE_RUNTIME_ROOT || runtimeRoot;
process.chdir(runtimeRoot);

await import(pathToFileURL(entryPath).toString());
`;
}

//////  打包瘦身

async function pruneFilesBySuffix(rootPath: string, suffixes: readonly string[]): Promise<void> {
  if (!existsSync(rootPath)) {
    return;
  }

  const entries = await readdir(rootPath, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(rootPath, entry.name);
    if (entry.isDirectory()) {
      await pruneFilesBySuffix(entryPath, suffixes);
      continue;
    }

    if (suffixes.some((suffix) => entry.name.endsWith(suffix))) {
      await rm(entryPath, { force: true });
    }
  }
}

async function pruneEmbeddedRuntime(embeddedBundleRoot: string): Promise<void> {
  const runtimeRoot = path.join(embeddedBundleRoot, "runtime");
  const runtimeNodeModulesPath = path.join(runtimeRoot, "node_modules");
  const runtimeDistPath = path.join(runtimeRoot, "dist");

  ////  删掉会和外层 app 重复、或仅服务构建测试的包
  for (const pathParts of EMBEDDED_RUNTIME_PRUNE_NODE_MODULES) {
    await rm(path.join(runtimeNodeModulesPath, ...pathParts), { recursive: true, force: true });
  }

  ////  dist 只保留运行所需 js/json/css/html
  await pruneFilesBySuffix(runtimeDistPath, EMBEDDED_RUNTIME_PRUNE_DIST_SUFFIXES);
}

async function signAppBundle(appPath: string): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }
  await execFileAsync("codesign", ["--force", "--deep", "--sign", "-", appPath]);
}

export async function buildAppBundle(options: BuildAppBundleOptions): Promise<BuildAppBundleResult> {
  const bundleRoot = resolveRequiredPath("bundle-root", options.bundleRoot);
  const manifestPath = resolveRequiredPath("appliance manifest", path.join(bundleRoot, "appliance.manifest"));
  const bundledElectronApp = resolveRequiredPath(
    "bundled electron app",
    path.join(bundleRoot, "runtime", "node_modules", "electron", "dist", "Electron.app"),
  );
  const bundledElectronPlist = resolveRequiredPath(
    "bundled electron plist",
    path.join(bundledElectronApp, "Contents", "Info.plist"),
  );
  resolveRequiredPath("bundled runtime dir", path.join(bundleRoot, "runtime"));
  resolveRequiredPath("bundled bootstrap dir", path.join(bundleRoot, "bootstrap"));
  const desktopAssets: DesktopAssetFiles = {
    appIconPath: options.iconPath ? resolveRequiredPath("app icon", options.iconPath) : null,
    appIconFileName: options.iconPath ? path.basename(options.iconPath) : null,
    trayIconFiles: resolveTrayIconFiles(options.trayIconPath),
  };

  const outputPath = path.resolve(options.outputPath);
  const appName = options.appName?.trim() || "Agata";
  const executableName = options.executableName?.trim() || "Electron";
  const bundleIdentifier = options.bundleIdentifier?.trim() || "ai.msgcode.desktop";
  const appVersion = await readManifestValue(manifestPath, "MSGCODE_APPLIANCE_APP_VERSION");
  const sourcePlist = await readFile(bundledElectronPlist, "utf8");

  if (options.clean !== false) {
    await rm(outputPath, { recursive: true, force: true });
  }

  await cp(bundledElectronApp, outputPath, { recursive: true, verbatimSymlinks: true });

  const contentsPath = path.join(outputPath, "Contents");
  const resourcesPath = path.join(contentsPath, "Resources");
  const appHostPath = path.join(resourcesPath, "app");
  const embeddedBundleRoot = path.join(resourcesPath, "bundle-root");
  const launcherPath = path.join(contentsPath, "MacOS", executableName);
  const plistPath = path.join(contentsPath, "Info.plist");

  await rm(appHostPath, { recursive: true, force: true });
  await rm(embeddedBundleRoot, { recursive: true, force: true });
  await mkdir(appHostPath, { recursive: true });
  await cp(bundleRoot, embeddedBundleRoot, { recursive: true, verbatimSymlinks: true });
  await pruneEmbeddedRuntime(embeddedBundleRoot);
  await writeFile(path.join(appHostPath, "package.json"), buildDesktopHostPackageJson(), "utf8");
  await writeFile(path.join(appHostPath, "bootstrap.mjs"), buildDesktopHostBootstrap(), "utf8");
  if (desktopAssets.appIconPath && desktopAssets.appIconFileName) {
    await cp(desktopAssets.appIconPath, path.join(resourcesPath, desktopAssets.appIconFileName), { force: true });
  }
  for (const trayIconFile of desktopAssets.trayIconFiles) {
    await cp(trayIconFile.sourcePath, path.join(resourcesPath, trayIconFile.fileName), { force: true });
  }
  await writeFile(
    plistPath,
    patchElectronInfoPlist(sourcePlist, {
      appName,
      bundleIdentifier,
      appVersion,
      iconFile: desktopAssets.appIconFileName || undefined,
    }),
    "utf8"
  );
  await writeFile(path.join(contentsPath, "PkgInfo"), "APPL????", "utf8");
  await (options.signer ?? signAppBundle)(outputPath);

  return {
    appPath: outputPath,
    contentsPath,
    resourcesPath,
    embeddedBundleRoot,
    launcherPath,
    plistPath,
    appVersion,
  };
}
