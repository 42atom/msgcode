import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { resolveOwnerConfig } from "./user-config.js";

export interface OwnerEnvConfig {
  ownerOnlyInGroup: boolean;
  ownerIdentifiers: string[];
  primaryOwnerIds: {
    imessage: string[];
    feishu: string[];
    telegram: string[];
    discord: string[];
  };
}

export function readOwnerEnvConfig(options?: { isTest?: boolean }): OwnerEnvConfig {
  ensureEnvBootstrapped();
  const isTest = !!options?.isTest;
  if (isTest) {
    return {
      ownerOnlyInGroup: false,
      ownerIdentifiers: ["test@example.com"],
      primaryOwnerIds: {
        imessage: [],
        feishu: ["ou_test_primary_owner"],
        telegram: [],
        discord: [],
      },
    };
  }
  return resolveOwnerConfig();
}
