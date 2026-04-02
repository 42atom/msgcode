export interface IdentityDraft {
  email: string;
  phone: string;
  primaryIds: {
    imessage: string[];
    feishu: string[];
    telegram: string[];
    discord: string[];
  };
}

export interface IdentityOwnerValue {
  identifiers?: string[];
  primaryIds?: Partial<IdentityDraft["primaryIds"]>;
}

export const EMPTY_IDENTITY_DRAFT: IdentityDraft = {
  email: "",
  phone: "",
  primaryIds: {
    imessage: [],
    feishu: [],
    telegram: [],
    discord: [],
  },
};

function isEmailIdentifier(value: string): boolean {
  return value.includes("@");
}

function isPhoneIdentifier(value: string): boolean {
  return /\d/.test(value) && !isEmailIdentifier(value);
}

function getEmailIdentifier(list: string[]): string {
  return list.find((item) => isEmailIdentifier(item)) ?? "";
}

function getPhoneIdentifier(list: string[]): string {
  return list.find((item) => isPhoneIdentifier(item)) ?? "";
}

function clonePrimaryIds(value?: IdentityOwnerValue["primaryIds"]): IdentityDraft["primaryIds"] {
  return {
    imessage: [...(value?.imessage ?? [])],
    feishu: [...(value?.feishu ?? [])],
    telegram: [...(value?.telegram ?? [])],
    discord: [...(value?.discord ?? [])],
  };
}

export function buildIdentityDraft(owner?: IdentityOwnerValue | null): IdentityDraft {
  const identifiers = owner?.identifiers ?? [];
  return {
    email: getEmailIdentifier(identifiers),
    phone: getPhoneIdentifier(identifiers),
    primaryIds: clonePrimaryIds(owner?.primaryIds),
  };
}

export function buildOwnerIdentifiers(value: IdentityDraft): string[] {
  const email = value.email.trim();
  const phone = value.phone.trim();

  return [
    ...(email ? [email] : []),
    ...(phone ? [phone] : []),
  ];
}

export function buildIdentityPatchRequest(value: IdentityDraft) {
  return {
    owner: {
      identifiers: buildOwnerIdentifiers(value),
      primaryIds: clonePrimaryIds(value.primaryIds),
    },
  };
}
