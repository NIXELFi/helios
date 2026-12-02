import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { IconAlertCircle, IconEye, IconEyeOff } from "@tabler/icons-react";
import { Icon, TextField, ToolButton, cx } from "../../kit";
import { MIN_PASSWORD_LEN } from "../../../auth/useAuthForms";

/** A label, its field and the words about it. */
export function AuthFieldRow({ label, error, note, children }: { label: string; error?: string | null; note?: ReactNode; children: ReactNode }) {
  return (
    <div className={cx("nx-sys-f", error && "nx-sys-bad")}>
      <span className="nx-b5" aria-hidden>{label}</span>
      {children}
      {note}
    </div>
  );
}

export function TextRow({ label, value, onChange, error, autoFocus, note, ...p }: {
  label: string; value: string; onChange: (v: string) => void; error?: string | null; autoFocus?: boolean; note?: ReactNode;
  placeholder?: string; autoComplete?: string; type?: string; inputMode?: "numeric" | "email" | "url"; maxLength?: number; disabled?: boolean; name?: string;
}) {
  return (
    <AuthFieldRow label={label} error={error} note={note}>
      <TextField {...p} value={value} onChange={onChange} label={label} error={error} data-autofocus={autoFocus || undefined} />
    </AuthFieldRow>
  );
}

/** A password, hidden until asked. `count` shows how many of the characters it needs are there. */
export function PasswordRow({ label, value, onChange, error, autoFocus, count, autoComplete, disabled }: {
  label: string; value: string; onChange: (v: string) => void; error?: string | null; autoFocus?: boolean; count?: boolean; autoComplete: "current-password" | "new-password"; disabled?: boolean;
}) {
  const [show, setShow] = useState(false);
  const n = value.length;
  return (
    <AuthFieldRow
      label={label}
      error={error}
      note={
        count && (
          <span className="nx-sys-ticks">
            <span aria-hidden>{Array.from({ length: MIN_PASSWORD_LEN }, (_, i) => <i key={i} className={i < n ? "nx-on" : undefined} />)}</span>
            <span className="nx-s12 nx-q nx-num">{n >= MIN_PASSWORD_LEN ? `${n} characters` : `${n} of ${MIN_PASSWORD_LEN} characters`}</span>
          </span>
        )
      }
    >
      <TextField
        type={show ? "text" : "password"}
        value={value}
        onChange={onChange}
        label={label}
        autoComplete={autoComplete}
        disabled={disabled}
        error={error}
        data-autofocus={autoFocus || undefined}
        trailing={<ToolButton className="nx-sys-eye" icon={show ? IconEyeOff : IconEye} label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)} />}
      />
    </AuthFieldRow>
  );
}

/** A trouble line for the whole form. */
export function FormTrouble({ text, detail }: { text: string; detail?: string }) {
  return (
    <div className="nx-sys-trouble" role="alert">
      <Icon as={IconAlertCircle} />
      <span>
        {text}
        {detail && <span className="nx-q nx-s12 nx-block nx-seltext">{detail}</span>}
      </span>
    </div>
  );
}

/** The first thing to fix gets the keyboard. */
export function useFocusError(error: unknown): RefObject<HTMLFormElement> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>("input[aria-invalid='true'], [data-invalid]")?.focus();
  }, [error]);
  return form;
}
