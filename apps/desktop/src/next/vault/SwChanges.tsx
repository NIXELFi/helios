import { useEffect, useMemo, useState } from "react";
import { Button, Command, Face, Mark, Sheet, buttonOrder, firstName } from "../kit";
import { useBrowser } from "./ctx";
import { checkOutWhy } from "./guards";
import { MiniOf } from "./FileInspector";
import { isAssembly } from "./state";
import { swChanges, swKey } from "./services/swChanges";
import { heldText } from "./words";

const FORGET_MS = 20_000;

/**
 * SolidWorks changes assemblies that use an edited part, also ones nobody opened.
 * Said once, over the list, with the two ways on: check them out, or close them
 * without saving (they rebuild from the part the next time they open).
 */
export function SwChanges() {
  const b = useBrowser();
  const { v } = b;
  const list = useMemo(() => swChanges(v.swDocs, v.files ?? [], v.folders ?? [], v.vaultPath, v.states), [v.swDocs, v.files, v.folders, v.vaultPath, v.states]);
  const key = swKey(list);
  const [hidden, setHidden] = useState("");
  // Hide is about these changes. Once they are gone, the next ones are news, also in
  // the same files. Not at once: SolidWorks says nothing while it is busy.
  const none = list.length === 0;
  useEffect(() => {
    if (!none) return;
    const t = setTimeout(() => setHidden(""), FORGET_MS);
    return () => clearTimeout(t);
  }, [none]);
  const [open, setOpen] = useState(false);
  if (!list.length || (key === hidden && !open)) return null;
  // Over an older copy a check-out puts the newest bytes, not these changes.
  const free = list.filter((c) => c.st.who === "nobody" && c.st.here !== "behind" && checkOutWhy(v, c.file, c.st, true) === null);
  const taken = list.filter((c) => c.st.who === "other");
  const what = list.every((c) => isAssembly(c.file.name)) ? ["assembly", "assemblies"] : ["file", "files"];
  const head = `SolidWorks has unsaved changes in ${list.length === 1 ? `${list[0]!.file.name}, which you have not checked out` : `${list.length} ${what[1]} you have not checked out`}.`;
  const out = () => {
    setOpen(false);
    if (free.length === 1) void b.checkOut(free[0]!.file.id);
    else b.setPlan({ op: "checkout", name: "Changed in SolidWorks", ids: free.map((c) => c.file.id) });
  };
  return (
    <>
      <div className="nx-vault-held nx-vault-sw" role="status" data-t="sw-changes">
        <Mark name="unsaved" />
        <span className="nx-cut">{head}{taken.length > 0 && <span className="nx-q"> {taken.length === 1 && list.length === 1 ? `${firstName(v.nameOf(taken[0]!.st.lock!.user_id))} has it.` : `${taken.length} ${taken.length === 1 ? "is" : "are"} with someone else.`}</span>}</span>
        <Command onClick={() => setOpen(true)} testId="sw-show">Show...</Command>
        <Command onClick={() => setHidden(key)}>Hide</Command>
      </div>
      {open && (
        <Sheet
          title="Changed in SolidWorks, not checked out" onClose={() => setOpen(false)}
          actions={buttonOrder<React.ReactNode>(
            free.length > 0 && <Button key="o" kind="filled" testId="sw-checkout" onClick={out}>{free.length === 1 ? "Check it out" : `Check out ${free.length}...`}</Button>,
            <Button key="c" onClick={() => setOpen(false)}>Close</Button>,
          )}
        >
          <p>Editing a part makes SolidWorks change the assemblies that use it, also ones you did not open. To keep those changes, check the {what[1]} out. Otherwise close {list.length === 1 ? "it" : "them"} without saving: {list.length === 1 ? "it rebuilds" : "they rebuild"} from the part the next time {list.length === 1 ? "it opens" : "they open"}.</p>
          <ul className="nx-vault-plan nx-vault-sheetlist">
            {list.map((c) => (
              <li key={c.file.id}>
                <MiniOf id={c.file.id} name={c.file.name} />
                <div>
                  <button type="button" className="nx-vault-swname" onClick={() => { setOpen(false); b.openFile(c.file.id); }}>{c.file.name}</button>
                  <span className="nx-q nx-s12 nx-vault-who">
                    {c.st.who === "other" && c.st.lock ? <><Face name={v.nameOf(c.st.lock.user_id)} size={18} /><span>{v.nameOf(c.st.lock.user_id)} has it, {heldText(c.st.lock.acquired_at)}. Do not save it.</span></> : <span>Nobody has it checked out.{c.open ? "" : " Loaded by SolidWorks, not opened by you."}</span>}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </>
  );
}
