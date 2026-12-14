import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildArtifact, type BuildArtifactResult } from "./build-artifact.js";
import { buildAppBundle, type BuildAppBundleResult } from "./build-app-bundle.js";
import { buildDmg, type BuildDmgResult } from "./build-dmg.js";

const execFileAsync = promisify(execFile);

export interface BuildReleaseOptions {
  projectRoot: string;
  outputRoot: string;
  appName?: string;
  bundleIdentifier?: string;
  executableName?: string;
  iconPath?: string;
  trayIconPath?: string;
  clean?: boolean;
  nodeBinaryPath?: string;
  runtimeBuilder?: (projectRoot: string) => Promise<void>;
  signer?: (appPath: string) => Promise<void>;
  dmgCommandRunner?: (file: string, args: string[]) => Promise<void>;
  now?: () => Date;
}

export interface BuildReleaseResult {
  outputRoot: string;
  bundleRoot: string;
  appPath: string;
  dmgPath: string;
  releaseManifestPath: string;
  appVersion: string;
  builtAt: string;
  artifact: BuildArtifactResult;
  appBundle: BuildAppBundleResult;
  dmg: BuildDmgResult;
}

function resolveNpmCommand(): string {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

async function runDefaultRuntimeBuilder(projectRoot: string): Promise<void> {
  await execFileAsync(resolveNpmCommand(), ["run", "build:runtime"], {
    cwd: projectRoot,
    env: process.env,
  });
}

async function removeLegacyReleaseOutputs(outputRoot: string, appName: string): Promise<void> {
  if (appName === "MsgCode") {
    return;
  }

  await rm(path.join(outputRoot, "MsgCode.app"), { recursive: true, force: true });
  await rm(path.join(outputRoot, "MsgCode.dmg"), { force: true });
}

export async function buildRelease(options: BuildReleaseOptions): Promise<BuildReleaseResult> {
  const projectRoot = path.resolve(options.projectRoot);
  const outputRoot = path.resolve(options.outputRoot);
  const appName = options.appName?.trim() || "Agata";
  const iconPath = path.resolve(options.iconPath || path.join(projectRoot, "assets", "desktop", "app-icon.icns"));
  const trayIconPath = path.resolve(options.trayIconPath || path.join(projectRoot, "assets", "desktop", "tray", "topbar-icon.svg"));
  const bundleRoot = path.join(outputRoot, "bundle-root");
  const appPath = path.join(outputRoot, `${appName}.app`);
  const dmgPath = path.join(outputRoot, `${appName}.dmg`);
  const runtimeBuilder = options.runtimeBuilder || runDefaultRuntimeBuilder;
  const now = options.now || (() => new Date());

  if (options.clean !== false) {
    await removeLegacyReleaseOutputs(outputRoot, appName);
  }

  await runtimeBuilder(projectRoot);

  const artifact = await buildArtifact({
    projectRoot,
    outputRoot: bundleRoot,
    nodeBinaryPath: options.nodeBinaryPath,
    clean: options.clean,
  });
  const appBundle = await buildAppBundle({
    bundleRoot,
    outputPath: appPath,
    appName,
    bundleIdentifier: options.bundleIdentifier,
    executableName: options.executableName,
    iconPath,
    trayIconPath,
    clean: options.clean,
    signer: options.signer,
  });
  const dmg = await buildDmg({
    appPath,
    outputPath: dmgPath,
    clean: options.clean,
    commandRunner: options.dmgCommandRunner,
  });

  const builtAt = now().toISOString();
  const releaseManifestPath = path.join(outputRoot, "release.json");
  await writeFile(
    releaseManifestPath,
    JSON.stringify({
      version: artifact.appVersion,
      builtAt,
      outputRoot,
      bundleRoot,
      appPath,
      dmgPath,
      artifactManifestPath: artifact.manifestPath,
      signingStatus: dmg.signingStatus,
      notarizationStatus: dmg.notarizationStatus,
    }, null, 2) + "\n",
    "utf8",
  );

  return {
    outputRoot,
    bundleRoot,
    appPath,
    dmgPath,
    releaseManifestPath,
    appVersion: artifact.appVersion,
    builtAt,
    artifact,
    appBundle,
    dmg,
  };
}
