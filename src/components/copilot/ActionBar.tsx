import { useEffect, useId, useRef, useState } from "react";
import {
  failureText,
  sendLabel,
  type AiFailure,
  type SendingLine,
} from "./coachModel";
import { SendButton } from "./SendButton";

export type BarSend = {
  action: string;
  line: SendingLine;
  disabled: boolean;
  onSend: () => void;
};

/**
 * What the bar shows. A send button exists only together with its sending line,
 * so nothing can be sent while a message has taken the line's place.
 */
export type BarContent =
  | { type: "send"; send: BarSend; status?: string }
  | {
      type: "message";
      text: string;
      main?: React.ReactNode;
    }
  | {
      type: "failed";
      failure: AiFailure;
      provider: string;
      answersKept?: boolean;
      /** Brings the sending line back. It does not send. */
      onRetry: () => void;
      onSignIn: () => void;
      onOpenSettings: () => void;
    };

function PopoverButton({
  label,
  text,
  selectable = false,
}: {
  label: string;
  text: string;
  selectable?: boolean;
}) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLSpanElement>(null);
  const [openText, setOpenText] = useState<string | null>(null);
  const open = openText === text;
  if (openText !== null && !open) setOpenText(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !panelRef.current?.contains(target) &&
        !buttonRef.current?.contains(target)
      ) {
        setOpenText(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpenText(null);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="coach-link"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpenText(open ? null : text)}
      >
        {label}
      </button>
      {open && (
        <span
          ref={panelRef}
          id={id}
          className="coach-popover"
          role="region"
          aria-label={label}
          tabIndex={selectable ? 0 : undefined}
        >
          {text}
        </span>
      )}
    </>
  );
}

/**
 * The one place for progress, errors, what is sent, and the next action. Hidden
 * copies of the longest line and label hold its height, so nothing moves while
 * a request runs.
 */
export function ActionBar({
  content,
  others,
  longestSends,
}: {
  content: BarContent;
  others?: React.ReactNode;
  /** Every request this view could show, at its longest. */
  longestSends: Pick<BarSend, "action" | "line">[];
}) {
  const failed = content.type === "failed" ? content : null;
  const signIn = failed?.failure.cause === "signIn";
  const status =
    content.type === "send"
      ? (content.status ?? "")
      : content.type === "message"
        ? content.text
        : "";
  return (
    <div className="coach-bar">
      <div className="coach-bar-message">
        {longestSends.map(({ action, line }) => (
          <p key={action} className="coach-bar-sizer" aria-hidden="true">
            Cancelled. {line.text} What stays private
          </p>
        ))}
        <p>
          <span role="status">{status}</span>
          {content.type === "send" && (
            <>
              {status ? " " : ""}
              {content.send.line.text}{" "}
              <PopoverButton
                label="What stays private"
                text={content.send.line.stayPrivate}
              />
            </>
          )}
          {failed && (
            <span role="alert" className="coach-bar-error">
              {failureText(
                failed.failure,
                failed.provider,
                failed.answersKept ?? false,
              )}
            </span>
          )}
        </p>
      </div>
      <div className="coach-bar-actions">
        <div className="coach-bar-main">
          {longestSends.map(({ action, line }) => (
            <span
              key={action}
              className="button primary coach-bar-sizer"
              aria-hidden="true"
            >
              {sendLabel(action, line)}
            </span>
          ))}
          {content.type === "send" && <SendButton {...content.send} />}
          {content.type === "message" && content.main}
          {failed && (
            <button
              type="button"
              className="button primary"
              onClick={signIn ? failed.onSignIn : failed.onRetry}
            >
              {signIn ? "Sign in to GitHub" : "Try again"}
            </button>
          )}
        </div>
        <div className="coach-bar-others">
          {failed ? (
            <>
              {signIn && <BarLink label="Try again" onClick={failed.onRetry} />}
              {failed.failure.cause === "other" && (
                <BarLink label="AI settings" onClick={failed.onOpenSettings} />
              )}
              <PopoverButton
                label="Details"
                text={failed.failure.detail}
                selectable
              />
            </>
          ) : (
            others
          )}
        </div>
      </div>
    </div>
  );
}

export function BarLink({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="coach-link"
      onClick={(event) => {
        // Links share a place, so a double click could press the one that follows.
        if (event.detail <= 1) onClick();
      }}
    >
      {label}
    </button>
  );
}

export function CancelLink({ onCancel }: { onCancel: () => void }) {
  return (
    <button
      type="button"
      className="coach-link"
      onClick={(event) => {
        // The second half of a double click on the send button can land here.
        if (event.detail <= 1) onCancel();
      }}
    >
      Cancel
    </button>
  );
}
