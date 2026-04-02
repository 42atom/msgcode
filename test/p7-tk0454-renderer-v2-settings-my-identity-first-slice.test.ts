import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runPatchSettingsIdentity } from "../src/electron/main.js";
import { createThreadSurfaceIpcWhitelist } from "../src/electron/preload.js";
import { installThreadSurfaceBridge } from "../src/electron/preload.cts";
import { buildIdentityDraft, buildIdentityPatchRequest } from "../src/renderer-v2/src/lib/settings/my-identity-form.js";
import { readSettingsIdentitySurface } from "../src/runtime/settings-identity-surface.js";
import {
  createThreadSurfaceBridge,
  getPatchSettingsIdentityChannel,
} from "../src/electron/thread-surface-bridge.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-settings-identity-"));
}

describe("tk0454: renderer-v2 settings my identity first slice", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;

  afterEach(async () => {
    if (typeof originalConfigDir === "string") {
      process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    } else {
      delete process.env.MSGCODE_CONFIG_DIR;
    }
    if (typeof originalBootstrapped === "string") {
      process.env.MSGCODE_ENV_BOOTSTRAPPED = originalBootstrapped;
    } else {
      delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    }
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("writes owner identifiers and primary ids back through runtime_global.json truth", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    const result = await runPatchSettingsIdentity({
      owner: {
        identifiers: ["owner@example.com", "+86 13800138000"],
        primaryIds: {
          feishu: ["ou_owner"],
          telegram: ["tg_owner"],
          discord: ["discord_owner"],
          imessage: ["imessage_owner"],
        },
      },
    });

    const persistedPath = path.join(configDir, "runtime_global.json");
    const persisted = JSON.parse(await fs.readFile(persistedPath, "utf8"));

    expect(result.runtimeGlobal.path).toBe(persistedPath);
    expect(result.runtimeGlobal.exists).toBe(true);
    expect(result.runtimeGlobal.source).toBe("runtime_global.json");
    expect(result.runtimeGlobal.data.security.owner.identifiers).toEqual(["owner@example.com", "+86 13800138000"]);
    expect(result.runtimeGlobal.data.security.owner.primaryIds.feishu).toEqual(["ou_owner"]);
    expect(result.runtimeGlobal.data.security.owner.primaryIds.telegram).toEqual(["tg_owner"]);
    expect(result.runtimeGlobal.data.security.owner.primaryIds.discord).toEqual(["discord_owner"]);
    expect(result.runtimeGlobal.data.security.owner.primaryIds.imessage).toEqual(["imessage_owner"]);
    expect(persisted.security.owner.identifiers).toEqual(["owner@example.com", "+86 13800138000"]);
    expect(persisted.security.owner.primaryIds.feishu).toEqual(["ou_owner"]);
    expect(persisted.security.owner.primaryIds.telegram).toEqual(["tg_owner"]);
    expect(persisted.security.owner.primaryIds.discord).toEqual(["discord_owner"]);
    expect(persisted.security.owner.primaryIds.imessage).toEqual(["imessage_owner"]);
  });

  it("rejects unsupported identity fields loudly", async () => {
    await expect(runPatchSettingsIdentity({
      owner: {
        identifiers: ["owner@example.com"],
        unknown: true,
      },
    } as never)).rejects.toThrow("Unsupported settings identity owner field: unknown");

    await expect(runPatchSettingsIdentity({
      owner: {
        primaryIds: {
          slack: ["u_123"],
        },
      },
    } as never)).rejects.toThrow("Unsupported owner.primaryIds field: slack");

    await expect(runPatchSettingsIdentity({
      owner: {
        identifiers: ["owner-a@example.com", "owner-b@example.com"],
      },
    } as never)).rejects.toThrow("owner.identifiers 只允许一个邮箱");

    await expect(runPatchSettingsIdentity({
      owner: {
        identifiers: ["ou_legacy_owner"],
      },
    } as never)).rejects.toThrow("owner.identifiers 只允许邮箱或手机");
  });

  it("routes identity patch through the thread-surface bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const bridge = createThreadSurfaceBridge({
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { ok: true };
      },
    });

    await expect(bridge.patchSettingsIdentity({
      owner: {
        primaryIds: {
          feishu: ["ou_owner"],
        },
      },
    })).resolves.toEqual({ ok: true });

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-patch-settings-identity",
        request: {
          owner: {
            primaryIds: {
              feishu: ["ou_owner"],
            },
          },
        },
      },
    ]);
  });

  it("whitelists the identity patch invoke channel", async () => {
    const calls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push(channel);
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getPatchSettingsIdentityChannel(), {
      owner: {
        identifiers: ["owner@example.com"],
      },
    });

    expect(calls).toEqual([getPatchSettingsIdentityChannel()]);
  });

  it("exposes patchSettingsIdentity from the preload bootstrap bridge", async () => {
    const exposed: Array<{ name: string; api: unknown }> = [];
    const invoked: Array<{ channel: string; request: unknown }> = [];

    installThreadSurfaceBridge({
      contextBridge: {
        exposeInMainWorld(name, api) {
          exposed.push({ name, api });
        },
      },
      ipcRenderer: {
        invoke(channel, request) {
          invoked.push({ channel, request });
          return Promise.resolve({ ok: true });
        },
        on() {},
        off() {},
      },
    });

    const bridgeApi = exposed[0]?.api as {
      patchSettingsIdentity(request: unknown): Promise<unknown>;
    };
    await bridgeApi.patchSettingsIdentity({
      owner: {
        primaryIds: {
          feishu: ["ou_owner"],
        },
      },
    });

    expect(invoked).toEqual([
      {
        channel: getPatchSettingsIdentityChannel(),
        request: {
          owner: {
            primaryIds: {
              feishu: ["ou_owner"],
            },
          },
        },
      },
    ]);
  });

  it("keeps the my-identity page on the bridge side of the boundary", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/my-identity/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('from "$lib/bridge.js"');
    expect(source).toContain("bridge.patchSettingsIdentity");
    expect(source).toContain("邮箱");
    expect(source).toContain("手机");
    expect(source).toContain("iMessage（邮箱 / 手机）");
    expect(source).toContain('type="email"');
    expect(source).toContain('type="text"');
    expect(source).toContain("textToPrimaryIdList");
    expect(source).toContain("buildIdentityDraft");
    expect(source).toContain("buildIdentityPatchRequest");
    expect(source).not.toContain("runtime_global.json");
    expect(source).not.toContain("/runtime/");
  });

  it("adds my-identity as a dedicated global settings page", async () => {
    const layoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte");
    const source = await fs.readFile(layoutPath, "utf8");

    expect(source).toContain('{ label: "我的身份", routeId: "/settings/my-identity"');
    expect(source).not.toContain('{ label: "联系人"');
  });

  it("builds the exact identity patch payload after editing the draft", async () => {
    const draft = buildIdentityDraft({
      identifiers: ["legacy@example.com", "+8613800138000"],
      primaryIds: {
        feishu: ["ou_legacy"],
      },
    });

    const nextDraft = {
      ...draft,
      email: "owner@example.com",
      phone: "+8613811111111",
      primaryIds: {
        ...draft.primaryIds,
        feishu: ["ou_owner"],
        imessage: ["owner@me.com"],
      },
    };

    expect(buildIdentityPatchRequest(nextDraft)).toEqual({
      owner: {
        identifiers: ["owner@example.com", "+8613811111111"],
        primaryIds: {
          imessage: ["owner@me.com"],
          feishu: ["ou_owner"],
          telegram: [],
          discord: [],
        },
      },
    });
  });

  it("warns loudly before save when legacy identifiers exceed the new single email and phone truth", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    await runPatchSettingsIdentity({
      owner: {
        identifiers: ["owner@example.com", "+8613800138000"],
      },
    });

    const runtimeGlobalPath = path.join(configDir, "runtime_global.json");
    const runtimeGlobal = JSON.parse(await fs.readFile(runtimeGlobalPath, "utf8"));
    runtimeGlobal.security.owner.identifiers = [
      "owner@example.com",
      "backup@example.com",
      "+8613800138000",
      "ou_legacy_owner",
    ];
    await fs.writeFile(runtimeGlobalPath, `${JSON.stringify(runtimeGlobal, null, 2)}\n`, "utf8");

    const envelope = await readSettingsIdentitySurface();

    expect(envelope.warnings).toEqual([
      expect.objectContaining({
        code: "SETTINGS_IDENTITY_OWNER_IDENTIFIERS_LEGACY_SHAPE",
      }),
    ]);
    expect(envelope.warnings[0]?.details).toEqual({
      duplicateEmails: ["backup@example.com"],
      duplicatePhones: [],
      invalid: ["ou_legacy_owner"],
    });
  });
});
