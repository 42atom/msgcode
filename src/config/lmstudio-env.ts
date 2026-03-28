import { ensureEnvBootstrapped } from "./env-bootstrap.js";

function trimEnv(value: string | undefined): string | undefined {
  const normalized = (value || "").trim();
  return normalized || undefined;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  const normalized = trimEnv(value);
  if (!normalized) {
    return undefined;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }

  return Math.floor(parsed);
}

export interface LmstudioEnvConfig {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  timeoutMs?: number;
  maxTokens?: number;
  visionModel?: string;
  embeddingModel?: string;
}

export function readLmstudioEnvConfig(env: NodeJS.ProcessEnv = process.env): LmstudioEnvConfig {
  if (env === process.env) {
    ensureEnvBootstrapped();
  }
  return {
    baseUrl: trimEnv(env.LMSTUDIO_BASE_URL),
    model: trimEnv(env.LMSTUDIO_MODEL),
    apiKey: trimEnv(env.LMSTUDIO_API_KEY),
    timeoutMs: parsePositiveInt(env.LMSTUDIO_TIMEOUT_MS),
    maxTokens: parsePositiveInt(env.LMSTUDIO_MAX_TOKENS),
    visionModel: trimEnv(env.LMSTUDIO_VISION_MODEL),
    embeddingModel: trimEnv(env.LMSTUDIO_EMBEDDING_MODEL),
  };
}
