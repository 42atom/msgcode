/**
 * msgcode: Agent Backend Routed Chat 模块
 *
 * P5.7-R9-T7: 从 lmstudio.ts 迁移出的路由聊天逻辑
 * 主实现已迁出到本文件。
 *
 * 目标：保留单一 agent 执行主链：
 * - 组织上下文
 * - 调起 agent-first tool-loop
 * - 返回真实结果
 */

import * as crypto from "node:crypto";
import { logger } from "../logger/index.js";
import { emitToolLoopRunEvents } from "../runtime/run-events.js";
import type {
    AgentRoutedChatOptions,
    AgentRoutedChatResult,
} from "./types.js";
import {
    buildActionJournalToolSequence,
    countActionJournalActs,
} from "./types.js";
import {
    resolveAgentBackendRuntime,
    normalizeModelOverride,
} from "./config.js";
import { resolveCapabilityPreferenceCandidate } from "../runtime/capability-preferences.js";
import { resolveEffectiveThreadRuntime } from "../runtime/thread-store.js";
import { selectModelByDegrade, getDegradeState } from "../slo-degrade.js";
import { runAgentToolLoop } from "./tool-loop.js";

function buildMessageToolLoopStopText(params: {
    actionJournal: AgentRoutedChatResult["actionJournal"];
}): string {
    const lastAct = [...params.actionJournal]
        .reverse()
        .find((entry) => entry.phase === "act");
    const lastToolText = lastAct?.tool ? `最后停在 ${lastAct.tool}。` : "";
    return `这轮工具排查已经停下，避免继续卡住会话。${lastToolText}请直接再发一次，我会基于已拿到的结果继续。`;
}

// ============================================
// 主函数：runAgentRoutedChat
// ============================================

export async function runAgentRoutedChat(options: AgentRoutedChatOptions): Promise<AgentRoutedChatResult> {
    const traceId = options.traceId ?? crypto.randomUUID().slice(0, 8);
    let backendRuntime = options.agentProvider
        ? resolveAgentBackendRuntime(options.agentProvider)
        : undefined;

    const degradeState = getDegradeState();
    const isDegrading = degradeState.level !== "LEVEL_0";

    const workspacePath = options.workspacePath;
    const threadRuntime = workspacePath
        ? await resolveEffectiveThreadRuntime({
            workspacePath,
            ...(options.chatId ? { chatId: options.chatId } : {}),
        })
        : null;
    let executorModel: string | undefined;
    let responderModel: string | undefined;
    let modelBindingMode: "backend-single-source" | "workspace-dual-model" | "thread-single-source" = "workspace-dual-model";

    const backendPinnedModel = normalizeModelOverride(backendRuntime?.model);
    if (backendPinnedModel) {
        executorModel = backendPinnedModel;
        responderModel = backendPinnedModel;
        modelBindingMode = "backend-single-source";
    }

    const threadPinnedModel = normalizeModelOverride(threadRuntime?.runtime.model);
    if (!backendPinnedModel && threadPinnedModel) {
        executorModel = threadPinnedModel;
        responderModel = threadPinnedModel;
        modelBindingMode = "thread-single-source";
    }

    if (!backendPinnedModel && !threadPinnedModel && workspacePath) {
        try {
            const { getExecutorModel, getResponderModel } = await import("../config/workspace.js");
            executorModel = normalizeModelOverride(await getExecutorModel(workspacePath));
            responderModel = normalizeModelOverride(await getResponderModel(workspacePath));
        } catch {
            // 读取失败，使用 undefined
        }
    }

    if (!options.agentProvider && threadRuntime?.runtime.kind === "agent" && threadRuntime.runtime.provider) {
        backendRuntime = resolveAgentBackendRuntime(threadRuntime.runtime.provider);
    }

    if (!backendPinnedModel && !executorModel && !responderModel && !options.agentProvider) {
        const candidate = resolveCapabilityPreferenceCandidate("brain");
        backendRuntime = resolveAgentBackendRuntime(candidate.providerId);
        executorModel = candidate.modelId;
        responderModel = candidate.modelId;
        modelBindingMode = "backend-single-source";
    }

    backendRuntime = backendRuntime ?? resolveAgentBackendRuntime(options.agentProvider);

    let selectedLevel = degradeState.level;
    let selectedModel = executorModel;
    if (executorModel && responderModel) {
        const selected = selectModelByDegrade(executorModel, responderModel);
        selectedLevel = selected.level;
        selectedModel = selected.model;
    } else if (selectedLevel !== "LEVEL_0") {
        selectedModel = responderModel || executorModel;
    }

    const dialogSoulInjected = !!(options.soulContext && options.soulContext.content);
    const execSoulInjected = dialogSoulInjected;

    // P5.7-R12-T10: agent-first 改造 - 不再前置分类，直接进入统一 agent 主链
    logger.info("agent-first chat started", {
        module: "agent-backend",
        traceId,
        phase: "init",
        kernel: "agent-first",
        soulInjected: dialogSoulInjected,
        executorModel,
        responderModel,
        selectedModel,
        degradeLevel: selectedLevel,
        isDegrading,
        agentBackend: backendRuntime.id,
        modelBindingMode,
    });

    // OpenClaw 风格：默认路径直接进入 tool-loop。
    // 路由层不再替模型预判“这轮是否应该用工具”。
    const usedModel = selectedModel;
    const usedTemperature = 0;

    logger.info("agent-first tool-loop started", {
        module: "agent-backend",
        traceId,
        phase: "act",
        kernel: "exec",
        soulInjected: execSoulInjected,
        temperature: usedTemperature,
        model: usedModel,
    });

    const toolLoopResult = await runAgentToolLoop({
        prompt: options.prompt,
        system: options.system,
        workspacePath: options.workspacePath,
        windowMessages: options.windowMessages,
        workstateContext: options.workstateContext,
        summaryContext: options.summaryContext,
        soulContext: options.soulContext,
        currentMessageId: options.currentMessageId,
        defaultActionTargetMessageId: options.defaultActionTargetMessageId,
        model: usedModel,
        backendRuntime,
        traceId,
        route: "tool",
        runSource: options.runContext?.source,
    });

    const normalizedAnswer = options.runContext?.source === "message"
        && toolLoopResult.answer === "TOOL_LOOP_LIMIT_EXCEEDED"
        ? buildMessageToolLoopStopText({
            actionJournal: toolLoopResult.actionJournal,
        })
        : toolLoopResult.answer;

    const finalRoute = toolLoopResult.toolCall !== undefined ? "tool" : "no-tool";
    const decisionSource = toolLoopResult.decisionSource ?? "model";

    if (options.runContext) {
        emitToolLoopRunEvents({
            runId: options.runContext.runId,
            sessionKey: options.runContext.sessionKey,
            source: options.runContext.source,
            answer: normalizedAnswer,
            route: finalRoute,
            actionJournal: toolLoopResult.actionJournal,
            verifyResult: toolLoopResult.verifyResult,
        });
    }

    logger.info("agent-first chat completed", {
        module: "agent-backend",
        traceId,
        route: finalRoute,
        phase: "complete",
        kernel: "exec",
        decisionSource,
        soulInjected: execSoulInjected,
        temperature: usedTemperature,
        model: usedModel,
        toolCallCount: countActionJournalActs(toolLoopResult.actionJournal),
        toolName: toolLoopResult.toolCall?.name,
        toolSequence: buildActionJournalToolSequence(toolLoopResult.actionJournal),
        responseLength: normalizedAnswer.length,
    });

    return {
        answer: normalizedAnswer,
        route: finalRoute,
        decisionSource,
        temperature: usedTemperature,
        toolCall: toolLoopResult.toolCall,
        actionJournal: toolLoopResult.actionJournal,
        // P5.7-R12-T8: 透传配额与续跑信息
        verifyResult: toolLoopResult.verifyResult,
        continuable: toolLoopResult.continuable,
        quotaProfile: toolLoopResult.quotaProfile,
        perTurnToolCallLimit: toolLoopResult.perTurnToolCallLimit,
        perTurnToolStepLimit: toolLoopResult.perTurnToolStepLimit,
        remainingToolCalls: toolLoopResult.remainingToolCalls,
        remainingSteps: toolLoopResult.remainingSteps,
        continuationReason: toolLoopResult.continuationReason,
        quotaSignal: toolLoopResult.quotaSignal,
    };
}

// ============================================
// 兼容别名
// ============================================

/**
 * @deprecated 请使用 runAgentRoutedChat
 */
export const runLmStudioRoutedChat = runAgentRoutedChat;
