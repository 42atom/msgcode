import { ensureEnvBootstrapped } from "./env-bootstrap.js";

export interface GroupConfig {
  chatId: string;
  projectDir?: string;
  botType?: string;
}

function parseGroupConfig(value: string): GroupConfig {
  const parts = value.split(":");
  return {
    chatId: parts[0],
    projectDir: parts[1],
    botType: parts[2],
  };
}

export function readGroupRoutesFromEnv(): Map<string, GroupConfig> {
  ensureEnvBootstrapped();
  const routes = new Map<string, GroupConfig>();

  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GROUP_") && value) {
      const name = key.replace("GROUP_", "").toLowerCase();
      routes.set(name, parseGroupConfig(value));
    }
  }

  return routes;
}
