import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readSettings } from "../src/config/settings.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0467-"));
}

describe("tk0467: renderer-v2 i18n foundation mainline", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;
  const originalLang = process.env.LANG;
  const originalLcAll = process.env.LC_ALL;
  const originalLcMessages = process.env.LC_MESSAGES;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    process.env.MSGCODE_ENV_BOOTSTRAPPED = originalBootstrapped;
    process.env.LANG = originalLang;
    process.env.LC_ALL = originalLcAll;
    process.env.LC_MESSAGES = originalLcMessages;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("defaults to zh or en from the system locale when settings.json is absent", async () => {
    const zhRoot = await makeTempRoot();
    const enRoot = await makeTempRoot();
    tempRoots.push(zhRoot, enRoot);

    process.env.MSGCODE_CONFIG_DIR = path.join(zhRoot, "config");
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    process.env.LC_ALL = "";
    process.env.LC_MESSAGES = "";
    process.env.LANG = "zh_CN.UTF-8";
    await expect(readSettings()).resolves.toMatchObject({ language: "zh" });

    process.env.MSGCODE_CONFIG_DIR = path.join(enRoot, "config");
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    process.env.LC_ALL = "";
    process.env.LC_MESSAGES = "";
    process.env.LANG = "en_US.UTF-8";
    await expect(readSettings()).resolves.toMatchObject({ language: "en" });
  });

  it("keeps renderer-v2 on a thin shared dictionary instead of scattered page literals", async () => {
    const dictionaryPath = path.join(process.cwd(), "src/renderer-v2/src/lib/i18n.svelte.ts");
    const settingsPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+page.svelte");
    const settingsLayoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte");
    const mainPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");

    const [dictionarySource, settingsPageSource, settingsLayoutSource, mainPageSource] = await Promise.all([
      fs.readFile(dictionaryPath, "utf8"),
      fs.readFile(settingsPagePath, "utf8"),
      fs.readFile(settingsLayoutPath, "utf8"),
      fs.readFile(mainPagePath, "utf8"),
    ]);

    expect(dictionarySource).toContain('const DICTIONARY = {');
    expect(dictionarySource).toContain('"settings.field.language"');
    expect(dictionarySource).toContain('"main.composer.send"');
    expect(settingsPageSource).toContain('from "$lib/i18n.svelte.js"');
    expect(settingsPageSource).toContain("updateLanguage");
    expect(settingsPageSource).toContain("syncRendererLanguage(data?.language)");
    expect(settingsPageSource).toContain("await applyPatch({ language: general.language })");
    expect(settingsLayoutSource).toContain('from "$lib/i18n.svelte.js"');
    expect(settingsLayoutSource).toContain("t(item.labelKey)");
    expect(mainPageSource).toContain('from "$lib/i18n.svelte.js"');
    expect(mainPageSource).toContain('syncRendererLanguage(settingsEnvelope?.data?.settings?.data?.language);');
    expect(mainPageSource).toContain('placeholder={t("main.composer.placeholder")}');
    expect(mainPageSource).toContain('{t("main.runtime.connected")}');
  });
});
