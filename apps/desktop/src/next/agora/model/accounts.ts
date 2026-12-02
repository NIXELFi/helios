import type { Account } from "../../../modules/purchasing/finance/ledger";

/** `Team card 0041`: the name and the last four digits, when the name does not say them. */
export const accountName = (a: Pick<Account, "name" | "last4"> | undefined): string => (a ? `${a.name}${a.last4 && !a.name.includes(a.last4) ? ` ${a.last4}` : ""}` : "Unknown account");
