import { writeFile } from "../host";
import { setNote } from "../project/store";

/** Make a file and save it. False when cancelled, or when it failed: then the note bar says why. */
export async function exportFile(name: string, make: () => Uint8Array | string | Promise<Uint8Array | string>): Promise<boolean> {
  try {
    return await writeFile(await make(), name);
  } catch (err) {
    setNote(`${name} wasn't saved: ${err instanceof Error ? err.message : String(err)}. If it is open in another program, close it there and try again.`, "error");
    return false;
  }
}
