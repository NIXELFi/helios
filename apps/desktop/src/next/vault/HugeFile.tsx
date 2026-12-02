import { useSyncExternalStore } from "react";
import { HUGE_FILE_WARNING, answerHugeUpload, currentHugeUpload, subscribeHugeUploads } from "../../modules/vault/data/huge-file-guard";
import { ConfirmDialog, NxScope, sizeText } from "../kit";

/** The question before a huge file goes into the vault. It asks every time. */
export function HugeFile() {
  const req = useSyncExternalStore(subscribeHugeUploads, currentHugeUpload, currentHugeUpload);
  if (!req) return null;
  const add = req.action === "add";
  return (
    <NxScope>
      <ConfirmDialog
        key={req.key}
        title={`${req.name} is ${sizeText(req.bytes)}`}
        confirm={add ? "Add anyway" : "Check in anyway"}
        cancel={add ? "Do not add" : "Do not check in"}
        destructive
        onConfirm={() => answerHugeUpload(req.key, true)}
        onClose={() => answerHugeUpload(req.key, false)}
      >
        <p className="nx-b5">{HUGE_FILE_WARNING}</p>
        <p>Every teammate's Helios downloads every file in the vault, so one file this size is downloaded once per person. Results, meshes and backup archives usually belong somewhere else.</p>
      </ConfirmDialog>
    </NxScope>
  );
}
