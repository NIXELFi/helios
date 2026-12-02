import type { ActionHelp } from "../../model";

const A = ["agora"] as const;

/** Agora: a part, a vote, an order, a budget and the books. */
export const AGORA_ACTIONS: readonly ActionHelp[] = [
  // a part
  { id: "agora.edit", label: "Edit", in: A, text: "Changes the request. A new price or vendor starts the votes over.", topic: "agora-request" },
  { id: "agora.copy-new", label: "Copy to a new request", in: A, text: "Opens a new request filled in like this one. Nothing is saved until you press Save.", topic: "agora-request" },
  { id: "agora.product", label: "Open product page", in: A, text: "Opens the part's link in your browser." },
  { id: "agora.save-draft", label: "Save draft", in: A, text: "Keeps the request without telling anyone. Ctrl+Enter does the same. Send it for approval when it is ready.", topic: "agora-request" },
  { id: "agora.send", label: "Send for approval...", in: A, text: "Asks the people who may approve. A line says how many must, and that they are told, before it goes. Saved alone, a request reaches nobody.", topic: "agora-request" },
  { id: "agora.takeback", label: "Take it back...", in: A, text: "Takes a sent request back before it is decided. It is yours to change again, and votes start over.", topic: "agora-request" },
  { id: "agora.received", label: ["I have it", "All received"], in: A, text: "Says the part is in your hands. Delivered only means it reached the door; this is how the team knows it made it to the shop.", topic: "agora-request" },
  { id: "agora.status", label: "Set status", in: A, text: "Moves the part to another step by hand. Only the steps your role allows are listed.", topic: "agora-order" },
  { id: "agora.order", label: "Record order...", in: A, text: "Records that the part was bought, with the order number. From then on it counts against the budget. Roles that may order can.", topic: "agora-order" },
  { id: "agora.tracking", label: "Add tracking...", in: A, text: "Adds the carrier's tracking number. The person who asked is told.", topic: "agora-order" },
  { id: "agora.spread", label: "Spread shipping and tax...", in: A, text: "Shares the shipping and tax of an order over its parts, so each part's cost is right.", topic: "agora-order" },
  { id: "agora.undo-order", label: "Undo the order...", in: A, text: "Takes the order record off the part. A line asks first. Not once it is matched to a charge.", topic: "agora-order" },
  { id: "agora.copy-rows", label: "Copy as spreadsheet rows", in: A, text: "Copies the parts as rows to paste into a spreadsheet." },
  { id: "agora.copy-code", label: "Copy request number", in: A, text: "Copies the request's number, to find it again or tell someone." },
  { id: "agora.show-all", label: ["Show in All parts", "Show all"], in: A, text: "Opens the part in the list of every part." },
  { id: "agora.ledger-line", label: ["Show its ledger line", "Show in the ledger", "Open in the ledger", "Its ledger lines"], in: A, text: "Opens the matching lines of the bank or card statement. Roles that see the books can.", topic: "agora-books" },
  { id: "agora.move", label: "Move to another subteam...", in: A, text: "Moves the part to another subteam. Roles that may override can. A line asks first." },
  { id: "agora.cancel", label: "Cancel...", in: A, text: "Stops the request for good. It stays in the list as cancelled. A line asks first." },
  { id: "agora.delete", label: "Delete...", in: A, text: "Removes it for everyone. A line asks first. Roles that approve can delete parts; a statement line cannot be deleted, only changed or flagged." },
  // votes
  { id: "agora.approve", label: ["Approve", /^Approve \d+$/], in: A, text: "Marks the request approved. A mark touches nobody until you press Send, which sends every mark at once.", topic: "agora-vote" },
  { id: "agora.decline", label: ["Decline", /^Decline \d+$/], in: A, text: "Marks the request declined. One no stops it, and the person who asked reads why. Nothing goes until you press Send.", topic: "agora-vote" },
  { id: "agora.clear", label: "Clear the mark", in: A, text: "Takes your mark off. Nothing was sent.", topic: "agora-vote" },
  { id: "agora.alone", label: "Approve without a second vote...", in: A, text: "Approves on your own when others already said yes in person. Only roles that may override can, and a line asks first.", topic: "agora-vote" },
  // paid back
  { id: "agora.reimb-approve", label: "Approve...", in: A, text: "Approves paying the person back. Nobody decides their own. A line asks first.", topic: "agora-paid-back" },
  { id: "agora.reimb-decline", label: "Decline...", in: A, text: "Declines it, with a reason the person reads. Nobody decides their own.", topic: "agora-paid-back" },
  { id: "agora.pay", label: ["Pay...", /^Pay \d+\.\.\.$/], in: A, text: "Records that it was paid back, by check or in cash. A line asks first.", topic: "agora-paid-back" },
  { id: "agora.show-part", label: "Show its part", in: A, text: "Opens the part it was for." },
  // budgets
  { id: "agora.its-parts", label: "Its parts", in: A, text: "Lists the parts on this budget line." },
  { id: "agora.set-budgets", label: "Set budgets...", in: A, text: "Opens the budget setup for the season.", topic: "agora-budgets" },
  { id: "agora.cars", label: ["Both cars", "Every car", "Every subteam"], in: A, text: "Shows the parts of every car or subteam, not one." },
  { id: "agora.put-subteam", label: /^Put a subteam on .+/, in: A, text: "Adds a subteam to this car's list." },
  // the sheet
  { id: "agora.new-view", label: "New view...", in: A, text: "Saves how the sheet is filtered, grouped and sorted, under a name." },
  { id: "agora.change-view", label: /^Change [A-Z0-9][^]*\.\.\.$/, in: A, text: "Changes this saved view of the sheet." },
  { id: "agora.cols", label: ["Show every column", "Leave out what says nothing here"], in: A, text: "Which columns the sheet shows. Only how it looks here." },
  { id: "agora.priority-high", label: "High", in: A, text: "Sets the priority to high." },
  // the books
  { id: "agora.balances", label: "Its balances", in: A, text: "Opens the balances entered for this account.", topic: "agora-books" },
  { id: "agora.edit-account", label: "Change the account", in: A, text: "Opens this account in Accounts, to change its name, kind, holder, last four digits, limit and notes.", topic: "agora-books" },
  { id: "agora.ledger-filter", label: ["Everything", "Needs something", "Show this week only", /^Show .+ only$/, "All accounts"], in: A, text: "Filters the ledger. Only how it looks here.", topic: "agora-books" },
  { id: "agora.open-line", label: [/^Open [A-Z0-9][^]*$/, /^Open line \d+$/], in: A, text: "Opens this line." },
  { id: "agora.copy-text", label: "Copy as text", in: A, text: "Copies the line's date, vendor, amount and category." },
  { id: "agora.copy-message", label: "Copy the message", in: A, text: "Copies the message, to paste elsewhere." },
];
