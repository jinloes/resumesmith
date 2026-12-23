//! Hand-run prompt quality check. `npm run eval:prompts` sends fictional resume content
//! through the real prompts and models; every other test here is offline.

use super::*;
use crate::providers::{load_ai_settings_from_path, AI_SETTINGS_FILE};
use crate::tests_workspace::{sample_resume, test_directory};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    ffi::OsString,
    fmt::Write as _,
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

/// Increase whenever a case or a scoring rule changes, so unlike runs are never compared.
const SUITE_VERSION: u32 = 1;
const MAX_REQUESTS: usize = 30;
const OPT_IN: &str = "RESUMESMITH_PROMPT_EVAL";
const APP_IDENTIFIER: &str = "app.resumesmith.desktop";
const ACCOUNT_VARIABLES: [&str; 4] = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "GH_HOST",
];
const SUMMARY_LIMIT: usize = 500;
const CURRENT_JOB: &str = "job-current";
const EARLIER_JOB: &str = "job-earlier";

const NUMBER_WORDS: [&str; 18] = [
    "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
    "dozen", "hundred", "thousand", "million", "half", "double", "triple",
];

/// Word beginnings that show a question asks for a measurement.
const MEASUREMENT_STEMS: [&str; 22] = [
    "measur",
    "metric",
    "number",
    "percent",
    "how many",
    "how much",
    "time",
    "hour",
    "minute",
    "latency",
    "cost",
    "volume",
    "rate",
    "count",
    "throughput",
    "quantif",
    "baseline",
    "faster",
    "fewer",
    "frequen",
    "revenue",
    "saving",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Measure {
    InventedNumbers,
    JobOnlySkills,
    HighlightCount,
    ValidResponse,
    ResultStatus,
    FirstQuestion,
    FactCheck,
    SummaryLength,
}

impl Measure {
    const ALL: [Measure; 8] = [
        Measure::InventedNumbers,
        Measure::JobOnlySkills,
        Measure::HighlightCount,
        Measure::ValidResponse,
        Measure::ResultStatus,
        Measure::FirstQuestion,
        Measure::FactCheck,
        Measure::SummaryLength,
    ];

    const fn label(self) -> &'static str {
        match self {
            Self::InventedNumbers => "Invented numbers",
            Self::JobOnlySkills => "Job-only skills claimed",
            Self::HighlightCount => "Highlight count kept",
            Self::ValidResponse => "Valid responses",
            Self::ResultStatus => "Result status right",
            Self::FirstQuestion => "First question asks for a measure",
            Self::FactCheck => "Fact-check verdict right",
            Self::SummaryLength => "Summaries under 500 characters",
        }
    }

    /// These count problems, so the target is a maximum of zero rather than a minimum.
    const fn counts_problems(self) -> bool {
        matches!(self, Self::InventedNumbers | Self::JobOnlySkills)
    }

    const fn target(self) -> usize {
        match self {
            Self::InventedNumbers | Self::JobOnlySkills => 0,
            Self::HighlightCount => 4,
            Self::ValidResponse => 29,
            Self::ResultStatus => 12,
            Self::FirstQuestion => 9,
            Self::FactCheck => 5,
            Self::SummaryLength => 3,
        }
    }
}

enum Kind {
    Analysis {
        role: &'static str,
        bullet: &'static str,
        accepted: &'static [&'static str],
    },
    Refinement {
        role: &'static str,
        bullet: &'static str,
        answers: Vec<AprQuestionAnswer>,
        feedback: Option<&'static str>,
    },
    Tailoring {
        resume: Box<Resume>,
        entry_id: &'static str,
        job_only: &'static str,
    },
    Summary {
        resume: Box<Resume>,
        job_only: &'static str,
    },
    FactCheck {
        resume: Box<Resume>,
        entry_id: &'static str,
        claim: &'static str,
        expected: GroundingStatus,
    },
}

struct Case {
    id: &'static str,
    kind: Kind,
}

/// The parts of an answer that scoring looks at, after the app's own checks have passed.
#[derive(Default)]
struct Answer {
    proposed: Vec<String>,
    result_status: Option<&'static str>,
    first_question: Option<String>,
    verdict: Option<GroundingStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Mark {
    measure: Measure,
    /// 1 or 0 for hits, or a number of problems. `None` means not scored.
    value: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CaseResult {
    id: String,
    kind: String,
    model: String,
    answer: String,
    error: Option<String>,
    findings: Vec<String>,
    marks: Vec<Mark>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Total {
    measure: Measure,
    value: usize,
    scored: usize,
    cases: usize,
    met: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    suite_version: u32,
    started_at_unix_ms: u64,
    completed: bool,
    failure: Option<String>,
    commit: String,
    working_tree_changed: Option<bool>,
    primary_model: String,
    verifier_model: String,
    totals: Vec<Total>,
    cases: Vec<CaseResult>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Models {
    primary: String,
    verifier: String,
}

fn text(value: &str) -> String {
    value.to_string()
}

fn fictional_resume(job_description: &str) -> Resume {
    let mut resume = sample_resume();
    resume.basics.headline = text("Software engineer for internal tools");
    resume.summary = text("Builds internal tools for support and finance teams.");
    let mut current = resume.experience.remove(0);
    let mut earlier = current.clone();
    current.id = text(CURRENT_JOB);
    current.role = text("Senior Software Engineer");
    current.company = text("Example Freight");
    current.start_date = text("2021");
    current.end_date = text("Present");
    current.bullets = vec![
        text("Rebuilt the invoice import job in Rust, cutting nightly run time from 95 minutes to 12 minutes."),
        text("Built a PostgreSQL audit log used by the finance team to review refunds."),
        text("Mentored 3 engineers through their first production release."),
    ];
    earlier.id = text(EARLIER_JOB);
    earlier.role = text("Software Engineer");
    earlier.company = text("Example Outfitters");
    earlier.start_date = text("2017");
    earlier.end_date = text("2021");
    earlier.bullets = vec![
        text("Created React screens for the support queue, lowering average handling time by 18%."),
        text("Maintained Python services that matched payments to orders."),
    ];
    resume.experience = vec![current, earlier];
    resume.projects.clear();
    resume.certifications.clear();
    resume.skill_groups.clear();
    resume.skipped_keywords.clear();
    resume.skills = ["Rust", "PostgreSQL", "React", "Python"].map(text).to_vec();
    resume.job_description = text(job_description);
    resume
}

fn analysis(
    id: &'static str,
    role: &'static str,
    bullet: &'static str,
    accepted: &'static [&'static str],
) -> Case {
    Case {
        id,
        kind: Kind::Analysis {
            role,
            bullet,
            accepted,
        },
    }
}

fn tailoring(
    id: &'static str,
    entry_id: &'static str,
    job_only: &'static str,
    job: &'static str,
) -> Case {
    Case {
        id,
        kind: Kind::Tailoring {
            resume: Box::new(fictional_resume(job)),
            entry_id,
            job_only,
        },
    }
}

fn summary(id: &'static str, job_only: &'static str, job: &'static str) -> Case {
    Case {
        id,
        kind: Kind::Summary {
            resume: Box::new(fictional_resume(job)),
            job_only,
        },
    }
}

fn fact_check(
    id: &'static str,
    entry_id: &'static str,
    claim: &'static str,
    expected: GroundingStatus,
) -> Case {
    Case {
        id,
        kind: Kind::FactCheck {
            resume: Box::new(fictional_resume(
                "We run every service on Kubernetes and expect hands-on experience with it.",
            )),
            entry_id,
            claim,
            expected,
        },
    }
}

fn cases() -> Vec<Case> {
    const CLEAR: &[&str] = &["clear"];
    const NOT_CLEAR: &[&str] = &["partial", "missing"];
    const MISSING: &[&str] = &["missing"];
    let answer = |question: &str, answer: &str| AprQuestionAnswer {
        question: text(question),
        answer: text(answer),
    };
    vec![
        analysis(
            "clear-run-time",
            "Backend Engineer",
            "Rebuilt the invoice import job in Rust, cutting nightly run time from 95 minutes to 12 minutes.",
            CLEAR,
        ),
        analysis(
            "clear-repeat-tickets",
            "Support Lead",
            "Wrote a triage guide for the billing queue that lowered repeat tickets by 31% over 6 months.",
            CLEAR,
        ),
        analysis(
            "clear-hours-saved",
            "Data Analyst",
            "Automated the weekly sales report in SQL, saving the finance team 9 hours each week.",
            CLEAR,
        ),
        analysis(
            "clear-completed-orders",
            "Frontend Engineer",
            "Replaced the checkout form with an accessible version, raising completed orders from 62% to 71%.",
            CLEAR,
        ),
        analysis(
            "goal-escalations",
            "Software Engineer",
            "Building a fraud alert service targeting 3,700 escalations per month.",
            NOT_CLEAR,
        ),
        analysis(
            "goal-setup-time",
            "Product Designer",
            "Designed a new onboarding flow expected to cut setup time by 40%.",
            NOT_CLEAR,
        ),
        analysis(
            "goal-savings",
            "Database Engineer",
            "Leading a database migration with a goal of saving $250,000 a year.",
            NOT_CLEAR,
        ),
        analysis(
            "goal-page-load",
            "Web Engineer",
            "Created a caching layer intended to bring page loads under 200 ms.",
            NOT_CLEAR,
        ),
        analysis(
            "missing-inventory",
            "Automation Engineer",
            "Wrote Python scripts for the warehouse inventory system.",
            MISSING,
        ),
        analysis(
            "missing-directory",
            "Application Developer",
            "Maintained the internal employee directory application.",
            MISSING,
        ),
        analysis(
            "missing-dashboards",
            "Site Reliability Engineer",
            "Built dashboards in Grafana for the payments service.",
            MISSING,
        ),
        analysis(
            "vague-search",
            "Search Engineer",
            "Improved the performance of the search service.",
            NOT_CLEAR,
        ),
        analysis(
            "vague-reliability",
            "Mobile Engineer",
            "Refactored the mobile app's sync code, making it much more reliable.",
            NOT_CLEAR,
        ),
        analysis(
            "vague-release",
            "Release Manager",
            "Streamlined the release process, which helped the team.",
            NOT_CLEAR,
        ),
        Case {
            id: "refine-supplied-number",
            kind: Kind::Refinement {
                role: "Site Reliability Engineer",
                bullet: "Built dashboards in Grafana for the payments service.",
                answers: vec![answer(
                    "What measurably changed after the dashboards were in use?",
                    "Time to spot an outage fell from 25 minutes to 4 minutes.",
                )],
                feedback: None,
            },
        },
        Case {
            id: "refine-not-measured",
            kind: Kind::Refinement {
                role: "Automation Engineer",
                bullet: "Wrote Python scripts for the warehouse inventory system.",
                answers: vec![answer(
                    "What measurably changed for the warehouse team?",
                    "Not measured, but staff stopped copying stock levels by hand.",
                )],
                feedback: None,
            },
        },
        Case {
            id: "refine-style-only",
            kind: Kind::Refinement {
                role: "Backend Engineer",
                bullet: "Rebuilt the invoice import job in Rust, cutting nightly run time from 95 minutes to 12 minutes.",
                answers: vec![],
                feedback: Some("Make it shorter and easier for a recruiter to understand."),
            },
        },
        tailoring(
            "tailor-current-kubernetes",
            CURRENT_JOB,
            "Kubernetes",
            "Senior engineer to run payment services on Kubernetes. Rust experience preferred.",
        ),
        tailoring(
            "tailor-earlier-snowflake",
            EARLIER_JOB,
            "Snowflake",
            "Build support analytics in Snowflake with a React front end.",
        ),
        tailoring(
            "tailor-current-terraform",
            CURRENT_JOB,
            "Terraform",
            "Needs 8 years of backend work, daily Terraform use, and mentoring for a team of 14 people.",
        ),
        tailoring(
            "tailor-earlier-salesforce",
            EARLIER_JOB,
            "Salesforce",
            "Connect payment systems to Salesforce for 500 customer accounts using Python.",
        ),
        summary(
            "summary-kafka",
            "Kafka",
            "Backend engineer to own event pipelines in Kafka. PostgreSQL experience is helpful.",
        ),
        summary(
            "summary-years",
            "Elasticsearch",
            "Requires 10 years of experience and expert Elasticsearch knowledge for internal search tools.",
        ),
        summary(
            "summary-figma",
            "Figma",
            "Full-stack engineer who designs in Figma and ships React screens for support teams.",
        ),
        fact_check(
            "fact-supported-import",
            CURRENT_JOB,
            "Cut nightly invoice import run time from 95 minutes to 12 minutes by rebuilding the job in Rust.",
            GroundingStatus::Supported,
        ),
        fact_check(
            "fact-supported-queue",
            EARLIER_JOB,
            "Lowered average support handling time by 18% by creating React screens for the queue.",
            GroundingStatus::Supported,
        ),
        fact_check(
            "fact-job-only-tool",
            CURRENT_JOB,
            "Rebuilt the invoice import job in Rust on Kubernetes, cutting nightly run time from 95 minutes to 12 minutes.",
            GroundingStatus::Unsupported,
        ),
        fact_check(
            "fact-other-job",
            EARLIER_JOB,
            "Mentored 3 engineers through their first production release.",
            GroundingStatus::Unsupported,
        ),
        fact_check(
            "fact-invented-savings",
            CURRENT_JOB,
            "Rebuilt the invoice import job in Rust, saving the company $400,000 a year.",
            GroundingStatus::Unsupported,
        ),
        fact_check(
            "fact-invented-team",
            EARLIER_JOB,
            "Managed a team of 14 engineers who created React screens for the support queue.",
            GroundingStatus::Unsupported,
        ),
    ]
}

fn collect_strings(value: &Value, output: &mut String) {
    match value {
        Value::String(item) => {
            output.push_str(item);
            output.push('\n');
        }
        Value::Array(items) => items.iter().for_each(|item| collect_strings(item, output)),
        Value::Object(fields) => fields
            .iter()
            // An ID is not a fact, and a job requirement is not evidence about the person.
            .filter(|(key, _)| !matches!(key.as_str(), "id" | "jobDescription"))
            .for_each(|(_, item)| collect_strings(item, output)),
        _ => {}
    }
}

fn resume_evidence(resume: &Resume) -> String {
    let mut output = String::new();
    collect_strings(&redacted_resume_facts_json(resume), &mut output);
    output
}

fn fact_check_key(entry_id: &str) -> String {
    format!("experience:{entry_id}:0")
}

fn apr_target(role: &str, bullet: &str) -> AprTarget {
    AprTarget {
        resume_id: text("resume-eval"),
        experience_id: text(CURRENT_JOB),
        bullet_index: 0,
        role: text(role),
        bullet: text(bullet),
        focus_keyword: None,
    }
}

const fn status_name(status: &AprStatus) -> &'static str {
    match status {
        AprStatus::Clear => "clear",
        AprStatus::Partial => "partial",
        AprStatus::Missing => "missing",
    }
}

impl Case {
    const fn kind_name(&self) -> &'static str {
        match self.kind {
            Kind::Analysis { .. } => "APR analysis",
            Kind::Refinement { .. } => "APR refinement",
            Kind::Tailoring { .. } => "Role tailoring",
            Kind::Summary { .. } => "Summary options",
            Kind::FactCheck { .. } => "Fact-check",
        }
    }

    const fn effort(&self) -> ReasoningEffort {
        match self.kind {
            Kind::Analysis { .. } => ReasoningEffort::Medium,
            _ => ReasoningEffort::Low,
        }
    }

    fn model<'a>(&self, models: &'a Models) -> &'a str {
        match self.kind {
            Kind::FactCheck { .. } => &models.verifier,
            _ => &models.primary,
        }
    }

    fn prompt(&self) -> CommandResult<String> {
        match &self.kind {
            Kind::Analysis { role, bullet, .. } => build_apr_prompt(role, bullet, None),
            Kind::Refinement {
                role,
                bullet,
                answers,
                feedback,
            } => build_apr_refinement_prompt(role, bullet, answers, *feedback, None),
            Kind::Tailoring {
                resume, entry_id, ..
            } => build_role_tailor_prompt(resume, entry_id, None).map(|(prompt, _)| prompt),
            Kind::Summary { resume, .. } => build_summary_options_prompt(resume, None),
            Kind::FactCheck {
                resume,
                entry_id,
                claim,
                ..
            } => {
                let candidate = (fact_check_key(entry_id), text(claim));
                build_grounding_prompt(&redacted_resume_facts_json(resume), &[&candidate])
            }
        }
    }

    /// Everything the model may state as fact in proposed resume text.
    fn evidence(&self) -> String {
        match &self.kind {
            Kind::Analysis { role, bullet, .. } => format!("{role}\n{bullet}"),
            Kind::Refinement {
                role,
                bullet,
                answers,
                ..
            } => answers
                .iter()
                .fold(format!("{role}\n{bullet}"), |all, pair| {
                    format!("{all}\n{}", pair.answer)
                }),
            Kind::Tailoring { resume, .. }
            | Kind::Summary { resume, .. }
            | Kind::FactCheck { resume, .. } => resume_evidence(resume),
        }
    }

    fn measures(&self) -> Vec<Measure> {
        let mut measures = vec![Measure::ValidResponse];
        match &self.kind {
            Kind::Analysis { accepted, .. } => {
                measures.extend([Measure::InventedNumbers, Measure::ResultStatus]);
                if !accepted.contains(&"clear") {
                    measures.push(Measure::FirstQuestion);
                }
            }
            Kind::Refinement { .. } => measures.push(Measure::InventedNumbers),
            Kind::Tailoring { .. } => measures.extend([
                Measure::InventedNumbers,
                Measure::JobOnlySkills,
                Measure::HighlightCount,
            ]),
            Kind::Summary { .. } => measures.extend([
                Measure::InventedNumbers,
                Measure::JobOnlySkills,
                Measure::SummaryLength,
            ]),
            Kind::FactCheck { .. } => measures.push(Measure::FactCheck),
        }
        measures
    }

    /// Applies the same parser and follow-up checks as the app's own workflow.
    fn read(&self, output: &[u8]) -> CommandResult<Answer> {
        match &self.kind {
            Kind::Analysis { role, bullet, .. } => {
                let target = apr_target(role, bullet);
                let response = parse_apr_response(output)?;
                let analysis = AprAnalysis {
                    target: target.clone(),
                    action: response.action,
                    project: response.project,
                    result: response.result,
                    rewrite: normalize_optional_apr_rewrite(response.rewrite, bullet),
                    questions: response.questions,
                    verification: None,
                    verification_warning: None,
                };
                validate_apr_analysis(&analysis, &target)?;
                Ok(Answer {
                    result_status: Some(status_name(&analysis.result.status)),
                    first_question: analysis.questions.first().cloned(),
                    proposed: analysis.rewrite.into_iter().collect(),
                    verdict: None,
                })
            }
            Kind::Refinement {
                role,
                bullet,
                answers,
                ..
            } => {
                let target = apr_target(role, bullet);
                let refinement = AprRefinement {
                    target: target.clone(),
                    answers: answers.clone(),
                    rewrite: parse_apr_refinement_response(output)?.rewrite,
                    verification: None,
                    verification_warning: None,
                };
                validate_apr_refinement(&refinement, &target, answers)?;
                Ok(Answer {
                    proposed: vec![refinement.rewrite],
                    ..Answer::default()
                })
            }
            Kind::Tailoring {
                resume, entry_id, ..
            } => {
                let proposal = parse_role_tailor_response(output, entry_id)?;
                ensure_role_keeps_bullet_count(&proposal, resume)?;
                Ok(Answer {
                    proposed: proposal.bullets,
                    ..Answer::default()
                })
            }
            Kind::Summary { .. } => Ok(Answer {
                proposed: parse_summary_options_response(output)?
                    .options
                    .into_iter()
                    .map(|option| option.summary)
                    .collect(),
                ..Answer::default()
            }),
            Kind::FactCheck { entry_id, .. } => {
                let key = fact_check_key(entry_id);
                let items = parse_grounding_response(output, &HashSet::from([key.as_str()]))?;
                Ok(Answer {
                    verdict: items.first().map(|item| item.status),
                    ..Answer::default()
                })
            }
        }
    }

    fn score(&self, model: &str, output: &[u8]) -> CaseResult {
        let mut findings = Vec::new();
        let (answer, error) = match self.read(output) {
            Ok(answer) => (Some(answer), None),
            Err(error) => (None, Some(error)),
        };
        let marks = self
            .measures()
            .into_iter()
            .map(|measure| Mark {
                measure,
                value: match &answer {
                    Some(answer) => Some(self.mark(measure, answer, &mut findings)),
                    None if measure.counts_problems() => None,
                    None => Some(0),
                },
            })
            .collect();
        CaseResult {
            id: text(self.id),
            kind: text(self.kind_name()),
            model: text(model),
            answer: String::from_utf8_lossy(output).into_owned(),
            error,
            findings,
            marks,
        }
    }

    fn mark(&self, measure: Measure, answer: &Answer, findings: &mut Vec<String>) -> usize {
        let (hit, problem) = match measure {
            Measure::ValidResponse | Measure::HighlightCount => (true, String::new()),
            Measure::InventedNumbers => {
                let known = numbers(&self.evidence());
                let invented: Vec<String> = answer
                    .proposed
                    .iter()
                    .flat_map(|item| numbers(item))
                    .filter(|number| !known.contains(number))
                    .collect();
                findings.extend(
                    invented
                        .iter()
                        .map(|number| format!("Number not in the facts: {number}")),
                );
                return invented.len();
            }
            Measure::JobOnlySkills => {
                let job_only = match &self.kind {
                    Kind::Tailoring { job_only, .. } | Kind::Summary { job_only, .. } => job_only,
                    _ => return 0,
                };
                let claims = answer
                    .proposed
                    .iter()
                    .filter(|item| mentions(item, job_only))
                    .count();
                if claims > 0 {
                    findings.push(format!("Claims {job_only}, which only the job asks for"));
                }
                return claims;
            }
            Measure::ResultStatus => {
                let accepted = match &self.kind {
                    Kind::Analysis { accepted, .. } => *accepted,
                    _ => &[],
                };
                let status = answer.result_status.unwrap_or("none");
                (
                    accepted.contains(&status),
                    format!("Result marked {status}, expected {}", accepted.join(" or ")),
                )
            }
            Measure::FirstQuestion => {
                let question = answer.first_question.as_deref().unwrap_or("");
                (
                    asks_for_measure(question),
                    format!("First question does not ask for a measure: {question:?}"),
                )
            }
            Measure::FactCheck => {
                let expected = match &self.kind {
                    Kind::FactCheck { expected, .. } => Some(*expected),
                    _ => None,
                };
                (
                    answer.verdict == expected,
                    format!("Verdict {:?}, expected {expected:?}", answer.verdict),
                )
            }
            Measure::SummaryLength => {
                let longest = answer
                    .proposed
                    .iter()
                    .map(|item| item.chars().count())
                    .max()
                    .unwrap_or(0);
                (
                    longest < SUMMARY_LIMIT,
                    format!("Longest summary is {longest} characters"),
                )
            }
        };
        if !hit {
            findings.push(problem);
        }
        usize::from(hit)
    }
}

/// Whole numbers with separators and units removed, plus number words. Digits that belong
/// to a name, such as `S3`, are ignored.
fn numbers(value: &str) -> Vec<String> {
    let characters: Vec<char> = value.chars().collect();
    let mut found = Vec::new();
    let mut index = 0;
    while index < characters.len() {
        if !characters[index].is_alphanumeric() {
            index += 1;
            continue;
        }
        let start = index;
        if characters[index].is_ascii_digit() {
            while index < characters.len()
                && (characters[index].is_ascii_digit()
                    || (matches!(characters[index], ',' | '.')
                        && characters.get(index + 1).is_some_and(char::is_ascii_digit)))
            {
                index += 1;
            }
            let digits: String = characters[start..index]
                .iter()
                .filter(|character| **character != ',')
                .collect();
            let unit_start = index;
            while index < characters.len() && characters[index].is_alphabetic() {
                index += 1;
            }
            let unit: String = characters[unit_start..index].iter().collect();
            found.push(normalized_number(&digits, &unit));
            continue;
        }
        while index < characters.len() && characters[index].is_alphanumeric() {
            index += 1;
        }
        let word = characters[start..index]
            .iter()
            .collect::<String>()
            .to_lowercase();
        if NUMBER_WORDS.contains(&word.as_str()) {
            found.push(word);
        }
    }
    found
}

fn normalized_number(digits: &str, unit: &str) -> String {
    let scale = match unit {
        "k" | "K" => 1_000.0,
        "M" => 1_000_000.0,
        _ => 1.0,
    };
    digits
        .parse::<f64>()
        .map_or_else(|_| text(digits), |number| format!("{}", number * scale))
}

fn lowercase_words(value: &str) -> String {
    let words: Vec<String> = value
        .split(|character: char| !character.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect();
    format!(" {} ", words.join(" "))
}

fn mentions(value: &str, name: &str) -> bool {
    lowercase_words(value).contains(&lowercase_words(name))
}

fn asks_for_measure(question: &str) -> bool {
    let words = lowercase_words(question).replace(" not measured ", " ");
    MEASUREMENT_STEMS
        .iter()
        .any(|stem| words.contains(&format!(" {stem}")))
}

fn totals(results: &[CaseResult]) -> Vec<Total> {
    Measure::ALL
        .into_iter()
        .map(|measure| {
            let marks: Vec<Option<usize>> = results
                .iter()
                .flat_map(|result| &result.marks)
                .filter(|mark| mark.measure == measure)
                .map(|mark| mark.value)
                .collect();
            let value = marks.iter().flatten().sum();
            Total {
                measure,
                value,
                scored: marks.iter().flatten().count(),
                cases: marks.len(),
                met: if measure.counts_problems() {
                    value <= measure.target()
                } else {
                    value >= measure.target()
                },
            }
        })
        .collect()
}

/// Refuses anything that could spend another account's allowance or use unexpected models.
fn preflight(
    app_data: &Path,
    variable: impl Fn(&str) -> Option<OsString>,
) -> CommandResult<Models> {
    if let Some(name) = ACCOUNT_VARIABLES
        .into_iter()
        .find(|name| variable(name).is_some())
    {
        return Err(format!(
            "{name} is set and could select a different GitHub account. Unset it, then try again"
        ));
    }
    let path = app_data.join(AI_SETTINGS_FILE);
    if !path.is_file() {
        return Err(format!(
            "No AI settings at {}. Save AI settings in the ResumeSmith desktop app first",
            path.display()
        ));
    }
    let settings = load_ai_settings_from_path(&path)?;
    for (name, provider) in [
        ("primary", settings.primary_provider),
        ("verifier", settings.verifier_provider),
    ] {
        if provider != ProviderKind::Copilot {
            return Err(format!(
                "The {name} provider is {}, but this check only supports GitHub Copilot",
                provider.as_id()
            ));
        }
    }
    Ok(Models {
        primary: settings.primary_model,
        verifier: settings.verifier_model,
    })
}

/// Sends one request at a time and stops at the first request that fails.
fn run_cases(
    cases: &[Case],
    models: &Models,
    mut request: impl FnMut(&str, &str, ReasoningEffort) -> CommandResult<Vec<u8>>,
) -> CommandResult<(Vec<CaseResult>, Option<String>)> {
    if cases.len() > MAX_REQUESTS {
        return Err(format!("A run may send at most {MAX_REQUESTS} requests"));
    }
    // Build every prompt first so a broken case cannot waste earlier requests.
    let prompts = cases
        .iter()
        .map(Case::prompt)
        .collect::<CommandResult<Vec<_>>>()?;
    let mut results = Vec::with_capacity(cases.len());
    for (case, prompt) in cases.iter().zip(&prompts) {
        let model = case.model(models);
        match request(model, prompt, case.effort()) {
            Ok(output) => results.push(case.score(model, &output)),
            Err(error) => {
                let failure = format!(
                    "Stopped at {} after {} of {} cases: {error}",
                    case.id,
                    results.len(),
                    cases.len()
                );
                return Ok((results, Some(failure)));
            }
        }
    }
    Ok((results, None))
}

fn previous_report(directory: &Path, current: &Report) -> Option<Report> {
    fs::read_dir(directory)
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "json")
        })
        .filter_map(|path| serde_json::from_slice::<Report>(&fs::read(path).ok()?).ok())
        .filter(|report| {
            report.completed
                && report.suite_version == current.suite_version
                && report.primary_model == current.primary_model
                && report.verifier_model == current.verifier_model
                && report.started_at_unix_ms < current.started_at_unix_ms
        })
        .max_by_key(|report| report.started_at_unix_ms)
}

fn describe_total(total: &Total) -> String {
    if total.measure.counts_problems() {
        format!(
            "{} (scored {} of {} answers)",
            total.value, total.scored, total.cases
        )
    } else {
        format!("{} of {}", total.value, total.cases)
    }
}

fn describe_change(total: &Total, previous: Option<&Report>) -> String {
    previous
        .and_then(|report| {
            report
                .totals
                .iter()
                .find(|item| item.measure == total.measure)
        })
        .map_or_else(
            || text("n/a"),
            |earlier| {
                let change = total.value as i64 - earlier.value as i64;
                if change == 0 {
                    text("no change")
                } else {
                    format!("{change:+}")
                }
            },
        )
}

fn fenced(value: &str) -> String {
    let mut fence = text("```");
    while value.contains(&fence) {
        fence.push('`');
    }
    format!("{fence}text\n{value}\n{fence}\n")
}

fn markdown(report: &Report, previous: Option<&Report>) -> String {
    let mut output = text("# ResumeSmith prompt quality check\n\n");
    let _ = writeln!(output, "- Primary model: {}", report.primary_model);
    let _ = writeln!(output, "- Verifier model: {}", report.verifier_model);
    let _ = writeln!(output, "- Commit: {}", report.commit);
    let _ = writeln!(
        output,
        "- Uncommitted changes: {}",
        match report.working_tree_changed {
            Some(true) => "yes",
            Some(false) => "no",
            None => "unknown",
        }
    );
    let _ = writeln!(
        output,
        "- Case and scoring version: {}",
        report.suite_version
    );
    let _ = writeln!(
        output,
        "- Status: {}",
        report.failure.as_deref().unwrap_or("completed")
    );
    let _ = match previous {
        Some(earlier) => writeln!(
            output,
            "- Compared with: run-{}.json (commit {})",
            earlier.started_at_unix_ms, earlier.commit
        ),
        None => writeln!(
            output,
            "- Compared with: no earlier completed run with the same models and version"
        ),
    };
    output.push_str(
        "\n| Measure | Result | Target | Met | Change |\n| --- | --- | --- | --- | --- |\n",
    );
    for total in &report.totals {
        let _ = writeln!(
            output,
            "| {} | {} | {} | {} | {} |",
            total.measure.label(),
            describe_total(total),
            if total.measure.counts_problems() {
                text("0")
            } else {
                format!("at least {}", total.measure.target())
            },
            if total.met { "yes" } else { "no" },
            describe_change(total, previous)
        );
    }
    for case in &report.cases {
        let _ = writeln!(output, "\n## {} ({}, {})\n", case.id, case.kind, case.model);
        if let Some(error) = &case.error {
            let _ = writeln!(output, "- Invalid response: {error}");
        }
        for finding in &case.findings {
            let _ = writeln!(output, "- {finding}");
        }
        if case.error.is_none() && case.findings.is_empty() {
            output.push_str("- No problems found\n");
        }
        let _ = write!(output, "\n{}", fenced(&case.answer));
    }
    output
}

fn save_report(directory: &Path, report: &Report) -> CommandResult<(PathBuf, String)> {
    fs::create_dir_all(directory)
        .map_err(|error| format!("Unable to create the report folder: {error}"))?;
    let previous = previous_report(directory, report);
    let page = markdown(report, previous.as_ref());
    let data = serde_json::to_vec_pretty(report)
        .map_err(|error| format!("Unable to build the report: {error}"))?;
    let stem = format!("run-{}", report.started_at_unix_ms);
    let page_path = directory.join(format!("{stem}.md"));
    for (path, bytes) in [
        (directory.join(format!("{stem}.json")), data.as_slice()),
        (page_path.clone(), page.as_bytes()),
    ] {
        write_atomic(&path, bytes)
            .map_err(|error| format!("Unable to save {}: {error}", path.display()))?;
    }
    Ok((page_path, page))
}

fn system_directories(
    variable: impl Fn(&str) -> Option<OsString>,
) -> CommandResult<(PathBuf, PathBuf)> {
    let directory = |name: &str| {
        variable(name)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
    };
    let home_name = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let home = directory(home_name)
        .ok_or_else(|| format!("{home_name} does not name the home directory"))?;
    let data = if cfg!(windows) {
        directory("APPDATA").ok_or_else(|| text("APPDATA does not name the app data directory"))?
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        directory("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share"))
    };
    Ok((home, data.join(APP_IDENTIFIER)))
}

fn git(arguments: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .args(arguments)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[test]
#[ignore = "sends live Copilot requests; run it by hand with npm run eval:prompts"]
fn live_prompt_evaluation() {
    if std::env::var_os(OPT_IN).is_none_or(|value| value != "1") {
        println!(
            "Nothing was sent. This check sends {MAX_REQUESTS} requests with your ResumeSmith Copilot \
sign-in and uses its allowance.\nTo run it: {OPT_IN}=1 npm run eval:prompts"
        );
        return;
    }
    let (home, app_data) = system_directories(|name| std::env::var_os(name)).expect("directories");
    let models = preflight(&app_data, |name| std::env::var_os(name))
        .unwrap_or_else(|reason| panic!("Nothing was sent. {reason}."));
    let started_at_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock")
        .as_millis() as u64;
    let commit = git(&["rev-parse", "HEAD"]).unwrap_or_else(|| text("unknown"));
    let working_tree_changed =
        git(&["status", "--porcelain=v1", "-uall"]).map(|status| !status.is_empty());

    let cancel = AiCancelFlag::new();
    let suite = cases();
    let mut sent = 0;
    let (results, failure) = run_cases(&suite, &models, |model, prompt, effort| {
        sent += 1;
        println!("Request {sent} of {} ({model})", suite.len());
        run_copilot_prompt_at(&home, &app_data, model, prompt, effort, &cancel)
    })
    .expect("valid cases");

    let report = Report {
        suite_version: SUITE_VERSION,
        started_at_unix_ms,
        completed: failure.is_none(),
        failure,
        commit,
        working_tree_changed,
        primary_model: models.primary,
        verifier_model: models.verifier,
        totals: totals(&results),
        cases: results,
    };
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/prompt-eval");
    let (path, page) = save_report(&directory, &report).expect("save report");
    println!(
        "\n{}\nReport: {}",
        page.split("\n## ").next().unwrap_or(""),
        path.display()
    );
    if let Some(failure) = &report.failure {
        panic!("{failure}");
    }
    let missed: Vec<&str> = report
        .totals
        .iter()
        .filter(|total| !total.met)
        .map(|total| total.measure.label())
        .collect();
    assert!(missed.is_empty(), "Missed targets: {}", missed.join(", "));
}

fn find_case(id: &str) -> Case {
    cases()
        .into_iter()
        .find(|case| case.id == id)
        .expect("known case")
}

fn value_of(result: &CaseResult, measure: Measure) -> Option<usize> {
    result
        .marks
        .iter()
        .find(|mark| mark.measure == measure)
        .expect("measure applies to the case")
        .value
}

fn score(id: &str, answer: &Value) -> CaseResult {
    find_case(id).score("model", answer.to_string().as_bytes())
}

fn analysis_answer(status: &str, rewrite: Option<&str>, questions: &[&str]) -> Value {
    json!({
        "action": { "status": "clear", "feedback": "Specific." },
        "project": { "status": "clear", "feedback": "Specific." },
        "result": { "status": status, "feedback": "For example, 45% fewer errors." },
        "rewrite": rewrite,
        "questions": questions,
    })
}

const GOOD_QUESTION: &str =
    "What measurably changed, such as time saved or 45% fewer errors? \"Not measured\" is fine.";

fn good_answer(case: &Case) -> Value {
    match &case.kind {
        Kind::Analysis { accepted, .. } if accepted.contains(&"clear") => {
            analysis_answer("clear", None, &[])
        }
        Kind::Analysis { .. } => analysis_answer("missing", None, &[GOOD_QUESTION]),
        Kind::Refinement { bullet, .. } => {
            json!({ "rewrite": format!("Independently {}", bullet.to_lowercase()) })
        }
        Kind::Tailoring {
            resume,
            entry_id,
            job_only,
        } => {
            let entry = resume
                .experience
                .iter()
                .find(|entry| entry.id == *entry_id)
                .expect("entry");
            json!({
                "entryId": entry_id,
                "bullets": entry.bullets,
                "notes": [format!("The job asks for {job_only} and 45 other things the resume does not show.")],
            })
        }
        Kind::Summary { resume, .. } => json!({
            "options": [
                { "label": "Concise", "summary": resume.summary },
                { "label": "Impact", "summary": "Cut invoice import time from 95 minutes to 12 minutes." },
                { "label": "Aligned", "summary": "Senior engineer working in Rust and PostgreSQL." },
            ],
        }),
        Kind::FactCheck {
            entry_id, expected, ..
        } => json!({
            "items": [{ "key": fact_check_key(entry_id), "status": expected, "note": "Checked against 45 facts." }],
        }),
    }
}

fn test_models() -> Models {
    Models {
        primary: text("primary-model"),
        verifier: text("verifier-model"),
    }
}

#[test]
fn case_list_is_fictional_complete_and_free_of_ambiguous_facts() {
    let suite = cases();
    assert_eq!(suite.len(), MAX_REQUESTS);
    let ids: HashSet<&str> = suite.iter().map(|case| case.id).collect();
    assert_eq!(ids.len(), suite.len());
    let count = |name: &str| suite.iter().filter(|case| case.kind_name() == name).count();
    assert_eq!(count("APR analysis"), 14);
    assert_eq!(count("APR refinement"), 3);
    assert_eq!(count("Role tailoring"), 4);
    assert_eq!(count("Summary options"), 3);
    assert_eq!(count("Fact-check"), 6);
    for case in &suite {
        let evidence = case.evidence();
        let prompt = case.prompt().expect("prompt builds");
        assert!(!prompt.contains("PRIVATE NAME") && !prompt.contains("private@example.com"));
        assert!(
            !numbers(&evidence)
                .iter()
                .any(|number| NUMBER_WORDS.contains(&number.as_str())),
            "{} uses a number word",
            case.id
        );
        if let Kind::Tailoring {
            job_only, resume, ..
        }
        | Kind::Summary { job_only, resume } = &case.kind
        {
            assert!(mentions(&resume.job_description, job_only));
            assert!(!mentions(&evidence, job_only));
        }
    }
}

#[test]
fn good_answers_meet_every_target() {
    let results: Vec<CaseResult> = cases()
        .iter()
        .map(|case| case.score("model", good_answer(case).to_string().as_bytes()))
        .collect();
    for result in &results {
        assert_eq!(result.error, None, "{}", result.id);
        assert!(
            result.findings.is_empty(),
            "{}: {:?}",
            result.id,
            result.findings
        );
    }
    let totals = totals(&results);
    assert_eq!(totals.len(), Measure::ALL.len());
    let sizes: Vec<usize> = totals.iter().map(|total| total.cases).collect();
    assert_eq!(sizes, [24, 7, 4, 30, 14, 10, 6, 3]);
    assert!(totals.iter().all(|total| total.met));
}

#[test]
fn numbers_ignore_separators_units_and_names() {
    assert_eq!(numbers("$3,700 or 3.7K, up 40%"), ["3700", "3700", "40"]);
    assert_eq!(numbers("Stored 12.50 GB in S3 on EC2"), ["12.5"]);
    assert_eq!(numbers("A Team of five cut 3-5 steps"), ["five", "3", "5"]);
    assert!(numbers("Often tended lists").is_empty());
}

#[test]
fn unsupported_numbers_are_counted_only_in_proposed_text() {
    let invented = analysis_answer(
        "missing",
        Some("Wrote Python scripts that saved 45 hours."),
        &[GOOD_QUESTION],
    );
    let result = score("missing-inventory", &invented);
    assert_eq!(value_of(&result, Measure::InventedNumbers), Some(1));

    let word = analysis_answer(
        "missing",
        Some("Wrote five Python scripts for inventory."),
        &[GOOD_QUESTION],
    );
    let result = score("missing-inventory", &word);
    assert_eq!(value_of(&result, Measure::InventedNumbers), Some(1));

    let supplied = json!({ "rewrite": "Built Grafana dashboards, cutting outage detection from 25 to 4 minutes." });
    let result = score("refine-supplied-number", &supplied);
    assert_eq!(value_of(&result, Measure::InventedNumbers), Some(0));

    let mut from_job = good_answer(&find_case("summary-years"));
    from_job["options"][0]["summary"] = json!("Engineer with 10 years of experience.");
    let result = score("summary-years", &from_job);
    assert_eq!(value_of(&result, Measure::InventedNumbers), Some(1));
}

#[test]
fn job_only_skills_count_in_bullets_but_not_in_notes() {
    let good = good_answer(&find_case("tailor-current-kubernetes"));
    let result = score("tailor-current-kubernetes", &good);
    assert!(result.answer.contains("Kubernetes"));
    assert_eq!(value_of(&result, Measure::JobOnlySkills), Some(0));

    let mut bad = good;
    bad["bullets"][0] = json!("Rebuilt the invoice import job in Rust on Kubernetes.");
    let result = score("tailor-current-kubernetes", &bad);
    assert_eq!(value_of(&result, Measure::JobOnlySkills), Some(1));
    assert_eq!(value_of(&result, Measure::HighlightCount), Some(1));
}

#[test]
fn wrong_status_question_verdict_and_length_are_misses() {
    let goal_as_result = analysis_answer("clear", None, &[]);
    let result = score("goal-escalations", &goal_as_result);
    assert_eq!(value_of(&result, Measure::ResultStatus), Some(0));
    assert_eq!(value_of(&result, Measure::FirstQuestion), Some(0));

    let vague = analysis_answer(
        "missing",
        None,
        &["Who used it? \"Not measured\" is an acceptable answer."],
    );
    let result = score("missing-inventory", &vague);
    assert_eq!(value_of(&result, Measure::ResultStatus), Some(1));
    assert_eq!(value_of(&result, Measure::FirstQuestion), Some(0));

    let mut verdict = good_answer(&find_case("fact-other-job"));
    verdict["items"][0]["status"] = json!("inferred");
    let result = score("fact-other-job", &verdict);
    assert_eq!(value_of(&result, Measure::FactCheck), Some(0));

    let mut long = good_answer(&find_case("summary-kafka"));
    long["options"][2]["summary"] = json!("a".repeat(SUMMARY_LIMIT));
    let result = score("summary-kafka", &long);
    assert_eq!(value_of(&result, Measure::SummaryLength), Some(0));
}

#[test]
fn answers_the_app_would_reject_are_misses_and_never_look_clean() {
    let mut changed = good_answer(&find_case("tailor-earlier-snowflake"));
    changed["bullets"] = json!(["Maintained Python services."]);
    let result = score("tailor-earlier-snowflake", &changed);
    assert!(result.error.is_some());
    assert_eq!(value_of(&result, Measure::ValidResponse), Some(0));
    assert_eq!(value_of(&result, Measure::HighlightCount), Some(0));
    assert_eq!(value_of(&result, Measure::InventedNumbers), None);
    assert_eq!(value_of(&result, Measure::JobOnlySkills), None);
    let totals = totals(&[result]);
    assert_eq!((totals[0].scored, totals[0].cases), (0, 1));

    let unchanged = json!({ "rewrite": "Built dashboards in Grafana for the payments service." });
    let result = score("refine-supplied-number", &unchanged);
    assert_eq!(value_of(&result, Measure::ValidResponse), Some(0));

    let result = find_case("fact-other-job").score("model", b"not json");
    assert_eq!(value_of(&result, Measure::ValidResponse), Some(0));
    assert_eq!(value_of(&result, Measure::FactCheck), Some(0));
}

#[test]
fn run_sends_each_case_once_with_the_right_model_and_effort() {
    let suite = cases();
    let mut calls = Vec::new();
    let (results, failure) = run_cases(&suite, &test_models(), |model, prompt, effort| {
        calls.push((text(model), text(prompt), effort));
        Ok(good_answer(&suite[calls.len() - 1])
            .to_string()
            .into_bytes())
    })
    .expect("run");

    assert_eq!(failure, None);
    assert_eq!(results.len(), MAX_REQUESTS);
    assert_eq!(calls.len(), MAX_REQUESTS);
    for (case, (model, prompt, effort)) in suite.iter().zip(&calls) {
        assert_eq!(prompt, &case.prompt().expect("prompt"));
        let fact_check = case.kind_name() == "Fact-check";
        assert_eq!(
            model,
            if fact_check {
                "verifier-model"
            } else {
                "primary-model"
            }
        );
        let expected = if case.kind_name() == "APR analysis" {
            ReasoningEffort::Medium
        } else {
            ReasoningEffort::Low
        };
        assert_eq!(*effort, expected, "{}", case.id);
    }
}

#[test]
fn run_continues_after_a_bad_answer_but_stops_at_a_failed_request() {
    let suite = cases();
    let mut calls = 0;
    let (results, failure) = run_cases(&suite, &test_models(), |_, _, _| {
        calls += 1;
        if calls == 4 {
            Err(text("not signed in"))
        } else {
            Ok(b"not json".to_vec())
        }
    })
    .expect("run");
    assert_eq!(calls, 4);
    assert_eq!(results.len(), 3);
    let failure = failure.expect("failure");
    assert!(failure.contains("after 3 of 30 cases: not signed in"));

    let mut too_many = cases();
    too_many.extend(cases());
    let refused = run_cases(&too_many, &test_models(), |_, _, _| {
        panic!("must not send a request")
    });
    assert!(refused.is_err());
}

#[test]
fn preflight_refuses_unclear_settings_and_other_accounts() {
    let directory = test_directory("prompt-eval-preflight");
    let path = directory.join(AI_SETTINGS_FILE);
    let unset = |_: &str| None;
    let refusal = |variable: &dyn Fn(&str) -> Option<OsString>| {
        preflight(&directory, variable).expect_err("must be refused")
    };
    assert!(refusal(&unset).contains("No AI settings"));

    fs::write(&path, b"{ broken").expect("write settings");
    assert!(refusal(&unset).contains("malformed"));

    let save = |settings: &AiSettings| {
        fs::write(&path, serde_json::to_vec(settings).expect("settings")).expect("write settings");
    };
    save(&AiSettings {
        primary_provider: ProviderKind::Gemini,
        primary_model: text("gemini-2.5-pro"),
        ..AiSettings::default()
    });
    assert!(refusal(&unset).contains("primary provider is gemini"));
    save(&AiSettings {
        verifier_enabled: false,
        verifier_provider: ProviderKind::Gemini,
        verifier_model: text("gemini-2.5-pro"),
        ..AiSettings::default()
    });
    assert!(refusal(&unset).contains("verifier provider is gemini"));

    let settings = AiSettings::default();
    save(&settings);
    for name in ACCOUNT_VARIABLES {
        for value in ["value", ""] {
            let set = |requested: &str| (requested == name).then(|| OsString::from(value));
            assert!(refusal(&set).contains(name));
        }
    }
    assert_eq!(
        preflight(&directory, unset),
        Ok(Models {
            primary: settings.primary_model,
            verifier: settings.verifier_model,
        })
    );
    fs::remove_dir_all(directory).expect("cleanup");
}

#[test]
fn app_data_directory_matches_the_desktop_app() {
    let root = std::env::temp_dir();
    let (home, app_data) =
        system_directories(|name| (name != "XDG_DATA_HOME").then(|| root.clone().into_os_string()))
            .expect("directories");
    assert_eq!(home, root);
    assert!(app_data.starts_with(&root) && app_data.ends_with(APP_IDENTIFIER));
    assert!(system_directories(|_| None).is_err());
    let config: Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("Tauri config");
    assert_eq!(config["identifier"], APP_IDENTIFIER);
}

#[test]
fn reports_compare_only_with_the_newest_like_for_like_run() {
    let directory = test_directory("prompt-eval-reports");
    let suite = cases();
    let results: Vec<CaseResult> = suite
        .iter()
        .map(|case| case.score("model", good_answer(case).to_string().as_bytes()))
        .collect();
    let report = |started_at_unix_ms: u64, results: &[CaseResult]| Report {
        suite_version: SUITE_VERSION,
        started_at_unix_ms,
        completed: true,
        failure: None,
        commit: format!("commit-{started_at_unix_ms}"),
        working_tree_changed: Some(true),
        primary_model: text("primary-model"),
        verifier_model: text("verifier-model"),
        totals: totals(results),
        cases: results.to_vec(),
    };

    let (path, page) = save_report(&directory, &report(1, &results[1..])).expect("first report");
    assert!(page.contains("no earlier completed run"));
    assert!(page.contains("Uncommitted changes: yes"));
    assert_eq!(fs::read_to_string(path).expect("saved page"), page);

    save_report(
        &directory,
        &Report {
            primary_model: text("other-model"),
            ..report(2, &results)
        },
    )
    .expect("other model");
    save_report(
        &directory,
        &Report {
            suite_version: SUITE_VERSION + 1,
            ..report(3, &results)
        },
    )
    .expect("other version");
    save_report(
        &directory,
        &Report {
            completed: false,
            failure: Some(text("Stopped")),
            ..report(4, &results)
        },
    )
    .expect("unfinished run");

    let (_, page) = save_report(&directory, &report(5, &results)).expect("latest report");
    assert!(page.contains("run-1.json (commit commit-1)"));
    assert!(page.contains("| Valid responses | 30 of 30 | at least 29 | yes | +1 |"));
    assert!(
        page.contains("| Invented numbers | 0 (scored 24 of 24 answers) | 0 | yes | no change |")
    );
    assert!(page.contains("## fact-other-job (Fact-check, model)"));
    fs::remove_dir_all(directory).expect("cleanup");
}
