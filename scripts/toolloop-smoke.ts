/**
 * Tool Loop 真实后端冒烟
 *
 * 目标：
 * - 使用真实 local-openai backend 跑最小成功链与失败链
 * - 若模型未触发真实工具调用，直接失败并保留证据
 */

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { runLmStudioToolLoop } from "../src/lmstudio.js";
import type { AgentBackendRuntime } from "../src/agent-backend/types.js";

type SmokeCaseResult = {
    id: "success-read-file" | "failure-read-file";
    ok: boolean;
    prompt: string;
    answer: string;
    toolCall?: unknown;
    actionJournal: unknown[];
    failureReason?: string;
    httpTracePath?: string;
    httpSummaryPath?: string;
};

type ChatCompletionTrace = {
    sequence: number;
    startedAt: string;
    finishedAt: string;
    url: string;
    method: string;
    status: number;
    request: unknown;
    response: unknown;
};

function buildReportPath(): string {
    const stamp = new Date().toISOString().replaceAll(":", "-");
    return path.resolve(process.cwd(), "AIDOCS", "reports", `toolloop-smoke-${stamp}.json`);
}

function buildArtifactDir(reportPath: string): string {
    const ext = path.extname(reportPath);
    return ext
        ? reportPath.slice(0, -ext.length)
        : reportPath;
}

async function createWorkspace(): Promise<string> {
    const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-toolloop-smoke-"));
    await fs.mkdir(path.join(workspacePath, ".msgcode"), { recursive: true });
    await fs.writeFile(
        path.join(workspacePath, ".msgcode", "config.json"),
        JSON.stringify({
            "tooling.mode": "autonomous",
            "tooling.allow": ["read_file"],
            "tooling.require_confirm": [],
        }, null, 2),
        "utf-8"
    );
    await fs.writeFile(path.join(workspacePath, ".msgcode", "probe.txt"), "REAL_LOOP_OK", "utf-8");
    return workspacePath;
}

function failCase(params: {
    id: SmokeCaseResult["id"];
    prompt: string;
    answer: string;
    toolCall?: unknown;
    actionJournal: unknown[];
    failureReason: string;
    httpTracePath?: string;
    httpSummaryPath?: string;
}): SmokeCaseResult {
    return {
        id: params.id,
        ok: false,
        prompt: params.prompt,
        answer: params.answer,
        toolCall: params.toolCall,
        actionJournal: params.actionJournal,
        failureReason: params.failureReason,
        httpTracePath: params.httpTracePath,
        httpSummaryPath: params.httpSummaryPath,
    };
}

function detectProtocolResidue(answer: string): string | undefined {
    const normalized = (answer || "").trim();
    if (!normalized) return undefined;
    if (/<\/?think>/i.test(normalized)) return "最终回答泄露了 <think> 协议残片";
    if (/<[\w:-]*tool_call[\w:-]*>/i.test(normalized)) return "最终回答泄露了 tool_call 协议残片";
    if (/<invoke\b/i.test(normalized)) return "最终回答泄露了 invoke 协议残片";
    return undefined;
}

function parseJsonish(text: string | undefined): unknown {
    const raw = text ?? "";
    try {
        return JSON.parse(raw);
    } catch {
        return raw;
    }
}

async function captureChatCompletionTraffic<T>(run: () => Promise<T>): Promise<{
    captures: ChatCompletionTrace[];
    value?: T;
    error?: string;
}> {
    const captures: ChatCompletionTrace[] = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const startedAt = new Date().toISOString();
        const url = typeof input === "string"
            ? input
            : input instanceof URL
                ? input.toString()
                : input.url;
        const method = init?.method || (typeof input === "object" && "method" in input ? input.method : "GET");
        const requestBody = typeof init?.body === "string" ? init.body : undefined;

        const resp = await originalFetch(input, init);
        const responseText = await resp.text();
        const finishedAt = new Date().toISOString();

        if (url.includes("/v1/chat/completions")) {
            captures.push({
                sequence: captures.length + 1,
                startedAt,
                finishedAt,
                url,
                method,
                status: resp.status,
                request: parseJsonish(requestBody),
                response: parseJsonish(responseText),
            });
        }

        return new Response(responseText, {
            status: resp.status,
            statusText: resp.statusText,
            headers: resp.headers,
        });
    }) as typeof fetch;

    try {
        return {
            captures,
            value: await run(),
        };
    } catch (error) {
        return {
            captures,
            error: error instanceof Error ? error.message : String(error),
        };
    } finally {
        globalThis.fetch = originalFetch;
    }
}

async function writeCaseTrace(tracePath: string, payload: {
    caseId: SmokeCaseResult["id"];
    prompt: string;
    captures: ChatCompletionTrace[];
    error?: string;
}): Promise<void> {
    await fs.mkdir(path.dirname(tracePath), { recursive: true });
    await fs.writeFile(tracePath, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
}

function summarizeChatCompletionTrace(captures: ChatCompletionTrace[]): unknown[] {
    return captures.map((capture) => {
        const request = capture.request as {
            model?: unknown;
            tool_choice?: unknown;
            messages?: Array<{ role?: unknown }>;
        } | null;
        const response = capture.response as {
            choices?: Array<{
                finish_reason?: unknown;
                message?: {
                    role?: unknown;
                    content?: unknown;
                    reasoning_content?: unknown;
                    reasoning?: unknown;
                    tool_calls?: unknown;
                };
            }>;
        } | null;
        const choice = Array.isArray(response?.choices) ? response?.choices[0] : undefined;
        const message = choice?.message;

        return {
            sequence: capture.sequence,
            status: capture.status,
            model: typeof request?.model === "string" ? request.model : null,
            toolChoice: request?.tool_choice ?? null,
            requestRoles: Array.isArray(request?.messages)
                ? request.messages.map((msg) => (typeof msg?.role === "string" ? msg.role : null))
                : [],
            finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
            content: typeof message?.content === "string" ? message.content : null,
            reasoningContent: typeof message?.reasoning_content === "string" ? message.reasoning_content : null,
            reasoning: typeof message?.reasoning === "string" ? message.reasoning : null,
            toolCalls: Array.isArray(message?.tool_calls) ? message.tool_calls : [],
        };
    });
}

async function writeCaseTraceSummary(summaryPath: string, payload: {
    caseId: SmokeCaseResult["id"];
    prompt: string;
    captures: ChatCompletionTrace[];
    error?: string;
}): Promise<void> {
    const summary = {
        caseId: payload.caseId,
        prompt: payload.prompt,
        error: payload.error,
        rounds: summarizeChatCompletionTrace(payload.captures),
    };
    await fs.mkdir(path.dirname(summaryPath), { recursive: true });
    await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
}

async function runSuccessCase(
    workspacePath: string,
    baseUrl: string,
    artifactDir: string,
    model?: string
): Promise<SmokeCaseResult> {
    const prompt = "必须调用 read_file 工具读取 .msgcode/probe.txt。若不调用工具就是失败。最终只返回文件内容。";
    const httpTracePath = path.join(artifactDir, "success-read-file.chat-completions.json");
    const httpSummaryPath = path.join(artifactDir, "success-read-file.chat-completions.summary.json");
    const captured = await captureChatCompletionTraffic(() => runLmStudioToolLoop({
        prompt,
        workspacePath,
        baseUrl,
        model,
        timeoutMs: 60_000,
        tools: ["read_file"],
        backendRuntime: buildLocalOpenAiRuntime(baseUrl, model),
    }));
    await writeCaseTrace(httpTracePath, {
        caseId: "success-read-file",
        prompt,
        captures: captured.captures,
        error: captured.error,
    });
    await writeCaseTraceSummary(httpSummaryPath, {
        caseId: "success-read-file",
        prompt,
        captures: captured.captures,
        error: captured.error,
    });

    if (!captured.value) {
        return failCase({
            id: "success-read-file",
            prompt,
            answer: "",
            actionJournal: [],
            failureReason: `tool loop 抛错：${captured.error || "unknown error"}`,
            httpTracePath,
            httpSummaryPath,
        });
    }

    const result = captured.value;
    if (result.toolCall?.name !== "read_file") {
        return failCase({
            id: "success-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "模型未触发 read_file",
            httpTracePath,
            httpSummaryPath,
        });
    }

    if (result.actionJournal.length === 0 || result.actionJournal[0]?.ok !== true) {
        return failCase({
            id: "success-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "工具未成功执行",
            httpTracePath,
            httpSummaryPath,
        });
    }

    if (!result.answer.includes("REAL_LOOP_OK")) {
        return failCase({
            id: "success-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "最终回答未包含真实文件内容",
            httpTracePath,
            httpSummaryPath,
        });
    }

    if (result.answer.trim() !== "REAL_LOOP_OK") {
        return failCase({
            id: "success-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "最终回答不纯，未严格只返回文件内容",
            httpTracePath,
            httpSummaryPath,
        });
    }

    const residue = detectProtocolResidue(result.answer);
    if (residue) {
        return failCase({
            id: "success-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: residue,
            httpTracePath,
            httpSummaryPath,
        });
    }

    return {
        id: "success-read-file",
        ok: true,
        prompt,
        answer: result.answer,
        toolCall: result.toolCall,
        actionJournal: result.actionJournal,
        httpTracePath,
        httpSummaryPath,
    };
}

async function runFailureCase(
    workspacePath: string,
    baseUrl: string,
    artifactDir: string,
    model?: string
): Promise<SmokeCaseResult> {
    const prompt = "必须调用 read_file 工具读取 .msgcode/not-found.txt，并明确返回失败原因。";
    const httpTracePath = path.join(artifactDir, "failure-read-file.chat-completions.json");
    const httpSummaryPath = path.join(artifactDir, "failure-read-file.chat-completions.summary.json");
    const captured = await captureChatCompletionTraffic(() => runLmStudioToolLoop({
        prompt,
        workspacePath,
        baseUrl,
        model,
        timeoutMs: 60_000,
        tools: ["read_file"],
        backendRuntime: buildLocalOpenAiRuntime(baseUrl, model),
    }));
    await writeCaseTrace(httpTracePath, {
        caseId: "failure-read-file",
        prompt,
        captures: captured.captures,
        error: captured.error,
    });
    await writeCaseTraceSummary(httpSummaryPath, {
        caseId: "failure-read-file",
        prompt,
        captures: captured.captures,
        error: captured.error,
    });

    if (!captured.value) {
        return failCase({
            id: "failure-read-file",
            prompt,
            answer: "",
            actionJournal: [],
            failureReason: `tool loop 抛错：${captured.error || "unknown error"}`,
            httpTracePath,
            httpSummaryPath,
        });
    }

    const result = captured.value;
    if (result.toolCall?.name !== "read_file") {
        return failCase({
            id: "failure-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "模型未触发 read_file",
            httpTracePath,
            httpSummaryPath,
        });
    }

    if (result.actionJournal.length === 0 || result.actionJournal[0]?.ok !== false) {
        return failCase({
            id: "failure-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "失败链未留下真实工具失败证据",
            httpTracePath,
            httpSummaryPath,
        });
    }

    if (!result.answer.trim()) {
        return failCase({
            id: "failure-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: "最终回答为空，错误没有回到模型层",
            httpTracePath,
            httpSummaryPath,
        });
    }

    const residue = detectProtocolResidue(result.answer);
    if (residue) {
        return failCase({
            id: "failure-read-file",
            prompt,
            answer: result.answer,
            toolCall: result.toolCall,
            actionJournal: result.actionJournal,
            failureReason: residue,
            httpTracePath,
            httpSummaryPath,
        });
    }

    return {
        id: "failure-read-file",
        ok: true,
        prompt,
        answer: result.answer,
        toolCall: result.toolCall,
        actionJournal: result.actionJournal,
        httpTracePath,
        httpSummaryPath,
    };
}

async function main() {
    const baseUrl = process.env.AGENT_BASE_URL || process.env.LMSTUDIO_BASE_URL || "http://127.0.0.1:1234";
    const model = process.env.TOOLLOOP_SMOKE_MODEL || "huihui-glm-4.7-flash-abliterated-mlx";
    const workspacePath = await createWorkspace();
    const reportPath = buildReportPath();
    const artifactDir = buildArtifactDir(reportPath);

    try {
        const cases = [
            await runSuccessCase(workspacePath, baseUrl, artifactDir, model),
            await runFailureCase(workspacePath, baseUrl, artifactDir, model),
        ];
        const passed = cases.every((item) => item.ok);
        const report = {
            generatedAt: new Date().toISOString(),
            baseUrl,
            model,
            backendId: "local-openai",
            envAgentBackend: process.env.AGENT_BACKEND || "",
            envLmstudioModel: process.env.LMSTUDIO_MODEL || "",
            workspacePath,
            artifactDir,
            passed,
            cases,
        };

        await fs.mkdir(artifactDir, { recursive: true });
        await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");

        console.log(JSON.stringify({
            passed,
            reportPath,
            artifactDir,
            workspacePath: passed ? "<cleaned>" : workspacePath,
            cases: cases.map((item) => ({
                id: item.id,
                ok: item.ok,
                failureReason: item.failureReason,
                answer: item.answer,
                toolCall: item.toolCall,
                actionJournalLength: item.actionJournal.length,
                httpTracePath: item.httpTracePath,
                httpSummaryPath: item.httpSummaryPath,
            })),
        }, null, 2));

        if (!passed) {
            process.exitCode = 1;
            return;
        }
    } finally {
        if (process.exitCode !== 1) {
            await fs.rm(workspacePath, { recursive: true, force: true });
        }
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

function buildLocalOpenAiRuntime(baseUrl: string, model?: string): AgentBackendRuntime {
    return {
        id: "local-openai",
        baseUrl,
        model,
        timeoutMs: 60_000,
        nativeApiEnabled: true,
    };
}
