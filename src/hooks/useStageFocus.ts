import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

function mayMoveFocus(panel: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  if (!panel?.contains(active)) return false;
  const isTextField =
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement &&
      !["radio", "checkbox", "button", "submit"].includes(active.type));
  return !isTextField;
}

/**
 * Starts every new stage at its top and moves focus to its heading, unless the
 * person is typing or working outside the panel. Moving to another subject,
 * such as the next highlight, scrolls to the top but leaves focus alone.
 */
export function useStageFocus({
  panelRef,
  bodyRef,
  headingRef,
  subject,
  stage,
  interruption = "",
}: {
  panelRef: RefObject<HTMLElement | null>;
  bodyRef: RefObject<HTMLElement | null>;
  headingRef: RefObject<HTMLElement | null>;
  subject: string;
  stage: string;
  /** A status on the same stage, such as sign-in. It never scrolls the stage. */
  interruption?: string;
}) {
  const previous = useRef({ subject, stage, interruption });
  useLayoutEffect(() => {
    const last = previous.current;
    const sameStage = last.subject === subject && last.stage === stage;
    if (sameStage && last.interruption === interruption) return;
    previous.current = { subject, stage, interruption };
    if (last.subject === subject && mayMoveFocus(panelRef.current)) {
      headingRef.current?.focus({ preventScroll: true });
    }
    if (!sameStage && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [subject, stage, interruption, panelRef, bodyRef, headingRef]);

  // A stage of plain text, or of controls that are all disabled, has nothing to Tab to, so the keyboard could not
  // scroll it unless the stage itself takes focus.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const isPlainText = !body.querySelector(
      ":is(button, select, textarea, input, summary, a[href]):not(:disabled)",
    );
    for (const [name, value] of Object.entries({
      tabindex: "0",
      role: "group",
      "aria-label": "This step",
    })) {
      if (isPlainText) body.setAttribute(name, value);
      else body.removeAttribute(name);
    }
  });
}

/**
 * After "Try again", focuses the send button once the message has gone. It
 * never presses it: a retry still needs its own press.
 */
export function useSendFocus({
  barRef,
  headingRef,
  hasMessage,
}: {
  barRef: RefObject<HTMLElement | null>;
  headingRef: RefObject<HTMLElement | null>;
  hasMessage: boolean;
}): () => void {
  const wanted = useRef(false);
  useLayoutEffect(() => {
    if (!wanted.current || hasMessage) return;
    wanted.current = false;
    const send = barRef.current?.querySelector<HTMLButtonElement>(
      ".coach-bar-main button:not(:disabled)",
    );
    (send ?? headingRef.current)?.focus();
  }, [hasMessage, barRef, headingRef]);
  return useCallback(() => {
    wanted.current = true;
  }, []);
}
