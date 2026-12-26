// The button row under a processing tool: the primary action follows the data
// set's mode (apply now / add to queue), the other one sits in a small menu.

import type { ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { Btn, Icon } from "../nx/kit";
import { MenuButton } from "../shell/Menu";

export type ApplyHow = "step" | "queue" | "update";

export function ApplyBar({
  mode,
  editing,
  primary,
  disabled,
  onApply,
  onCancel,
  children,
}: {
  mode: "step" | "queue";
  editing: boolean;
  /** Label of the primary button in step mode (default "Apply"). */
  primary?: string;
  disabled?: boolean;
  onApply: (how: ApplyHow) => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const main: ApplyHow = editing ? "update" : mode;
  const label = editing ? "Update" : mode === "queue" ? "Add to queue" : (primary ?? "Apply");
  const other: ApplyHow = mode === "queue" ? "step" : "queue";
  return (
    <div className="tl-row tl-proc-acts">
      <Btn filled sm disabled={disabled} onClick={() => onApply(main)}>
        {label}
      </Btn>
      {!editing && (
        <MenuButton
          label="Other ways to finish"
          className="nx-btn nx-sm"
          trigger={<Icon as={IconChevronDown} size={14} />}
          items={[{ label: other === "queue" ? "Add to queue instead" : "Apply now instead", disabled, onClick: () => onApply(other) }]}
        />
      )}
      <Btn sm onClick={onCancel}>
        Cancel
      </Btn>
      {children}
    </div>
  );
}
