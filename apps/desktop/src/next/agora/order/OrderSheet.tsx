import { useRef, useState } from "react";
import { Button, DateField, RadioList, Sheet, TextArea, TextField, buttonOrder, cx, moneyText, plural } from "../../kit";
import { useBusy } from "../../shell";
import type { Item } from "../../../modules/purchasing/lib/api";
import { typedCents } from "../../../modules/purchasing/lib/money";
import { approvesInPerson } from "../../../modules/purchasing/lib/partRules";
import { MONEY_FIELDS, useOrderSplit } from "../../../modules/purchasing/lib/orderSplit";
import type { AgoraServices } from "../services";
import { errText, say } from "../act";
import { setUi } from "../ui";
import { Field, MoneyText } from "../parts/fields";

/** An order, or one cart's shipping and tax, spread over the parts in it to the cent. */
export function OrderSheet({ a, ids, asOrder }: { a: AgoraServices; ids: string[]; asOrder: boolean }) {
  // The parts as they were when it opened: a refresh must not change what is being typed.
  const [items] = useState<Item[]>(() => ids.map((i) => a.byId.get(i)).filter((i): i is Item => !!i));
  if (!items.length) return null;
  return <Body a={a} items={items} wantOrder={asOrder} />;
}

function Body({ a, items, wantOrder }: { a: AgoraServices; items: Item[]; wantOrder: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const close = () => setUi({ order: null });
  const s = useOrderSplit({
    client: a.client, items, canOrder: a.can.order && wantOrder, canOverride: a.can.override, vendorNames: a.pur.vendors.map((v) => v.name),
    reload: a.reload, say: (m, bad) => (bad ? setError(errText(new Error(m))) : say(m)), onClose: close,
  });
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  useBusy("agora:order", s.busy ? "An order is being recorded" : s.text || s.f.orderId ? "An order is not recorded yet" : null);
  const c = (k: (typeof MONEY_FIELDS)[number][0]) => (s.f[k].trim() ? typedCents(s.f[k]) : 0);
  const order = s.asOrder;
  const inPerson = order ? items.filter((i) => approvesInPerson(a.caps, i, "ORDERED")) : [];
  const already = order ? items.filter((i) => i.vendor_order_id && i.vendor_order_id !== s.f.orderId.trim()) : [];
  const why = a.off ?? (s.bad ? `${s.bad[1]} is not an amount` : order ? (!s.canMarkOrdered ? "Only approved parts can be ordered" : !s.f.orderId.trim() ? "Type the vendor's order number" : null) : c("shipping") || c("tax") || c("fees") || c("discount") ? null : "Type the shipping, tax or fees to spread");
  const act = <Button key="s" testId="order-save" busy={s.busy} why={why} onClick={() => { setError(null); void s.save(); }}>{order ? "Record order" : "Save the estimates"}</Button>;
  const sum = (f: (x: (typeof s.shares)[number]) => number) => s.shares.reduce((t, x) => t + f(x), 0);
  return (
    <Sheet
      title={order ? `Record an order of ${plural(items.length, "part")}` : `Spread shipping and tax over ${plural(items.length, "part")}`} width={860} onClose={() => !s.busy && close()}
      actions={<>
        {error && <span className="nx-danger nx-sp" role="alert">{error}</span>}
        {buttonOrder(act, <Button key="c" why={s.busy ? "Saving" : null} onClick={close}>Cancel</Button>)}
      </>}
    >
      <div className="nx-ag-os">
        <div className="nx-ag-ostop">
          <div className={cx("nx-ag-drop", over && "nx-on")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void s.readPdf(f); }}>
            <TextArea data-autofocus="" value={s.text} onChange={s.read} rows={7} maxRows={9} placeholder="Paste the order confirmation or the cart page. Or drop its PDF here." label="Order confirmation" />
            <div className="nx-ag-dropfoot"><Button small onClick={() => file.current?.click()}>Choose a PDF...</Button>{s.note && <span className="nx-q nx-s12">{s.note}</span>}</div>
            <input ref={file} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void s.readPdf(f); }} />
          </div>
          <div className="nx-ag-osf">
            <Field label="Order number"><TextField value={s.f.orderId} onChange={(orderId) => s.setF({ ...s.f, orderId })} label="Order number" /></Field>
            <Field label="Ordered on"><DateField value={s.f.date || null} onCommit={(d) => s.setF({ ...s.f, date: d ?? "" })} label="Ordered on" /></Field>
            {MONEY_FIELDS.map(([k, label]) => <Field key={k} label={label.replace(" / ", ", ")}><MoneyText value={s.f[k]} onChange={(v) => s.setF({ ...s.f, [k]: v })} label={label} /></Field>)}
          </div>
        </div>
        {s.mismatch && (
          <div className="nx-ag-osnote">
            <p>These parts add up to <b className="nx-b6">{moneyText(s.sumPrices)}</b> and the order's subtotal is <b className="nx-b6">{moneyText(s.totals.subtotal)}</b>.{!s.partOfCart ? ` That is more than the order: check these are the right parts. ${order ? "The order total is spread over them by price." : "Shipping and tax are spread over them by price."}` : !order ? " Each part keeps its price and gets its fraction of the shipping and tax." : ""}</p>
            {s.partOfCart && order && <RadioList label="The order" value={s.mode} onChange={s.setMode} options={[{ id: "whole", label: "This is everything in the order. Prices changed, so the whole total is spread." }, { id: "share", label: "The order had other things too. These get only their share." }]} />}
          </div>
        )}
        <div className="nx-ag-ost" role="table" aria-label="Shares">
          <div role="row" className="nx-ag-osr nx-ag-osh"><span>Part</span><span>Price</span><span>Tax and shipping</span><span>{order ? "Cost" : "New estimate"}</span></div>
          <div className="nx-ag-osrows nx-scroll">
            {s.shares.map((x) => { const i = items.find((y) => y.id === x.id)!; return <div key={x.id} role="row" className="nx-ag-osr"><span className="nx-cut"><span className="nx-q">{i.code}</span> {i.title}</span><span className="nx-num">{moneyText(x.price)}</span><span className="nx-num">{moneyText(x.extra)}</span><span className="nx-num nx-b6">{moneyText(x.total)}</span></div>; })}
          </div>
          <div role="row" className="nx-ag-osr nx-ag-osf2"><span className="nx-q">Together</span><span className="nx-num">{moneyText(sum((x) => x.price))}</span><span className="nx-num">{moneyText(sum((x) => x.extra))}</span><span className="nx-num nx-b6">{moneyText(sum((x) => x.total))}</span></div>
        </div>
        {a.can.order && (
          <div className="nx-ag-osopt">
            <RadioList label="Save as" value={order ? "order" : "est"} onChange={(v) => s.setAsOrder(v === "order")} options={[{ id: "order", label: "This is the order. Mark them ordered with these costs.", why: s.canMarkOrdered ? null : "Only approved parts can be marked ordered" }, { id: "est", label: "Estimates. Nothing is bought yet." }]} />
            {order && <div className="nx-ag-f2"><Field label="Paid with"><TextField value={s.payment} onChange={s.setPayment} label="Paid with" /></Field><Field label="Member who paid" optional><TextField value={s.paidBy} onChange={s.setPaidBy} label="Member who paid" /></Field></div>}
          </div>
        )}
        {inPerson.length > 0 && <p className="nx-b5">Not approved yet, so this approves {inPerson.map((i) => i.title).slice(0, 4).join(", ")}{inPerson.length > 4 ? ` and ${inPerson.length - 4} more` : ""} on your word.</p>}
        {already.length > 0 && <p className="nx-b5">{already.slice(0, 4).map((i) => `${i.title} has order ${i.vendor_order_id}`).join(", ")}. It will be replaced.</p>}
        {!order && s.waitingForApproval > 0 && <p className="nx-b5">{plural(s.waitingForApproval, "part")} waiting for votes: a new cost restarts {s.waitingForApproval === 1 ? "its" : "their"} approval.</p>}
      </div>
    </Sheet>
  );
}
