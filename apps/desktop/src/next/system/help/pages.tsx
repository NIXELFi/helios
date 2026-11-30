import type { ReactNode } from "react";
import { IconArchive, IconChartLine, IconCloudOff, IconClipboardList, IconHome, IconLock, IconShoppingBag, IconGitBranch, type TablerIcon } from "@tabler/icons-react";
import { KEYS, Mark, WORDS, keyText, OS, type MarkName } from "../../kit";
import type { ShellPlace } from "../../shell";
import { Keys } from "../Panel";
import type { MiniKind } from "../settings/MiniWindow";

/** Short pages about this look. Each says what the app does today, nothing planned. */
export interface HelpPage {
  id: string;
  title: string;
  icon: TablerIcon;
  /** Opens this place. */
  place?: { id: ShellPlace; label: string };
  picture?: MiniKind;
  /** For search: the words of the page. */
  text: string;
  body: () => ReactNode;
}
const K = ({ c }: { c: string }) => <Keys text={keyText(c)} />;

const MARKS: { name: MarkName; title: string; text: string }[] = [
  { name: "gold", title: "You have it", text: "Checked out by you. Others can read it." },
  { name: "pencil", title: "Edited", text: "Saved here, not checked in yet." },
  { name: "unsaved", title: "Unsaved", text: "Open in SolidWorks with changes, or Helios cannot tell." },
  { name: "newer", title: "Newer in the vault", text: "Someone checked in after your copy. Press Get." },
  { name: "cloud", title: "Not here", text: "In the vault, not on this computer." },
  { name: "draft", title: "Only here", text: "Nobody else has it until you check it in." },
  { name: "loose", title: "Not checked out", text: "You edited it without checking it out. Someone else can too." },
  { name: "fork", title: "Two versions", text: "You and someone else both changed it." },
  { name: "nostore", title: "Not stored", text: "The vault does not keep solver files." },
  { name: "ask", title: "Asking", text: "The server is answering." },
];

export const PAGES: HelpPage[] = [
  {
    id: "start", title: "The first day", icon: IconHome, place: { id: "today", label: "Open Today" }, picture: "today",
    text: "Today opens on the thing you left open. Find a part with search. Buttons that reach a person end in three dots.",
    body: () => (
      <>
        <p>Today opens on the thing you left open. Under it are the next days, and at the right is what waits on you, worst first.</p>
        <h3>Three things worth doing</h3>
        <ol>
          <li>Find a part with <K c={KEYS.search} />. Type part of its name, a person, a task or a run.</li>
          <li>Open the folder your subteam works in, right click it and pin it. It stays in the sidebar of Vault.</li>
          <li>Press the bell. It lists what came while you were away.</li>
        </ol>
        <p>A button that reaches a person ends in three dots and says who before anything happens, except Check out, which locks the file for you and can be given back. A filled button only ever touches your own things.</p>
      </>
    ),
  },
  {
    id: "marks", title: "What the marks mean", icon: IconArchive, place: { id: "vault", label: "Open Vault" }, picture: "vault",
    text: MARKS.map((m) => `${m.title} ${m.text}`).join(" "),
    body: () => (
      <>
        <p>No mark means current, with nobody. Everything else has a shape of its own.</p>
        <dl className="nx-sys-marks">
          {MARKS.map((m) => (
            <div key={m.title}>
              <dt><span className="nx-sys-markbox"><Mark name={m.name} /></span></dt>
              <dd><b className="nx-b6">{m.title}</b><span>{m.text}</span></dd>
            </div>
          ))}
        </dl>
        <p>Red is only ever work, money or an engine about to be lost.</p>
      </>
    ),
  },
  {
    id: "checkout", title: "Check out, check in", icon: IconLock, place: { id: "vault", label: "Open Vault" }, picture: "vault",
    text: "Check out takes the file for you until you check it in or give it back. Write what changed.",
    body: () => (
      <>
        <p>Check out with <K c="Mod+E" /> before you change a file. From then on others can read it, and nobody else can check it in.</p>
        <p>{WORDS.openPart} opens it. Save there, then check in with <K c="Mod+Shift+E" />. A line opens: write what changed, press Enter. The next version is everyone's.</p>
        <p>Changed your mind, or changed nothing: Give back, under More. Nothing new is made.</p>
        <p>If SolidWorks has the file open and Helios cannot tell whether it is saved, it counts as unsaved and Helios asks.</p>
      </>
    ),
  },
  {
    id: "two", title: "Two versions", icon: IconGitBranch, place: { id: "vault", label: "Open Vault" },
    text: "Two versions happens when you edit a file and someone else checks in a newer one. Compare, keep one.",
    body: () => (
      <>
        <p>It happens when you edit a file that is not yours to edit, or that was released from you, and someone checks in meanwhile. The row turns red and says Two versions.</p>
        <p>Nothing is thrown away by itself. Open the file in Vault: it says whose version is which, and what each choice does before it does it.</p>
      </>
    ),
  },
  {
    id: "plan", title: "Reading the timeline", icon: IconClipboardList, place: { id: "pm", label: "Open Projects" }, picture: "projects",
    text: "Bars are exactly their dates. Hatch means blocked. Outline means no owner. A dotted tail is late.",
    body: () => (
      <>
        <p>A bar is exactly its dates, in the color of its subteam. Solid is in progress, soft is not started, hatched is blocked, outlined has no owner. A dotted tail up to today is late.</p>
        <p>Moving your own bar saves at once, and <K c={KEYS.undo} /> takes it back. If that makes other people's tasks start too early, a line says which, and asks before anything of theirs moves.</p>
      </>
    ),
  },
  {
    id: "run", title: "Five keys for a log", icon: IconChartLine, place: { id: "logs", label: "Open Logs" }, picture: "logs",
    text: "Space plays. M main lap, R reference lap. A adds a channel. U zooms out.",
    body: () => (
      <>
        <ul className="nx-sys-keylist">
          <li><K c=" " /> plays and stops</li>
          <li><K c="m" /> makes the lap under the cursor the main one</li>
          <li><K c="r" /> makes it the reference</li>
          <li><K c="a" /> adds a channel</li>
          <li><K c="u" /> goes back one zoom</li>
        </ul>
        <p>Drag a CSV from MoTeC or Link onto Logs. Link's own .llgx file is not read: in PCLink use Export to CSV first.</p>
      </>
    ),
  },
  {
    id: "buy", title: "Asking for a part", icon: IconShoppingBag, place: { id: "agora", label: "Open Agora" },
    text: "A request is yours until you send it for approval. Two people approve. Then it is ordered.",
    body: () => (
      <>
        <p>A request is yours until you send it. Saving it reaches nobody. Sending it for approval asks the people who may approve, and says how many have to.</p>
        <p>From then on its line shows where it is: approved, ordered, shipped, arrived. A declined one says why, and can be copied to a new request.</p>
      </>
    ),
  },
  {
    id: "away", title: "No connection", icon: IconCloudOff,
    text: "Offline files on this computer open. Check out and check in need the server.",
    body: () => (
      <>
        <p>Files already on this computer open as always, and so do logs, notes and CFD. Lists stay as they were and say from when.</p>
        <p>Check out and check in need the server, so two people can never both think they have a file. They are dimmed and say so. What you typed into a note is kept.</p>
        <p>{OS === "mac" ? "Behind a hotel or campus sign-in page, open the browser first." : "Behind a campus sign-in page, open the browser first. Some antivirus programs also stop Helios from updating itself."}</p>
      </>
    ),
  },
];
