import {
  readAgentDefaultsConfig,
  resolveApiProviderRuntime,
  resolveLocalProviderRuntime,
  resolveProviderRecord,
  type ResolvedApiProviderRuntime,
  type ResolvedLocalProviderRuntime,
  type UserCapabilityCandidateRecord,
  type UserCapabilityPreferenceId,
  type UserProviderRecord,
} from "../config/user-config.js";

export type ResolvedCapabilityPreferenceId = "brain" | "vision";

export interface CapabilityPreferenceExecutionCandidate {
  capabilityId: ResolvedCapabilityPreferenceId;
  providerId: string;
  modelId: string;
  provider: UserProviderRecord;
  runtime: ResolvedApiProviderRuntime | ResolvedLocalProviderRuntime;
}

export interface CapabilityPreferencePlaceholderState {
  capabilityId: UserCapabilityPreferenceId;
  integrated: boolean;
  message?: string;
}

export class CapabilityPreferenceResolutionError extends Error {
  code: string;
  capabilityId: string;
  details: string[];

  constructor(
    message: string,
    code: string,
    capabilityId: string,
    details: string[] = [],
  ) {
    super(message);
    this.name = "CapabilityPreferenceResolutionError";
    this.code = code;
    this.capabilityId = capabilityId;
    this.details = details;
  }
}

function normalizeCapabilityId(value: string): ResolvedCapabilityPreferenceId {
  if (value === "brain" || value === "vision") {
    return value;
  }
  throw new Error(`暂不支持的 capabilityId: ${value}`);
}

function buildCapabilityErrorCode(capabilityId: ResolvedCapabilityPreferenceId): string {
  return `${capabilityId.toUpperCase()}_NO_AVAILABLE_CANDIDATE`;
}

function getCapabilityLabel(capabilityId: ResolvedCapabilityPreferenceId): string {
  return capabilityId === "brain" ? "大脑模型" : "视觉模型";
}

function readCapabilityCandidates(capabilityId: ResolvedCapabilityPreferenceId): UserCapabilityCandidateRecord[] {
  const config = readAgentDefaultsConfig();
  return config.capabilities?.[capabilityId]?.candidates ?? [];
}

function resolveCapabilityCandidateRuntime(
  capabilityId: ResolvedCapabilityPreferenceId,
  candidate: UserCapabilityCandidateRecord,
): CapabilityPreferenceExecutionCandidate {
  const provider = resolveProviderRecord(candidate.providerId);
  if (provider.enabled === false) {
    throw new Error("已关闭");
  }

  const configuredModel = provider.models?.[candidate.modelId];
  if (!configuredModel) {
    throw new Error("未配置");
  }
  if (configuredModel.enabled === false) {
    throw new Error("已关闭");
  }

  if (capabilityId === "vision" && provider.protocol !== "openai-compatible") {
    throw new Error("当前 provider 暂不支持视觉请求");
  }

  const runtime = provider.kind === "api"
    ? resolveApiProviderRuntime(provider.id)
    : resolveLocalProviderRuntime(provider.id);

  return {
    capabilityId,
    providerId: provider.id,
    modelId: candidate.modelId,
    provider,
    runtime,
  };
}

export function listCapabilityPreferenceCandidates(
  capabilityId: ResolvedCapabilityPreferenceId,
): CapabilityPreferenceExecutionCandidate[] {
  const details: string[] = [];
  const candidates = readCapabilityCandidates(capabilityId);
  const enabledCandidates = candidates.filter((candidate) => candidate.enabled !== false);

  if (enabledCandidates.length === 0) {
    throw new CapabilityPreferenceResolutionError(
      `${getCapabilityLabel(capabilityId)}未配置，请先在设置 > 能力偏好添加候选`,
      buildCapabilityErrorCode(capabilityId),
      capabilityId,
      ["未配置"],
    );
  }

  const resolved = enabledCandidates.flatMap((candidate) => {
    try {
      return [resolveCapabilityCandidateRuntime(capabilityId, candidate)];
    } catch (error) {
      details.push(`${candidate.providerId}/${candidate.modelId}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  });

  if (resolved.length === 0) {
    throw new CapabilityPreferenceResolutionError(
      `${getCapabilityLabel(capabilityId)}当前没有可用候选，请检查 provider / model / key`,
      buildCapabilityErrorCode(capabilityId),
      capabilityId,
      details.length > 0 ? details : ["未配置"],
    );
  }

  return resolved;
}

export function resolveCapabilityPreferenceCandidate(
  capabilityId: ResolvedCapabilityPreferenceId,
): CapabilityPreferenceExecutionCandidate {
  return listCapabilityPreferenceCandidates(capabilityId)[0];
}

export async function executeWithCapabilityCandidates<T>(params: {
  capabilityId: ResolvedCapabilityPreferenceId;
  run: (candidate: CapabilityPreferenceExecutionCandidate, attemptIndex: number) => Promise<T>;
}): Promise<T> {
  const capabilityId = normalizeCapabilityId(params.capabilityId);
  const candidates = listCapabilityPreferenceCandidates(capabilityId);
  const details: string[] = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    try {
      return await params.run(candidate, index);
    } catch (error) {
      details.push(`${candidate.providerId}/${candidate.modelId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  throw new CapabilityPreferenceResolutionError(
    `${getCapabilityLabel(capabilityId)}当前没有可用候选，请检查 provider / model / key`,
    buildCapabilityErrorCode(capabilityId),
    capabilityId,
    details,
  );
}

export function readCapabilityPreferencePlaceholderState(
  capabilityId: UserCapabilityPreferenceId,
): CapabilityPreferencePlaceholderState {
  if (capabilityId === "brain" || capabilityId === "vision") {
    return {
      capabilityId,
      integrated: true,
    };
  }
  return {
    capabilityId,
    integrated: false,
    message: "暂未接入 provider 主链",
  };
}
