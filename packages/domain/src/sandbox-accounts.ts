import { idNumberCheckDigit } from "./worker-registration.js";

/**
 * Free test accounts for an environment with test sign-in on (trial period since 2026-12-02).
 * Unlike the six role accounts their level is not checked, so an administrator may appoint them to anything.
 * Staff start as workers on the demo project; newcomers belong nowhere and wait for an invitation code.
 */
export type SandboxAccount = {
  readonly code: string;
  readonly name: string;
  readonly phone: string;
  readonly joined: boolean;
};

const NUMERALS: readonly string[] = [
  "一", "二", "三", "四", "五", "六", "七", "八", "九", "十",
  "十一", "十二", "十三", "十四", "十五",
];

const twoDigits = (value: number): string => String(value).padStart(2, "0");

const accounts = (
  count: number,
  code: string,
  name: string,
  phonePrefix: string,
  joined: boolean,
): readonly SandboxAccount[] =>
  Array.from({ length: count }, (_, index) => ({
    code: `${code}-${twoDigits(index + 1)}`,
    name: `${name}${NUMERALS[index]}`,
    phone: `${phonePrefix}${twoDigits(index + 1)}`,
    joined,
  }));

export const SANDBOX_ACCOUNTS: readonly SandboxAccount[] = [
  ...accounts(15, "staff", "员工", "139000000", true),
  ...accounts(5, "newcomer", "新人", "139000001", false),
];

export const sandboxAccount = (code: string): SandboxAccount | undefined =>
  SANDBOX_ACCOUNTS.find((account) => account.code === code);

/** A made-up resident ID number that passes the check: Beijing Dongcheng, born on the index-th of January 1990. */
export const syntheticIdNumber = (index: number): string => {
  const first17: string = `110101199001${twoDigits(index)}001`;
  return `${first17}${idNumberCheckDigit(first17)}`;
};
