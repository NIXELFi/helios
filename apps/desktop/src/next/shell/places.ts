import {
  IconAdjustments, IconArchive, IconChartLine, IconClipboardList, IconDeviceGamepad2, IconDiamond, IconEngine, IconFlag, IconHome, IconPackage,
  IconShieldLock, IconShoppingBag, IconSteeringWheel, type TablerIcon,
} from "@tabler/icons-react";
import type { ShellPlace } from "../../shell/useShellServices";

export interface PlaceInfo {
  id: ShellPlace;
  label: string;
  icon: TablerIcon;
  /** Found in search under these too. */
  also?: string;
}

/** The fixed block. It never moves and never grows. */
export const PLACES: readonly PlaceInfo[] = [
  { id: "today", label: "Today", icon: IconHome },
  { id: "pm", label: "Projects", icon: IconClipboardList, also: "PM tasks" },
  { id: "agora", label: "Agora", icon: IconShoppingBag, also: "purchasing parts budget" },
  { id: "logs", label: "Logs", icon: IconChartLine, also: "telemetry data" },
  { id: "vault", label: "Vault", icon: IconArchive, also: "CAD files PDM" },
  { id: "cfd", label: "CFD", icon: IconEngine, also: "engine simulation" },
  { id: "paddock", label: "Paddock", icon: IconFlag, also: "testing mileage tires parts reliability" },
  { id: "setup", label: "Setup", icon: IconAdjustments, also: "setup sheet ride roll" },
  { id: "sim", label: "Sim", icon: IconSteeringWheel, also: "simulator driving" },
  { id: "amethyst", label: "Amethyst", icon: IconDiamond, also: "notes wiki" },
  { id: "games", label: "Games", icon: IconDeviceGamepad2 },
];

/** Behind the Tools row. */
export const TOOL_PLACES: readonly PlaceInfo[] = [
  { id: "marketplace", label: "Market", icon: IconPackage, also: "plugins tools store" },
  { id: "org", label: "Admin", icon: IconShieldLock, also: "org access people roles" },
];

export const placeInfo = (id: ShellPlace): PlaceInfo => [...PLACES, ...TOOL_PLACES].find((p) => p.id === id) ?? PLACES[0]!;

/** Names for the places other people's clients report. */
export const placeLabel = (id: string): string => placeInfo(id as ShellPlace).label;
