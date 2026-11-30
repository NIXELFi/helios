// Ask before something that cannot be undone. Never window.confirm: in the app
// tauri-plugin-dialog 2.7.1 replaces it with an async function that calls a
// command that does not exist, so `if (confirm(...))` is a truthy Promise and the
// delete runs at once with no dialog (BUGS-pm A). The plugin's own `confirm` goes
// through `message`, which exists and is allowed. No answer means no.
export async function askBefore(message: string, okLabel = "Delete"): Promise<boolean> {
  try {
    if (!("__TAURI_INTERNALS__" in window)) return window.confirm(message) === true;
    const { confirm } = await import("@tauri-apps/plugin-dialog");
    return (await confirm(message, { title: "Helios", kind: "warning", okLabel, cancelLabel: "Cancel" })) === true;
  } catch {
    return false;
  }
}
