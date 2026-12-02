/**
 * Everything about Helios itself: sign in, the waiting page, settings, reports,
 * help and the updater. Slots only; nothing here is a place of its own.
 */
import { Suspense, lazy, type ComponentType } from "react";
import type { NextModule, ProviderProps, SlotProps } from "../shell";
import "./help/want";
import { HelpHost } from "./help/host";
import { CarHost } from "./car/Host";

/** "What's this?" on every menu and Shift F1; the car the whole window works on. */
function SystemHost(p: ProviderProps) {
  return (
    <HelpHost {...p}>
      <CarHost {...p}>{p.children}</CarHost>
    </HelpHost>
  );
}

/** Each is loaded when it is first needed. Nothing is drawn while it loads: it is local and quick. */
function later<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  const C = lazy(load) as unknown as ComponentType<P>;
  return function Later(p: P) {
    return (
      <Suspense fallback={null}>
        <C {...p} />
      </Suspense>
    );
  };
}

export const module: NextModule = {
  Provider: SystemHost,
  slots: {
    settings: later<SlotProps>(() => import("./settings/SettingsPanel").then((m) => ({ default: m.SettingsPanel }))),
    auth: later<SlotProps>(() => import("./auth/AuthScreen").then((m) => ({ default: m.AuthScreen }))),
    changePassword: later<SlotProps>(() => import("./auth/ChangePassword").then((m) => ({ default: m.ChangePassword }))),
    report: later<SlotProps>(() => import("./report/ReportPanel").then((m) => ({ default: m.ReportPanel }))),
    reports: later<SlotProps>(() => import("./report/ReportsPanel").then((m) => ({ default: m.ReportsPanel }))),
    update: later<SlotProps>(() => import("./UpdateCard").then((m) => ({ default: m.UpdateCard }))),
    noAccess: later<object>(() => import("./Waiting").then((m) => ({ default: m.Waiting }))),
    help: later<SlotProps>(() => import("./help/HelpPanel").then((m) => ({ default: m.HelpPanel }))),
  },
};
