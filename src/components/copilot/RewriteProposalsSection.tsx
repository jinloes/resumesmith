import { CheckSquare, Square } from "lucide-react";
import {
  PROVIDER_LABELS,
  type AiProposal,
  type ProposalSelection,
  type Resume,
  type RoleTailorProposal,
  type SummaryOptionsProposal,
} from "../../model";
import { countSelected } from "./coachModel";
import {
  DiffView,
  findGroundingItem,
  GroundingBadge,
} from "./ProposalPrimitives";

function IncludeToggle({
  included,
  name,
  onToggle,
}: {
  included: boolean;
  name: string;
  onToggle: () => void;
}) {
  return (
    <div className="coach-include">
      <button
        type="button"
        className="pill-toggle"
        aria-pressed={included}
        aria-label={name}
        onClick={onToggle}
      >
        {included ? <CheckSquare size={12} /> : <Square size={12} />} Include
      </button>
      {!included && <span>Keeping original</span>}
    </div>
  );
}

function CheckedBy({ proposal }: { proposal: AiProposal }) {
  if (!proposal.verification) return null;
  return (
    <p className="coach-note">
      Facts checked by {PROVIDER_LABELS[proposal.verification.provider]} (
      {proposal.verification.model}).
    </p>
  );
}

function HighlightChanges({
  original,
  proposed,
  isIncluded,
  toggleName,
  grounding,
  onToggle,
}: {
  original: string[];
  proposed: string[];
  isIncluded: (index: number) => boolean;
  toggleName: (index: number) => string;
  grounding: (index: number) => React.ReactNode;
  onToggle: (index: number) => void;
}) {
  return (
    <ul className="proposal-diff-list">
      {proposed.map((text, index) => {
        const included = isIncluded(index);
        return (
          <li key={index}>
            <DiffView original={original[index] ?? ""} proposed={text} />
            {grounding(index)}
            <IncludeToggle
              included={included}
              name={toggleName(index)}
              onToggle={() => onToggle(index)}
            />
          </li>
        );
      })}
    </ul>
  );
}

export function WholeResumeResult({
  resume,
  proposal,
  selection,
  onChangeSelection,
}: {
  resume: Resume;
  proposal: AiProposal;
  selection: ProposalSelection;
  onChangeSelection: (next: ProposalSelection) => void;
}) {
  const { selected, total } = countSelected(selection);

  const toggle = (
    kind: "experienceBullets" | "projectBullets",
    entryId: string,
    index: number,
  ) => {
    const flags = [...(selection[kind][entryId] ?? [])];
    flags[index] = !(flags[index] ?? true);
    onChangeSelection({
      ...selection,
      [kind]: { ...selection[kind], [entryId]: flags },
    });
  };
  const setAll = (value: boolean) => {
    const mapAll = (record: Record<string, boolean[]>) =>
      Object.fromEntries(
        Object.entries(record).map(([id, flags]) => [
          id,
          flags.map(() => value),
        ]),
      );
    onChangeSelection({
      summary: value,
      experienceBullets: mapAll(selection.experienceBullets),
      projectBullets: mapAll(selection.projectBullets),
    });
  };

  const groups = [
    ...proposal.experience.map((entry) => {
      const original = resume.experience.find(({ id }) => id === entry.id);
      return {
        entry,
        kind: "experienceBullets" as const,
        key: "experience",
        title: original?.role || "Experience",
        toggleTitle: original?.role || "experience",
        original: original?.bullets ?? [],
      };
    }),
    ...(proposal.projects ?? []).map((entry) => {
      const original = resume.projects.find(({ id }) => id === entry.id);
      return {
        entry,
        kind: "projectBullets" as const,
        key: "project",
        title: original?.name || "Project",
        toggleTitle: original?.name || "project",
        original: original?.bullets ?? [],
      };
    }),
  ];

  return (
    <section aria-label="Suggested rewrite">
      <p className="coach-text">
        Check every claim. Turn off anything you want to keep as it is.
      </p>
      <CheckedBy proposal={proposal} />
      {proposal.verificationWarning && (
        <p className="inline-error">{proposal.verificationWarning}</p>
      )}
      {total > 1 && (
        <div className="coach-row">
          <button
            type="button"
            className="coach-link"
            disabled={selected === total}
            onClick={() => setAll(true)}
          >
            Select all
          </button>
          <button
            type="button"
            className="coach-link"
            disabled={selected === 0}
            onClick={() => setAll(false)}
          >
            Keep all original
          </button>
        </div>
      )}
      <h4>Summary</h4>
      <div>
        <p className="proposal-text">
          {proposal.summary ? (
            <DiffView original={resume.summary} proposed={proposal.summary} />
          ) : (
            "(No summary suggested)"
          )}
        </p>
        <GroundingBadge
          item={findGroundingItem(proposal.verification, "summary")}
        />
        <IncludeToggle
          included={selection.summary}
          name="Include summary suggestion"
          onToggle={() =>
            onChangeSelection({ ...selection, summary: !selection.summary })
          }
        />
      </div>
      {groups.map(({ entry, kind, key, title, toggleTitle, original }) => (
        <div key={`${key}:${entry.id}`}>
          <h4>{title}</h4>
          <HighlightChanges
            original={original}
            proposed={entry.bullets}
            isIncluded={(index) => selection[kind][entry.id]?.[index] ?? true}
            toggleName={(index) =>
              `Include suggestion for ${toggleTitle} highlight ${index + 1}`
            }
            grounding={(index) => (
              <GroundingBadge
                item={findGroundingItem(
                  proposal.verification,
                  `${key}:${entry.id}:${index}`,
                )}
              />
            )}
            onToggle={(index) => toggle(kind, entry.id, index)}
          />
        </div>
      ))}
      {proposal.notes.length > 0 && (
        <div className="proposal-notes">
          <h4>Things to consider</h4>
          <ul>
            {proposal.notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function SummaryResult({
  proposal,
  choice,
  disabled,
  onChoose,
}: {
  proposal: SummaryOptionsProposal;
  choice: number | null;
  disabled: boolean;
  onChoose: (index: number) => void;
}) {
  return (
    <section aria-label="Summary options">
      {proposal.verificationWarning && (
        <p className="inline-error">{proposal.verificationWarning}</p>
      )}
      <fieldset className="coach-choices">
        <legend className="visually-hidden">Choose a summary</legend>
        {proposal.options.map((option, index) => (
          <div key={index} className="coach-choice">
            <label>
              <input
                type="radio"
                name="summary-choice"
                checked={choice === index}
                disabled={disabled}
                onChange={() => onChoose(index)}
              />
              <span>
                <strong>{option.label}</strong>
                <span className="coach-choice-text">{option.summary}</span>
              </span>
            </label>
            <GroundingBadge
              item={findGroundingItem(proposal.verification, `option:${index}`)}
            />
          </div>
        ))}
      </fieldset>
    </section>
  );
}

export function RoleResult({
  name,
  original,
  proposal,
  selection,
  onChangeSelection,
}: {
  name: string;
  original: string[];
  proposal: RoleTailorProposal;
  selection: boolean[];
  onChangeSelection: (next: boolean[]) => void;
}) {
  return (
    <section aria-label="Role suggestions">
      <p className="coach-label">{name}</p>
      <p className="coach-text">
        Check every claim. Turn off anything you want to keep as it is.
      </p>
      {proposal.verificationWarning && (
        <p className="inline-error">{proposal.verificationWarning}</p>
      )}
      <HighlightChanges
        original={original}
        proposed={proposal.bullets}
        isIncluded={(index) => selection[index] ?? true}
        toggleName={(index) => `Include tailored highlight ${index + 1}`}
        grounding={(index) => (
          <GroundingBadge
            item={findGroundingItem(proposal.verification, `bullet:${index}`)}
          />
        )}
        onToggle={(index) => {
          const next = [...selection];
          next[index] = !(next[index] ?? true);
          onChangeSelection(next);
        }}
      />
    </section>
  );
}
