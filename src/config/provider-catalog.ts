import { fileURLToPath } from "node:url";

export type ProviderKind = "api" | "local";
export type ProviderProtocol = "openai-compatible" | "anthropic-compatible";

export interface ProviderCatalogModelSeed {
  id: string;
  name?: string;
}

export interface ProviderCatalogEntry {
  id: string;
  name: string;
  kind: ProviderKind;
  protocol: ProviderProtocol;
  baseUrl: string;
  builtin: boolean;
  custom: boolean;
  icon: string;
}

type ProviderApiPathStyle = "openai-v1" | "paas-v4";

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: "openai",
    name: "OpenAI",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com",
    builtin: true,
    custom: false,
    icon: "ai-line",
  },
  {
    id: "kimi",
    name: "Kimi",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.moonshot.cn",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "minimax",
    name: "MiniMax Token Plan",
    kind: "api",
    protocol: "anthropic-compatible",
    baseUrl: "https://api.minimaxi.com/anthropic",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "minimax-api",
    name: "MiniMax API Key",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.minimaxi.com",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.deepseek.com",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.siliconflow.cn",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "fireworks",
    name: "Fireworks",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.fireworks.ai/inference",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.cerebras.ai",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://router.huggingface.co",
    builtin: true,
    custom: false,
    icon: "ai-line",
  },
  {
    id: "vercel",
    name: "Vercel AI Gateway",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://ai-gateway.vercel.sh",
    builtin: true,
    custom: false,
    icon: "link-line",
  },
  {
    id: "zhipu",
    name: "智谱",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "zhipu-coding",
    name: "智谱 Coding",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    builtin: true,
    custom: false,
    icon: "brain-line",
  },
  {
    id: "z-ai",
    name: "Z.AI",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.z.ai/api/paas/v4",
    builtin: true,
    custom: false,
    icon: "ai-line",
  },
  {
    id: "z-ai-coding",
    name: "Z.AI Coding",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    builtin: true,
    custom: false,
    icon: "ai-line",
  },
  {
    id: "openai-compatible",
    name: "OpenAI Compatible",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "",
    builtin: false,
    custom: false,
    icon: "link-line",
  },
  {
    id: "anthropic-compatible",
    name: "Anthropic Compatible",
    kind: "api",
    protocol: "anthropic-compatible",
    baseUrl: "",
    builtin: false,
    custom: false,
    icon: "link-line",
  },
  {
    id: "custom-api",
    name: "自定义 Provider",
    kind: "api",
    protocol: "openai-compatible",
    baseUrl: "",
    builtin: false,
    custom: true,
    icon: "edit-line",
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    kind: "local",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:1234",
    builtin: true,
    custom: false,
    icon: "docker-model",
  },
  {
    id: "omlx",
    name: "OMLX",
    kind: "local",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:8000",
    builtin: true,
    custom: false,
    icon: "docker-model",
  },
  {
    id: "openai-compatible-local",
    name: "OpenAI Compatible",
    kind: "local",
    protocol: "openai-compatible",
    baseUrl: "",
    builtin: false,
    custom: false,
    icon: "link-line",
  },
  {
    id: "custom-local",
    name: "自定义 Provider",
    kind: "local",
    protocol: "openai-compatible",
    baseUrl: "",
    builtin: false,
    custom: true,
    icon: "edit-line",
  },
];

const DEFAULT_PROVIDER_FALLBACKS: Record<string, string> = {
  openai: "gpt-5.4",
  minimax: "MiniMax-M2.7",
  "minimax-api": "MiniMax-M2.7",
  deepseek: "deepseek-chat",
  lmstudio: "auto",
  omlx: "auto",
};

const PROVIDER_MODEL_SEEDS: Record<string, ProviderCatalogModelSeed[]> = {
  openai: [
    { id: "gpt-5.4", name: "GPT-5.4" },
    { id: "gpt-4.1-mini", name: "GPT-4.1 Mini" },
  ],
  minimax: [
    { id: "MiniMax-M2.7", name: "MiniMax-M2.7" },
  ],
  "minimax-api": [
    { id: "MiniMax-M2.7", name: "MiniMax-M2.7" },
  ],
  deepseek: [
    { id: "deepseek-chat", name: "DeepSeek Chat" },
    { id: "deepseek-reasoner", name: "DeepSeek Reasoner" },
  ],
};

export function getProviderCatalogPath(): string {
  return fileURLToPath(import.meta.url);
}

export function listProviderCatalog(kind?: ProviderKind): ProviderCatalogEntry[] {
  if (!kind) {
    return [...PROVIDER_CATALOG];
  }
  return PROVIDER_CATALOG.filter((entry) => entry.kind === kind);
}

export function getProviderCatalogEntry(entryId: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.id === entryId);
}

export function resolveProviderDefaultFallbackModel(params: {
  providerId: string;
  kind: ProviderKind;
}): string {
  const resolved = findProviderDefaultFallbackModel(params);
  if (resolved) {
    return resolved;
  }
  throw new Error(`provider ${params.providerId} 缺少默认 fallback text model`);
}

export function findProviderDefaultFallbackModel(params: {
  providerId: string;
  kind: ProviderKind;
}): string | undefined {
  const explicit = DEFAULT_PROVIDER_FALLBACKS[params.providerId];
  if (explicit) {
    return explicit;
  }
  if (params.kind === "local") {
    return "auto";
  }
  return undefined;
}

export function listProviderCatalogModelSeeds(providerId: string): ProviderCatalogModelSeed[] {
  return [...(PROVIDER_MODEL_SEEDS[providerId] ?? [])];
}

export function resolveProviderModelsListPath(params: {
  providerId: string;
  kind: ProviderKind;
  protocol: ProviderProtocol;
  baseUrl?: string;
}): string {
  if (params.kind !== "local") {
    if (resolveProviderApiPathStyle(params.baseUrl) === "paas-v4") {
      return "/models";
    }
    return "/v1/models";
  }
  if (params.providerId === "lmstudio") {
    return "/api/v1/models";
  }
  if (params.providerId === "omlx") {
    return "/v1/models";
  }
  return params.protocol === "openai-compatible" ? "/v1/models" : "/v1/models";
}

export function resolveProviderChatCompletionsPath(params: {
  kind: ProviderKind;
  protocol: ProviderProtocol;
  baseUrl?: string;
}): string {
  if (params.kind !== "api") {
    return "/v1/chat/completions";
  }
  if (params.protocol !== "openai-compatible") {
    return "/v1/messages";
  }
  if (resolveProviderApiPathStyle(params.baseUrl) === "paas-v4") {
    return "/chat/completions";
  }
  return "/v1/chat/completions";
}

function resolveProviderApiPathStyle(rawBaseUrl?: string): ProviderApiPathStyle {
  const normalized = String(rawBaseUrl ?? "").trim().replace(/\/+$/, "").toLowerCase();
  if (/\/api\/(?:coding\/)?paas\/v4$/.test(normalized)) {
    return "paas-v4";
  }
  return "openai-v1";
}
