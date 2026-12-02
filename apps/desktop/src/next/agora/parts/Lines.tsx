import { useState } from "react";
import { ConfirmDialog, DateField, Popup, ReachLine, TextField, moneyText, plural, writeDraft } from "../../kit";
import { STATUS_LABEL, addTracking, deleteItems, detectCarrier, itemCost, moveItems, setStatus, subteamsOfCar, trackingUrl, undoOrder, type Item } from "../../../modules/purchasing/lib/api";
import { approvesInPerson } from "../../../modules/purchasing/lib/partRules";
import { countingVotes } from "../../../modules/purchasing/lib/queue";
import { shippedMessage } from "../../../modules/purchasing/lib/orders";
import { useAgora, type AgoraServices } from "../services";
import { act, say } from "../act";
import { copyText } from "../verbs";
import { setUi, useUi, type Line } from "../ui";

const names = (xs: readonly Item[], max = 3) => xs.slice(0, max).map((i) => i.title).join(", ") + (xs.length > max ? ` and ${xs.length - max} more` : "");
const close = () => setUi({ line: null });

/** The open line, where the parts it is about are shown. */
export function Lines({ ids }: { ids: readonly string[] }) {
  const a = useAgora();
  const { line } = useUi();
  if (!a || !line || line.kind === "payback" || !ids.length || !line.ids.every((x) => ids.includes(x))) return null;
  const xs = line.ids.map((i) => a.byId.get(i)).filter((i): i is Item => !!i);
  if (!xs.length) return null;
  return <One key={line.kind + line.ids.join()} a={a} line={line} xs={xs} />;
}

function useRun(xs: readonly Item[]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    const r = await act(xs.map((i) => i.id), fn, { done, quiet: true });
    setBusy(false);
    if (r === true) { say(done); close(); } else setError(r);
    return r === true;
  };
  return { busy, error, run };
}

function One({ a, line, xs }: { a: AgoraServices; line: Exclude<Line, { kind: "payback" }>; xs: Item[] }) {
  const { busy, error, run } = useRun(xs);
  const ids = xs.map((i) => i.id);
  const sum = xs.reduce((s, i) => s + itemCost(i), 0);
  const what = xs.length === 1 ? <b className="nx-b6">{xs[0]!.title}</b> : <b className="nx-b6">{plural(xs.length, "part")}</b>;
  const money = sum ? `, ${moneyText(sum)}` : "";
  const list = xs.length > 1 ? <span className="nx-q nx-s12 nx-block">{names(xs, 6)}</span> : null;
  const unpriced = xs.filter((i) => !itemCost(i));
  const common = { busy, error, onClose: close, why: a.off };
  /** Sent: the words were for this one time. */
  const sent = (key: string) => (ok: boolean) => { if (ok) writeDraft(key, ""); };
  const inPerson = (to: Parameters<typeof approvesInPerson>[2]) => xs.filter((i) => approvesInPerson(a.caps, i, to));

  switch (line.kind) {
    case "send":
      return (
        <ReachLine {...common} commit="Send" testId="send-request" onCommit={() => void run(() => setStatus(a.client, ids, "READY"), xs.length === 1 ? `${xs[0]!.title} is waiting for votes.` : `${xs.length} parts are waiting for votes.`)}>
          {what}{money}. {a.rule.required === 1 ? "One exec" : `${a.rule.required === 2 ? "Two" : a.rule.required} execs`} must approve. Every exec is told.
          {list}
          {unpriced.length > 0 && <span className="nx-q nx-s12 nx-block">No price yet: {names(unpriced)}.</span>}
        </ReachLine>
      );
    case "takeback": {
      const votes = xs.reduce((n, i) => n + countingVotes(i, a.pur.approvals, a.rule).length, 0);
      return (
        <ReachLine {...common} commit="Take it back" onCommit={() => void run(() => setStatus(a.client, ids, "PLANNED"), "Taken back. It is not sent now.")}>
          Take {what} out of the votes.{votes ? ` ${plural(votes, "vote")} so far ${votes === 1 ? "is" : "are"} dropped when it is sent again.` : ""}{list}
        </ReachLine>
      );
    }
    case "cancel":
      return <ReachLine {...common} commit={xs.length === 1 ? "Cancel the request" : `Cancel ${xs.length}`} onCommit={() => void run(() => setStatus(a.client, ids, "CANCELLED"), "Cancelled.")}>Nobody will buy {what}{money}. It stays in the list as cancelled.{list}</ReachLine>;
    case "have":
      return <ReachLine {...common} commit="I have it" onCommit={() => void run(() => setStatus(a.client, ids, "RECEIVED"), "Received.")}>{what} is in your hands.{list}</ReachLine>;
    case "alone":
      return (
        <ReachLine
          {...common}
          commit="Approve without a second vote"
          field={{ label: "Who said yes, and when", draftKey: `agora:alone:${ids.join()}`, required: "Say who said yes." }}
          onCommit={(t) => void run(() => setStatus(a.client, ids, "APPROVED", t), xs.length === 1 ? `${xs[0]!.title} is approved, ready to order.` : `${xs.length} parts are approved.`).then(sent(`agora:alone:${ids.join()}`))}
        >
          Approve {what}{money} on your word. The note goes in its history. Whoever orders and whoever asked are told.{list}
        </ReachLine>
      );
    case "put": {
      const to = line.to!;
      const ip = inPerson(to);
      const key = `agora:${ip.length ? "put" : "deny"}:${ids.join()}`;
      return (
        <ReachLine
          {...common}
          commit={STATUS_LABEL[to]}
          field={ip.length ? { label: "Who said yes, and when", draftKey: key, required: "Say who said yes." } : to === "DENIED" ? { label: "Why", draftKey: key, required: "Say why. They read it." } : undefined}
          onCommit={(t) => void run(() => setStatus(a.client, ids, to, t), `${xs.length === 1 ? xs[0]!.title : plural(xs.length, "part")}: ${STATUS_LABEL[to].toLowerCase()}.`).then(sent(key))}
        >
          {what}, {STATUS_LABEL[to].toLowerCase()}.{to === "DELIVERED" ? " The delivery person is told." : ""}
          {ip.length > 0 && <span className="nx-block">Not approved yet, so this approves {ip.length === 1 ? ip[0]!.title : `${ip.length} of them (${names(ip)})`} on your word.</span>}
          {list}
        </ReachLine>
      );
    }
    case "tracking": return <Tracking a={a} xs={xs} inPerson={inPerson("SHIPPED")} />;
    case "move": return <Move a={a} xs={xs} />;
    case "undoOrder":
      return (
        <ConfirmDialog
          title={xs.length === 1 ? `Undo the order of ${xs[0]!.title}?` : `Undo the order of ${xs.length} parts?`}
          confirm="Undo the order" destructive busy={busy} error={error} onClose={close}
          list={xs.map((i) => `${i.code} ${i.title}${i.vendor_order_id ? `, order ${i.vendor_order_id}` : ""}`)}
          onConfirm={() => void run(() => undoOrder(a.client, ids), "The order is undone.")}
        >
          They go back to Approved, or to Ready to order when they never had votes. The order number, cost, payment and tracking are cleared.
        </ConfirmDialog>
      );
    case "delete":
      return (
        <ConfirmDialog
          title={xs.length === 1 ? `Delete ${xs[0]!.title}?` : `Delete ${xs.length} parts?`} confirm="Delete" destructive busy={busy} error={error} onClose={close}
          list={xs.map((i) => `${i.code} ${i.title}, ${STATUS_LABEL[i.status].toLowerCase()}`)}
          onConfirm={() => void run(() => deleteItems(a.client, ids), xs.length === 1 ? "Deleted." : `Deleted ${xs.length} parts.`)}
        >
          Removed for good. The parts history keeps what it was and who deleted it.{a.can.override ? " Approved and ordered parts stop counting toward their budgets." : ""}
        </ConfirmDialog>
      );
  }
}

const CARRIERS = ["UPS", "FedEx", "USPS", "DHL", "Amazon", "Other"] as const;
function Tracking({ a, xs, inPerson }: { a: AgoraServices; xs: Item[]; inPerson: Item[] }) {
  const { busy, error, run } = useRun(xs);
  const [n, setN] = useState("");
  const [carrier, setCarrier] = useState("");
  const [eta, setEta] = useState<string | null>(xs[0]?.est_delivery ?? null);
  const had = xs.find((i) => i.tracking_number);
  const c = carrier || detectCarrier(n);
  return (
    <ReachLine
      commit="Add tracking" busy={busy} error={error} onClose={close} why={a.off ?? (n.trim() ? null : "Type the tracking number")}
      extra={
        <div className="nx-ag-grid2">
          <TextField autoFocus value={n} onChange={setN} placeholder="Tracking number" />
          <Popup label="Carrier" value={c || null} placeholder="Carrier" options={CARRIERS.map((x) => ({ id: x, label: x }))} onChange={setCarrier} />
          <label className="nx-ag-inl"><span className="nx-q">Arrives</span><DateField value={eta} onCommit={setEta} label="Arrives" /></label>
        </div>
      }
      onCommit={() => void run(() => addTracking(a.client, xs.map((i) => i.id), n.trim(), c, eta), "Tracking added. Whoever asked and the delivery person are told.").then((ok) => {
        if (ok) say("Tracking added. Whoever asked and the delivery person are told.", "plain", { label: "Copy the message", run: () => void copyText(shippedMessage(xs, c, n.trim(), trackingUrl(c, n), eta), "Copied."), keep: true });
      })}
    >
      {xs.length === 1 ? <b className="nx-b6">{xs[0]!.title}</b> : <><b className="nx-b6">{plural(xs.length, "part")}</b> in this order: {names(xs, 6)}</>}. Whoever asked and the delivery person are told.
      {had && <span className="nx-q nx-s12 nx-block">Replaces {had.carrier} {had.tracking_number}.</span>}
      {inPerson.length > 0 && <span className="nx-block">Not approved yet, so this approves {names(inPerson)} on your word.</span>}
    </ReachLine>
  );
}

function Move({ a, xs }: { a: AgoraServices; xs: Item[] }) {
  const { busy, error, run } = useRun(xs);
  const first = xs[0]!.item_allocations[0];
  const [car, setCar] = useState<string>(first?.project_id ?? a.pur.projects[0]?.id ?? "");
  const teams = subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, car || null);
  const [team, setTeam] = useState<string | null>(null);
  const t = teams.find((x) => x.id === team);
  const p = a.pur.projects.find((x) => x.id === car);
  return (
    <ReachLine
      commit="Move" busy={busy} error={error} onClose={close} why={a.off ?? (t ? null : "Pick the subteam")}
      extra={
        <div className="nx-ag-grid2">
          <Popup label="Car" value={car} options={a.pur.projects.map((x) => ({ id: x.id, label: x.car_code }))} onChange={(v) => { setCar(v); setTeam(null); }} />
          <Popup label="Subteam" value={team} placeholder="Subteam" options={teams.map((x) => ({ id: x.id, label: x.name }))} onChange={setTeam} />
        </div>
      }
      onCommit={() => t && void run(() => moveItems(a.client, xs.map((i) => i.id), car, t.id), `Moved to ${p?.car_code ?? ""} ${t.name}.`)}
    >
      Move {xs.length === 1 ? <b className="nx-b6">{xs[0]!.title}</b> : <b className="nx-b6">{plural(xs.length, "part")}</b>}. It counts toward the other budget from now on.
    </ReachLine>
  );
}
