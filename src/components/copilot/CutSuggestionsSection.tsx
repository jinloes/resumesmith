import { useId } from "react";
import { Copy, LoaderCircle, Scissors, X } from "lucide-react";
import {
  cutKey,
  describeCut,
  estimatePageCount,
  resumeWithoutCuts,
  type CutProposal,
  type PageTarget,
  type Resume,
} from "../../model";
import type { AiBusyKind } from "./ProposalPrimitives";

export type CutReview = {
  value: CutProposal;
  /** The resume as it was sent, which is what the suggestions describe. */
  resume: Resume;
  selection: boolean[];
};

function pagesText(count: number): string {
  return `about ${count} page${count === 1 ? "" : "s"}`;
}

export function CutSuggestionsSection({
  resume,
  busy,
  providerReady,
  consent,
  target,
  onChangeTarget,
  onSuggest,
  review,
  stale,
  onChangeSelection,
  onCreateCopy,
  onDiscard,
}: {
  resume: Resume;
  busy: AiBusyKind;
  providerReady: boolean;
  consent: boolean;
  target: PageTarget;
  onChangeTarget: (target: PageTarget) => void;
  onSuggest: () => void;
  review: CutReview | null;
  stale: boolean;
  onChangeSelection: (selection: boolean[]) => void;
  onCreateCopy: () => void;
  onDiscard: () => void;
}) {
  const id = useId();
  const currentPages = estimatePageCount(resume).pages;
  const fits = currentPages <= target;

  const selectedCuts = review
    ? review.value.cuts.filter((_, index) => review.selection[index])
    : [];
  const copyPages = review
    ? estimatePageCount(resumeWithoutCuts(review.resume, selectedCuts)).pages
    : 0;

  return (
    <>
      <div className="cut-request">
        <div className="cut-request-bar">
          <label htmlFor={`${id}-target`}>Shorten to</label>
          <select
            id={`${id}-target`}
            value={target}
            disabled={Boolean(busy)}
            onChange={(event) =>
              onChangeTarget(event.target.value === "1" ? 1 : 2)
            }
          >
            <option value="2">Two pages</option>
            <option value="1">One page</option>
          </select>
          <button
            type="button"
            className="button secondary small"
            aria-describedby={`${id}-length`}
            disabled={!providerReady || !consent || fits || Boolean(busy)}
            onClick={onSuggest}
          >
            {busy === "cuts" ? (
              <LoaderCircle className="spin" size={14} />
            ) : (
              <Scissors size={14} />
            )}
            {busy === "cuts" ? "Ranking highlights…" : "Suggest cuts"}
          </button>
        </div>
        <p className="fine-print" id={`${id}-length`}>
          {fits
            ? `This resume already fits: ${pagesText(currentPages)}.`
            : `This resume is ${pagesText(currentPages)}. AI ranks your weakest highlights, and you choose what a shorter copy leaves out.`}
        </p>
      </div>

      {review && (
        <section className="proposal-card" aria-label="Cut suggestions">
          <div className="card-heading">
            <strong>
              <Scissors size={16} /> Suggested cuts, weakest first
            </strong>
            <button
              type="button"
              className="icon-button"
              aria-label="Discard cut suggestions"
              onClick={onDiscard}
            >
              <X size={16} />
            </button>
          </div>
          <p className="fine-print">
            Ticked highlights are left out of the copy. This resume stays as it
            is.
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
                    disabled={stale || Boolean(busy)}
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
          <p className="cut-estimate" role="status">
            {`${selectedCuts.length} of ${review.value.cuts.length} ticked. The copy would be ${pagesText(copyPages)}.`}
            {copyPages > target &&
              ` That is still over ${target === 1 ? "one page" : "two pages"}, so tick more or shorten other sections.`}
          </p>
          <p className="fine-print">
            Page counts are estimates. Check PDF proof for the exact length.
          </p>
          {stale && (
            <p className="inline-error">
              This resume changed, so these suggestions are out of date. Ask for
              new ones before creating a copy.
            </p>
          )}
          <button
            type="button"
            className="button primary"
            disabled={stale || Boolean(busy) || selectedCuts.length === 0}
            onClick={onCreateCopy}
          >
            <Copy size={16} /> Create shorter copy
          </button>
        </section>
      )}
    </>
  );
}
