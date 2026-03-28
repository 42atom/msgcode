import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const TEST_DIR = path.join(os.tmpdir(), `msgcode-settings-${process.pid}-${Math.random().toString(16).slice(2)}`);

async function rmDirSafe(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true });
}

describe("P7-TK0411: global settings json truth", () => {
  beforeEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = TEST_DIR;
    await rmDirSafe(TEST_DIR);
  });

  afterEach(async () => {
    delete process.env.MSGCODE_CONFIG_DIR;
    await rmDirSafe(TEST_DIR);
  });

  it("缺 settings.json 时返回稳定默认值", async () => {
    const { readSettings } = await import("../src/config/settings.js");

    const settings = await readSettings();
    expect(settings.appearance.theme).toBe("system");
    expect(settings.appearance.density).toBe("standard");
    expect(settings.notifications.completionPolicy).toBe("unfocused-only");
    expect(settings.input.longTextSendKey).toBe("cmd-enter");
    expect(settings.window.preventSleepWhileRunning).toBe(false);
  });

  it("patchSettings 不应抹掉同级其它字段", async () => {
    const { patchSettings, readSettings } = await import("../src/config/settings.js");

    await patchSettings({
      appearance: {
        theme: "dark",
        density: "compact",
      },
      notifications: {
        soundEnabled: false,
      },
    });

    await patchSettings({
      appearance: {
        motionEnabled: false,
      },
    });

    const settings = await readSettings();
    expect(settings.appearance.theme).toBe("dark");
    expect(settings.appearance.density).toBe("compact");
    expect(settings.appearance.motionEnabled).toBe(false);
    expect(settings.notifications.soundEnabled).toBe(false);
  });

  it("getSettingsPath 应直接指向可排错的单文件真相", async () => {
    const { getSettingsPath, patchSettings } = await import("../src/config/settings.js");

    await patchSettings({
      input: {
        enterToSend: false,
      },
    });

    const settingsPath = getSettingsPath();
    expect(settingsPath).toBe(path.join(TEST_DIR, "settings.json"));

    const persisted = JSON.parse(await fs.readFile(settingsPath, "utf-8"));
    expect(persisted.input.enterToSend).toBe(false);
  });
});
