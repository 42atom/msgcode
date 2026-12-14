import { existsSync } from "node:fs";
import path from "node:path";
import type { Diagnostic } from "../memory/types.js";
import {
  getProviderCatalogPath,
  listProviderCatalog,
  type ProviderCatalogEntry,
} from "../config/provider-catalog.js";
import {
  getSettingsPath,
  readSettings,
  readSettingsStrict,
  type Settings,
} from "../config/settings.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
  getAgentDefaultsConfigPath,
  getProvidersConfigPath,
  getRuntimeGlobalConfigPath,
  readAgentDefaultsConfig,
  readProvidersConfig,
  readRuntimeGlobalConfig,
  type UserAgentDefaultsConfig,
  type UserProvidersConfig,
  type UserRuntimeGlobalConfig,
} from "../config/user-config.js";
import { getDefaultWorkspaceRootPath } from "../config/workspace-root.js";

export interface SettingsGlobalSurfaceFile<T> {
  path: string;
  exists: boolean;
  source: string;
  data: T;
}

export interface SettingsGlobalSurfaceData {
  configDir: string;
  defaultWorkspaceRoot: string;
  settings: SettingsGlobalSurfaceFile<Settings>;
  runtimeGlobal: SettingsGlobalSurfaceFile<UserRuntimeGlobalConfig>;
  providerCatalog: SettingsGlobalSurfaceFile<ProviderCatalogEntry[]>;
  providers: SettingsGlobalSurfaceFile<UserProvidersConfig>;
  agentDefaults: SettingsGlobalSurfaceFile<UserAgentDefaultsConfig>;
}

export type SettingsSurfaceSource =
  | "settings.json"
  | "src/config/provider-catalog.ts"
  | "runtime_global.json"
  | "providers.json"
  | "agent_defaults.json"
  | "default"
  | "fallback";

//////// Global settings/provider read model

export async function readSettingsGlobalSurface(): Promise<{
  data: SettingsGlobalSurfaceData;
  warnings: Diagnostic[];
}> {
  const warnings: Diagnostic[] = [];
  const providerCatalogPath = getProviderCatalogPath();
  const providerCatalog = listProviderCatalog();
  const defaultWorkspaceRoot = getDefaultWorkspaceRootPath();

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
  const runtimeGlobalPath = getRuntimeGlobalConfigPath();
  const runtimeGlobalExists = existsSync(runtimeGlobalPath);
  let runtimeGlobal: UserRuntimeGlobalConfig;
  let runtimeGlobalSource: SettingsSurfaceSource;
  try {
    runtimeGlobal = readRuntimeGlobalConfig();
    runtimeGlobalSource = runtimeGlobalExists ? "runtime_global.json" : "default";
  } catch (error) {
    runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    runtimeGlobalSource = "fallback";
    warnings.push({
      code: "SETTINGS_GLOBAL_RUNTIME_GLOBAL_READ_FAILED",
      message: "runtime_global.json 读取失败，已回落默认 runtime global",
      hint: "检查 runtime_global.json 是否是合法 JSON",
      details: {
        runtimeGlobalPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  //// read providers.json truth with loud fallback evidence
  const providersPath = getProvidersConfigPath();
  const providersExists = existsSync(providersPath);
  let providers: UserProvidersConfig;
  try {
    providers = readProvidersConfig();
  } catch (error) {
    providers = buildDefaultProvidersConfig();
    warnings.push({
      code: "SETTINGS_GLOBAL_PROVIDERS_READ_FAILED",
      message: "providers.json 读取失败，已回落默认 provider 配置",
      hint: "检查 providers.json 是否是合法 JSON",
      details: {
        providersPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  //// read agent_defaults.json truth with loud fallback evidence
  const agentDefaultsPath = getAgentDefaultsConfigPath();
  const agentDefaultsExists = existsSync(agentDefaultsPath);
  let agentDefaults: UserAgentDefaultsConfig;
  try {
    agentDefaults = readAgentDefaultsConfig();
  } catch (error) {
    agentDefaults = buildDefaultAgentDefaultsConfig();
    warnings.push({
      code: "SETTINGS_GLOBAL_AGENT_DEFAULTS_READ_FAILED",
      message: "agent_defaults.json 读取失败，已回落默认 agent defaults",
      hint: "检查 agent_defaults.json 是否是合法 JSON",
      details: {
        agentDefaultsPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  return {
    data: {
      configDir: path.dirname(settingsPath),
      defaultWorkspaceRoot,
      settings: {
        path: settingsPath,
        exists: settingsExists,
        source: settingsSource,
        data: settings,
      },
      runtimeGlobal: {
        path: runtimeGlobalPath,
        exists: runtimeGlobalExists,
        source: runtimeGlobalSource,
        data: runtimeGlobal,
      },
      providerCatalog: {
        path: providerCatalogPath,
        exists: true,
        source: "src/config/provider-catalog.ts",
        data: providerCatalog,
      },
      providers: {
        path: providersPath,
        exists: providersExists,
        source: providersExists ? "providers.json" : "default",
        data: providers,
      },
      agentDefaults: {
        path: agentDefaultsPath,
        exists: agentDefaultsExists,
        source: agentDefaultsExists ? "agent_defaults.json" : "default",
        data: agentDefaults,
      },
    },
    warnings,
  };
}
