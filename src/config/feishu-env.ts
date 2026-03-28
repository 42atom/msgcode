import type { RuntimeTransport } from "./transports.js";
import { ensureEnvBootstrapped } from "./env-bootstrap.js";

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
  return {
    appIdSet: !!(process.env.FEISHU_APP_ID || "").trim(),
    appSecretSet: !!(process.env.FEISHU_APP_SECRET || "").trim(),
  };
}

export function readFeishuEnvConfig(
  transports: RuntimeTransport[],
): FeishuEnvConfig | undefined {
  ensureEnvBootstrapped();
  if (!transports.includes("feishu")) {
    return undefined;
  }

  const appId = (process.env.FEISHU_APP_ID || "").trim();
  const appSecret = (process.env.FEISHU_APP_SECRET || "").trim();
  if (!appId || !appSecret) {
    return undefined;
  }

  const encryptKey = (process.env.FEISHU_ENCRYPT_KEY || "").trim();
  const allowAll = ["1", "true", "yes", "on"].includes(
    (process.env.FEISHU_ALLOW_ALL || "").trim().toLowerCase(),
  );

  return {
    appId,
    appSecret,
    encryptKey: encryptKey || undefined,
    allowAll,
  };
}
