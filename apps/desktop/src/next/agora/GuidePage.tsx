import type { ReactNode } from "react";
import { Command, Segmented } from "../kit";
import { ModuleBar } from "../shell";
import type { PageProps } from "./View";
import type { Place } from "./place";

interface Step { who: string; title: string; text: ReactNode; to?: [Place, string] }

/** How buying works: the steps in order, each with the place where it happens. */
export function GuidePage({ a, place, go }: PageProps) {
  const execs = a.can.books || a.can.approve || a.can.order;
  const v = place.view === "execs" && execs ? "execs" : "all";
  const n = a.rule.required === 1 ? "One exec" : a.rule.required === 2 ? "Two execs" : `${a.rule.required} execs`;
  const buy: Step[] = [
    { who: "You", title: "Ask", text: <>Add a part as soon as you know you will need it. Saved is not sent: it is the team's forecast, and nobody is told. Put in the link, the part number and the quantity if you have them. You can paste rows from Excel, Airtable or a Mouser or Digikey cart into All parts.</>, to: [{ at: "requests", form: true }, "Request a part"] },
    { who: "You", title: "Send it", text: <>When the design is settled and the part is priced, send it for approval. Every exec is told, with your name. Add shipping if you know it. You do not need to work out sales tax. You can change it until it is approved; a new price or vendor restarts the votes.</>, to: [{ at: "requests" }, "Your requests"] },
    { who: "Execs", title: `${n} approve`, text: <>Two different people have to say yes before anything is bought. {a.rule.selfCounts ? "" : "Your own vote does not count on your own request. "}One no stops it, and you read why. A declined request can be copied to a new one. The CFO can approve alone when others said yes in person.</>, to: a.can.approve ? [{ at: "votes" }, "Votes"] : undefined },
    { who: "Execs, finance", title: "Order", text: <>Somebody buys it and records the order number. From then on it counts against your budget.</>, to: a.can.order ? [{ at: "order" }, "To order"] : undefined },
    { who: "Carrier", title: "Shipped, delivered", text: <>You are told when there is a tracking number. Packages go to the team's delivery person. Delivered is not the same as in your hands.</>, to: a.can.order ? [{ at: "orders" }, "Orders"] : undefined },
    { who: "You", title: "Say you have it", text: <>When the part is in your hands, press I have it. It is the only way the team knows it made it from the doorstep to the shop.</>, to: [{ at: "requests" }, "Your requests"] },
    { who: "Execs", title: "Matched", text: <>What was paid is matched to the line on the statement. You do nothing here.</> },
  ];
  const paid: Step[] = [
    { who: "You", title: "Buy it yourself", text: <>Only when it is urgent and an exec said yes. Keep the receipt. A photo is fine.</> },
    { who: "You", title: "Ask to be paid back", text: <>The amount, what it was for, your subteam and the receipt. Only you and the execs can see it.</>, to: [{ at: "paid", form: true }, "Ask to be paid back"] },
    { who: "Execs", title: "They look at it", text: <>They approve it or decline it with a reason. Until then you can add receipts or withdraw it. Nobody decides their own.</> },
    { who: "Execs", title: "Paid back", text: <>By check or in cash. The request says so, with the check number.</>, to: [{ at: "paid" }, "Paid by you"] },
  ];
  const week: Step[] = [
    { who: "CFO", title: "Get the exports", text: <>Chase checking and card, as a statement PDF or the CSV export. Square transactions. A list of invoices if there is one.</> },
    { who: "CFO", title: "Bring them in", text: <>Nothing is written until you press Import. The same file is never imported twice, and lines already in the ledger are left out.</>, to: [{ at: "files" }, "Bring in files"] },
    { who: "CFO", title: "Enter this week's balances", text: <>Type what each account says and the card's available credit. The ledger says whether it agrees. Only confirmed balances are used.</>, to: [{ at: "balances" }, "Balances"] },
    { who: "Execs", title: "Close the loose ends", text: <>Every charge needs a category and a subteam. A missing receipt or part is attached, or marked as fine with a reason.</>, to: [{ at: "loose" }, "Loose ends"] },
    { who: "Execs", title: "Explain what does not add up", text: <>Each one names the lines and papers behind it. Marked as fine stays that way when the numbers are worked out again.</>, to: [{ at: "loose", view: "flags" }, "Does not add up"] },
    { who: "Execs", title: "Decide and pay", text: <>Reimbursements wait for a decision, then for a check or cash. Until they are paid they count against what is free.</>, to: [{ at: "reimburse" }, "Reimbursements"] },
    { who: "Everyone", title: "Read the season", text: <>Free to spend is the bank balance, less what the cards owe, uncashed checks and what people are owed, with every other account in use.</>, to: [{ at: "season" }, "Season"] },
  ];
  const rules: [string, string][] = [
    ["Money counts once", "On the statement line where it moved. A card purchase counts on the card. Paying the card is a transfer and never spending. Invoices and parts never add money."],
    ["Budget left", "The budget, less what was spent and what is on order. With the list: less what is still only asked for."],
    ["Card limit", "Per billing cycle. It starts over when a statement closes, not when the bill is paid."],
    ["Uncashed checks", "Count against what is free from the day they are written."],
    ["Invoices", "Needed for charges of $300 and up."],
    ["Seasons", "The start date of the current season decides which charges count toward its budgets."],
  ];
  const list = (xs: Step[]) => <ol className="nx-ag-guide">{xs.map((s, i) => <li key={s.title}><span className="nx-ag-gn" aria-hidden>{i + 1}</span><div><h3 className="nx-b6">{s.title}<span className="nx-q nx-ag-w4"> {s.who}</span></h3><p className="nx-seltext">{s.text}</p>{s.to && <Command onClick={() => go(s.to![0])}>{s.to[1]}</Command>}</div></li>)}</ol>;
  return (
    <>
      <ModuleBar title="How it works" center={execs ? <Segmented label="For" items={[{ id: "all", label: "Buying a part" }, { id: "execs", label: "The books" }]} value={v} onChange={(x) => go({ at: "guide", view: x === "execs" ? x : undefined })} /> : undefined} />
      <div className="nx-ag-guidep nx-scroll" tabIndex={0} data-pane>
        <div className="nx-ag-guidec">
          {v === "all" ? <><h2 className="nx-h-pane">Buying a part</h2>{list(buy)}<h2 className="nx-h-pane">Paid with your own money</h2>{list(paid)}</>
            : <><h2 className="nx-h-pane">Every week</h2>{list(week)}<h2 className="nx-h-pane">What the numbers mean</h2><dl className="nx-ag-rules">{rules.map(([k, t]) => <div key={k}><dt className="nx-b6">{k}</dt><dd className="nx-seltext">{t}</dd></div>)}</dl></>}
        </div>
      </div>
    </>
  );
}
