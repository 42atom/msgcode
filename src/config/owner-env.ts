import { ensureEnvBootstrapped } from "./env-bootstrap.js";

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function parseBool(value: string | undefined): boolean {
  if (!value) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parsePrimaryOwnerIdsByChannel(
  channel: "IMESSAGE" | "FEISHU" | "TELEGRAM" | "DISCORD",
): string[] {
  return parseCsv(process.env[`MSGCODE_PRIMARY_OWNER_${channel}_IDS`]);
}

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

  return {
    ownerOnlyInGroup: parseBool(process.env.MSGCODE_OWNER_ONLY_IN_GROUP),
    ownerIdentifiers: parseCsv(process.env.MSGCODE_OWNER),
    primaryOwnerIds: {
      imessage: parsePrimaryOwnerIdsByChannel("IMESSAGE"),
      feishu: parsePrimaryOwnerIdsByChannel("FEISHU"),
      telegram: parsePrimaryOwnerIdsByChannel("TELEGRAM"),
      discord: parsePrimaryOwnerIdsByChannel("DISCORD"),
    },
  };
}
