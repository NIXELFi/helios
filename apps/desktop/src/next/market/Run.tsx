import { useState } from "react";
import { IconArrowsMaximize, IconArrowsMinimize, IconRefresh, IconTerminal2, IconX } from "@tabler/icons-react";
import { useUser } from "@helios/auth";
import { PluginHost } from "../../modules/marketplace/runtime/PluginHost";
import { usePluginSession } from "../../modules/marketplace/runtime/usePluginSession";
import { Button, Command, Empty, ErrorBlock, LoadingRows, NoteBar, ToolButton, closeFloat, cx, openPopover, useFloatOpen, useIsDark } from "../kit";
import { ModuleBar } from "../shell";
import { PluginArt, PluginMini } from "./art";
import { ConsentSheet, Permissions } from "./Consent";
import { isHere, permLine, plain, type Item } from "./model";
import { runItem, useMarket, type Session } from "./store";

/** A plugin in its frame. The inset and the strip are Helios; what is inside the line is the plugin's. */
/** The list still has the old number when it opens again: without this the new files are refused. */
export const asInstalled = (i: Item): Item => ({ ...i, installed: i.version, plugin: i.plugin && { ...i.plugin, installedVersion: i.version } });

export function RunView({ on, s, item, waiting, onClose, onShow }: { on: boolean; s: Session | null; item: Item | null; waiting?: boolean; onClose: () => void; onShow: () => void }) {
  const name = s?.name ?? item?.name ?? "Plugin";
  const m = useMarket();
  const [full, setFull] = useState(false);
  const [consent, setConsent] = useState(false);
  const bar = on && (
    <ModuleBar title={name} sub={item?.bundled ? "Comes with Helios" : item?.team ? `Plugin from ${item.team}` : undefined} titleMenu={() => [{ label: "Show in Market", run: onShow }, { label: "Close", run: onClose }]} />
  );
  return (
    <>
      {bar}
      <div className={cx("nx-store-run", full && "nx-store-full")} hidden={!on} data-pane={on ? "" : undefined} tabIndex={-1}>
        <div className="nx-store-frame">
          {s?.state === "running" && s.plugin ? (
            <Live key={s.run} s={s} item={item} on={on} full={full} setFull={setFull} onClose={onClose} onUpdate={() => setConsent(true)} />
          ) : (
            <>
              <Head s={s} item={item} onClose={onClose} />
              <div className="nx-store-body nx-store-off">
                {s?.state === "failed" ? (
                  <ErrorBlock detail={s.error} retryLabel="Open again" onRetry={() => item && runItem(item, true)}>
                    {name} did not open. The rest of Helios is fine.
                    {item?.plugin && !item.preview && m && <><br /><Command onClick={() => setConsent(true)}>Install it again...</Command></>}
                  </ErrorBlock>
                ) : s?.state === "opening" || waiting ? <LoadingRows rows={6} label={`Opening ${name}`} />
                  : item && !isHere(item) ? <Empty picture={<span className="nx-store-emptyart"><PluginArt item={item} size={48} /></span>} action={<Button onClick={onShow}>Show it in Market</Button>}>{name} is not on this computer.</Empty>
                  : <Empty action={<Button onClick={onClose}>Show all plugins</Button>}>This plugin is not here any more.</Empty>}
              </div>
            </>
          )}
        </div>
      </div>
      {consent && item && m && <ConsentSheet item={item} onClose={() => setConsent(false)} onDone={() => setTimeout(() => runItem(asInstalled(item), true), 0)} />}
    </>
  );
}

function Head({ s, item, children, onClose }: { s: Session | null; item: Item | null; children?: React.ReactNode; onClose: () => void }) {
  const version = s?.plugin?.manifest.version ?? item?.installed ?? "";
  return (
    <div className="nx-store-strip">
      {item && <PluginMini item={item} size={16} />}
      <span className="nx-b6 nx-cut">{s?.name ?? item?.name} <span className="nx-q nx-store-v">{version}</span></span>
      {s?.preview && <span className="nx-b5 nx-store-tagp" data-tip="A build you are reviewing. Nobody else can install it until it is approved.">Not approved</span>}
      <span className="nx-q nx-cut nx-store-from">{item?.bundled ? ["Comes with Helios", item.bundled.note].filter(Boolean).join(". ") : item?.team ? `Plugin from ${item.team}` : "Plugin"}</span>
      <span className="nx-store-tools">
        {children}
        <ToolButton icon={IconX} label="Close it" onClick={onClose} />
      </span>
    </div>
  );
}

function Live({ s, item, on, full, setFull, onClose, onUpdate }: { s: Session; item: Item | null; on: boolean; full: boolean; setFull: (v: boolean) => void; onClose: () => void; onUpdate: () => void }) {
  // Its storage is the signed in person's; signed out there is none.
  const user = useUser();
  const { lines, notice, onLog, onNotify, onCall } = usePluginSession();
  const [log, setLog] = useState(false);
  const [seen, setSeen] = useState(0);
  const floatOpen = useFloatOpen();
  const dark = useIsDark();
  const p = s.plugin!;
  const perms = p.manifest.permissions;
  const notices = lines.filter((l) => l.kind === "notify").length;
  const refused = lines.filter((l) => l.kind === "call").length;
  const gone = notice?.level === "error" && /navigated away/.test(notice.text);
  const themeNow = dark ? "dark" : "light";
  const again = () => (item ? runItem(item, true) : undefined);
  return (
    <>
      <Head s={s} item={item} onClose={onClose}>
        <button type="button" className="nx-cmd nx-store-permbtn" aria-haspopup="dialog" onClick={(e) => openPopover(e.currentTarget, () => <div className="nx-store-permpop"><h3 className="nx-b6">{p.manifest.name} can</h3><Permissions keys={perms} detail />{perms.length > 0 && <p className="nx-q nx-s12">It cannot reach the network, the vault or other plugins.</p>}</div>, { label: "What it can do", width: 320 })}><span className="nx-cut">{permLine(perms)}</span></button>
        {s.theme !== themeNow && <Command tip="A plugin is told the theme once, when it opens. Opening it again starts it over." onClick={again}>Open again in {themeNow}</Command>}
        {item?.update && <Command onClick={onUpdate}>Update to {item.version}...</Command>}
        <ToolButton icon={IconTerminal2} label={refused ? `Show log, ${refused} refused` : "Show log"} on={log} onClick={() => setLog(!log)} />
        <ToolButton icon={IconRefresh} label="Start it over" onClick={again} />
        <ToolButton icon={full ? IconArrowsMinimize : IconArrowsMaximize} label={full ? "Show its edge" : "Fill the window"} onClick={() => setFull(!full)} />
      </Head>
      <div className="nx-store-body">
        <PluginHost plugin={p} theme={s.theme} locale={typeof navigator !== "undefined" ? navigator.language : "en-US"} userId={user?.id ?? null} onLog={onLog} onNotify={onNotify} onCall={onCall} />
        {/* The frame swallows the press that should close a menu. */}
        {on && floatOpen && <div className="nx-shield nx-store-shield" onPointerDown={() => closeFloat()} />}
      </div>
      {log && (
        <div className="nx-store-log nx-scroll" role="log" aria-label={`What ${p.manifest.name} said`} tabIndex={0}>
          {lines.length === 0 ? <p className="nx-q">Nothing yet.</p> : lines.map((l, i) => <div key={i} className={l.level === "error" || l.kind === "call" ? "nx-danger" : undefined}><span className="nx-q">{l.kind === "log" ? "Said" : l.kind === "notify" ? "Told you" : "Refused"}</span><span className="nx-seltext">{plain(l.text)}</span></div>)}
        </div>
      )}
      {notice && notices > seen && (
        <NoteBar note={{ text: `${p.manifest.name}: ${plain(notice.text)}`, tone: notice.level === "error" ? "error" : "plain", action: gone ? { label: "Open again", run: again } : undefined }} onClear={() => setSeen(notices)} />
      )}
    </>
  );
}
