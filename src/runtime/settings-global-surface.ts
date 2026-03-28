import { existsSync } from "node:fs";
import path from "node:path";
import type { Diagnostic } from "../memory/types.js";
import {
  buildDefaultProviderRegistry,
  getProviderRegistryPath,
  readProviderRegistry,
  type ProviderRegistry,
} from "../config/providers.js";
import {
  getSettingsPath,
  readSettings,
  readSettingsStrict,
  type Settings,
} from "../config/settings.js";
import { getEnvConfigPathInfo } from "../config/env-bootstrap.js";

export interface SettingsGlobalSurfaceFile<T> {
  path: string;
  exists: boolean;
  source: string;
  data: T;
}

export interface SettingsGlobalSurfaceData {
  configDir: string;
  env: {
    path: string;
    exists: boolean;
    source: "user" | "project" | "missing-user";
  };
  settings: SettingsGlobalSurfaceFile<Settings>;
  providers: SettingsGlobalSurfaceFile<ProviderRegistry>;
}

export type SettingsSurfaceSource = "settings.json" | "providers.json" | "default" | "fallback";

//////// Global settings/provider read model

export async function readSettingsGlobalSurface(): Promise<{
  data: SettingsGlobalSurfaceData;
  warnings: Diagnostic[];
}> {
  const warnings: Diagnostic[] = [];

  //// read env path truth without exposing secrets
  const envInfo = getEnvConfigPathInfo();
  if (!envInfo.exists) {
    warnings.push({
      code: "SETTINGS_GLOBAL_ENV_MISSING",
      message: "全局凭据文件缺失",
      hint: "先创建 ~/.config/msgcode/.env，再配置 provider/channel 凭据",
      details: { envPath: envInfo.path },
    });
  }

  //// read settings.json truth
  const settingsPath = getSettingsPath();
  const settingsExists = existsSync(settingsPath);
  let settings: Settings;
  let settingsSource: SettingsSurfaceSource;
  if (!settingsExists) {
    settings = await readSettings();
    settingsSource = "default";
  } else {
    try {
      settings = await readSettingsStrict();
      settingsSource = "settings.json";
    } catch (error) {
      settings = await readSettings();
      settingsSource = "fallback";
      warnings.push({
        code: "SETTINGS_GLOBAL_SETTINGS_READ_FAILED",
        message: "settings.json 读取失败，已回落默认设置",
        hint: "检查 settings.json 是否是合法 JSON，避免下次保存时覆盖坏文件",
        details: {
          settingsPath,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  //// read providers.json truth with loud fallback evidence
  const providerRegistryPath = getProviderRegistryPath();
  const providerRegistryExists = existsSync(providerRegistryPath);
  let providers: ProviderRegistry;
  try {
    providers = await readProviderRegistry();
  } catch (error) {
    providers = buildDefaultProviderRegistry();
    warnings.push({
      code: "SETTINGS_GLOBAL_PROVIDERS_READ_FAILED",
      message: "providers.json 读取失败，已回落默认 provider registry",
      hint: "检查 providers.json 是否是合法 JSON",
      details: {
        providerRegistryPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  return {
    data: {
      configDir: path.dirname(settingsPath),
      env: {
        path: envInfo.path,
        exists: envInfo.exists,
        source: envInfo.source,
      },
      settings: {
        path: settingsPath,
        exists: settingsExists,
        source: settingsSource,
        data: settings,
      },
      providers: {
        path: providerRegistryPath,
        exists: providerRegistryExists,
        source: providerRegistryExists ? "providers.json" : "default",
        data: providers,
      },
    },
    warnings,
  };
}
