import { IconChevronLeft, IconChevronRight, IconLayoutSidebar, IconSearch } from "@tabler/icons-react";
import { Icon, KEYS, OS, ToolButton, keyText } from "../kit";
import { useShell } from "./context";
import { AccountButton, BellButton, PeopleButton, SyncButton } from "./popovers";
import { CaptionButtons, dragProps, useWindowState, windowMenu } from "./Window";
import { CarSwitch } from "../system/car/CarSwitch";

export interface ToolbarSlots {
  where: (el: HTMLElement | null) => void;
  how: (el: HTMLElement | null) => void;
  commands: (el: HTMLElement | null) => void;
  inspector: (el: HTMLElement | null) => void;
}

/** Where, how, everyone. The module fills the middle through ModuleBar. */
export function Toolbar({ slots, title }: { slots: ToolbarSlots; title: string | null }) {
  const { back, forward, canBack, canForward, openSearch, sidebarShown, toggleSidebar } = useShell();
  const { maximized } = useWindowState();
  return (
    <header className="nx-bar" data-pane tabIndex={-1} {...dragProps} onContextMenu={(e) => windowMenu(e, maximized)}>
      <div className="nx-grp nx-where">
        {!sidebarShown && OS === "mac" && <span className="nx-lights" aria-hidden />}
        {!sidebarShown && <ToolButton icon={IconLayoutSidebar} label="Show sidebar" keys={KEYS.sidebar} onClick={toggleSidebar} />}
        {/* The sidebar holds it while it is shown. */}
        {!sidebarShown && <CarSwitch where="bar" />}
        <ToolButton icon={IconChevronLeft} size={18} label="Back" keys={KEYS.back} why={canBack ? null : "Nowhere to go back to"} onClick={back} />
        <ToolButton icon={IconChevronRight} size={18} label="Forward" keys={KEYS.forward} why={canForward ? null : "Nowhere to go forward to"} onClick={forward} />
        {title && <div className="nx-title"><span className="nx-h-pane nx-cut">{title}</span></div>}
        <div ref={slots.where} className="nx-slot nx-slotwhere" />
      </div>
      <div ref={slots.how} className="nx-grp nx-how nx-slot" />
      <div className="nx-grp nx-every">
        <div ref={slots.commands} className="nx-slot nx-slotcmd" />
        <span className="nx-srchbox"><button type="button" className="nx-field nx-soft nx-srch" data-t="search-open" aria-label="Search everything" data-tip="Search everything" data-chord={KEYS.search} onClick={() => openSearch()}>
          <Icon as={IconSearch} size={14} />
          <span className="nx-q nx-srchword">Search</span>
          <span className="nx-srchkey nx-q nx-s12">{keyText(KEYS.search)}</span>
        </button></span>
        <SyncButton />
        <PeopleButton />
        <BellButton />
        <AccountButton />
        <div ref={slots.inspector} className="nx-slot" />
      </div>
      <CaptionButtons maximized={maximized} />
    </header>
  );
}
