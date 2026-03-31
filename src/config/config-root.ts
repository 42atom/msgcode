import os from "node:os";
import path from "node:path";

//// msgcode 配置根目录真相

export function getDefaultMsgcodeConfigDir(): string {
  return path.join(os.homedir(), ".config", "msgcode");
}

export function getMsgcodeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.MSGCODE_CONFIG_DIR || "").trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  return getDefaultMsgcodeConfigDir();
}

export function getMsgcodeEnvPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMsgcodeConfigDir(env), ".env");
}

export function getMsgcodeLogDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMsgcodeConfigDir(env), "log");
}

export function getDefaultMsgcodeDataDir(): string {
  return path.join(os.homedir(), "Library", "Application Support", "msgcode");
}

export function getMsgcodeDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.MSGCODE_DATA_DIR || "").trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  return getDefaultMsgcodeDataDir();
}

export function getMsgcodeCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMsgcodeDataDir(env), "cache");
}
