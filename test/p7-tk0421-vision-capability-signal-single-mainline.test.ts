import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("tk0421: auto vision capability signal single mainline", () => {
  const previousAutoVision = process.env.AUTO_VISION;

  afterEach(() => {
    if (previousAutoVision === undefined) {
      delete process.env.AUTO_VISION;
      return;
    }
    process.env.AUTO_VISION = previousAutoVision;
  });

  it("AUTO_VISION 关闭时应明确为自动图片预处理关闭，而不是全局 vision 不可用", async () => {
    process.env.AUTO_VISION = "0";

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-tk0421-"));
    const imagePath = path.join(tmpDir, "report.png");
    fs.writeFileSync(imagePath, "fake-image", "utf-8");

    const { processAttachment } = await import(`../src/media/pipeline.js?case=tk0421-${Date.now()}`);

    const result = await processAttachment(
      imagePath,
      { filename: "report.png", mime: "image/png" },
      tmpDir,
    );

    expect(result.derived).toMatchObject({
      kind: "vision",
      status: "unavailable",
      reason: "自动图片预处理未启用；不影响后续手动 vision 调用",
    });
  });
});
