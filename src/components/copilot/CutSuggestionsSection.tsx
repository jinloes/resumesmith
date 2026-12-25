import { useId } from "react";
import {
  cutKey,
  describeCut,
  type CutProposal,
  type PageTarget,
  type Resume,
} from "../../model";
import { pagesText } from "./coachModel";

export type CutReview = {
  value: CutProposal;
  /** The resume as it was sent, which is what the suggestions describe. */
  resume: Resume;
  selection: boolean[];
};

export function LengthFields({
  currentPages,
  target,
  onChangeTarget,
}: {
  currentPages: number;
  target: PageTarget;
  onChangeTarget: (target: PageTarget) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={`${id}-target`}>Shorten to</label>
      <select
        id={`${id}-target`}
        value={target}
        aria-describedby={`${id}-length`}
        onChange={(event) => onChangeTarget(event.target.value === "1" ? 1 : 2)}
      >
        <option value="2">Two pages</option>
        <option value="1">One page</option>
      </select>
      <p className="coach-note" id={`${id}-length`}>
        This resume is {pagesText(currentPages)}.
        {currentPages > target &&
          " AI ranks your weakest highlights, and you choose what a shorter copy leaves out."}
      </p>
    </div>
  );
}

export function CutResult({
  review,
  disabled,
  onChangeSelection,
}: {
  review: CutReview;
  disabled: boolean;
  onChangeSelection: (selection: boolean[]) => void;
}) {
  const id = useId();
  return (
    <section aria-label="Cut suggestions">
      <p className="coach-text">
        Weakest first. Ticked highlights are left out of the copy. This resume
        stays as it is.
      </p>
      <ul className="cut-list">
        {review.value.cuts.map((cut, index) => {
          const details = describeCut(review.resume, cut);
          if (!details) return null;
          const inputId = `${id}-cut-${index}`;
          return (
            <li key={cutKey(cut)}>
              <input
                id={inputId}
                type="checkbox"
                checked={review.selection[index] ?? false}
                disabled={disabled}
                aria-describedby={`${inputId}-reason`}
                onChange={(event) =>
                  onChangeSelection(
                    review.selection.map((value, position) =>
                      position === index ? event.target.checked : value,
                    ),
                  )
                }
              />
              <div>
                <label htmlFor={inputId}>
                  <span className="visually-hidden">Leave out:</span>{" "}
                  {details.text}
                </label>
                <p id={`${inputId}-reason`} className="cut-reason">
                  <strong>{details.label}</strong> — {cut.reason}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="coach-note">
        Page counts are estimates. Check PDF proof for the exact length.
      </p>
    </section>
  );
}
