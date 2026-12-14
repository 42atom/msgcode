/**
 * msgcode: 持久化设置（独立于 .env）
 *
 * 用途：
 * - /loglevel 等用户可调整的配置
 * - 不覆盖用户手工配置的 .env
 *
 * 优先级：ENV > settings.json > 默认值
 */

import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "../logger/index.js";
import { getMsgcodeConfigDir } from "./config-root.js";
import { ensureEnvBootstrapped } from "./env-bootstrap.js";

// P0: 测试/多实例隔离：允许用环境变量覆盖配置目录
// - 默认：~/.config/msgcode
// - 覆盖：MSGCODE_CONFIG_DIR=/custom/path
function getSettingsDirPath(): string {
    ensureEnvBootstrapped();
    return getMsgcodeConfigDir();
}

export type SettingsTheme = "system" | "light" | "dark";
export type SettingsDensity = "compact" | "standard";
export type SettingsCompletionNotification = "always" | "unfocused-only" | "off";
export type SettingsLongTextSendKey = "enter" | "cmd-enter";
export type SettingsLanguage = "zh" | "en";

export interface AppearanceSettings {
    theme: SettingsTheme;
    density: SettingsDensity;
    motionEnabled: boolean;
}

export interface NotificationSettings {
    completionPolicy: SettingsCompletionNotification;
    soundEnabled: boolean;
}

export interface InputSettings {
    enterToSend: boolean;
    longTextSendKey: SettingsLongTextSendKey;
}

export interface WindowSettings {
    preventSleepWhileRunning: boolean;
}

/**
 * 设置数据结构
 */
export interface Settings {
    version: number;
    logLevel?: "debug" | "info" | "warn" | "error";
    language: SettingsLanguage;
    appearance: AppearanceSettings;
    notifications: NotificationSettings;
    input: InputSettings;
    window: WindowSettings;
    updatedAtMs: number;
}

function normalizeSettingsLanguage(raw?: string): SettingsLanguage {
    const normalized = (raw || "").trim().toLowerCase();
    if (normalized.startsWith("zh")) {
        return "zh";
    }
    return "en";
}

function detectSystemLanguage(env: NodeJS.ProcessEnv = process.env): SettingsLanguage {
    const envLocale = env.LC_ALL || env.LC_MESSAGES || env.LANG || "";
    if (envLocale.trim()) {
        return normalizeSettingsLanguage(envLocale);
    }
    return normalizeSettingsLanguage(Intl.DateTimeFormat().resolvedOptions().locale);
}

function buildDefaultSettings(env: NodeJS.ProcessEnv = process.env): Settings {
    return {
        version: 1,
        language: detectSystemLanguage(env),
        appearance: {
            theme: "system",
            density: "standard",
            motionEnabled: true,
        },
        notifications: {
            completionPolicy: "unfocused-only",
            soundEnabled: true,
        },
        input: {
            enterToSend: true,
            longTextSendKey: "cmd-enter",
        },
        window: {
            preventSleepWhileRunning: false,
        },
        updatedAtMs: 0,
    };
}

export type SettingsPatch = Partial<{
    logLevel: Settings["logLevel"];
    language: SettingsLanguage;
    appearance: Partial<AppearanceSettings>;
    notifications: Partial<NotificationSettings>;
    input: Partial<InputSettings>;
    window: Partial<WindowSettings>;
}>;

export function getSettingsPath(): string {
    return path.join(getSettingsDirPath(), "settings.json");
}

function normalizeSettings(parsed: Partial<Settings> | null | undefined): Settings {
    const defaults = buildDefaultSettings();
    return {
        version: defaults.version,
        logLevel: parsed?.logLevel,
        language: normalizeSettingsLanguage(parsed?.language) || defaults.language,
        appearance: {
            ...defaults.appearance,
            ...(parsed?.appearance ?? {}),
        },
        notifications: {
            ...defaults.notifications,
            ...(parsed?.notifications ?? {}),
        },
        input: {
            ...defaults.input,
            ...(parsed?.input ?? {}),
        },
        window: {
            ...defaults.window,
            ...(parsed?.window ?? {}),
        },
        updatedAtMs: typeof parsed?.updatedAtMs === "number" ? parsed.updatedAtMs : defaults.updatedAtMs,
    };
}

export async function readSettingsStrict(): Promise<Settings> {
    const content = await fs.readFile(getSettingsPath(), "utf-8");
    const parsed = JSON.parse(content) as Partial<Settings>;
    return normalizeSettings(parsed);
}

/**
 * 读取设置（文件不存在时返回默认值）
 */
export async function readSettings(): Promise<Settings> {
    try {
        return await readSettingsStrict();
    } catch {
        // 文件不存在或解析失败，返回默认值
        return buildDefaultSettings();
    }
}

/**
 * 写入设置
 */
export async function writeSettings(settings: Settings): Promise<void> {
    try {
        const settingsPath = getSettingsPath();
        // 确保目录存在
        await fs.mkdir(path.dirname(settingsPath), { recursive: true });
        await fs.writeFile(settingsPath, JSON.stringify(normalizeSettings(settings), null, 2), "utf-8");
    } catch (error) {
        logger.error("写入设置失败", { module: "settings", error: error instanceof Error ? error.message : String(error) });
        throw error;
    }
}

export async function patchSettings(patch: SettingsPatch): Promise<Settings> {
    const current = await readSettings();
    const next = normalizeSettings({
        ...current,
        ...(typeof patch.logLevel === "undefined" ? {} : { logLevel: patch.logLevel }),
        ...(typeof patch.language === "undefined" ? {} : { language: patch.language }),
        appearance: {
            ...current.appearance,
            ...(patch.appearance ?? {}),
        },
        notifications: {
            ...current.notifications,
            ...(patch.notifications ?? {}),
        },
        input: {
            ...current.input,
            ...(patch.input ?? {}),
        },
        window: {
            ...current.window,
            ...(patch.window ?? {}),
        },
        updatedAtMs: Date.now(),
    });
    await writeSettings(next);
    return next;
}

/**
 * 更新日志级别（持久化）
 */
export async function setLogLevel(level: "debug" | "info" | "warn" | "error"): Promise<void> {
    await patchSettings({
        logLevel: level,
    });
}

/**
 * 重置日志级别（删除持久化配置）
 */
export async function resetLogLevel(): Promise<void> {
    await patchSettings({
        logLevel: undefined,
    });
}
