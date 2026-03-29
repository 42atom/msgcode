import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAgentRoutedChat } from "../src/agent-backend/routed-chat.js";
import { resetRunEventStoreForTest } from "../src/runtime/run-events.js";

function createTempDir(prefix: string): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function asJsonResponse(payload: unknown): Response {
    return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
    });
}

function createWorkspace(params: {
    root: string;
    name: string;
    mode?: "autonomous" | "explicit";
    allow?: string[];
    files?: Array<{ path: string; content: string }>;
}): string {
    const workspacePath = path.join(params.root, params.name);
    fs.mkdirSync(path.join(workspacePath, ".msgcode"), { recursive: true });
    fs.writeFileSync(
        path.join(workspacePath, ".msgcode", "config.json"),
        JSON.stringify({
            "tooling.mode": params.mode ?? "autonomous",
            "tooling.allow": params.allow ?? ["bash", "read_file"],
            "tooling.require_confirm": [],
        }, null, 2),
        "utf-8"
    );

    for (const file of params.files ?? []) {
        const targetPath = path.join(workspacePath, file.path);
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, file.content, "utf-8");
    }

    return workspacePath;
}

function readJsonlRecords(filePath: string): Array<Record<string, unknown>> {
    if (!fs.existsSync(filePath)) {
        return [];
    }

    const content = fs.readFileSync(filePath, "utf-8").trim();
    if (!content) {
        return [];
    }

    return content
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("P5.7-R12-T10: Agent-First / Router-Second 改造", () => {
    const originalFetch = globalThis.fetch;
    let tmpDir = "";
    let eventsPath = "";
    let originalEnv: Record<string, string | undefined> = {};

    beforeEach(() => {
        tmpDir = createTempDir("msgcode-r12-t10-");
        eventsPath = path.join(tmpDir, "run-core", "run-events.jsonl");
        originalEnv = {
            AGENT_BACKEND: process.env.AGENT_BACKEND,
            OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
            OPENAI_MODEL: process.env.OPENAI_MODEL,
            OPENAI_API_KEY: process.env.OPENAI_API_KEY,
            MSGCODE_RUN_EVENTS_FILE_PATH: process.env.MSGCODE_RUN_EVENTS_FILE_PATH,
        };

        process.env.AGENT_BACKEND = "openai";
        process.env.OPENAI_BASE_URL = "http://unit-test.local";
        process.env.OPENAI_MODEL = "unit-test-model";
        process.env.OPENAI_API_KEY = "unit-test-key";
        process.env.MSGCODE_RUN_EVENTS_FILE_PATH = eventsPath;
        resetRunEventStoreForTest();
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        resetRunEventStoreForTest();

        for (const [key, value] of Object.entries(originalEnv)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }

        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it("默认 routed-chat 应让模型在首轮看到 tools，并保留 no-tool 决策", async () => {
        const workspacePath = createWorkspace({
            root: tmpDir,
            name: "workspace-no-tool",
        });
        let callCount = 0;
        let capturedBody: Record<string, unknown> = {};

        globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
            callCount += 1;
            capturedBody = typeof init?.body === "string" ? JSON.parse(init.body) : {};
            return asJsonResponse({
                choices: [{
                    message: {
                        role: "assistant",
                        content: "我先直接回答，不调用工具。",
                    },
                    finish_reason: "stop",
                }],
            });
        }) as typeof fetch;

        const result = await runAgentRoutedChat({
            prompt: "执行一个简单命令",
            workspacePath,
            agentProvider: "openai",
        });

        expect(callCount).toBe(1);
        expect(result.route).toBe("no-tool");
        expect(result.decisionSource).toBe("model");
        expect(result.temperature).toBe(0);
        expect(result.actionJournal).toEqual([]);
        expect(Array.isArray(capturedBody.tools)).toBe(true);
        expect((capturedBody.tools as unknown[]).length).toBeGreaterThan(0);
    });

    it("模型发出 tool_calls 时应走统一 tool 主链，并保留结果语义", async () => {
        const workspacePath = createWorkspace({
            root: tmpDir,
            name: "workspace-tool",
            files: [{ path: ".msgcode/info.txt", content: "tool-path-ok" }],
        });
        let callCount = 0;

        globalThis.fetch = (async () => {
            callCount += 1;

            if (callCount === 1) {
                return asJsonResponse({
                    choices: [{
                        message: {
                            role: "assistant",
                            content: "",
                            tool_calls: [{
                                id: "call_r12_t10_1",
                                type: "function",
                                function: {
                                    name: "read_file",
                                    arguments: JSON.stringify({ path: ".msgcode/info.txt" }),
                                },
                            }],
                        },
                        finish_reason: "tool_calls",
                    }],
                });
            }

            return asJsonResponse({
                choices: [{
                    message: {
                        role: "assistant",
                        content: "工具已经执行完成",
                    },
                    finish_reason: "stop",
                }],
            });
        }) as typeof fetch;

        const result = await runAgentRoutedChat({
            prompt: "读取文件并汇报",
            workspacePath,
            agentProvider: "openai",
        });

        expect(callCount).toBe(2);
        expect(result.route).toBe("tool");
        expect(result.decisionSource).toBe("model");
        expect(result.temperature).toBe(0);
        expect(result.toolCall?.name).toBe("read_file");
        expect(result.answer).toContain("工具已经执行完成");
        expect(result.actionJournal).toHaveLength(1);
        expect(result.actionJournal[0]?.tool).toBe("read_file");
        expect(result.actionJournal[0]?.ok).toBe(true);
    });

    it("runContext 存在时应落盘 run:tool / run:assistant 事件", async () => {
        const workspacePath = createWorkspace({
            root: tmpDir,
            name: "workspace-events",
            files: [{ path: ".msgcode/event.txt", content: "event-ok" }],
        });
        let callCount = 0;

        globalThis.fetch = (async () => {
            callCount += 1;

            if (callCount === 1) {
                return asJsonResponse({
                    choices: [{
                        message: {
                            role: "assistant",
                            content: "",
                            tool_calls: [{
                                id: "call_r12_t10_event",
                                type: "function",
                                function: {
                                    name: "read_file",
                                    arguments: JSON.stringify({ path: ".msgcode/event.txt" }),
                                },
                            }],
                        },
                        finish_reason: "tool_calls",
                    }],
                });
            }

            return asJsonResponse({
                choices: [{
                    message: {
                        role: "assistant",
                        content: "事件落盘完成",
                    },
                    finish_reason: "stop",
                }],
            });
        }) as typeof fetch;

        const result = await runAgentRoutedChat({
            prompt: "读取 event 文件",
            workspacePath,
            agentProvider: "openai",
            runContext: {
                runId: "run-r12-t10",
                sessionKey: "session-r12-t10",
                source: "message",
            },
        });

        const records = readJsonlRecords(eventsPath);
        const eventTypes = records.map((record) => record.type);
        const toolEvent = records.find((record) => record.type === "run:tool");
        const assistantEvent = records.find((record) => record.type === "run:assistant");

        expect(callCount).toBe(2);
        expect(result.route).toBe("tool");
        expect(eventTypes).toEqual(["run:tool", "run:assistant"]);
        expect(toolEvent).toMatchObject({
            runId: "run-r12-t10",
            sessionKey: "session-r12-t10",
            source: "message",
            type: "run:tool",
            toolName: "read_file",
            ok: true,
            route: "tool",
        });
        expect(assistantEvent).toMatchObject({
            runId: "run-r12-t10",
            sessionKey: "session-r12-t10",
            source: "message",
            type: "run:assistant",
            route: "tool",
            message: "事件落盘完成",
        });
        expect(assistantEvent?.details).toMatchObject({
            responseLength: "事件落盘完成".length,
            toolCallCount: 1,
            toolSequence: "ok:read_file",
        });
    });
});
