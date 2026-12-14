# Provider & Channel 数据结构参考

## ChatWise

**App 路径：** `/Applications/ChatWise.app`
**资源文件：** `/Applications/ChatWise.app/Contents/Resources/app.asar`
**解压后：** `/tmp/chatwise_asar/`

### 预置 Provider（13个）

文件：`/tmp/chatwise_asar/out/client/_app/immutable/chunks/BwozLPkm.js`

```typescript
// P 数组
const P = [
  { id: "openai",     name: "OpenAI",         checkStatus: true },
  { id: "codex",      name: "OpenAI Codex" },
  { id: "anthropic",  name: "Anthropic" },
  { id: "googleai",   name: "Google AI" },
  { id: "groq",       name: "Groq",            checkStatus: true },
  { id: "copilot",    name: "GitHub Copilot" },
  { id: "deepseek",   name: "DeepSeek",        checkStatus: true },
  { id: "ollama",     name: "Ollama" },
  { id: "xai",        name: "xAI" },
  { id: "pplx",       name: "Perplexity" },
  { id: "azure",      name: "Azure OpenAI" },
  { id: "mistral",    name: "Mistral" },
  { id: "together",   name: "Together",         allowCustomModels: true },
  { id: "openrouter", name: "OpenRouter",       allowCustomModels: true },
]
```

### 内置 Custom Provider（26个）

文件：`/tmp/chatwise_asar/out/client/_app/immutable/chunks/BwozLPkm.js`

```typescript
// L 数组
const L = [
  { id: "cus_baseten",         name: "Baseten",          type: "baseten",       baseUrl: "https://inference.baseten.co/v1" },
  { id: "cus_siliconflow",     name: "SiliconFlow",      type: "siliconflow",   baseUrl: "https://api.siliconflow.cn/v1" },
  { id: "cus_lmstudio",         name: "LM Studio",        type: "lmstudio",      baseUrl: "http://localhost:1234/v1" },
  { id: "cus_deepbricks",       name: "Deepbricks",       baseUrl: "https://api.deepbricks.ai/v1" },
  { id: "cus_fireworks",        name: "Fireworks",        type: "fireworks",     baseUrl: "https://api.fireworks.ai/inference/v1" },
  { id: "cus_aliyun",           name: "Aliyun",           type: "aliyun",        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { id: "cus_alibaba_coding_plan", name: "Alibaba Coding Plan", type: "alibaba_coding_plan", baseUrl: "https://coding.dashscope.aliyuncs.com/v1" },
  { id: "cus_volcengine",       name: "Volcengine",       type: "volcengine",    baseUrl: "https://ark.cn-beijing.volces.com/api/v3", models: [...] },
  { id: "cus_bedrock",          name: "Amazon Bedrock",   type: "bedrock",       baseUrl: "", models: [/*含 Claude/Amazon Nova/AI21/Cohere/Llama/Mistral */] },
  { id: "cus_aihubmix",         name: "AiHubMix",         type: "aihubmix",      baseUrl: "https://aihubmix.com/v1" },
  { id: "cus_github_models",     name: "GitHub Models",    type: "github_models", baseUrl: "" },
  { id: "cus_kimi",             name: "Kimi",             type: "kimi",          baseUrl: "https://api.moonshot.cn/v1" },
  { id: "cus_zhipu",            name: "ZhiPu",            type: "zhipu",         baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
  { id: "cus_302ai",            name: "302.AI",           type: "302ai",         baseUrl: "https://api.302.ai/v1" },
  { id: "cus_cerebras",         name: "Cerebras",         type: "cerebras",      baseUrl: "https://api.cerebras.ai/v1" },
  { id: "cus_hyperbolic",       name: "Hyperbolic",       type: "hyperbolic",    baseUrl: "https://api.hyperbolic.xyz/v1" },
  { id: "cus_poe",              name: "Poe",              type: "poe",           baseUrl: "https://api.poe.com/v1" },
  { id: "cus_vercel",           name: "Vercel",           type: "vercel",        baseUrl: "https://ai-gateway.vercel.sh/v1/" },
  { id: "cus_zai",              name: "Z.ai",             type: "zai",           baseUrl: "https://api.z.ai/api/paas/v4" },
  { id: "cus_minimax",          name: "MiniMax",          type: "minimax",       baseUrl: "https://api.minimax.io/anthropic/v1" },
  { id: "cus_vertex",           name: "Vertex AI",        type: "vertex",        baseUrl: "" },
  { id: "cus_huggingface",      name: "Hugging Face",     type: "huggingface",   baseUrl: "https://router.huggingface.co/v1" },
  { id: "cus_opencode_zen",     name: "OpenCode Zen",     type: "opencode_zen",  baseUrl: "https://opencode.ai/zen/v1" },
  { id: "cus_opencode_go",      name: "OpenCode Go",      type: "opencode_go",   baseUrl: "https://opencode.ai/zen/go/v1" },
  { id: "cus_kimi_for_coding",  name: "Kimi for Coding",  type: "kimi_for_coding", baseUrl: "https://api.kimi.com/coding/v1" },
]
```

### ChatWise 模型数据结构

```typescript
interface ChatWiseModel {
  id: string;           // "openrouter-meta-llama3-2-90b-instruct-v1:0"
  modelId: string;      // API 层用的 model ID
  modelName: string;    // 展示名称
  type: "chat";
  contextLength: number;
  imageInput?: boolean;
  isReasoningModel?: boolean;
  supportReasoningEffort?: boolean;
  canDisableReasoning?: boolean;
  maxOutput?: number;
  description?: string;
  capabilities?: {
    fileInput?: string[];   // [".jpg", ".png", ".jpeg"]
    reasoning?: boolean;
    reasoningEffort?: boolean;
    canDisableReasoning?: boolean;
  };
  price?: {
    input: number;   // price per 1M tokens
    output: number;
  };
}
```

### ChatWise Provider URL 解析

```typescript
// V 函数 - 根据 provider type 构建 API URL 和 headers
V = (settings, provider) => {
  switch(provider.type) {
    case "openai":    url = settings.openai_api_url || "https://api.openai.com/v1"
    case "anthropic": url = settings.anthropic_api_url || "https://api.anthropic.com/v1"
    case "googleai":  url = settings.googleai_api_url || "https://generativelanguage.googleapis.com/v1beta"
    case "groq":      url = settings.groq_api_url
    case "openrouter":url = settings.openrouter_api_url || "https://openrouter.ai/api/v1"
    case "deepseek":  url = settings.deepseek_api_url
    case "mistral":   url = settings.mistral_api_url || "https://api.mistral.ai"
    case "xai":       url = settings.xai_api_url
    case "pplx":      url = settings.pplx_api_url || "https://api.perplexity.ai"
    // custom providers 用各自的 baseUrl
  }
}
```

---

## Alma

**数据库路径：** `~/Library/Application Support/alma/chat_threads.db`
**App 路径：** `/Applications/Alma.app`
**Skills 目录：** `/Applications/Alma.app/Contents/Resources/bundled-skills/`
**配置路径：** `~/.config/alma/`

### SQLite Schema

#### channel_mappings — 外部 channel 到内部 thread 的映射

```sql
CREATE TABLE channel_mappings (
  id                  TEXT PRIMARY KEY,
  platform            TEXT NOT NULL,       -- "telegram", "discord" 等
  external_chat_id    TEXT NOT NULL,       -- 外部 channel/group 的 ID
  external_user_id    TEXT NOT NULL,       -- 外部用户 ID
  thread_id           TEXT NOT NULL,       -- 关联的内部 thread (引用 chat_threads.id)
  is_active           INTEGER DEFAULT 1,   -- 1=激活, 0=停用
  created_at          TEXT NOT NULL,       -- ISO timestamp
  updated_at          TEXT NOT NULL
);
```

#### skills — 已安装并启用的 skill 列表

```sql
CREATE TABLE skills (
  id          TEXT PRIMARY KEY,
  path        TEXT NOT NULL,       -- skill 路径，如 "bundled-skills/telegram"
  enabled     INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL
);
```

#### plugins — 第三方插件

```sql
CREATE TABLE plugins (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  version         TEXT NOT NULL,
  description     TEXT NOT NULL,
  author          TEXT NOT NULL,
  icon            TEXT,
  source          TEXT NOT NULL,    -- "bundled" | "marketplace" | "local"
  source_path     TEXT NOT NULL,
  manifest        TEXT NOT NULL,    -- 完整 manifest JSON
  enabled         INTEGER NOT NULL DEFAULT 1,
  settings        TEXT NOT NULL DEFAULT '{}',
  installed_at    TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  install_url     TEXT
);
```

#### chat_threads — 被 channel 引用的 thread

```sql
CREATE TABLE chat_threads (
  id                      TEXT PRIMARY KEY,
  title                   TEXT NOT NULL,
  model                   TEXT,              -- 格式: "providerId:modelId"
  is_generating           BOOLEAN DEFAULT FALSE,
  reasoning_effort        TEXT DEFAULT 'medium',
  metadata                TEXT NOT NULL,    -- JSON
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  skill_ids               TEXT,             -- JSON 数组
  tools                   TEXT,             -- 工具配置
  is_favorited            INTEGER DEFAULT 0,
  is_incognito            INTEGER DEFAULT 0,
  enable_artifacts        INTEGER DEFAULT 0,
  workspace_id            TEXT,
  prompt_app_id           TEXT,
  parent_thread_id        TEXT,
  is_favorite_pinned      INTEGER DEFAULT 0,
  favorite_pinned_order   INTEGER
);
```

#### providers — 模型提供商

```sql
CREATE TABLE providers (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  type                  TEXT NOT NULL,    -- "openai" | "anthropic" | "google" | ...
  api_key               TEXT NOT NULL,
  models                TEXT NOT NULL,    -- JSON 数组，启用的模型
  base_url              TEXT,
  api_version            TEXT,
  enabled                BOOLEAN NOT NULL DEFAULT 1,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  is_response_api        INTEGER DEFAULT 0,
  acp_command           TEXT,
  acp_args              TEXT,
  acp_mcp_server_ids    TEXT,
  acp_auth_method_id     TEXT,
  acp_api_provider_id    TEXT,
  acp_model_mapping      TEXT,            -- JSON: { defaultModel?, opusModel?, sonnetModel?, haikuModel?, subagentModel? }
  available_models       TEXT NOT NULL DEFAULT '[]',
  use_max_completion_tokens INTEGER DEFAULT 0,
  api_format             TEXT,
  copilot_account_id     TEXT,
  custom_headers         TEXT
);
```

### Alma Provider Types

**来源：** `~/.config/alma/api-spec.md`

```
openai | anthropic | google | aihubmix | openrouter |
deepseek | copilot | azure | moonshot | custom |
acp | claude-subscription | zai-coding-plan
```

### Alma 模型数据结构

```typescript
interface AlmaProviderModel {
  id: string;           // "provider-id:gpt-4o"
  name: string;
  capabilities?: {
    vision?: boolean;
    imageOutput?: boolean;
    functionCalling?: boolean;
    functionCallingViaXml?: boolean;
    jsonMode?: boolean;
    streaming?: boolean;
    reasoning?: boolean;
    contextWindow?: number;
    maxOutputTokens?: number;
  };
  isManual?: boolean;
  providerOptions?: Record<string, any>;
}
```

### Alma Skill Channel 实现

每个 channel skill（如 telegram、discord）是一个目录，包含 `SKILL.md`。
实际运行时通过 skill-hub 加载，存储在 `bundled-skills/` 下。

当前内置 skills：
- `browser`, `discord`, `file-manager`, `image-gen`, `memory-management`, `music-gen`, `music-listener`, `notebook`, `plan-mode`, `reactions`, `scheduler`, `screenshot`, `self-management`, `self-reflection`, `selfie`, `send-file`, `skill-hub`, `skill-search`, `system-info`, `tasks`, `telegram`, `thread-management`, `todo`, `travel`, `twitter-media`, `video-reader`, `voice`, `web-fetch`, `web-search`, `xiaohongshu-cli`

---

## 对比总结

| 维度 | ChatWise | Alma |
|------|----------|------|
| Provider 存储 | 编译到 JS bundle (BwozLPkm.js) | 数据库 + api-spec |
| 自定义 Provider | 26 个内置 cus_*，支持 allowCustomModels | 通过 POST /api/providers 动态创建 |
| Channel 映射 | 无 channel 概念，纯聚合模型 | channel_mappings 表，外部 channel <-> thread |
| Model 存储 | 运行时从各 provider API 拉取 | 模型信息在 providers.models JSON 字段 |
| Skill/Plugin | 无 | skills 表 + plugins 表 |
| 配置文件 | ~/.config/alma/ | ~/Library/Application Support/ChatWise/Preferences |
