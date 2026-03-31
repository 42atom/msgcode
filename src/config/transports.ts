import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { resolveRuntimeGlobalConfig } from "./user-config.js";

export type RuntimeTransport = "feishu";

export function resolveDefaultTransports(env: NodeJS.ProcessEnv = process.env): RuntimeTransport[] {
  void env;
  return ["feishu"];
}

export function parseRuntimeTransports(env: NodeJS.ProcessEnv = process.env): RuntimeTransport[] {
  if (env === process.env) {
    ensureEnvBootstrapped();
  }
  const transports = resolveRuntimeGlobalConfig(env).transports
    .map((item) => item.toLowerCase())
    .filter(Boolean);
  if (transports.length === 0) {
    return resolveDefaultTransports(env);
  }
  const unsupported = transports.filter((it) => it !== "feishu");
  if (unsupported.length > 0) {
    throw new Error(
      `runtime_global.json.transports.enabled 已退役为 Feishu-only；请仅保留 feishu（收到: ${unsupported.join(", ")}）`
    );
  }

  return ["feishu"];
}
