import { useEffect, useRef, useState } from "react";
import { Button, Command, Face, SubteamGlyph, Mark, announce, timeText, useIsDark } from "../kit";
import { useShell } from "../shell";
import { userSubteam } from "../../auth/AuthShell";
import { Car, teamPicture } from "./Car";
import { teamCode } from "./teams";
import "./system.css";

/** What a person sends to whoever can let them in. Only what this account knows. */
export function noteToSend(name: string, email: string | null, team: string | null): string {
  return `I signed up for Helios as ${name}${email ? ` (${email})` : ""}${team ? ` for ${team}` : ""}. Can you let me in? It is in Helios under Admin, People, in the sidebar.`;
}

/** Signed in, and not let in yet. Says where it stands; names nobody, because a waiting account cannot know who leads. */
export function Waiting() {
  const { s, open } = useShell();
  const dark = useIsDark();
  const name = s.userLabel ?? "You";
  const team = userSubteam(s.user);
  const code = teamCode(team);
  const pic = teamPicture(code, dark);
  const [asked, setAsked] = useState<"now" | Date | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  // The answer is this page going away. Still here a moment later: not yet.
  const check = () => {
    setAsked("now");
    s.recheckOrgAccess();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setAsked(new Date());
      announce("Not yet.");
    }, 1600);
  };
  return (
    <div className="nx-sys-wait" data-pane tabIndex={-1}>
      <div className="nx-stage nx-onstage nx-sys-waitpic">
        {pic ? <img className="nx-sys-teampic" src={pic} alt="" draggable={false} /> : <Car className="nx-sys-authcar" />}
        {pic && team && <div className="nx-sys-authcap"><SubteamGlyph code={code} size={20} /><span className="nx-h-obj">{team}</span></div>}
      </div>
      <div className="nx-sys-waitcol nx-scroll">
        <div className="nx-sys-authin">
          <h1 className="nx-h-big">Waiting to be let in</h1>
          <div className="nx-sys-waitme">
            <Face name={name} size={40} />
            <div>
              <div className="nx-b6 nx-seltext">{name}</div>
              <div className="nx-q nx-seltext">{team ? `Signed up for ${team}` : s.user?.email}</div>
            </div>
          </div>
          <ol className="nx-sys-steps">
            <li><Mark name="check" className="nx-okc" /><span>Account made</span></li>
            <li className="nx-now"><i aria-hidden /><span>{team ? `A lead or admin for ${team}` : "A lead or an admin"} can let you in</span></li>
            <li><i aria-hidden /><span>Choose where files go on this computer</span></li>
          </ol>
          <div className="nx-sys-two">
            <Button busy={asked === "now"} onClick={check}>Check again</Button>
            <Button onClick={() => void navigator.clipboard.writeText(noteToSend(name, s.user?.email ?? null, team)).then(() => { setCopied(true); announce("Copied."); }).catch(() => setCopied(false))}>{copied ? "Copied" : "Copy a note to send"}</Button>
          </div>
          <p className="nx-q nx-s12" role="status">{asked instanceof Date ? `Not yet. Checked ${timeText(asked)}. ` : ""}Helios also checks whenever this window comes forward.</p>
          <div className="nx-sys-altstack">
            <Command onClick={() => open("logs")}>Open a log while you wait</Command>
            <Command onClick={() => open("amethyst")}>Read the team notes</Command>
            <Command onClick={() => void s.signOut()}>Sign out</Command>
          </div>
        </div>
      </div>
    </div>
  );
}
