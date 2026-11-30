import { IconFileInvoice, IconMail, IconPackage, IconMessage, IconTable } from "@tabler/icons-react";
import { Command, dateText, moneyText } from "../../kit";
import type { Evidence } from "../../../modules/purchasing/finance/discrepancies";
import { Tile, Two } from "../parts/bits";

const ICON = { invoice: IconFileInvoice, email: IconMail, request: IconPackage, slack: IconMessage, airtable: IconTable } as const;
const KIND = { invoice: "Invoice", email: "Email", request: "Part", slack: "Message", airtable: "Airtable" } as const;

/** An invoice, an email or a part that explains a charge. It never adds money. */
export function EvidenceRow({ e, label, onAct, onOpen, why, busy }: { e: Evidence; label: string; onAct: () => void; onOpen?: () => void; why?: string | null; busy?: boolean }) {
  const name = e.kind === "request" ? e.items.trim() || e.source_file : e.vendor ?? (e.items.trim() || "No vendor");
  return (
    <div className="nx-ag-ev">
      <Tile icon={ICON[e.kind]} />
      <Two a={name} b={[KIND[e.kind], e.kind === "request" ? e.source_file : e.order_ref, e.date && dateText(e.date)].filter(Boolean).join(", ")} />
      <span className="nx-num nx-ag-evm">{moneyText(e.total_cents)}<span className="nx-ag-eva">{onOpen && <Command onClick={onOpen}>Open</Command>}<Command why={why} busy={busy} onClick={onAct}>{label}</Command></span></span>
    </div>
  );
}
