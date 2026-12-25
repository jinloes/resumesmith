import { useLayoutEffect, useRef } from "react";
import {
  PRESS_GUARD_MS,
  pressClock,
  sendLabel,
  type SendingLine,
} from "./coachModel";

/**
 * A button for actions that send or change something. It ignores a held key and
 * any press that lands just after it appeared, changed or became enabled, so a
 * press meant for what was there before cannot trigger it.
 */
export function GuardedButton({
  label,
  disabled = false,
  className = "button primary",
  onPress,
}: {
  label: string;
  disabled?: boolean;
  className?: string;
  onPress: () => void;
}) {
  const readySince = useRef(0);
  useLayoutEffect(() => {
    readySince.current = pressClock.now();
  }, [label, disabled]);
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      onKeyDown={(event) => {
        const presses = event.key === "Enter" || event.key === " ";
        if (event.repeat && presses) event.preventDefault();
      }}
      onClick={() => {
        if (pressClock.now() - readySince.current < PRESS_GUARD_MS) return;
        onPress();
      }}
    >
      {label}
    </button>
  );
}

/** For links that change or delete something, which can replace Cancel. */
export function GuardedLink({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  return (
    <GuardedButton label={label} className="coach-link" onPress={onPress} />
  );
}

/**
 * Pressing this is the consent for one request, so it cannot be built without
 * the line that says what is sent. ActionBar shows that line right above it.
 */
export function SendButton({
  action,
  line,
  disabled,
  onSend,
}: {
  action: string;
  line: SendingLine;
  disabled: boolean;
  onSend: () => void;
}) {
  return (
    <GuardedButton
      label={sendLabel(action, line)}
      disabled={disabled}
      onPress={onSend}
    />
  );
}
