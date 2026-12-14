import type { RuntimeTransport } from "./transports.js";
import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { readRuntimeGlobalConfig } from "./user-config.js";

export interface FeishuEnvConfig {
  appId: string;
  appSecret: string;
  encryptKey?: string;
  allowAll: boolean;
}

export function getFeishuEnvStatus(): {
  appIdSet: boolean;
  appSecretSet: boolean;
} {
  ensureEnvBootstrapped();
  const runtimeGlobal = readRuntimeGlobalConfig();
  const runtime = runtimeGlobal.transports.feishu ?? {};
  return {
    appIdSet: !!String(runtime.appId ?? "").trim(),
    appSecretSet: !!String(runtime.appSecret ?? "").trim(),
  };
}

export function readFeishuEnvConfig(
  transports: RuntimeTransport[],
): FeishuEnvConfig | undefined {
  ensureEnvBootstrapped();
  if (!transports.includes("feishu")) {
    return undefined;
  }
  const runtimeGlobal = readRuntimeGlobalConfig();
  const runtime = runtimeGlobal.transports.feishu ?? {};
  const appId = String(runtime.appId ?? "").trim();
  const appSecret = String(runtime.appSecret ?? "").trim();
  if (!appId || !appSecret) {
    return undefined;
  }

  return {
    appId,
    appSecret,
    encryptKey: String(runtime.encryptKey ?? "").trim() || undefined,
    allowAll: runtime.allowAll === true,
  };
}
