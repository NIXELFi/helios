/** What modules use. The frame and the registry are not exported here on purpose (they import the modules). */
export { assignPeople, useFaces } from "./faces";
export { useShell, type NextShell } from "./context";
export { useModulePlace, nav } from "./nav";
export { useModuleKeys, useModuleId, isEditable, type KeyHandler } from "./keys";
export { useCommands, useSearchSource, matchScore, type Command, type SearchHit, type SearchSource } from "./commands";
export {
  usePublishSync, usePublishNotices, usePublishTools, useOpenFiles, useWantsWidth, useSyncStatus,
  type SyncStatus, type SyncState, type Notice, type NoticeSource, type ToolRow,
} from "./status";
export { ModuleBar, ModulePlaces, Place, PlaceHead, useFocusOnShow, type ModuleBarProps, type PlaceProps } from "./bar";
export { PLACES, TOOL_PLACES, placeInfo, placeLabel } from "./places";
export type { NextModule, NextSlots, ProviderProps } from "./registry";
export { useModuleActive, useModuleLive, useDocumentVisible } from "../../shell/module-activity";
export { useBusy, registerBusy, useBusyReasons } from "../../shell/busy";
export type { ShellPlace, ShellServices } from "../../shell/useShellServices";
export type { SlotProps } from "../../shell/ShellOverlays";
