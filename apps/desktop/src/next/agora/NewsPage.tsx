import { useEffect, useMemo, useRef, useState } from "react";
import { IconBell, IconCheck, IconPackage, IconReceipt2, IconShoppingBag, IconTruckDelivery, IconX, type TablerIcon } from "@tabler/icons-react";
import { Button, DataList, Empty, Icon, NO_SELECTION, coldSelection, dateText, dayDiff, only, plural, type Column, type DataListHandle, type ListGroup, type Selection } from "../kit";
import { ModuleBar, useFocusOnShow } from "../shell";
import { markNotificationsRead, type Notification } from "../../modules/purchasing/lib/api";
import type { PageProps } from "./View";
import { act } from "./act";
import { partDraft, useDrafts } from "./drafts";
import { Frame } from "./parts/Frame";
import { PartPane } from "./requests/PartPane";
import { EditRequest } from "./requests/RequestForm";
import { Two } from "./parts/bits";
import { TimeSteps } from "./parts/TimeSteps";
import { noticeText } from "./model/words";
import { useUi, setUi } from "./ui";

const ICON: [RegExp, TablerIcon][] = [[/denied|declin/i, IconX], [/approv/i, IconCheck], [/ship|deliver/i, IconTruckDelivery], [/reimb|paid|pay/i, IconReceipt2], [/order/i, IconPackage], [/ready/i, IconShoppingBag]];

/** Everything Agora told this person, newest first. Press one to see the part it is about. */
export function NewsPage({ a, go, stale, shown, setShown }: PageProps) {
  const listRef = useRef<DataListHandle>(null);
  const ui = useUi();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  const hits = useMemo(() => a.pur.notifications.filter((n) => !q.trim() || noticeText(n).toLowerCase().includes(q.trim().toLowerCase())).sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : 0)), [a.pur.notifications, q]);
  const groups = useMemo<ListGroup<Notification>[]>(() => {
    const by: [string, string, Notification[]][] = [["new", "New", []], ["week", "This week", []], ["old", "Earlier", []]];
    for (const n of hits) (n.read_at === null ? by[0]! : dayDiff(n.created_at) > -7 ? by[1]! : by[2]!)[2].push(n);
    return by.filter(([, , xs]) => xs.length).map(([id, title, items]) => ({ id, title, items }));
  }, [hits]);
  // The newest is shown, not armed: its card stands at the right from the first look.
  useEffect(() => { if (sel.ids.size === 0 && hits[0]) setSel(coldSelection(String((groups[0]?.items[0] ?? hits[0]).id))); }, [hits.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  useEffect(() => { setUi({ line: null, edit: null }); }, [only(sel)]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = hits.find((x) => String(x.id) === only(sel)) ?? null;
  const item = n?.item_id ? a.byId.get(n.item_id) ?? null : null;
  const unread = a.pur.notifications.filter((x) => !x.read_at).length;
  const columns = useMemo<Column<Notification>[]>(() => [
    { id: "i", head: "", width: 20, cell: (x) => <span className="nx-q"><Icon as={ICON.find(([re]) => re.test(x.kind))?.[1] ?? IconBell} /></span> },
    { id: "t", head: "What", width: "flex", min: 160, cell: (x) => <Two a={noticeText(x)} strong={x.read_at === null} b={dateText(x.created_at, { time: dayDiff(x.created_at) > -7 })} /> },
  ], []);
  const drafts = useDrafts();
  const edit = item && (ui.edit === item.id || drafts.has(partDraft(item.id))) ? item : null;
  return (
    <>
      <ModuleBar title="News" sub={stale ?? (unread ? `${unread} new` : plural(a.pur.notifications.length, "message"))} commands={<Button why={a.off ?? (unread ? null : "Nothing new")} onClick={() => void act("news", () => markNotificationsRead(a.client), { quiet: true })}>Mark all read</Button>} filter={{ value: q, onChange: setQ, placeholder: "Filter news", onLeave: () => listRef.current?.focus() }} inspector={{ shown: shown && !!(edit ?? n), onChange: setShown }} />
      <Frame
        shown={shown}
        list={<div className="nx-ag-listwrap"><DataList ref={listRef} label="News" groups={groups} getId={(x) => String(x.id)} getLabel={noticeText} describe={(x) => dateText(x.created_at, { time: true })} columns={columns} head={false} multi={false} pad={6} rowHeight={44} selection={sel} onSelect={setSel} onOpen={(x) => x.item_id && go({ at: "all", sel: x.item_id })} menu={(x) => [!!x.item_id && { label: "Show in All parts", run: () => go({ at: "all", sel: x.item_id! }) }]} empty={q ? <Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty>No news. Requests, votes, orders and reimbursements that involve you come here.</Empty>} /></div>}
        insp={edit ? <EditRequest key={edit.id} a={a} item={edit} onClose={() => setUi({ edit: null })} /> : item ? <PartPane key={item.id} a={a} item={item} at="all" hand={sel.hand} go={{ showInAll: (i) => go({ at: "all", sel: i.id }), openTxn: (id) => go({ at: "ledger", sel: String(id) }), budget: (k) => go({ at: "budgets", sel: k }) }} />
          : n ? <div className="nx-insp nx-ag-none nx-q nx-keep">{(/reimb/i.test(n.kind) ? <Button onClick={() => go({ at: a.can.books && !/your/i.test(n.message) ? "reimburse" : "paid" })}>Show reimbursements</Button> : n.item_id ? "That part is gone." : "It is not about one part.")}</div> : undefined}
        strip={item ? <TimeSteps item={item} a={a} /> : undefined}
      />
    </>
  );
}
