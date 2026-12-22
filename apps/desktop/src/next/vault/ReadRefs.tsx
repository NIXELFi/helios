import { useRef, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import { Button, Section, plural } from "../kit";

/** Vault admins: has the server read the references of files checked in before it could. Nothing is downloaded. */
export function ReadRefs() {
  const client = useSupabaseClient();
  const [st, setSt] = useState<{ busy: boolean; n: number; text: string | null; bad?: boolean }>({ busy: false, n: 0, text: null });
  const stop = useRef(false);
  const run = async () => {
    if (!client) return;
    stop.current = false;
    let n = 0;
    let odd = 0;
    setSt({ busy: true, n, text: null });
    for (;;) {
      const { data, error } = await client.functions.invoke<{ done?: number; ok?: number }>("vault-refs", { body: { backfill: 3 } });
      if (error) {
        const s = (error as { context?: Response }).context?.status;
        return setSt({ busy: false, n, bad: true, text: s === 404 ? "The server cannot read references yet." : s === 403 ? "Only vault admins can do this." : `It stopped after ${plural(n, "file")}. Start it again to go on.` });
      }
      const done = data?.done ?? 0;
      n += done;
      odd += done - (data?.ok ?? 0);
      if (!done || stop.current) return setSt({ busy: false, n, text: `${done ? "Stopped. " : ""}${plural(n, "file")} looked at${odd ? `, ${odd.toLocaleString("en-US")} could not be read` : ""}.` });
      setSt({ busy: true, n, text: null });
    }
  };
  return (
    <Section title="Part references">
      <p className="nx-q">The server looks inside every SolidWorks file it has not read yet, in every vault that is not archived, newest first, and records which parts and assemblies belong together and how many of each. Assemblies it read before it could count are read once more. Nothing is downloaded here. It can be stopped and started again.</p>
      <div className="nx-actions">
        {st.busy ? <Button onClick={() => { stop.current = true; }}>Stop</Button> : <Button onClick={() => void run()}>Read references</Button>}
        {st.busy && <span className="nx-q" role="status">{plural(st.n, "file")} so far</span>}
      </div>
      {st.text && <p className={st.bad ? "nx-danger" : "nx-q"} role="status">{st.text}</p>}
    </Section>
  );
}
