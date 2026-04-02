/**
 * msgcode: 安全模块
 *
 * 白名单验证、权限检查
 */

import type { InboundMessage } from "./channels/types.js";
import { config, isPrimaryOwnerForChannel, isWhitelisted, type PrimaryOwnerChannel } from "./config.js";
import { isGroupChatId } from "./channels/chat-id.js";
import { isFeishuChatGuid } from "./feishu/transport.js";

/**
 * 安全检查结果
 */
export interface SecurityCheck {
    allowed: boolean;
    reason?: string;
    sender?: string;
}

function isOwnerIdentifier(identifier: string): boolean {
    const owners = config.ownerIdentifiers;
    if (owners.length === 0) return false;

    // 1) 邮箱：大小写不敏感精确匹配
    const idLower = identifier.toLowerCase();
    for (const owner of owners) {
        if (idLower === owner.toLowerCase()) return true;
    }

    // 2) 电话：仅数字包含匹配（兼容 +86、空格、短号等）
    const normalizedIdentifier = identifier.replace(/\D/g, "");
    if (!normalizedIdentifier) return false;

    for (const owner of owners) {
        const normalizedOwner = owner.replace(/\D/g, "");
        if (!normalizedOwner) continue;
        if (
            normalizedIdentifier.includes(normalizedOwner) ||
            normalizedOwner.includes(normalizedIdentifier)
        ) {
            return true;
        }
    }

    return false;
}

function resolvePrimaryOwnerChannel(message: InboundMessage): PrimaryOwnerChannel | "unknown" {
    const transport = message.transport?.trim() || "";
    if (transport === "imessage" || transport === "feishu" || transport === "telegram" || transport === "discord") {
        return transport;
    }
    if (isFeishuChatGuid(message.chatId)) {
        return "feishu";
    }
    return "unknown";
}

function isPrimaryOwnerMessage(message: InboundMessage): boolean {
    const sender = (message.sender || message.handle || "").trim();
    if (!sender) {
        return false;
    }
    const channel = resolvePrimaryOwnerChannel(message);
    return isPrimaryOwnerForChannel(channel, sender);
}

export function isOwnerMessage(message: InboundMessage): boolean {
    if (message.isFromMe) {
        return true;
    }

    if (isPrimaryOwnerMessage(message)) {
        return true;
    }

    const sender = message.sender || message.handle || "unknown";
    return isOwnerIdentifier(sender);
}

/**
 * 检查消息发送者是否在白名单中
 */
export function checkWhitelist(message: InboundMessage): SecurityCheck {
    // 自己发的消息，总是允许
    if (message.isFromMe) {
        return { allowed: true, sender: "me" };
    }

    const sender = message.sender || message.handle || "unknown";
    if (isOwnerMessage(message)) {
        return { allowed: true, sender };
    }

    // Feishu 冒烟期：显式开关允许绕过白名单（默认关闭）
    // 目的：飞书 sender 标识不是 phone/email，MVP 先跑通闭环，后续再收口鉴权。
    if (isFeishuChatGuid(message.chatId) && config.feishu?.allowAll) {
        return { allowed: true, sender: message.sender || message.handle || "feishu-user" };
    }

    // 群聊收口：仅允许 owner 触发（不降低 sandbox 权限，只收口信任边界）
    const isGroup = message.isGroup ?? isGroupChatId(message.chatId);
    if (config.ownerOnlyInGroup && isGroup) {
        if (!isOwnerMessage(message)) {
            return {
                allowed: false,
                reason: `群聊仅允许 owner 触发: ${sender}`,
                sender,
            };
        }
    }

    if (isWhitelisted(sender)) {
        return { allowed: true, sender };
    }

    return {
        allowed: false,
        reason: `发送者不在白名单中: ${sender}`,
        sender,
    };
}

/**
 * 格式化发送者显示名称
 */
export function formatSender(message: InboundMessage): string {
    if (message.isFromMe) return "你";

    return (
        message.senderName ||
        message.sender ||
        message.handle ||
        message.chatId ||
        "unknown"
    );
}
