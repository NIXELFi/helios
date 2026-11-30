import { useChangePasswordForm } from "../../../auth/useAuthForms";
import { Button, buttonOrder } from "../../kit";
import { useBusy, type SlotProps } from "../../shell";
import { Panel, PanelClose } from "../Panel";
import { authWords, fieldWords } from "../words";
import { FormTrouble, PasswordRow, useFocusError } from "./Fields";
import "../system.css";

export function ChangePassword({ s, onClose }: SlotProps) {
  const f = useChangePasswordForm(s.client);
  useBusy("change-password", f.busy ? "A new password is being saved" : null);
  const form = useFocusError(f.error);
  const trouble = f.error?.field === "form" ? authWords(f.error.text) : null;
  return (
    <Panel label="Change password" size="small" onClose={onClose} hold={f.busy ? "The new password is being saved" : null}>
      <PanelClose onClose={onClose} why={f.busy ? "The new password is being saved" : null} />
      {f.done ? (
        <div className="nx-sys-form" role="status">
          <h2 className="nx-h-pane">Password changed</h2>
          <p className="nx-q">Other computers stay signed in until you sign out there.</p>
          <div className="nx-acts"><Button kind="filled" data-autofocus onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <form ref={form} className="nx-sys-form" onSubmit={(e) => void f.submit(e)} noValidate>
          <h2 className="nx-h-pane">Change password</h2>
          {trouble && <FormTrouble {...trouble} />}
          <input type="text" name="username" autoComplete="username" value={s.user?.email ?? ""} readOnly hidden />
          <PasswordRow label="New password" value={f.password} onChange={f.setPassword} error={f.error?.field === "password" ? fieldWords(f.error.text) : null} autoComplete="new-password" autoFocus count disabled={f.busy} />
          <PasswordRow label="Again" value={f.confirm} onChange={f.setConfirm} error={f.error?.field === "confirm" ? fieldWords(f.error.text) : null} autoComplete="new-password" disabled={f.busy} />
          <div className="nx-acts">
            {buttonOrder(
              <Button key="ok" kind="filled" busy={f.busy} onClick={() => void f.submit()}>Change password</Button>,
              <Button key="no" why={f.busy ? "Working" : null} onClick={onClose}>Cancel</Button>,
            )}
          </div>
          <button type="submit" hidden />
        </form>
      )}
    </Panel>
  );
}
