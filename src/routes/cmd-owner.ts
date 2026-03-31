/**
 * msgcode: 管理域命令（owner）
 */

import {
  getRuntimeGlobalConfigPath,
  readRuntimeGlobalConfig,
  writeRuntimeGlobalConfig,
  type UserRuntimeGlobalConfig,
} from "../config/user-config.js";
import type { CommandHandlerOptions, CommandResult } from "./cmd-types.js";

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

function hasCsvValue(
  items: string[],
  rawItem: string,
  kind: "email" | "phone"
): boolean {
  return items.some(existing => {
    if (kind === "email") {
      return existing.toLowerCase() === rawItem.toLowerCase();
    }
    const a = normalizePhone(existing);
    const b = normalizePhone(rawItem);
    if (!a || !b) return false;
    return a.includes(b) || b.includes(a);
  });
}

function validateOwnerIdentifier(value: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, reason: "owner 不能为空" };
  if (trimmed.includes("@")) return { ok: true };
  if (normalizePhone(trimmed).length >= 6) return { ok: true };
  return { ok: false, reason: "owner 格式不合法：请输入邮箱或电话号码（handle）" };
}

function readCurrentOwnerIdentifiers(runtimeGlobal: UserRuntimeGlobalConfig): string[] {
  return [...(runtimeGlobal.security.owner.identifiers || [])].map(item => item.trim()).filter(Boolean);
}

function readPrimaryOwner(runtimeGlobal: UserRuntimeGlobalConfig): string {
  return readCurrentOwnerIdentifiers(runtimeGlobal)[0] || "";
}

function buildOwnerRuntimeGlobal(
  runtimeGlobal: UserRuntimeGlobalConfig,
  owner: string,
): UserRuntimeGlobalConfig {
  const whitelistEmails = [...(runtimeGlobal.security.whitelist.emails || [])];
  const whitelistPhones = [...(runtimeGlobal.security.whitelist.phones || [])];

  if (owner.includes("@")) {
    if (!hasCsvValue(whitelistEmails, owner, "email")) {
      whitelistEmails.push(owner);
    }
  } else if (!hasCsvValue(whitelistPhones, owner, "phone")) {
    whitelistPhones.push(owner);
  }

  return {
    ...runtimeGlobal,
    security: {
      ...runtimeGlobal.security,
      whitelist: {
        ...runtimeGlobal.security.whitelist,
        emails: whitelistEmails,
        phones: whitelistPhones,
      },
      owner: {
        ...runtimeGlobal.security.owner,
        identifiers: [owner],
      },
    },
  };
}

export async function handleOwnerCommand(options: CommandHandlerOptions): Promise<CommandResult> {
  const { args } = options;
  const runtimeGlobalPath = getRuntimeGlobalConfigPath();

  try {
    const runtimeGlobal = readRuntimeGlobalConfig();

    if (args.length === 0) {
      const owner = readPrimaryOwner(runtimeGlobal);
      const enabled = runtimeGlobal.security.owner.onlyInGroup ? "1" : "0";
      return {
        success: true,
        message: `owner 配置\n` +
          `\n` +
          `owner.onlyInGroup=${enabled}\n` +
          `owner.identifiers=${owner || "<未设置>"}\n` +
          `\n` +
          `配置文件: ${runtimeGlobalPath}\n` +
          `\n` +
          `用法:\n` +
          `  /owner <你的邮箱或电话>\n` +
          `  /owner-only on|off|status\n` +
          `\n` +
          `修改后需要重启 msgcode 才会生效`,
      };
    }

    const requestedOwner = args[0] ?? "";
    const check = validateOwnerIdentifier(requestedOwner);
    if (!check.ok) {
      return { success: false, message: `设置失败: ${check.reason}` };
    }

    const owner = requestedOwner.trim();
    await writeRuntimeGlobalConfig(buildOwnerRuntimeGlobal(runtimeGlobal, owner));

    return {
      success: true,
      message: `已写入 owner 配置\n` +
        `\n` +
        `owner.identifiers=${owner}\n` +
        `\n` +
        `配置文件: ${runtimeGlobalPath}\n` +
        `\n` +
        `下一步:\n` +
        `1) 重启 msgcode\n` +
        `2) 群里执行 /owner-only on（可选）\n` +
        `3) 再执行 /clear 清理会话`,
    };
  } catch (error) {
    return {
      success: false,
      message: `owner 配置失败: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function handleOwnerOnlyCommand(options: CommandHandlerOptions): Promise<CommandResult> {
  const { args } = options;
  const runtimeGlobalPath = getRuntimeGlobalConfigPath();
  const raw = (args[0] ?? "status").trim().toLowerCase();

  try {
    const runtimeGlobal = readRuntimeGlobalConfig();
    const currentEnabled = runtimeGlobal.security.owner.onlyInGroup ? "1" : "0";
    const currentOwner = readPrimaryOwner(runtimeGlobal);

    if (raw === "status") {
      return {
        success: true,
        message: `owner-only 状态\n` +
          `\n` +
          `owner.onlyInGroup=${currentEnabled}\n` +
          `owner.identifiers=${currentOwner || "<未设置>"}\n` +
          `\n` +
          `配置文件: ${runtimeGlobalPath}`,
      };
    }

    const enable =
      raw === "on" || raw === "1" || raw === "true" || raw === "yes" || raw === "enable";
    const disable =
      raw === "off" || raw === "0" || raw === "false" || raw === "no" || raw === "disable";

    if (!enable && !disable) {
      return {
        success: false,
        message: `用法错误\n` +
          `\n` +
          `  /owner-only on\n` +
          `  /owner-only off\n` +
          `  /owner-only status`,
      };
    }

    if (enable && !currentOwner) {
      return {
        success: false,
        message: `启用失败：未设置 owner.identifiers\n` +
          `\n` +
          `请先执行:\n` +
          `  /owner <你的邮箱或电话>`,
      };
    }

    await writeRuntimeGlobalConfig({
      ...runtimeGlobal,
      security: {
        ...runtimeGlobal.security,
        owner: {
          ...runtimeGlobal.security.owner,
          onlyInGroup: enable,
        },
      },
    });

    return {
      success: true,
      message: `已写入 owner-only 配置\n` +
        `\n` +
        `owner.onlyInGroup=${enable ? "1" : "0"}\n` +
        `\n` +
        `配置文件: ${runtimeGlobalPath}\n` +
        `\n` +
        `修改后需要重启 msgcode 才会生效`,
    };
  } catch (error) {
    return {
      success: false,
      message: `owner-only 配置失败: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
