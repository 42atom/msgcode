import { existsSync } from "node:fs";
import path from "node:path";
import {
  buildDefaultRuntimeGlobalConfig,
  getRuntimeGlobalConfigPath,
  readRuntimeGlobalConfig,
  type UserRuntimeGlobalConfig,
} from "../config/user-config.js";
import type { Diagnostic } from "../memory/types.js";

export interface SettingsIdentitySurfaceFile<T> {
  path: string;
  exists: boolean;
  source: string;
  data: T;
}

export interface SettingsIdentitySurfaceData {
  configDir: string;
  runtimeGlobal: SettingsIdentitySurfaceFile<UserRuntimeGlobalConfig>;
  owner: {
    identifiers: string[];
    primaryIds: {
      imessage: string[];
      feishu: string[];
      telegram: string[];
      discord: string[];
    };
  };
}

function isEmailIdentifier(value: string): boolean {
  return value.includes("@");
}

function isPhoneIdentifier(value: string): boolean {
  return /\d/.test(value) && !isEmailIdentifier(value);
}

function analyzeOwnerIdentifiers(identifiers: string[]): {
  duplicateEmails: string[];
  duplicatePhones: string[];
  invalid: string[];
} {
  let sawEmail = false;
  let sawPhone = false;
  const duplicateEmails: string[] = [];
  const duplicatePhones: string[] = [];
  const invalid: string[] = [];

  for (const identifier of identifiers) {
    const normalized = identifier.trim();
    if (!normalized) {
      continue;
    }
    if (isEmailIdentifier(normalized)) {
      if (sawEmail) {
        duplicateEmails.push(normalized);
      } else {
        sawEmail = true;
      }
      continue;
    }
    if (isPhoneIdentifier(normalized)) {
      if (sawPhone) {
        duplicatePhones.push(normalized);
      } else {
        sawPhone = true;
      }
      continue;
    }
    invalid.push(normalized);
  }

  return { duplicateEmails, duplicatePhones, invalid };
}

//////// Settings identity read model

export async function readSettingsIdentitySurface(): Promise<{
  data: SettingsIdentitySurfaceData;
  warnings: Diagnostic[];
}> {
  const warnings: Diagnostic[] = [];

  //// read runtime_global.json truth
  const runtimeGlobalPath = getRuntimeGlobalConfigPath();
  const runtimeGlobalExists = existsSync(runtimeGlobalPath);
  let runtimeGlobal: UserRuntimeGlobalConfig;
  try {
    runtimeGlobal = readRuntimeGlobalConfig();
  } catch (error) {
    runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    warnings.push({
      code: "SETTINGS_IDENTITY_RUNTIME_GLOBAL_READ_FAILED",
      message: "runtime_global.json 读取失败，已回落默认身份配置",
      hint: "检查 runtime_global.json 是否是合法 JSON",
      details: {
        runtimeGlobalPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  const baseline = buildDefaultRuntimeGlobalConfig();
  const owner = runtimeGlobal.security?.owner ?? baseline.security.owner;
  const ownerIdentifierAnalysis = analyzeOwnerIdentifiers(owner.identifiers || []);

  if (
    ownerIdentifierAnalysis.duplicateEmails.length > 0
    || ownerIdentifierAnalysis.duplicatePhones.length > 0
    || ownerIdentifierAnalysis.invalid.length > 0
  ) {
    warnings.push({
      code: "SETTINGS_IDENTITY_OWNER_IDENTIFIERS_LEGACY_SHAPE",
      message: "当前身份真相已收口为一个邮箱和一个手机",
      hint: "保存后会按单邮箱 + 单手机收口；旧的多余值不会保留",
      details: ownerIdentifierAnalysis,
    });
  }

  return {
    data: {
      configDir: path.dirname(runtimeGlobalPath),
      runtimeGlobal: {
        path: runtimeGlobalPath,
        exists: runtimeGlobalExists,
        source: runtimeGlobalExists ? "runtime_global.json" : "default",
        data: runtimeGlobal,
      },
      owner: {
        identifiers: [...(owner.identifiers || [])],
        primaryIds: {
          imessage: [...(owner.primaryIds.imessage || [])],
          feishu: [...(owner.primaryIds.feishu || [])],
          telegram: [...(owner.primaryIds.telegram || [])],
          discord: [...(owner.primaryIds.discord || [])],
        },
      },
    },
    warnings,
  };
}
