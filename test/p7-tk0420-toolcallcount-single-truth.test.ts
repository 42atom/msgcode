import { describe, expect, it } from "bun:test";

describe("tk0420: action journal tool count single truth", () => {
  it("只统计 act 阶段并生成同口径 toolSequence", async () => {
    const {
      buildActionJournalToolSequence,
      countActionJournalActs,
    } = await import("../src/agent-backend/types.js");

    const actionJournal = [
      { phase: "plan", tool: "none", ok: true },
      { phase: "act", tool: "vision", ok: true },
      { phase: "verify", tool: "vision", ok: true },
      { phase: "act", tool: "read_file", ok: false },
      { phase: "report", tool: "read_file", ok: true },
    ];

    expect(countActionJournalActs(actionJournal)).toBe(2);
    expect(buildActionJournalToolSequence(actionJournal)).toBe("ok:vision -> fail:read_file");
  });
});
