import { useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Layers,
  LoaderCircle,
  Plus,
  Shapes,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  APPROACHING_BULLET_CHARS,
  findBulletAtsIssues,
  MAX_BULLET_RECOMMENDED_CHARS,
} from "../../audit";
import {
  findUngroupedSkills,
  type CustomEntry,
  type CustomSection,
  type Resume,
  type SkillGroup,
  type SkillGroupsApplyOptions,
  type SkillGroupsProposal,
} from "../../model";
import { desktop } from "../../platform";
import {
  EntryControls,
  Field,
  move,
  SkillChipsManager,
  type ChangeMeta,
} from "./FieldPrimitives";

export type SkillGroupingControls = {
  providerLabel: string;
  providerReady: boolean;
  busy: boolean;
  consent: boolean;
  onConsent: (value: boolean) => void;
  onGenerate: () => void;
  proposal: SkillGroupsProposal | null;
  stale: boolean;
  onApply: (options?: SkillGroupsApplyOptions) => void;
  onDiscard: () => void;
};

function SkillGroupsProposalReview({
  proposal,
  stale,
  onApply,
  onDiscard,
}: {
  proposal: SkillGroupsProposal;
  stale: boolean;
  onApply: (options?: SkillGroupsApplyOptions) => void;
  onDiscard: () => void;
}) {
  const [selectedFormatting, setSelectedFormatting] = useState<
    Record<string, boolean>
  >({});
  const [selectedRemovals, setSelectedRemovals] = useState<
    Record<string, boolean>
  >({});

  const renameMap = new Map<string, string>();
  for (const item of proposal.formattingSuggestions) {
    const key = item.skill.toLowerCase();
    if (selectedFormatting[key] && !selectedRemovals[key]) {
      renameMap.set(key, item.suggested);
    }
  }

  const previewGroups = proposal.groups
    .map((group) => ({
      category: group.category,
      items: group.items
        .filter((item) => !selectedRemovals[item.toLowerCase()])
        .map((item) => renameMap.get(item.toLowerCase()) ?? item),
    }))
    .filter((group) => group.items.length > 0);

  const relevanceLabel = (level: "high" | "medium" | "low") =>
    level === "high"
      ? "Strong match"
      : level === "medium"
        ? "Optional"
        : "Consider removing";

  return (
    <div
      className="skill-groups-proposal"
      role="region"
      aria-label="Proposed skill groups"
    >
      <div className="skill-groups-proposal-header">
        <strong>Proposed skill groups</strong>
        {stale && (
          <span className="stale-badge" role="status">
            <AlertTriangle size={12} /> Skills list changed — regenerate before
            applying
          </span>
        )}
      </div>
      <div className="skill-groups-proposal-list">
        {previewGroups.map((group, idx) => (
          <p className="skill-groups-proposal-row" key={idx}>
            <strong>{group.category}: </strong>
            {group.items.join("  ·  ")}
          </p>
        ))}
      </div>

      {proposal.formattingSuggestions.length > 0 && (
        <div className="skill-groups-subblock">
          <strong className="skill-groups-subblock-title">
            Formatting suggestions
          </strong>
          <ul className="skill-groups-feedback-list">
            {proposal.formattingSuggestions.map((item) => {
              const key = item.skill.toLowerCase();
              const removed = Boolean(selectedRemovals[key]);
              return (
                <li className="skill-groups-feedback-item" key={key}>
                  <label className="skill-groups-check-row">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedFormatting[key]) && !removed}
                      disabled={stale || removed}
                      onChange={(event) =>
                        setSelectedFormatting((prev) => ({
                          ...prev,
                          [key]: event.target.checked,
                        }))
                      }
                    />
                    <span>
                      <strong>{item.skill}</strong> →{" "}
                      <strong>{item.suggested}</strong>
                      <span className="skill-groups-reason">
                        {" "}
                        — {item.reason}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {proposal.relevanceFeedback.length > 0 && (
        <div className="skill-groups-subblock">
          <strong className="skill-groups-subblock-title">
            Relevance &amp; ATS review
          </strong>
          <ul className="skill-groups-feedback-list">
            {proposal.relevanceFeedback.map((item) => {
              const key = item.skill.toLowerCase();
              const canRemove = item.relevance !== "high";
              return (
                <li className="skill-groups-feedback-item" key={key}>
                  <div className="skill-groups-relevance-row">
                    <span
                      className={`skill-relevance-badge skill-relevance--${item.relevance}`}
                    >
                      {relevanceLabel(item.relevance)}
                    </span>
                    <span className="skill-groups-relevance-text">
                      <strong>{item.skill}</strong> — {item.reason}
                    </span>
                  </div>
                  {canRemove && (
                    <label className="skill-groups-remove-check">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedRemovals[key])}
                        disabled={stale}
                        onChange={(event) =>
                          setSelectedRemovals((prev) => ({
                            ...prev,
                            [key]: event.target.checked,
                          }))
                        }
                      />
                      <span>Remove “{item.skill}” from skills list</span>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {proposal.notes.length > 0 && (
        <ul className="skill-groups-proposal-notes">
          {proposal.notes.map((note, idx) => (
            <li key={idx}>{note}</li>
          ))}
        </ul>
      )}
      <div className="button-row">
        <button
          type="button"
          className="button primary small"
          disabled={stale}
          onClick={() =>
            onApply({
              applyFormattingSkills: Object.entries(selectedFormatting)
                .filter(([, checked]) => checked)
                .map(([skill]) => skill),
              removeSkills: Object.entries(selectedRemovals)
                .filter(([, checked]) => checked)
                .map(([skill]) => skill),
            })
          }
        >
          <Check size={14} /> Apply groups
        </button>
        <button
          type="button"
          className="button secondary small"
          onClick={onDiscard}
        >
          <X size={14} /> Discard
        </button>
      </div>
    </div>
  );
}

export function SkillsSection({
  resume,
  badgeNumber,
  open,
  onToggleSection,
  onChange,
  skillGrouping,
}: {
  resume: Resume;
  badgeNumber: string;
  open: boolean;
  onToggleSection: (event: React.SyntheticEvent<HTMLDetailsElement>) => void;
  onChange: (resume: Resume, meta?: ChangeMeta) => void;
  skillGrouping?: SkillGroupingControls;
}) {
  const skillGroup = (id: string, patch: Partial<SkillGroup>) =>
    onChange({
      ...resume,
      skillGroups: resume.skillGroups.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry,
      ),
    });

  const nonEmptySkills = resume.skills.map((s) => s.trim()).filter(Boolean);
  const activeGroups = resume.skillGroups.filter(
    (g) => g.category.trim() || g.items.some((i) => i.trim()),
  );
  const ungroupedSkills =
    activeGroups.length > 0 ? findUngroupedSkills(resume) : [];

  return (
    <details
      className="editor-section"
      data-editor-section="skills"
      open={open}
      onToggle={onToggleSection}
    >
      <summary>
        <span>
          <Shapes size={17} /> Skills
        </span>
        <span className="section-number">{badgeNumber}</span>
      </summary>
      <div className="section-fields">
        <SkillChipsManager
          skills={resume.skills}
          onChangeSkills={(skills, discrete) =>
            onChange({ ...resume, skills }, { discrete })
          }
        />
        <Field
          label="Skills, separated by commas"
          value={resume.skills.join(",")}
          onChange={(value) =>
            onChange({
              ...resume,
              skills: value
                .split(",")
                .slice(0, 100)
                .map((skill) => skill.slice(0, 100)),
            })
          }
          multiline
          rows={3}
          maxLength={10_000}
          placeholder="Product design, Figma, User research"
          hint="Your master skills list. Use skills you can confidently discuss in an interview."
        />

        {skillGrouping && (
          <div className="skill-groups-ai-card">
            <div className="skill-groups-ai-heading">
              <Sparkles size={15} />
              <strong>Auto-group skills with AI</strong>
            </div>
            <p className="fine-print">
              Organizes your skills list into ATS- and recruiter-friendly
              categories, suggests standard formatting, and flags low-relevance
              skills using {skillGrouping.providerLabel}
              {resume.jobDescription.trim()
                ? " and your target job description"
                : ""}
              . Contact details are never sent, and no new skills are invented.
            </p>
            <label className="consent-check">
              <input
                type="checkbox"
                checked={skillGrouping.consent}
                disabled={
                  !desktop ||
                  !skillGrouping.providerReady ||
                  !nonEmptySkills.length ||
                  skillGrouping.busy
                }
                onChange={(event) =>
                  skillGrouping.onConsent(event.target.checked)
                }
              />
              <span>
                Send my skills list
                {resume.jobDescription.trim()
                  ? " and job description"
                  : ""} to {skillGrouping.providerLabel} to propose skill
                categories.
              </span>
            </label>
            <div className="button-row">
              <button
                type="button"
                className="button secondary small"
                disabled={
                  !desktop ||
                  !skillGrouping.providerReady ||
                  !skillGrouping.consent ||
                  !nonEmptySkills.length ||
                  skillGrouping.busy
                }
                onClick={skillGrouping.onGenerate}
              >
                {skillGrouping.busy ? (
                  <LoaderCircle size={14} className="spin" />
                ) : (
                  <Sparkles size={14} />
                )}
                {skillGrouping.busy
                  ? "Grouping skills…"
                  : activeGroups.length > 0
                    ? "Regenerate groups with AI"
                    : "Auto-group skills with AI"}
              </button>
            </div>
            {!desktop && (
              <p className="fine-print">
                AI skill grouping is available in the desktop app.
              </p>
            )}
            {desktop && !skillGrouping.providerReady && (
              <p className="fine-print" role="status">
                Configure {skillGrouping.providerLabel} in Tailor &amp; Coach →
                Provider Setup to auto-group skills.
              </p>
            )}

            {skillGrouping.proposal && (
              <SkillGroupsProposalReview
                key={JSON.stringify(skillGrouping.proposal)}
                proposal={skillGrouping.proposal}
                stale={skillGrouping.stale}
                onApply={skillGrouping.onApply}
                onDiscard={skillGrouping.onDiscard}
              />
            )}
          </div>
        )}

        {activeGroups.length > 0 && (
          <div className="skill-groups-active-bar">
            <span>
              Your resume shows these{" "}
              <strong>
                {activeGroups.length}{" "}
                {activeGroups.length === 1 ? "group" : "groups"}
              </strong>{" "}
              instead of the flat list above. Your skills list stays saved as
              your source of truth.
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                onChange(
                  { ...resume, skillGroups: [] },
                  { discrete: true, deletedLabel: "Skill groups" },
                )
              }
            >
              Clear groups (show flat list)
            </button>
          </div>
        )}

        {ungroupedSkills.length > 0 && (
          <p className="skill-groups-ungrouped-hint" role="status">
            {ungroupedSkills.length}{" "}
            {ungroupedSkills.length === 1 ? "skill" : "skills"} in your list{" "}
            {ungroupedSkills.length === 1 ? "isn't" : "aren't"} in the groups
            below yet ({ungroupedSkills.slice(0, 4).join(", ")}
            {ungroupedSkills.length > 4
              ? ` +${ungroupedSkills.length - 4} more`
              : ""}
            ). Re-run AI grouping or add{" "}
            {ungroupedSkills.length === 1 ? "it" : "them"} to a category.
          </p>
        )}

        {resume.skillGroups.map((group, index) => (
          <div className="entry-card" key={group.id} data-entry-id={group.id}>
            <div className="entry-topline">
              <strong className="entry-card-title">
                Skill category {index + 1}
              </strong>
              <EntryControls
                label={`skill category ${index + 1}`}
                index={index}
                length={resume.skillGroups.length}
                onMove={(direction) =>
                  onChange(
                    {
                      ...resume,
                      skillGroups: move(resume.skillGroups, index, direction),
                    },
                    { discrete: true },
                  )
                }
                onRemove={() =>
                  onChange(
                    {
                      ...resume,
                      skillGroups: resume.skillGroups.filter(
                        (item) => item.id !== group.id,
                      ),
                    },
                    {
                      discrete: true,
                      deletedLabel:
                        group.category.trim() || `Skill category ${index + 1}`,
                    },
                  )
                }
              />
            </div>
            <Field
              label={`Category heading ${index + 1}`}
              value={group.category}
              onChange={(category) => skillGroup(group.id, { category })}
              placeholder="e.g. Languages, Cloud & DevOps, Product"
            />
            <Field
              label={`Category ${index + 1} skills`}
              value={group.items.join(", ")}
              onChange={(value) =>
                skillGroup(group.id, {
                  items: value
                    .split(",")
                    .slice(0, 50)
                    .map((item) => item.trimStart().slice(0, 100)),
                })
              }
              placeholder="TypeScript, Rust, SQL"
            />
          </div>
        ))}
        <button
          type="button"
          className="add-button"
          disabled={resume.skillGroups.length >= 20}
          onClick={() =>
            onChange(
              {
                ...resume,
                skillGroups: [
                  ...resume.skillGroups,
                  {
                    id: crypto.randomUUID(),
                    category: "",
                    items: [],
                  },
                ],
              },
              { discrete: true },
            )
          }
        >
          <Plus size={16} /> Add skill category
        </button>
      </div>
    </details>
  );
}

export function CustomSectionsEditor({
  resume,
  badgeNumber,
  open,
  onToggleSection,
  onChange,
}: {
  resume: Resume;
  badgeNumber: string;
  open: boolean;
  onToggleSection: (event: React.SyntheticEvent<HTMLDetailsElement>) => void;
  onChange: (resume: Resume, meta?: ChangeMeta) => void;
}) {
  const customSection = (id: string, patch: Partial<CustomSection>) =>
    onChange({
      ...resume,
      customSections: resume.customSections.map((section) =>
        section.id === id ? { ...section, ...patch } : section,
      ),
    });
  const customEntry = (
    sectionId: string,
    entryId: string,
    patch: Partial<CustomEntry>,
    meta?: ChangeMeta,
  ) =>
    onChange(
      {
        ...resume,
        customSections: resume.customSections.map((section) =>
          section.id === sectionId
            ? {
                ...section,
                entries: section.entries.map((entry) =>
                  entry.id === entryId ? { ...entry, ...patch } : entry,
                ),
              }
            : section,
        ),
      },
      meta,
    );

  return (
    <details
      className="editor-section"
      data-editor-section="custom"
      open={open}
      onToggle={onToggleSection}
    >
      <summary>
        <span>
          <Layers size={17} /> Custom sections{" "}
          <span className="count">{resume.customSections.length}</span>
        </span>
        <span className="section-number">{badgeNumber}</span>
      </summary>
      <div className="section-fields">
        {resume.customSections.map((section, sectionIndex) => (
          <div
            className="entry-card"
            key={section.id}
            data-entry-id={section.id}
          >
            <div className="entry-topline">
              <strong className="entry-card-title">
                Custom section {sectionIndex + 1}
              </strong>
              <EntryControls
                label={`custom section ${sectionIndex + 1}`}
                index={sectionIndex}
                length={resume.customSections.length}
                onMove={(direction) =>
                  onChange(
                    {
                      ...resume,
                      customSections: move(
                        resume.customSections,
                        sectionIndex,
                        direction,
                      ),
                    },
                    { discrete: true },
                  )
                }
                onRemove={() =>
                  onChange(
                    {
                      ...resume,
                      customSections: resume.customSections.filter(
                        (item) => item.id !== section.id,
                      ),
                    },
                    {
                      discrete: true,
                      deletedLabel:
                        section.title.trim() ||
                        `Custom section ${sectionIndex + 1}`,
                    },
                  )
                }
              />
            </div>
            <Field
              label={`Custom section title ${sectionIndex + 1}`}
              value={section.title}
              onChange={(title) => customSection(section.id, { title })}
              placeholder="Volunteering, Awards, Publications, Speaking"
            />
            {section.entries.map((entry, entryIndex) => (
              <div className="nested-entry" key={entry.id}>
                <div className="entry-topline">
                  <strong>
                    Entry {sectionIndex + 1}.{entryIndex + 1}
                  </strong>
                  <button
                    type="button"
                    className="icon-button danger"
                    aria-label={`Remove entry ${sectionIndex + 1}.${entryIndex + 1}`}
                    onClick={() =>
                      customSection(section.id, {
                        entries: section.entries.filter(
                          (item) => item.id !== entry.id,
                        ),
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="field-grid">
                  <Field
                    label={`Entry heading ${sectionIndex + 1}.${entryIndex + 1}`}
                    value={entry.heading}
                    onChange={(heading) =>
                      customEntry(section.id, entry.id, { heading })
                    }
                    placeholder="Role, award, or talk title"
                  />
                  <Field
                    label={`Entry date ${sectionIndex + 1}.${entryIndex + 1}`}
                    value={entry.date}
                    onChange={(date) =>
                      customEntry(section.id, entry.id, { date })
                    }
                    placeholder="2025"
                  />
                </div>
                <Field
                  label={`Entry organization ${sectionIndex + 1}.${entryIndex + 1}`}
                  value={entry.subheading}
                  onChange={(subheading) =>
                    customEntry(section.id, entry.id, { subheading })
                  }
                  placeholder="Organization, publication, or venue"
                />
                {entry.bullets.map((bText, bIdx) => {
                  const atsIssues = findBulletAtsIssues(bText);
                  const charCount = bText.trim().length;
                  const overLength = charCount > MAX_BULLET_RECOMMENDED_CHARS;
                  const nearLength = charCount >= APPROACHING_BULLET_CHARS;
                  return (
                    <div className="bullet-editor" key={bIdx}>
                      <Field
                        label={`Entry detail ${sectionIndex + 1}.${entryIndex + 1}.${bIdx + 1}`}
                        value={bText}
                        multiline
                        rows={2}
                        maxLength={2_000}
                        onChange={(val) =>
                          customEntry(section.id, entry.id, {
                            bullets: entry.bullets.map((b, i) =>
                              i === bIdx ? val : b,
                            ),
                          })
                        }
                      />
                      {nearLength && (
                        <p
                          className={`bullet-char-count${overLength ? " bullet-char-count--over" : ""}`}
                        >
                          {charCount} / {MAX_BULLET_RECOMMENDED_CHARS} chars
                          {overLength ? " — trim to 1–2 lines" : ""}
                        </p>
                      )}
                      {atsIssues.length > 0 && (
                        <p className="bullet-ats-hint" role="status">
                          ATS check: remove {atsIssues.join(", ")} for clean
                          parsing.
                        </p>
                      )}
                      <div className="bullet-editor-actions">
                        <span />
                        <div className="entry-controls">
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Move entry detail ${sectionIndex + 1}.${entryIndex + 1}.${bIdx + 1} up`}
                            disabled={bIdx === 0}
                            onClick={() =>
                              customEntry(
                                section.id,
                                entry.id,
                                { bullets: move(entry.bullets, bIdx, -1) },
                                { discrete: true },
                              )
                            }
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Move entry detail ${sectionIndex + 1}.${entryIndex + 1}.${bIdx + 1} down`}
                            disabled={bIdx === entry.bullets.length - 1}
                            onClick={() =>
                              customEntry(
                                section.id,
                                entry.id,
                                { bullets: move(entry.bullets, bIdx, 1) },
                                { discrete: true },
                              )
                            }
                          >
                            <ArrowDown size={14} />
                          </button>
                          <span
                            className="entry-controls-divider"
                            aria-hidden="true"
                          />
                          <button
                            type="button"
                            className="icon-button danger"
                            aria-label={`Remove entry detail ${sectionIndex + 1}.${entryIndex + 1}.${bIdx + 1}`}
                            onClick={() =>
                              customEntry(
                                section.id,
                                entry.id,
                                {
                                  bullets: entry.bullets.filter(
                                    (_, i) => i !== bIdx,
                                  ),
                                },
                                { discrete: true },
                              )
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="text-button add-inline"
                  disabled={entry.bullets.length >= 30}
                  onClick={() =>
                    customEntry(section.id, entry.id, {
                      bullets: [...entry.bullets, ""],
                    })
                  }
                >
                  <Plus size={14} /> Add detail bullet
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-button add-inline"
              disabled={section.entries.length >= 20}
              onClick={() =>
                customSection(section.id, {
                  entries: [
                    ...section.entries,
                    {
                      id: crypto.randomUUID(),
                      heading: "",
                      subheading: "",
                      date: "",
                      bullets: [],
                    },
                  ],
                })
              }
            >
              <Plus size={14} /> Add section entry
            </button>
          </div>
        ))}
        <button
          type="button"
          className="add-button"
          disabled={resume.customSections.length >= 10}
          onClick={() =>
            onChange(
              {
                ...resume,
                customSections: [
                  ...resume.customSections,
                  {
                    id: crypto.randomUUID(),
                    title: "",
                    entries: [
                      {
                        id: crypto.randomUUID(),
                        heading: "",
                        subheading: "",
                        date: "",
                        bullets: [],
                      },
                    ],
                  },
                ],
              },
              { discrete: true },
            )
          }
        >
          <Plus size={16} /> Add custom section
        </button>
      </div>
    </details>
  );
}
