import { Command, Section, moneyText } from "../../kit";
import { itemCost, type Item } from "../../../modules/purchasing/lib/api";
import { groupOrders, orderKey } from "../../../modules/purchasing/lib/orders";
import type { AgoraServices } from "../services";
import { setUi, openLine } from "../ui";
import { Tile, Two } from "../parts/bits";
import { kindIcon, nowText } from "../model/words";

/** The rest of the order this part came in. */
export function OrderBlock({ a, item }: { a: AgoraServices; item: Item }) {
  const o = groupOrders(a.pur.items).find((x) => x.key === orderKey(item));
  if (!o || o.items.length < 2) return null;
  const ids = o.items.map((i) => i.id);
  return (
    <Section title={o.ref ? `Order ${o.ref}` : "Order"} count={o.items.length} className="nx-ag-sec" command={<><Command why={a.off} onClick={() => openLine({ kind: "tracking", ids })}>Add tracking...</Command><Command why={a.off} onClick={() => setUi({ order: { ids, asOrder: true } })}>Costs...</Command></>}>
      {o.items.map((i) => <div key={i.id} className="nx-ag-lr"><Tile icon={kindIcon(i.title)} /><Two a={i.title} b={nowText(i, a.pur.approvals, a.rule)} /><span className="nx-num">{moneyText(itemCost(i))}</span></div>)}
    </Section>
  );
}
