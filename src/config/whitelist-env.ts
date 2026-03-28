import { ensureEnvBootstrapped } from "./env-bootstrap.js";

export interface WhitelistConfig {
  phones: string[];
  emails: string[];
}

function parsePhones(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(",").map((entry) => entry.trim()).filter(Boolean);
}

function parseEmails(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(",").map((entry) => entry.trim()).filter(Boolean);
}

export function readWhitelistEnv(options?: { isTest?: boolean }): WhitelistConfig {
  ensureEnvBootstrapped();
  const phones = parsePhones(process.env.MY_PHONE);
  const emails = parseEmails(process.env.MY_EMAIL);

  if (options?.isTest && phones.length === 0 && emails.length === 0) {
    return {
      phones: ["+10000000000"],
      emails: ["test@example.com"],
    };
  }

  return { phones, emails };
}

export function isIdentifierWhitelisted(
  identifier: string,
  whitelist: WhitelistConfig,
): boolean {
  for (const phone of whitelist.phones) {
    const normalizedPhone = phone.replace(/\D/g, "");
    const normalizedIdentifier = identifier.replace(/\D/g, "");
    if (normalizedIdentifier.includes(normalizedPhone) || normalizedPhone.includes(normalizedIdentifier)) {
      return true;
    }
  }

  for (const email of whitelist.emails) {
    if (identifier.toLowerCase() === email.toLowerCase()) {
      return true;
    }
  }

  return false;
}
