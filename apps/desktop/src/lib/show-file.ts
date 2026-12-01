/* "Show in Helios" in the SolidWorks pane. The Shell hears it from the bridge and
 * passes it on as a window event, so it need not know the new look's places. */

export const SHOW_FILE_EVENT = "helios:show-file";

export interface ShowFileDetail {
  fileId: string;
  vaultId?: string | null;
}
