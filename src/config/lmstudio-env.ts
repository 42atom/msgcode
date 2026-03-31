import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { resolveLmstudioRuntimeConfig } from "./user-config.js";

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
  const runtime = resolveLmstudioRuntimeConfig(env);
  return {
    baseUrl: runtime.baseUrl,
    model: runtime.model,
    apiKey: runtime.apiKey,
    timeoutMs: runtime.timeoutMs,
    maxTokens: runtime.maxTokens,
    visionModel: runtime.visionModel,
    embeddingModel: runtime.embeddingModel,
  };
}
