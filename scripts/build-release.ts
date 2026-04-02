import path from "node:path";
import { buildRelease } from "../src/runtime/build-release.js";

interface CliOptions {
  outputRoot: string;
  appName?: string;
  bundleIdentifier?: string;
  executableName?: string;
  clean: boolean;
}

function usage(exitCode = 2): never {
  console.error("Usage: node scripts/build-release.ts [--output-root <path>] [--app-name <name>] [--bundle-id <id>] [--executable-name <name>] [--no-clean]");
  process.exit(exitCode);
}

function parseArgs(argv: string[]): CliOptions {
  let outputRoot = path.join(process.cwd(), "artifacts", "desktop");
  let appName: string | undefined;
  let bundleIdentifier: string | undefined;
  let executableName: string | undefined;
  let clean = true;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--output-root") {
      const value = argv[index + 1];
      if (!value) usage();
      outputRoot = path.resolve(value);
      index += 1;
      continue;
    }
    if (arg === "--app-name") {
      const value = argv[index + 1];
      if (!value) usage();
      appName = value.trim();
      index += 1;
      continue;
    }
    if (arg === "--bundle-id") {
      const value = argv[index + 1];
      if (!value) usage();
      bundleIdentifier = value.trim();
      index += 1;
      continue;
    }
    if (arg === "--executable-name") {
      const value = argv[index + 1];
      if (!value) usage();
      executableName = value.trim();
      index += 1;
      continue;
    }
    if (arg === "--no-clean") {
      clean = false;
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      usage(0);
    }
    usage();
  }

  return {
    outputRoot,
    appName,
    bundleIdentifier,
    executableName,
    clean,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const result = await buildRelease({
    projectRoot: process.cwd(),
    outputRoot: options.outputRoot,
    appName: options.appName,
    bundleIdentifier: options.bundleIdentifier,
    executableName: options.executableName,
    clean: options.clean,
  });

  console.log("Release ready:");
  console.log(`- version: ${result.appVersion}`);
  console.log(`- output root: ${result.outputRoot}`);
  console.log(`- bundle-root: ${result.bundleRoot}`);
  console.log(`- app: ${result.appPath}`);
  console.log(`- dmg: ${result.dmgPath}`);
  console.log(`- manifest: ${result.releaseManifestPath}`);
}

await main();
