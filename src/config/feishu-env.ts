import type { RuntimeTransport } from "./transports.js";
import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { resolveFeishuRuntimeConfig } from "./user-config.js";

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
  const runtime = resolveFeishuRuntimeConfig();
  return {
    appIdSet: !!runtime.appId,
    appSecretSet: !!runtime.appSecret,
  };
}

export function readFeishuEnvConfig(
  transports: RuntimeTransport[],
): FeishuEnvConfig | undefined {
  ensureEnvBootstrapped();
  if (!transports.includes("feishu")) {
    return undefined;
  }
  const runtime = resolveFeishuRuntimeConfig();

  return {
    appId: runtime.appId,
    appSecret: runtime.appSecret,
    encryptKey: runtime.encryptKey,
    allowAll: runtime.allowAll,
  };
}
