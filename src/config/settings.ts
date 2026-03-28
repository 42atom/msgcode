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
    appearance: AppearanceSettings;
    notifications: NotificationSettings;
    input: InputSettings;
    window: WindowSettings;
    updatedAtMs: number;
}

/**
 * 默认设置
 */
const DEFAULT_SETTINGS: Settings = {
    version: 1,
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

export type SettingsPatch = Partial<{
    logLevel: Settings["logLevel"];
    appearance: Partial<AppearanceSettings>;
    notifications: Partial<NotificationSettings>;
    input: Partial<InputSettings>;
    window: Partial<WindowSettings>;
}>;

export function getSettingsPath(): string {
    return path.join(getSettingsDirPath(), "settings.json");
}

function normalizeSettings(parsed: Partial<Settings> | null | undefined): Settings {
    return {
        version: DEFAULT_SETTINGS.version,
        logLevel: parsed?.logLevel,
        appearance: {
            ...DEFAULT_SETTINGS.appearance,
            ...(parsed?.appearance ?? {}),
        },
        notifications: {
            ...DEFAULT_SETTINGS.notifications,
            ...(parsed?.notifications ?? {}),
        },
        input: {
            ...DEFAULT_SETTINGS.input,
            ...(parsed?.input ?? {}),
        },
        window: {
            ...DEFAULT_SETTINGS.window,
            ...(parsed?.window ?? {}),
        },
        updatedAtMs: typeof parsed?.updatedAtMs === "number" ? parsed.updatedAtMs : DEFAULT_SETTINGS.updatedAtMs,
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
        return DEFAULT_SETTINGS;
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
