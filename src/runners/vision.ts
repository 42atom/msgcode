/**
 * msgcode: 图片理解 Runner（M4-IMG-P0）
 *
 * 职责：
 * - 调用本地视觉模型 OpenAI 兼容 API 理解图片
 * - 支持 heic/heif 转换（通过 sips）
 * - 输出 artifacts/vision/<digest>.txt
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { exec, execSync } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { logger } from "../logger/index.js";
import { getBranchModel } from "../config/workspace.js";
import {
  resolveApiProviderRuntime,
  resolveProviderRecord,
} from "../config/user-config.js";
import {
  resolveLocalBackendRuntime,
  resolveLocalVisionModel,
  type LocalBackendRuntime,
} from "../local-backend/registry.js";
import { executeWithCapabilityCandidates } from "../runtime/capability-preferences.js";
import {
  getModelServiceLeaseManager,
  createLocalModelReleaseAction,
  LOCAL_MODEL_LOAD_MAX_RETRIES,
  maybeReloadLocalModelAndRetry,
} from "../runtime/model-service-lease.js";

const execAsync = promisify(exec);

// ============================================
// 类型定义
// ============================================

export interface VisionOcrResult {
  /** 是否成功 */
  success: boolean;
  /** 图片理解结果路径 */
  textPath?: string;
  /** 文本预览（前 300 字） */
  textPreview?: string;
  /** 错误信息 */
  error?: string;
  /** 处理耗时（毫秒） */
  durationMs?: number;
  /** 使用的模型 ID */
  modelId?: string;
}

export interface VisionOcrOptions {
  /** 工作区路径 */
  workspacePath: string;
  /** 图片路径 */
  imagePath: string;
  /** 用户任务（交给视觉模型自行处理） */
  userQuery?: string;
  /** 模型 ID（可选，默认从配置读取） */
  modelId?: string;
  /** provider ID（可选，默认走当前本地视觉 provider） */
  providerId?: string;
  /** 超时时间（毫秒，默认 120000） */
  timeoutMs?: number;
  /** 最大文件大小（字节，默认 10MB） */
  maxBytes?: number;
}

// ============================================
// 常量
// ============================================

const VISION_TIMEOUT_MS = 120000;
const VISION_MAX_BYTES = 10485760; // 10MB
const MAX_IMAGE_DIMENSION = 2048; // 图片最大尺寸（宽或高）
const VISION_MAX_OUTPUT_TOKENS = 2048; // 详细表格/文字提取至少保留 2k 输出预算

type VisionRuntimeLike = Pick<
  LocalBackendRuntime,
  "id" | "baseUrl" | "apiKey" | "supportsModelLifecycle" | "modelsStatusPath"
>;

function resolveVisionRuntime(providerId?: string): VisionRuntimeLike {
  if (!providerId) {
    return resolveLocalBackendRuntime();
  }

  const provider = resolveProviderRecord(providerId);
  if (provider.kind === "local") {
    return resolveLocalBackendRuntime(provider.id);
  }

  const runtime = resolveApiProviderRuntime(provider.id);
  return {
    id: provider.id,
    baseUrl: runtime.baseUrl,
    apiKey: runtime.apiKey,
    supportsModelLifecycle: false,
    modelsStatusPath: undefined,
  };
}

function normalizeVisionQuery(userQuery: string): string {
  return userQuery.trim().replace(/\s+/g, " ").toLowerCase();
}

function buildVisionCachePath(visionDir: string, digest: string, userQuery: string): string {
  const normalizedQuery = normalizeVisionQuery(userQuery);

  // 兼容历史摘要缓存：无 query 仍沿用 <digest>.txt
  if (!normalizedQuery) {
    return join(visionDir, `${digest}.txt`);
  }

  // 查询态结果必须按图片 + 查询分开，避免摘要污染后续 OCR/表格提取。
  const queryHash = createHash("sha256").update(normalizedQuery).digest("hex").slice(0, 8);
  return join(visionDir, `${digest}.q-${queryHash}.txt`);
}

// ============================================
// 辅助函数
// ============================================

/**
 * 检查文件是否为 HEIC/HEIF 格式
 */
function isHeicFormat(filePath: string): boolean {
  const ext = filePath.toLowerCase().split(".").pop();
  return ext === "heic" || ext === "heif";
}

/**
 * 转换 HEIC 到 JPEG（使用 sips）
 */
async function convertHeicToJpeg(
  heicPath: string,
  outputDir: string,
  digest: string
): Promise<{ success: boolean; jpegPath?: string; error?: string }> {
  try {
    await execAsync(`mkdir -p "${outputDir}"`);

    const jpegPath = join(outputDir, `${digest}.jpg`);

    // 使用 sips 转换
    await execAsync(`sips -s format jpeg "${heicPath}" --out "${jpegPath}"`, {
      timeout: 30000,
    });

    if (!existsSync(jpegPath)) {
      return { success: false, error: "sips 转换失败，输出文件不存在" };
    }

    return { success: true, jpegPath };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 检查图片是否需要缩放（返回图片尺寸）
 */
function getImageDimensions(imagePath: string): { width: number; height: number } | null {
  try {
    const result = execSync(`sips -g pixelWidth -g pixelHeight "${imagePath}"`, {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "ignore"],
    });
    const match = result.match(/pixelWidth: (\d+)\s+pixelHeight: (\d+)/);
    if (match) {
      return {
        width: parseInt(match[1], 10),
        height: parseInt(match[2], 10),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 缩放大图片（使用 sips，保持宽高比）
 */
async function resizeLargeImage(
  imagePath: string,
  outputDir: string,
  digest: string
): Promise<{ success: boolean; resizedPath?: string; error?: string }> {
  try {
    await execAsync(`mkdir -p "${outputDir}"`);

    const resizedPath = join(outputDir, `${digest}_resized.jpg`);

    // 使用 sips 缩放到最大尺寸（保持宽高比）
    await execAsync(
      `sips --resampleWidthMax ${MAX_IMAGE_DIMENSION} --resampleHeightMax ${MAX_IMAGE_DIMENSION} "${imagePath}" --out "${resizedPath}"`,
      { timeout: 30000 }
    );

    if (!existsSync(resizedPath)) {
      return { success: false, error: "sips 缩放失败，输出文件不存在" };
    }

    return { success: true, resizedPath };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 读取图片并转换为 base64
 */
async function readImageAsBase64(imagePath: string): Promise<{ success: boolean; base64?: string; error?: string }> {
  try {
    const buffer = await readFile(imagePath);
    const base64 = buffer.toString("base64");
    return { success: true, base64 };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 获取 MIME 类型
 */
function getImageMimeType(filePath: string): string {
  const ext = filePath.toLowerCase().split(".").pop();
  const mimeMap: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    heic: "image/heic",
    heif: "image/heif",
  };
  return mimeMap[ext || ""] || "image/jpeg";
}

interface OmlxModelsStatusResponse {
  models?: Array<{
    id?: unknown;
    model_type?: unknown;
    engine_type?: unknown;
  }>;
}

/**
 * OMLX 视觉能力预检
 *
 * 原则：
 * - 只信 oMLX `/v1/models/status` 暴露的 `model_type`
 * - 只有 `model_type=vlm` 时才允许发图
 * - 不做名字猜测，不做静默 fallback
 */
async function ensureOmlxVisionModel(
  runtime: VisionRuntimeLike,
  modelId: string,
  timeoutMs: number
): Promise<{ success: true } | { success: false; error: string }> {
  if (runtime.id !== "omlx") {
    return { success: true };
  }

  if (!runtime.modelsStatusPath) {
    return {
      success: false,
      error: "当前 OMLX backend 未暴露 models/status 路径，无法确认视觉能力",
    };
  }

  const url = `${runtime.baseUrl.replace(/\/+$/, "")}${runtime.modelsStatusPath}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        ...(runtime.apiKey ? { Authorization: `Bearer ${runtime.apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(Math.min(timeoutMs, 15_000)),
    });

    if (!response.ok) {
      const errorText = await response.text();
      return {
        success: false,
        error: `OMLX 模型状态检查失败 (${response.status}): ${errorText.slice(0, 200)}`,
      };
    }

    const payload = await response.json() as OmlxModelsStatusResponse;
    const models = Array.isArray(payload.models) ? payload.models : [];
    const current = models.find((item) => typeof item?.id === "string" && item.id === modelId);

    if (!current) {
      return {
        success: false,
        error: `当前 OMLX 视觉模型 ${modelId} 未出现在 /v1/models/status 中；请使用模型目录名，并确认该模型已被 oMLX 发现`,
      };
    }

    const modelType = typeof current.model_type === "string" ? current.model_type : "";
    if (modelType !== "vlm") {
      return {
        success: false,
        error: `当前 OMLX 模型 ${modelId} 的 model_type=${modelType || "unknown"}，不支持图片识别；请切换到 VLM，并单独配置 OMLX_VISION_MODEL`,
      };
    }

    logger.info("OMLX 视觉模型预检通过", {
      module: "vision",
      model: modelId,
      modelType,
      engineType: typeof current.engine_type === "string" ? current.engine_type : undefined,
    });

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: `OMLX 模型状态检查失败: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ============================================
// 本地视觉模型调用
// ============================================

/**
 * 调用本地视觉模型 OpenAI 兼容 API 进行图片理解（带重试机制）
 *
 * P0-3: 硬策略处理 content 为空的情况：
 * - 如果 content 为空但有 reasoning_content → 视为失败（不要用 reasoning 做 OCR 文本）
 *
 * 重试机制：
 * - 本地模型未加载 / 崩溃：最多 2 次触发 load 后重试
 * - 一般 5xx/连接错误：最多 2 次普通重试
 */
async function callLmStudioVisionOcr(
  runtime: VisionRuntimeLike,
  imagePath: string,
  mimeType: string,
  modelId: string,
  timeoutMs: number,
  userQuery?: string
): Promise<{ success: boolean; text?: string; error?: string; hasReasoningOnly?: boolean }> {
  const maxRetries = LOCAL_MODEL_LOAD_MAX_RETRIES;
  const retryDelays = [1000, 2000]; // 重试间隔：1秒、2秒

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = await callLmStudioVisionOcrOnce(runtime, imagePath, mimeType, modelId, timeoutMs, userQuery);

    if (result.success) {
      if (attempt > 0) {
        logger.info(`Vision API 重试成功`, {
          module: "vision",
          attempt,
        });
      }
      return result;
    }

    if (runtime.supportsModelLifecycle) {
      const reloaded = await maybeReloadLocalModelAndRetry({
        module: "vision",
        baseUrl: runtime.baseUrl,
        model: modelId,
        errorMessage: result.error || "",
        attempt,
        apiKey: runtime.apiKey,
        timeoutMs,
      });
      if (reloaded) {
        continue;
      }
    }

    // 检查是否是可重试的错误（5xx 服务器错误）
    const isRetryable = result.error?.includes("视觉模型 API 错误 (5") ||
                        result.error?.includes("503") ||
                        result.error?.includes("502") ||
                        result.error?.includes("500") ||
                        result.error?.includes("ECONNREFUSED") ||
                        result.error?.includes("ETIMEDOUT");

    if (!isRetryable || attempt >= maxRetries) {
      // 不可重试的错误，或已达到最大重试次数
      return result;
    }

    // 可重试，继续下一次尝试
    logger.warn(`Vision API 请求失败，准备重试`, {
      module: "vision",
      attempt,
      error: result.error,
    });
    await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]));
  }

  // 不应该到达这里
  return { success: false, error: "未知错误" };
}

/**
 * 单次 Vision API 调用（无重试）
 */
async function callLmStudioVisionOcrOnce(
  runtime: VisionRuntimeLike,
  imagePath: string,
  mimeType: string,
  modelId: string,
  timeoutMs: number,
  userQuery?: string
): Promise<{ success: boolean; text?: string; error?: string; hasReasoningOnly?: boolean }> {
  const baseUrl = runtime.baseUrl.replace(/\/+$/, "");
  const url = `${baseUrl}/v1/chat/completions`;

  // 读取图片并转换为 base64
  const imageResult = await readImageAsBase64(imagePath);
  if (!imageResult.success || !imageResult.base64) {
    return { success: false, error: `读取图片失败: ${imageResult.error}` };
  }

  const base64Image = imageResult.base64;
  const dataUrl = `data:${mimeType};base64,${base64Image}`;

  // 根据用户意图生成提示词：
  // - 无用户任务：只做一行图片摘要（自动预览）
  // - 有用户任务：把任务直接交给视觉模型，不再由系统裁成 OCR/摘要分叉
  let prompt = "";

  if (userQuery && userQuery.trim()) {
    // 用户已有明确任务时，不替主模型裁成一句话摘要，直接把任务交给视觉模型。
    prompt = [
      "请严格按用户要求处理这张图片。",
      `用户要求：${userQuery}`,
      "规则：",
      "1. 优先完成用户要求，不要擅自压缩成一句话摘要。",
      "2. 如果用户要求提取文字、表格、代码、界面文案或聊天内容，请尽量忠实输出可辨认原文，并保留原有结构。",
      "3. 如果部分内容看不清，请明确指出不确定位置，不要编造。",
      "4. 只有当用户明确要求概括、总结、描述时，才做摘要。",
    ].join("\n");
  } else {
    // 视觉模型 + 无提问：简洁描述图片内容
    prompt = "用一句话简洁描述这张图片的内容，不要分析、不要解释。";
  }

  const requestBody = {
    model: modelId,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: prompt,
          },
          {
            type: "image_url",
            image_url: {
              url: dataUrl,
            },
          },
        ],
      },
    ],
    temperature: 0,
    max_tokens: VISION_MAX_OUTPUT_TOKENS,
  };

  try {
    // DEBUG: 记录请求信息
    logger.info("Vision API 请求", {
      module: "vision",
      localBackend: runtime.id,
      model: modelId,
      promptLength: prompt.length,
      imageSize: base64Image.length,
      hasApiKey: !!runtime.apiKey,
    });

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(runtime.apiKey ? { "Authorization": `Bearer ${runtime.apiKey}` } : {}),
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      return { success: false, error: `视觉模型 API 错误 (${response.status}): ${errorText.slice(0, 200)}` };
    }

    const data = await response.json() as {
      choices?: Array<{
        message?: {
          content?: unknown;
          reasoning_content?: unknown;
        };
      }>;
    };
    const content = data.choices?.[0]?.message?.content;
    const reasoningContent = data.choices?.[0]?.message?.reasoning_content;

    // DEBUG: 记录响应信息
    logger.info("Vision API 响应", {
      module: "vision",
      localBackend: runtime.id,
      contentType: typeof content,
      contentLength: (typeof content === "string" ? content.length : 0),
      contentPreview: (typeof content === "string" ? content.slice(0, 100) : ""),
      hasReasoning: !!reasoningContent,
      reasoningLength: (typeof reasoningContent === "string" ? reasoningContent.length : 0),
      hasChoices: !!data.choices,
    });

    // P0-3: 硬策略处理 content 为空
    if (content && typeof content === "string" && content.trim()) {
      // 有 content：直接使用
      return { success: true, text: content.trim() };
    }

    // content 为空或未定义
    if (reasoningContent && typeof reasoningContent === "string") {
      // P0-3: 只有 reasoning_content，说明模型被截断/未完成
      logger.warn("Vision API 只返回 reasoning content，未返回最终答案（视为失败）", {
        module: "vision",
        model: modelId,
        reasoningLength: reasoningContent.length,
      });
      // 返回特殊标记，触发 fallback
      return { success: false, error: "模型只输出 reasoning content，被截断/未完成", hasReasoningOnly: true };
    }

    // 既没有 content 也没有 reasoning_content
    return { success: false, error: "视觉模型未返回文本内容" };
  } catch (error) {
    logger.error("Vision API 调用异常", {
      module: "vision",
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// ============================================
// 主入口
// ============================================

/**
 * 执行图片理解
 *
 * @param options OCR 选项
 * @returns OCR 结果
 */
export async function runVision(options: VisionOcrOptions): Promise<VisionOcrResult> {
  if (!options.modelId) {
    return await executeWithCapabilityCandidates({
      capabilityId: "vision",
      run: async (candidate) => {
        const result = await runVision({
          ...options,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
        });
        if (!result.success) {
          throw new Error(result.error || "vision failed");
        }
        return result;
      },
    });
  }

  const startTime = Date.now();
  const result: VisionOcrResult = { success: false };

  const {
    workspacePath,
    imagePath,
    timeoutMs = parseInt(process.env.VISION_TIMEOUT_MS || String(VISION_TIMEOUT_MS), 10),
    maxBytes = parseInt(process.env.VISION_MAX_BYTES || String(VISION_MAX_BYTES), 10),
  } = options;

  const visionRuntime = resolveVisionRuntime(options.providerId);
  const localRuntime = !options.providerId || resolveProviderRecord(options.providerId).kind === "local"
    ? resolveLocalBackendRuntime(options.providerId)
    : null;
  const configuredVisionModel = await getBranchModel(workspacePath, "local", "vision");
  const modelId = options.modelId
    || configuredVisionModel
    || (localRuntime ? resolveLocalVisionModel(localRuntime, "huihui-glm-4.6v-flash-abliterated-mlx") : "");
  const modelBaseUrl = visionRuntime.baseUrl.replace(/\/+$/, "");
  const modelServiceLease = getModelServiceLeaseManager();
  const modelServiceName = `vision:${visionRuntime.id}:${modelId}`;
  const releaseAction = visionRuntime.supportsModelLifecycle
    ? createLocalModelReleaseAction({
        baseUrl: modelBaseUrl,
        model: modelId,
        apiKey: visionRuntime.apiKey,
        timeoutMs: 10_000,
      })
    : undefined;
  const userQuery = (options.userQuery || "").trim();

  // 1. 检查文件存在
  if (!existsSync(imagePath)) {
    result.error = `图片文件不存在: ${imagePath}`;
    return result;
  }

  // 1.5 OMLX 必须先确认当前模型真的是 VLM，避免图片误送到文本模型。
  const visionCapability = await ensureOmlxVisionModel(visionRuntime, modelId, timeoutMs);
  if (!visionCapability.success) {
    result.error = visionCapability.error;
    return result;
  }

  // 2. 检查文件大小
  const stats = await readFile(imagePath);
  if (stats.length > maxBytes) {
    result.error = `图片过大 (${(stats.length / 1024 / 1024).toFixed(1)}MB > ${(maxBytes / 1024 / 1024).toFixed(1)}MB)`;
    return result;
  }

  // 3. HEIC/HEIF 转换
  let actualImagePath = imagePath;
  if (isHeicFormat(imagePath)) {
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256");
    const buffer = await readFile(imagePath);
    hash.update(buffer);
    const digest = hash.digest("hex").slice(0, 12);

    const visionInputDir = join(workspacePath, "artifacts", "vision", "input");
    const convertResult = await convertHeicToJpeg(imagePath, visionInputDir, digest);

    if (!convertResult.success || !convertResult.jpegPath) {
      result.error = `HEIC 转换失败: ${convertResult.error}`;
      return result;
    }

    actualImagePath = convertResult.jpegPath;
  }

  // 3.5 检查并缩放大图片（避免高分辨率图片导致 API 问题）
  const dimensions = getImageDimensions(actualImagePath);
  if (dimensions && (dimensions.width > MAX_IMAGE_DIMENSION || dimensions.height > MAX_IMAGE_DIMENSION)) {
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256");
    const buffer = await readFile(actualImagePath);
    hash.update(buffer);
    const digest = hash.digest("hex").slice(0, 12);

    const visionInputDir = join(workspacePath, "artifacts", "vision", "input");
    const resizeResult = await resizeLargeImage(actualImagePath, visionInputDir, digest);

    if (resizeResult.success && resizeResult.resizedPath) {
      actualImagePath = resizeResult.resizedPath;
      logger.info("图片已缩放", {
        module: "vision",
        originalSize: `${dimensions.width}x${dimensions.height}`,
        maxSize: MAX_IMAGE_DIMENSION,
      });
    }
    // 缩放失败不阻塞，继续使用原图
  }

  // 4. 获取 MIME 类型
  const mimeType = getImageMimeType(actualImagePath);

  // 5. 计算 digest（用于输出文件名）
  const hash = createHash("sha256");
  const imageBuffer = await readFile(actualImagePath);
  hash.update(imageBuffer);
  const digest = hash.digest("hex").slice(0, 12);

  // 6. 检查是否已有结果（去重）
  const visionDir = join(workspacePath, "artifacts", "vision");
  const existingPath = buildVisionCachePath(visionDir, digest, userQuery);
  logger.info("vision 请求已收口", {
    module: "vision",
    hasUserQuery: userQuery.length > 0,
    userQueryChars: userQuery.length,
    cacheKind: userQuery.length > 0 ? "query" : "summary",
    cachePath: existingPath,
  });

  if (existsSync(existingPath)) {
    const existingText = await readFile(existingPath, "utf-8");
    result.success = true;
    result.textPath = existingPath;
    result.textPreview = existingText.slice(0, 300);
    result.durationMs = Date.now() - startTime;
    result.modelId = modelId;
    return result;
  }

  // 7. 调用本地视觉模型 API
  const ocrResult = await modelServiceLease.withService(
    modelServiceName,
    async () => callLmStudioVisionOcr(visionRuntime, actualImagePath, mimeType, modelId, timeoutMs, options.userQuery),
    releaseAction
  );

  if (!ocrResult.success || !ocrResult.text) {
    result.error = ocrResult.error || "识别失败";
    return result;
  }

  // 8. 保存 OCR 结果
  const { mkdir } = await import("node:fs/promises");
  await mkdir(visionDir, { recursive: true });

  const { writeFile } = await import("node:fs/promises");
  await writeFile(existingPath, ocrResult.text, "utf-8");

  result.success = true;
  result.textPath = existingPath;
  result.textPreview = ocrResult.text.slice(0, 300);
  result.durationMs = Date.now() - startTime;
  result.modelId = modelId;

  return result;
}
