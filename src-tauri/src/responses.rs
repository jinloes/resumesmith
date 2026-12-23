use crate::{
    contract::*,
    validation::{validate_bullets, validate_nonempty_text, validate_text},
};
use std::collections::{HashMap, HashSet};

pub(crate) fn copilot_json_candidates(output: &[u8]) -> CommandResult<Vec<String>> {
    if output.len() > MAX_GENERATION_OUTPUT_BYTES {
        return Err("Copilot response exceeds the 128 KB limit".to_string());
    }
    let text = std::str::from_utf8(output)
        .map_err(|error| format!("Copilot response is not valid UTF-8: {error}"))?
        .trim();
    let mut candidates = vec![text.to_string()];
    if let Some(fenced) = extract_single_fenced_json(text) {
        candidates.push(fenced);
    }
    Ok(candidates)
}

#[cfg(test)]
pub(crate) fn parse_ai_proposal<'a, I>(output: &[u8], expected_ids: I) -> CommandResult<AiProposal>
where
    I: IntoIterator<Item = &'a str>,
{
    parse_ai_proposal_with_projects(output, expected_ids, std::iter::empty())
}

pub(crate) fn parse_ai_proposal_with_projects<'a, E, P>(
    output: &[u8],
    expected_experience_ids: E,
    expected_project_ids: P,
) -> CommandResult<AiProposal>
where
    E: IntoIterator<Item = &'a str>,
    P: IntoIterator<Item = &'a str>,
{
    if output.len() > MAX_GENERATION_OUTPUT_BYTES {
        return Err("Copilot response exceeds the 128 KB limit".to_string());
    }
    let text = std::str::from_utf8(output)
        .map_err(|error| format!("Copilot response is not valid UTF-8: {error}"))?
        .trim();
    let expected_experience_ids: HashSet<&str> = expected_experience_ids.into_iter().collect();
    let expected_project_ids: HashSet<&str> = expected_project_ids.into_iter().collect();
    let mut candidates = vec![text.to_string()];
    if let Some(fenced) = extract_single_fenced_json(text) {
        candidates.push(fenced);
    }
    let mut last_error = None;
    for candidate in candidates {
        match serde_json::from_str::<AiProposal>(&candidate) {
            Ok(mut proposal) => {
                match validate_ai_proposal(
                    &proposal,
                    &expected_experience_ids,
                    &expected_project_ids,
                ) {
                    Ok(()) => {
                        // Only the separate verifier step may fill these in.
                        proposal.verification = None;
                        proposal.verification_warning = None;
                        return Ok(proposal);
                    }
                    Err(error) => last_error = Some(error),
                }
            }
            Err(error) => {
                last_error = Some(format!(
                    "Copilot response is not valid proposal JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "Copilot response was empty".to_string()))
}

fn extract_single_fenced_json(text: &str) -> Option<String> {
    let start = text.find("```")?;
    let end_relative = text[start + 3..].find("```")?;
    let end = start + 3 + end_relative;
    if text[end + 3..].contains("```") {
        return None;
    }
    let mut body = &text[start + 3..end];
    if let Some(newline) = body.find('\n') {
        let language = body[..newline].trim();
        if language.is_empty() || language.eq_ignore_ascii_case("json") {
            body = &body[newline + 1..];
        }
    }
    Some(body.trim().to_string())
}

fn validate_proposal_entries(
    entries: &[ProposalExperience],
    expected_ids: &HashSet<&str>,
    max_entries: usize,
    kind_label: &str,
) -> CommandResult<()> {
    if entries.len() != expected_ids.len() {
        return Err(format!(
            "Copilot proposal must contain exactly one entry per original {kind_label}"
        ));
    }
    if entries.len() > max_entries {
        return Err(format!(
            "Copilot proposal may contain at most {max_entries} {kind_label} entries"
        ));
    }
    let mut seen = HashSet::with_capacity(entries.len());
    for entry in entries {
        validate_nonempty_text(
            &format!("proposal {kind_label} id"),
            &entry.id,
            MAX_ID_BYTES,
        )?;
        if !expected_ids.contains(entry.id.as_str()) {
            return Err(format!(
                "Copilot proposal contains unknown {kind_label} id: {}",
                entry.id
            ));
        }
        if !seen.insert(entry.id.as_str()) {
            return Err(format!(
                "Copilot proposal contains duplicate {kind_label} id: {}",
                entry.id
            ));
        }
        validate_bullets(&entry.bullets, &format!("proposal.{kind_label}.bullets"))?;
    }
    if seen.len() != expected_ids.len() {
        return Err(format!(
            "Copilot proposal is missing an original {kind_label} id"
        ));
    }
    Ok(())
}

pub(crate) fn validate_ai_proposal(
    proposal: &AiProposal,
    expected_experience_ids: &HashSet<&str>,
    expected_project_ids: &HashSet<&str>,
) -> CommandResult<()> {
    validate_text("proposal.summary", &proposal.summary, MAX_SUMMARY_BYTES)?;
    validate_proposal_entries(
        &proposal.experience,
        expected_experience_ids,
        MAX_EXPERIENCE,
        "experience",
    )?;
    validate_proposal_entries(
        &proposal.projects,
        expected_project_ids,
        MAX_PROJECTS,
        "project",
    )?;
    if proposal.notes.len() > MAX_PROPOSAL_NOTES {
        return Err(format!(
            "Copilot proposal may contain at most {MAX_PROPOSAL_NOTES} notes"
        ));
    }
    for note in &proposal.notes {
        validate_text("proposal note", note, MAX_BULLET_BYTES)?;
    }
    Ok(())
}

fn ensure_same_bullet_count(returned: usize, source: usize) -> CommandResult<()> {
    if returned == source {
        Ok(())
    } else {
        Err(
            "AI changed the number of highlights in a role or project. Nothing has been changed; try again."
                .to_string(),
        )
    }
}

/// Review pairs each rewrite with the original at the same position, so counts must match.
pub(crate) fn ensure_proposal_keeps_bullet_counts(
    proposal: &AiProposal,
    resume: &Resume,
) -> CommandResult<()> {
    for entry in &proposal.experience {
        if let Some(source) = resume.experience.iter().find(|item| item.id == entry.id) {
            ensure_same_bullet_count(entry.bullets.len(), source.bullets.len())?;
        }
    }
    for entry in &proposal.projects {
        if let Some(source) = resume.projects.iter().find(|item| item.id == entry.id) {
            ensure_same_bullet_count(entry.bullets.len(), source.bullets.len())?;
        }
    }
    Ok(())
}

pub(crate) fn ensure_role_keeps_bullet_count(
    proposal: &RoleTailorProposal,
    resume: &Resume,
) -> CommandResult<()> {
    let source = resume
        .experience
        .iter()
        .map(|entry| (&entry.id, entry.bullets.len()))
        .chain(
            resume
                .projects
                .iter()
                .map(|entry| (&entry.id, entry.bullets.len())),
        )
        .find(|(id, _)| **id == proposal.entry_id);
    match source {
        Some((_, count)) => ensure_same_bullet_count(proposal.bullets.len(), count),
        None => Err("AI response returned a mismatched entryId".to_string()),
    }
}

pub(crate) fn summary_option_candidates(
    proposal: &SummaryOptionsProposal,
) -> Vec<(String, String)> {
    proposal
        .options
        .iter()
        .enumerate()
        .map(|(index, option)| (format!("option:{index}"), option.summary.clone()))
        .collect()
}

fn json_candidates(output: &[u8]) -> CommandResult<Vec<String>> {
    if output.len() > MAX_GENERATION_OUTPUT_BYTES {
        return Err("AI response exceeds the 128 KB limit".to_string());
    }
    let text = std::str::from_utf8(output)
        .map_err(|error| format!("AI response is not valid UTF-8: {error}"))?
        .trim();
    let mut candidates = vec![text.to_string()];
    if let Some(fenced) = extract_single_fenced_json(text) {
        candidates.push(fenced);
    }
    Ok(candidates)
}

pub(crate) fn parse_summary_options_response(
    output: &[u8],
) -> CommandResult<SummaryOptionsProposal> {
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<SummaryOptionsRawResponse>(&candidate) {
            Ok(proposal) => {
                if proposal.options.is_empty() || proposal.options.len() > MAX_SUMMARY_OPTIONS {
                    last_error = Some(format!(
                        "Summary options must contain between 1 and {MAX_SUMMARY_OPTIONS} items"
                    ));
                    continue;
                }
                let mut valid = true;
                for option in &proposal.options {
                    if let Err(err) = validate_nonempty_text("option.label", &option.label, 80)
                        .and_then(|()| {
                            validate_nonempty_text(
                                "option.summary",
                                &option.summary,
                                MAX_SUMMARY_BYTES,
                            )
                        })
                    {
                        last_error = Some(err);
                        valid = false;
                        break;
                    }
                }
                if valid {
                    return Ok(SummaryOptionsProposal {
                        options: proposal.options,
                        verification: None,
                        verification_warning: None,
                    });
                }
            }
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid summary options JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

pub(crate) fn parse_role_tailor_response(
    output: &[u8],
    expected_entry_id: &str,
) -> CommandResult<RoleTailorProposal> {
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<RoleTailorRawResponse>(&candidate) {
            Ok(raw) => {
                if raw.entry_id != expected_entry_id {
                    last_error = Some("AI response returned a mismatched entryId".to_string());
                    continue;
                }
                if let Err(err) = validate_bullets(&raw.bullets, "roleTailor.bullets") {
                    last_error = Some(err);
                    continue;
                }
                if raw.notes.len() > MAX_PROPOSAL_NOTES {
                    last_error = Some("Too many role tailoring notes".to_string());
                    continue;
                }
                if let Some(err) = raw
                    .notes
                    .iter()
                    .find_map(|n| validate_text("roleTailor.note", n, MAX_BULLET_BYTES).err())
                {
                    last_error = Some(err);
                    continue;
                }
                return Ok(RoleTailorProposal {
                    entry_id: raw.entry_id,
                    bullets: raw.bullets,
                    notes: raw.notes,
                    verification: None,
                    verification_warning: None,
                });
            }
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid role tailoring JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

pub(crate) fn parse_bullet_cuts_response(
    output: &[u8],
    positions: &HashMap<String, HighlightPosition>,
) -> CommandResult<CutProposal> {
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<CutsRawResponse>(&candidate) {
            Ok(raw) => match resolve_cuts(raw, positions) {
                Ok(proposal) => return Ok(proposal),
                Err(error) => last_error = Some(error),
            },
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid bullet cuts JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

fn resolve_cuts(
    raw: CutsRawResponse,
    positions: &HashMap<String, HighlightPosition>,
) -> CommandResult<CutProposal> {
    if raw.cuts.is_empty() || raw.cuts.len() > MAX_CUT_SUGGESTIONS {
        return Err(format!(
            "AI must suggest between 1 and {MAX_CUT_SUGGESTIONS} highlights to cut"
        ));
    }
    let mut seen = HashSet::with_capacity(raw.cuts.len());
    let mut cuts = Vec::with_capacity(raw.cuts.len());
    for cut in raw.cuts {
        let position = positions
            .get(&cut.key)
            .ok_or_else(|| "AI suggested cutting a highlight that does not exist".to_string())?;
        validate_nonempty_text("cut reason", &cut.reason, MAX_BULLET_BYTES)?;
        if cut.reason.chars().count() > MAX_CUT_REASON_CHARS {
            return Err(format!(
                "A cut reason exceeds {MAX_CUT_REASON_CHARS} characters"
            ));
        }
        if !seen.insert(cut.key) {
            return Err("AI suggested cutting the same highlight twice".to_string());
        }
        cuts.push(CutSuggestion {
            section: position.section,
            entry_id: position.entry_id.clone(),
            bullet_index: position.bullet_index,
            reason: cut.reason,
        });
    }
    Ok(CutProposal { cuts })
}

pub(crate) fn parse_imported_structure_response(
    output: &[u8],
) -> CommandResult<ImportedStructureProposal> {
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<ImportedStructureProposal>(&candidate) {
            Ok(parsed) => match validate_imported_structure(&parsed) {
                Ok(()) => return Ok(parsed),
                Err(err) => last_error = Some(err),
            },
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid import structure JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

fn validate_imported_structure(draft: &ImportedStructureProposal) -> CommandResult<()> {
    validate_text("headline", &draft.headline, MAX_SHORT_TEXT_BYTES)?;
    validate_text("summary", &draft.summary, MAX_SUMMARY_BYTES)?;
    if draft.experience.len() > MAX_EXPERIENCE {
        return Err("Too many imported experience entries".to_string());
    }
    for exp in &draft.experience {
        validate_text("experience.role", &exp.role, MAX_SHORT_TEXT_BYTES)?;
        validate_text("experience.company", &exp.company, MAX_SHORT_TEXT_BYTES)?;
        validate_text("experience.location", &exp.location, MAX_SHORT_TEXT_BYTES)?;
        validate_text(
            "experience.startDate",
            &exp.start_date,
            MAX_SHORT_TEXT_BYTES,
        )?;
        validate_text("experience.endDate", &exp.end_date, MAX_SHORT_TEXT_BYTES)?;
        validate_bullets(&exp.bullets, "experience.bullets")?;
    }
    if draft.projects.len() > MAX_PROJECTS {
        return Err("Too many imported projects".to_string());
    }
    for proj in &draft.projects {
        validate_text("project.name", &proj.name, MAX_SHORT_TEXT_BYTES)?;
        validate_text("project.subtitle", &proj.subtitle, MAX_SHORT_TEXT_BYTES)?;
        validate_text("project.startDate", &proj.start_date, MAX_SHORT_TEXT_BYTES)?;
        validate_text("project.endDate", &proj.end_date, MAX_SHORT_TEXT_BYTES)?;
        validate_bullets(&proj.bullets, "project.bullets")?;
    }
    if draft.education.len() > MAX_EDUCATION {
        return Err("Too many imported education entries".to_string());
    }
    for edu in &draft.education {
        validate_text("education.school", &edu.school, MAX_SHORT_TEXT_BYTES)?;
        validate_text(
            "education.degreeType",
            &edu.degree_type,
            MAX_SHORT_TEXT_BYTES,
        )?;
        validate_text("education.degree", &edu.degree, MAX_SHORT_TEXT_BYTES)?;
        validate_text("education.location", &edu.location, MAX_SHORT_TEXT_BYTES)?;
        validate_text(
            "education.graduation",
            &edu.graduation,
            MAX_SHORT_TEXT_BYTES,
        )?;
    }
    if draft.certifications.len() > MAX_CERTIFICATIONS {
        return Err("Too many imported certifications".to_string());
    }
    for cert in &draft.certifications {
        validate_text("certification.name", &cert.name, MAX_SHORT_TEXT_BYTES)?;
        validate_text("certification.issuer", &cert.issuer, MAX_SHORT_TEXT_BYTES)?;
        validate_text("certification.date", &cert.date, MAX_SHORT_TEXT_BYTES)?;
    }
    if draft.skills.len() > MAX_SKILLS {
        return Err("Too many imported skills".to_string());
    }
    for skill in &draft.skills {
        validate_text("skill", skill, 100)?;
    }
    if draft.skill_groups.len() > MAX_SKILL_GROUPS {
        return Err("Too many imported skill groups".to_string());
    }
    for group in &draft.skill_groups {
        validate_text("skillGroup.category", &group.category, MAX_SHORT_TEXT_BYTES)?;
        if group.items.len() > MAX_SKILLS_PER_GROUP {
            return Err("Too many items in imported skill group".to_string());
        }
        for item in &group.items {
            validate_text("skillGroup.item", item, 100)?;
        }
    }
    Ok(())
}

pub(crate) fn parse_grounding_response(
    output: &[u8],
    expected_keys: &HashSet<&str>,
) -> CommandResult<Vec<GroundingItem>> {
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<GroundingVerifierResponse>(&candidate) {
            Ok(parsed) => {
                if parsed.items.len() != expected_keys.len() {
                    last_error = Some(
                        "Grounding verifier returned a mismatched number of items".to_string(),
                    );
                    continue;
                }
                let mut seen = HashSet::with_capacity(parsed.items.len());
                let mut valid = true;
                for item in &parsed.items {
                    if !expected_keys.contains(item.key.as_str()) || !seen.insert(item.key.as_str())
                    {
                        last_error = Some(format!(
                            "Grounding verifier returned unknown or duplicate key: {}",
                            item.key
                        ));
                        valid = false;
                        break;
                    }
                    if let Err(err) = validate_nonempty_text("grounding.note", &item.note, 500) {
                        last_error = Some(err);
                        valid = false;
                        break;
                    }
                }
                if valid {
                    return Ok(parsed.items);
                }
            }
            Err(error) => {
                last_error = Some(format!(
                    "Verifier response is not valid grounding JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "Verifier response was empty".to_string()))
}

pub(crate) fn parse_skill_groups_response(
    output: &[u8],
    allowed_skills: &[String],
) -> CommandResult<SkillGroupsProposal> {
    let allowed: HashSet<String> = allowed_skills
        .iter()
        .map(|skill| skill.trim().to_lowercase())
        .filter(|skill| !skill.is_empty())
        .collect();
    if allowed.is_empty() {
        return Err("No supplied skills to group".to_string());
    }
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<SkillGroupsProposal>(&candidate) {
            Ok(proposal) => match validate_skill_groups_proposal(&proposal, &allowed) {
                Ok(cleaned) => return Ok(cleaned),
                Err(err) => last_error = Some(err),
            },
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid skill groups JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

fn validate_skill_groups_proposal(
    proposal: &SkillGroupsProposal,
    allowed_lower: &HashSet<String>,
) -> CommandResult<SkillGroupsProposal> {
    if proposal.groups.is_empty() || proposal.groups.len() > MAX_SKILL_GROUPS {
        return Err(format!(
            "Skill groups proposal must contain between 1 and {MAX_SKILL_GROUPS} groups"
        ));
    }
    if proposal.notes.len() > MAX_PROPOSAL_NOTES {
        return Err(format!(
            "Skill groups proposal may contain at most {MAX_PROPOSAL_NOTES} notes"
        ));
    }
    if proposal.formatting_suggestions.len() > 20 {
        return Err(
            "Skill groups proposal may contain at most 20 formatting suggestions".to_string(),
        );
    }
    if proposal.relevance_feedback.len() > 30 {
        return Err(
            "Skill groups proposal may contain at most 30 relevance feedback items".to_string(),
        );
    }
    for note in &proposal.notes {
        validate_text("skillGroups.note", note, MAX_BULLET_BYTES)?;
    }

    let mut cleaned_groups = Vec::with_capacity(proposal.groups.len());
    for group in &proposal.groups {
        validate_nonempty_text(
            "skillGroups.category",
            &group.category,
            MAX_SHORT_TEXT_BYTES,
        )?;
        if group.items.is_empty() || group.items.len() > MAX_SKILLS_PER_GROUP {
            return Err(format!(
                "Each skill group must contain between 1 and {MAX_SKILLS_PER_GROUP} skills"
            ));
        }
        let mut cleaned_items = Vec::with_capacity(group.items.len());
        let mut seen_in_group = HashSet::with_capacity(group.items.len());
        for item in &group.items {
            validate_nonempty_text("skillGroups.item", item, 100)?;
            let trimmed = item.trim();
            let lower = trimmed.to_lowercase();
            if !allowed_lower.contains(&lower) {
                return Err(format!(
                    "AI proposed a skill not present in your skills list: {trimmed}"
                ));
            }
            if seen_in_group.insert(lower) {
                cleaned_items.push(trimmed.to_string());
            }
        }
        cleaned_groups.push(ProposedSkillGroup {
            category: group.category.trim().to_string(),
            items: cleaned_items,
        });
    }

    let mut cleaned_formatting = Vec::with_capacity(proposal.formatting_suggestions.len());
    let mut seen_formatting = HashSet::with_capacity(proposal.formatting_suggestions.len());
    for item in &proposal.formatting_suggestions {
        validate_nonempty_text("skillGroups.formatting.skill", &item.skill, 100)?;
        validate_nonempty_text("skillGroups.formatting.suggested", &item.suggested, 100)?;
        validate_nonempty_text(
            "skillGroups.formatting.reason",
            &item.reason,
            MAX_SHORT_TEXT_BYTES,
        )?;
        let skill_trimmed = item.skill.trim();
        let suggested_trimmed = item.suggested.trim();
        let lower = skill_trimmed.to_lowercase();
        if !allowed_lower.contains(&lower) {
            return Err(format!(
                "AI suggested formatting for a skill not present in your skills list: {skill_trimmed}"
            ));
        }
        if suggested_trimmed != skill_trimmed && seen_formatting.insert(lower) {
            cleaned_formatting.push(SkillFormattingSuggestion {
                skill: skill_trimmed.to_string(),
                suggested: suggested_trimmed.to_string(),
                reason: item.reason.trim().to_string(),
            });
        }
    }

    let mut cleaned_relevance = Vec::with_capacity(proposal.relevance_feedback.len());
    let mut seen_relevance = HashSet::with_capacity(proposal.relevance_feedback.len());
    for item in &proposal.relevance_feedback {
        validate_nonempty_text("skillGroups.relevance.skill", &item.skill, 100)?;
        validate_nonempty_text(
            "skillGroups.relevance.reason",
            &item.reason,
            MAX_SHORT_TEXT_BYTES,
        )?;
        let skill_trimmed = item.skill.trim();
        let lower = skill_trimmed.to_lowercase();
        if !allowed_lower.contains(&lower) {
            return Err(format!(
                "AI returned relevance feedback for a skill not present in your skills list: {skill_trimmed}"
            ));
        }
        if seen_relevance.insert(lower) {
            cleaned_relevance.push(SkillRelevanceFeedback {
                skill: skill_trimmed.to_string(),
                relevance: item.relevance,
                reason: item.reason.trim().to_string(),
            });
        }
    }

    Ok(SkillGroupsProposal {
        groups: cleaned_groups,
        formatting_suggestions: cleaned_formatting,
        relevance_feedback: cleaned_relevance,
        notes: proposal
            .notes
            .iter()
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .collect(),
    })
}

pub(crate) fn parse_job_match_ai_response(
    output: &[u8],
    expected_job_ids: &HashSet<&str>,
) -> CommandResult<JobMatchAiReport> {
    if expected_job_ids.is_empty() {
        return Err("No job postings were supplied for AI fit analysis".to_string());
    }
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<JobMatchAiReport>(&candidate) {
            Ok(report) => match validate_job_match_ai_report(&report, expected_job_ids) {
                Ok(cleaned) => return Ok(cleaned),
                Err(error) => last_error = Some(error),
            },
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid job match report JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

fn validate_job_match_ai_report(
    report: &JobMatchAiReport,
    expected_job_ids: &HashSet<&str>,
) -> CommandResult<JobMatchAiReport> {
    if report.items.len() != expected_job_ids.len() {
        return Err(
            "AI job match report must include every requested job exactly once".to_string(),
        );
    }
    let mut seen = HashSet::with_capacity(report.items.len());
    let mut cleaned_items = Vec::with_capacity(report.items.len());
    for item in &report.items {
        if !expected_job_ids.contains(item.job_id.as_str()) || !seen.insert(item.job_id.as_str()) {
            return Err(format!(
                "AI job match report returned unknown or duplicate jobId: {}",
                item.job_id
            ));
        }
        validate_nonempty_text("jobMatch.fitSummary", &item.fit_summary, MAX_BULLET_BYTES)?;
        validate_nonempty_text(
            "jobMatch.tailoringAngle",
            &item.tailoring_angle,
            MAX_BULLET_BYTES,
        )?;
        if item.strengths.len() > MAX_JOB_AI_LIST_ITEMS {
            return Err(format!(
                "Each job match item may contain at most {MAX_JOB_AI_LIST_ITEMS} strengths"
            ));
        }
        if item.gaps.len() > MAX_JOB_AI_LIST_ITEMS {
            return Err(format!(
                "Each job match item may contain at most {MAX_JOB_AI_LIST_ITEMS} gaps"
            ));
        }
        let mut strengths = Vec::with_capacity(item.strengths.len());
        for entry in &item.strengths {
            validate_text("jobMatch.strength", entry, MAX_SHORT_TEXT_BYTES)?;
            let trimmed = entry.trim();
            if !trimmed.is_empty() {
                strengths.push(trimmed.to_string());
            }
        }
        let mut gaps = Vec::with_capacity(item.gaps.len());
        for entry in &item.gaps {
            validate_text("jobMatch.gap", entry, MAX_SHORT_TEXT_BYTES)?;
            let trimmed = entry.trim();
            if !trimmed.is_empty() {
                gaps.push(trimmed.to_string());
            }
        }
        cleaned_items.push(JobMatchAiItem {
            job_id: item.job_id.clone(),
            verdict: item.verdict,
            fit_summary: item.fit_summary.trim().to_string(),
            strengths,
            gaps,
            tailoring_angle: item.tailoring_angle.trim().to_string(),
        });
    }
    Ok(JobMatchAiReport {
        items: cleaned_items,
    })
}

pub(crate) fn parse_job_profile_response(output: &[u8]) -> CommandResult<JobSearchProfile> {
    let mut last_error = None;
    for candidate in json_candidates(output)? {
        match serde_json::from_str::<JobSearchProfile>(&candidate) {
            Ok(profile) => match validate_job_search_profile(&profile) {
                Ok(cleaned) => return Ok(cleaned),
                Err(error) => last_error = Some(error),
            },
            Err(error) => {
                last_error = Some(format!(
                    "AI response is not valid job search profile JSON: {error}"
                ))
            }
        }
    }
    Err(last_error.unwrap_or_else(|| "AI response was empty".to_string()))
}

fn validate_job_search_profile(profile: &JobSearchProfile) -> CommandResult<JobSearchProfile> {
    validate_nonempty_text("levelLabel", &profile.level_label, MAX_SHORT_TEXT_BYTES)?;
    validate_nonempty_text("levelRationale", &profile.level_rationale, MAX_BULLET_BYTES)?;
    if profile.suggested_queries.is_empty()
        || profile.suggested_queries.len() > MAX_JOB_PROFILE_QUERIES
    {
        return Err(format!(
            "Job profile must contain between 1 and {MAX_JOB_PROFILE_QUERIES} suggested queries"
        ));
    }
    if profile.core_skills.len() > MAX_JOB_PROFILE_SKILLS {
        return Err(format!(
            "Job profile may contain at most {MAX_JOB_PROFILE_SKILLS} core skills"
        ));
    }
    if profile.company_levels.len() > MAX_JOB_PROFILE_COMPANIES {
        return Err(format!(
            "Job profile may contain at most {MAX_JOB_PROFILE_COMPANIES} company level mappings"
        ));
    }

    let mut seen_queries = HashSet::new();
    let mut suggested_queries = Vec::new();
    for query in &profile.suggested_queries {
        validate_nonempty_text("suggestedQuery", query, 120)?;
        let trimmed = query.trim();
        if seen_queries.insert(trimmed.to_ascii_lowercase()) {
            suggested_queries.push(trimmed.to_string());
        }
    }

    let mut seen_skills = HashSet::new();
    let mut core_skills = Vec::new();
    for skill in &profile.core_skills {
        validate_text("coreSkill", skill, 100)?;
        let trimmed = skill.trim();
        if !trimmed.is_empty() && seen_skills.insert(trimmed.to_ascii_lowercase()) {
            core_skills.push(trimmed.to_string());
        }
    }

    let mut company_levels = Vec::with_capacity(profile.company_levels.len());
    for mapping in &profile.company_levels {
        validate_nonempty_text("companyLevel.company", &mapping.company, 120)?;
        validate_nonempty_text("companyLevel.level", &mapping.level, 120)?;
        validate_nonempty_text(
            "companyLevel.titleEquivalent",
            &mapping.title_equivalent,
            200,
        )?;
        validate_nonempty_text(
            "companyLevel.rationale",
            &mapping.rationale,
            MAX_SHORT_TEXT_BYTES,
        )?;
        company_levels.push(CompanyLevelMapping {
            company: mapping.company.trim().to_string(),
            level: mapping.level.trim().to_string(),
            title_equivalent: mapping.title_equivalent.trim().to_string(),
            rationale: mapping.rationale.trim().to_string(),
        });
    }

    Ok(JobSearchProfile {
        target_level: profile.target_level,
        level_label: profile.level_label.trim().to_string(),
        level_rationale: profile.level_rationale.trim().to_string(),
        suggested_queries,
        core_skills,
        company_levels,
    })
}

pub(crate) fn ensure_consent(consent: bool) -> CommandResult<()> {
    if consent {
        Ok(())
    } else {
        Err("Explicit consent is required before contacting an AI provider".to_string())
    }
}
