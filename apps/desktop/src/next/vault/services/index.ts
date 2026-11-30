/** The Vault, for other modules. Reading never fetches: one engine per window does (see Engine.tsx). */
export { useVaultServices, useVaultSlice, useVaultSync, needVault, setVaultSurface, vaultStore, type VaultServices, type SyncView } from "./store";
export { useFileJob, useRuns, useJobs, useBusyNow, jobs, type FileJob, type Run } from "./jobs";
export { runText, type Outcome, type Verbs } from "./verbs";
export { useNoticeList, dismissNotice, type VaultNotice } from "./notices";
export { codeOf, groupOf, isCad, isAssembly, noteLine, noteText, type Code, type FileState, type Group } from "../state";
