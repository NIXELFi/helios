import { useEffect, useRef, useState } from "react";
import { IconChevronRight, IconX } from "@tabler/icons-react";
import { Button, Command, Icon, Pie, Portal, cx, plural, sizeText } from "../kit";
import { useBusyReasons, type SlotProps } from "../shell";
import { AUTO_INSTALL_ATTEMPT_LIMIT, MANUAL_DOWNLOAD_URL } from "../../lib/update-attempts";
import { openExternal } from "../../lib/external-links";
import { HeliosMark } from "../shell/Window";
import { dayText, noteLines, releaseDay } from "./words";
import "./system.css";

const COUNT = 20;

/**
 * A new Helios, in the corner under the toolbar. It never takes the keyboard by
 * itself and never covers the work; while something would be lost it waits and
 * says for what.
 */
export function UpdateCard(p: SlotProps) {
  return (
    <Portal>
      <Card {...p} />
    </Portal>
  );
}

function Card({ s, onClose }: SlotProps) {
  const u = s.updater.state;
  const busy = useBusyReasons();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLElement>(null);
  const failed = s.installAttempted && u.kind === "offline";
  const update = u.kind === "available" || u.kind === "downloading" || u.kind === "installing" ? u.update : null;
  const shown = update !== null || u.kind === "installed" || failed;
  const moving = u.kind === "downloading" || u.kind === "installing";
  const waits = [...(s.logsPlaying ? ["Logs is playing"] : []), ...busy];
  const counting = s.autoInstallIn !== null;
  const stuck = s.failedAttempts >= AUTO_INSTALL_ATTEMPT_LIMIT;
  const canLater = !counting || s.deferUsedFor !== s.availableVersion;
  const lines = noteLines(update?.notes ?? null);
  const day = releaseDay(update?.date ?? null);

  // Nothing left to say: let go, so the next release can ask again.
  useEffect(() => {
    if (!shown && (u.kind === "up_to_date" || u.kind === "offline")) onClose();
  }, [shown, u.kind, onClose]);
  if (!shown) return null;

  const install = () => {
    s.setInstallAttempted(true);
    void s.updater.installAndRelaunch();
  };
  const title = failed ? "The update did not install" : u.kind === "installed" ? `Helios ${u.version} is installed` : u.kind === "downloading" ? `Getting Helios ${update!.version}` : u.kind === "installing" ? `Installing Helios ${update!.version}` : `Helios ${update!.version} is ready`;
  const fact = failed
    ? "Helios works as before. Nothing was changed."
    : u.kind === "installed"
      ? "Quit Helios and open it again to use it. This version works until then."
      : u.kind === "downloading"
        ? u.total
          ? `${sizeText(u.downloaded)} of ${sizeText(u.total)}`
          : sizeText(u.downloaded)
        : u.kind === "installing"
          ? "Helios opens again by itself."
          : counting
            ? `Restarts in ${s.autoInstallIn} s`
            : waits.length
              ? `Waits for: ${waits.join(", ")}`
              : `You have ${update!.currentVersion}.`;
  return (
    <section
      ref={box}
      className="nx-sys-update"
      aria-label="Helios update"
      data-pane
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || moving) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="nx-sys-uphead">
        {u.kind === "downloading" ? <span className="nx-sys-uppie"><Pie value={u.total ? u.downloaded / u.total : null} /></span> : <span className="nx-sys-upmark"><HeliosMark /></span>}
        <div className="nx-sys-upwords">
          <div className="nx-b6">{title}</div>
          <div className="nx-q nx-s12 nx-num" role={counting ? undefined : "status"}>{fact}</div>
        </div>
        {!moving && <button type="button" className="nx-tb nx-notex" aria-label="Hide" data-tip="Hide. It stays in the account menu" onClick={onClose}><Icon as={IconX} size={14} /></button>}
      </div>
      {counting && <div className="nx-sys-upbar" aria-hidden><i style={{ transform: `scaleX(${(s.autoInstallIn ?? 0) / COUNT})` }} /></div>}
      {u.kind === "downloading" && u.total !== null && <div className="nx-sys-upbar" aria-hidden><i style={{ transform: `scaleX(${Math.min(1, u.downloaded / u.total)})` }} /></div>}
      {failed && u.kind === "offline" && <p className="nx-q nx-s12 nx-seltext nx-sys-upraw">{u.error}</p>}
      {update && stuck && !moving && <p className="nx-q nx-s12">It was tried {plural(s.failedAttempts, "time")} and Helios is still {update.currentVersion}. Antivirus often stops the installer. It is not tried again by itself.</p>}
      {update && !moving && (lines.length > 0 || day) && (
        <>
          <button type="button" className="nx-sys-upmore" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className={cx("nx-twist", open && "nx-sys-open")}><Icon as={IconChevronRight} size={12} /></span>
            What is new{day ? `, ${dayText(day)}` : ""}
          </button>
          {open && <ul className="nx-sys-notes nx-sys-upnotes nx-scroll nx-seltext">{lines.length ? lines.map((l, i) => <li key={i} className={l.head ? "nx-b6" : undefined}>{l.text}</li>) : <li className="nx-q">This release has no notes.</li>}</ul>}
        </>
      )}
      {!moving && (
        <div className="nx-acts">
          {update && stuck && <Command onClick={() => openExternal(MANUAL_DOWNLOAD_URL)}>Download the installer</Command>}
          {u.kind === "available" && (counting ? canLater && <Button small onClick={s.deferAutoUpdate}>In 30 minutes</Button> : <Button small onClick={onClose}>Later</Button>)}
          {u.kind === "available" && <Button small why={s.logsPlaying ? "Logs is playing. Pause it first." : null} onClick={install}>{counting ? "Restart now" : "Restart to update"}</Button>}
          {failed && <Button small onClick={onClose}>Close</Button>}
          {failed && <Button small onClick={() => { s.setInstallAttempted(false); s.updater.recheck(); }}>Try again</Button>}
          {u.kind === "installed" && <Button small onClick={onClose}>Close</Button>}
        </div>
      )}
    </section>
  );
}
