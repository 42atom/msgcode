/**
 * msgcode: session critical path probe
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { getDefaultRunEventsPath, type RunEventRecord } from "../../runtime/run-events.js";
import { readTaskEvidence } from "../../runtime/failure-evidence.js";
import type { ProbeOptions, ProbeResult } from "../types.js";

type SessionStage =
    | "交流"
    | "计划"
    | "实施"
    | "验证"
    | "提交"
    | "失败";

type StageDiff = {
    actual: SessionStage[];
    expected: SessionStage[];
    missingSteps: SessionStage[];
    extraSteps: SessionStage[];
    orderMismatch: SessionStage[];
};

export async function probeSessionPath(options?: ProbeOptions): Promise<ProbeResult> {
    const workspacePath = (options?.workspacePath || "").trim();
    const taskId = (options?.taskId || "").trim();
    const sessionKey = (options?.sessionKey || "").trim();
    if (!taskId && !sessionKey) {
        return {
            name: "session-path",
            status: "skip",
            message: "session/path probe 缺少 taskId 或 sessionKey",
            fixHint: "使用 msgcode probe session_path --task-id <tkNNNN> --workspace <dir> 或 --session-key <key>",
        };
    }

    const eventsPath = getDefaultRunEventsPath();
    if (!existsSync(eventsPath)) {
        return {
            name: "session-path",
            status: "skip",
            message: "run-events.jsonl 不存在，无法构建 session path",
            fixHint: `检查 ${eventsPath}`,
        };
    }

    const records = await readRunEvents(eventsPath);
    const filtered = records.filter((record) => {
        if (workspacePath && record.workspacePath !== workspacePath) return false;
        if (taskId && record.taskId !== taskId) return false;
        if (sessionKey && record.sessionKey !== sessionKey) return false;
        return true;
    });

    if (filtered.length === 0) {
        return {
            name: "session-path",
            status: "skip",
            message: "未找到匹配 taskId/sessionKey 的 run events",
            fixHint: "确认 taskId 或 sessionKey 是否写入 run events",
        };
    }

    const { sessionKey: latestSessionKey, events } = pickLatestSession(filtered);
    const effectiveTaskId = resolveEffectiveTaskId(events, taskId);
    const actual = buildActualPath(events, workspacePath, effectiveTaskId);
    const expected = buildExpectedPath(events, workspacePath, effectiveTaskId);
    const diff = buildStageDiff(actual, expected);

    return {
        name: "session-path",
        status: diff.missingSteps.length > 0 || diff.orderMismatch.length > 0 ? "warning" : "pass",
        message: `session/path ${latestSessionKey}: ${actual.join(" -> ")}`,
        details: {
            sessionKey: latestSessionKey,
            taskId: effectiveTaskId || undefined,
            eventsPath,
            actualPath: actual,
            expectedPath: expected,
            diff,
        },
    };
}

//////// 读取与筛选

async function readRunEvents(eventsPath: string): Promise<RunEventRecord[]> {
    const raw = await readFile(eventsPath, "utf8");
    const lines = raw.split("\n");
    const records: RunEventRecord[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
            const parsed = JSON.parse(trimmed) as RunEventRecord;
            if (parsed && parsed.sessionKey) {
                records.push(parsed);
            }
        } catch {
            // 忽略坏行
        }
    }
    return records;
}

function pickLatestSession(records: RunEventRecord[]): { sessionKey: string; events: RunEventRecord[] } {
    const buckets = new Map<string, RunEventRecord[]>();
    for (const record of records) {
        if (!record.sessionKey) continue;
        const existing = buckets.get(record.sessionKey);
        if (existing) {
            existing.push(record);
        } else {
            buckets.set(record.sessionKey, [record]);
        }
    }

    let selectedKey = "";
    let selectedEvents: RunEventRecord[] = [];
    let selectedTimestamp = -1;
    for (const [sessionKey, events] of buckets) {
        const maxTimestamp = events.reduce((max, event) => Math.max(max, event.timestamp || 0), 0);
        if (maxTimestamp > selectedTimestamp) {
            selectedTimestamp = maxTimestamp;
            selectedKey = sessionKey;
            selectedEvents = events;
        }
    }

    return { sessionKey: selectedKey || "unknown", events: selectedEvents };
}

function resolveEffectiveTaskId(events: RunEventRecord[], taskId: string): string {
    if (taskId) {
        return taskId;
    }

    const sorted = events.slice().sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
        const candidate = (sorted[index]?.taskId || "").trim();
        if (candidate) {
            return candidate;
        }
    }

    return "";
}

//////// 路径构建

function buildActualPath(events: RunEventRecord[], workspacePath: string, taskId: string): SessionStage[] {
    const stages: SessionStage[] = [];
    const pushStage = (stage: SessionStage) => {
        if (!stages.includes(stage)) {
            stages.push(stage);
        }
    };

    let terminalStage: SessionStage | null = null;
    const sorted = events.slice().sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    for (const event of sorted) {
        if (event.type === "run:start") pushStage("交流");
        if (event.type === "run:tool") pushStage("实施");
        if (event.type === "run:error") {
            terminalStage = "失败";
        }
        if (event.type === "run:end") {
            if (event.status === "failed") {
                terminalStage = "失败";
            } else {
                terminalStage = "提交";
            }
        }
    }

    const evidence = workspacePath ? readTaskEvidence(workspacePath, taskId) : null;
    if (evidence) {
        pushStage("验证");
        if (!evidence.ok) {
            terminalStage = "失败";
        }
    }

    if (terminalStage) {
        pushStage(terminalStage);
    }

    return stages;
}

function buildExpectedPath(events: RunEventRecord[], workspacePath: string, taskId: string): SessionStage[] {
    const expected: SessionStage[] = ["交流", "实施"];
    const evidence = workspacePath ? readTaskEvidence(workspacePath, taskId) : null;
    if (evidence) {
        expected.push("验证");
    }

    const hasFailure = events.some((event) => event.type === "run:error" || event.status === "failed");
    if (hasFailure || (evidence && !evidence.ok)) {
        expected.push("失败");
    } else {
        expected.push("提交");
    }

    return expected;
}

function buildStageDiff(actual: SessionStage[], expected: SessionStage[]): StageDiff {
    const missingSteps = expected.filter((step) => !actual.includes(step));
    const extraSteps = actual.filter((step) => !expected.includes(step));
    const orderMismatch: SessionStage[] = [];

    let lastIndex = -1;
    for (const step of actual) {
        const index = expected.indexOf(step);
        if (index === -1) continue;
        if (index < lastIndex) {
            if (!orderMismatch.includes(step)) {
                orderMismatch.push(step);
            }
        } else {
            lastIndex = index;
        }
    }

    return {
        actual,
        expected,
        missingSteps,
        extraSteps,
        orderMismatch,
    };
}
