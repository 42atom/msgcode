import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildLaunchAgentPlist,
  parseLaunchctlPrint,
  resolveDaemonCommandConfig,
  resolveLaunchAgentLabel,
} from "../src/runtime/launchd.js";

describe("runtime launchd helper", () => {
  it("应解析 launchctl print 的 pid 与退出信息", () => {
    const parsed = parseLaunchctlPrint(`
state = running
pid = 25309
last exit status = 1
last exit reason = crashed
`);

    expect(parsed.state).toBe("running");
    expect(parsed.pid).toBe(25309);
    expect(parsed.lastExitStatus).toBe(1);
    expect(parsed.lastExitReason).toBe("crashed");
  });

  it("应生成包含 KeepAlive/RunAtLoad 的 LaunchAgent plist", () => {
    const plist = buildLaunchAgentPlist({
      label: resolveLaunchAgentLabel(),
      programArguments: ["/opt/homebrew/bin/node", "/tmp/tsx.mjs", "/tmp/daemon.ts"],
      workingDirectory: "/Users/admin/GitProjects/msgcode",
      stdoutPath: "/Users/admin/.config/msgcode/log/daemon.stdout.log",
      stderrPath: "/Users/admin/.config/msgcode/log/daemon.stderr.log",
      environment: {
        LOG_CONSOLE: "false",
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
      },
    });

    expect(plist).toContain("<key>KeepAlive</key>");
    expect(plist).toContain("<true/>");
    expect(plist).toContain("<key>RunAtLoad</key>");
    expect(plist).toContain("ai.msgcode.daemon");
    expect(plist).toContain("/Users/admin/.config/msgcode/log/daemon.stdout.log");
    expect(plist).toContain("/Users/admin/.config/msgcode/log/daemon.stderr.log");
    expect(plist).toContain("<key>EnvironmentVariables</key>");
    expect(plist).toContain("<key>LOG_CONSOLE</key>");
  });

  it("开发态默认应回退到本地 tsx cli", () => {
    const config = resolveDaemonCommandConfig({
      ...process.env,
      PATH: "/opt/homebrew/bin:/usr/bin:/bin",
    });

    expect(config.programArguments[0]).toBe(process.env.npm_node_execpath ?? process.execPath);
    expect(config.programArguments[1]).toContain("/node_modules/tsx/dist/cli.mjs");
    expect(config.programArguments[2]).toContain("/src/daemon.ts");
    expect(config.workingDirectory).toContain("/msgcode");
    expect(config.environment.LOG_CONSOLE).toBe("false");
    expect(config.environment.MSGCODE_DAEMON_SUPERVISOR).toBe("launchd");
  });

  it("应在 launchd 守护环境中强制收口为 Feishu-only，并剥离 retired imsg env", () => {
    const config = resolveDaemonCommandConfig({
      ...process.env,
      PATH: "/opt/homebrew/bin:/usr/bin:/bin",
      MSGCODE_TRANSPORTS: "imsg,feishu",
      IMSG_PATH: "/tmp/imsg",
      IMSG_DB_PATH: "/tmp/chat.db",
    });

    expect(config.environment.MSGCODE_TRANSPORTS).toBe("feishu");
    expect(config.environment.MSGCODE_ENV_BOOTSTRAPPED).toBe("1");
    expect(config.environment.IMSG_PATH).toBeUndefined();
    expect(config.environment.IMSG_DB_PATH).toBeUndefined();
  });

  it("在 Electron 宿主下应优先使用 npm_node_execpath 作为 daemon 的 node 宿主", () => {
    const fakeNodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-launchd-node-"));
    const fakeNodePath = path.join(fakeNodeRoot, "node");
    fs.writeFileSync(fakeNodePath, "");

    try {
      const config = resolveDaemonCommandConfig({
        ...process.env,
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
        npm_node_execpath: fakeNodePath,
      });

      expect(config.programArguments[0]).toBe(fakeNodePath);
      expect(config.programArguments[1]).toContain("/node_modules/tsx/dist/cli.mjs");
      expect(config.programArguments[2]).toContain("/src/daemon.ts");
    } finally {
      fs.rmSync(fakeNodeRoot, { recursive: true, force: true });
    }
  });
});
