use crate::{
    contract::{
        AtsBoardKind, AtsBoardTarget, CommandResult, JobPosting, JobSearchRequest,
        JobSearchResponse, JobSourceKind, JobSourceStatus, MAX_JOB_DESCRIPTION_TEXT_BYTES,
        MAX_JOB_POSTINGS, MAX_JOB_SEARCH_BOARDS, MAX_SHORT_TEXT_BYTES,
    },
    job_credentials::JobAggregatorCredentials,
    validation::validate_text,
};
use reqwest::{blocking::Client, redirect::Policy};
use serde_json::Value;
use std::{
    collections::HashSet,
    io::Read,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex, OnceLock,
    },
    time::Duration,
};

const MAX_SOURCE_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const SOURCE_TIMEOUT: Duration = Duration::from_secs(25);
const MAX_SLUG_BYTES: usize = 80;
const MAX_TAGS_PER_POSTING: usize = 16;

static JOBS_HTTP_CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();

fn jobs_http_client() -> Result<&'static Client, String> {
    JOBS_HTTP_CLIENT
        .get_or_init(|| {
            Client::builder()
                .redirect(Policy::custom(|attempt| {
                    if attempt.previous().len() >= 3 {
                        return attempt.stop();
                    }
                    let scheme = attempt.url().scheme();
                    if scheme == "https" {
                        attempt.follow()
                    } else {
                        attempt.stop()
                    }
                }))
                .user_agent("ResumeSmith/0.2 (+local-job-matcher)")
                .build()
                .map_err(|error| format!("Unable to initialize job-search HTTP client: {error}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

#[derive(Debug, Clone)]
pub(crate) struct JobSourceEndpoints {
    pub(crate) greenhouse_base: String,
    pub(crate) lever_base: String,
    pub(crate) ashby_base: String,
    pub(crate) amazon_search_url: String,
    pub(crate) apple_search_url: String,
    pub(crate) netflix_api_base: String,
    pub(crate) atlassian_listings_url: String,
    pub(crate) workday_domain: String,
    pub(crate) adzuna_base: String,
    pub(crate) jsearch_url: String,
    pub(crate) himalayas_search_url: String,
    pub(crate) remotive_url: String,
    pub(crate) arbeitnow_url: String,
}

impl Default for JobSourceEndpoints {
    fn default() -> Self {
        Self {
            greenhouse_base: "https://boards-api.greenhouse.io/v1/boards".to_string(),
            lever_base: "https://api.lever.co/v0/postings".to_string(),
            ashby_base: "https://api.ashbyhq.com/posting-api/job-board".to_string(),
            amazon_search_url: "https://www.amazon.jobs/en/search.json".to_string(),
            apple_search_url: "https://jobs.apple.com/api/v1/search".to_string(),
            netflix_api_base: "https://explore.jobs.netflix.net/api/apply/v2/jobs".to_string(),
            atlassian_listings_url: "https://www.atlassian.com/endpoint/careers/listings"
                .to_string(),
            workday_domain: "myworkdayjobs.com".to_string(),
            adzuna_base: "https://api.adzuna.com/v1/api/jobs/us/search".to_string(),
            jsearch_url: "https://jsearch.p.rapidapi.com/search-v2".to_string(),
            himalayas_search_url: "https://himalayas.app/jobs/api/search".to_string(),
            remotive_url: "https://remotive.com/api/remote-jobs".to_string(),
            arbeitnow_url: "https://www.arbeitnow.com/api/job-board-api".to_string(),
        }
    }
}

pub(crate) fn parse_workday_slug(slug: &str) -> CommandResult<(String, String, String)> {
    let parts: Vec<&str> = slug.trim().split('.').collect();
    if parts.len() != 3 {
        return Err(
            "Workday board slug must use 'tenant.wdN.site' format (e.g. nvidia.wd5.NVIDIAExternalCareerSite)."
                .to_string(),
        );
    }
    let (tenant, wd, site) = (parts[0], parts[1], parts[2]);
    if tenant.is_empty()
        || tenant.len() > 40
        || !tenant
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("Invalid Workday tenant segment.".to_string());
    }
    let wd_digits = wd.strip_prefix("wd").unwrap_or("");
    if wd_digits.is_empty() || wd_digits.len() > 2 || !wd_digits.chars().all(|c| c.is_ascii_digit())
    {
        return Err("Invalid Workday cluster segment (expected wd1..wd99).".to_string());
    }
    if site.is_empty()
        || site.len() > 60
        || !site
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    {
        return Err("Invalid Workday site segment.".to_string());
    }
    Ok((tenant.to_string(), wd.to_string(), site.to_string()))
}

pub(crate) fn validate_ats_slug(raw: &str) -> CommandResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_SLUG_BYTES {
        return Err("ATS board slug must be 1–80 characters.".to_string());
    }
    if trimmed.contains("..") {
        return Err("ATS board slug cannot contain '..'.".to_string());
    }
    let mut chars = trimmed.chars();
    let Some(first) = chars.next() else {
        return Err("ATS board slug cannot be empty.".to_string());
    };
    if !first.is_ascii_alphanumeric() {
        return Err("ATS board slug must start with a letter or digit.".to_string());
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) {
        return Err(
            "ATS board slug may only contain ASCII letters, digits, hyphens, underscores, and dots."
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

pub(crate) fn validate_job_search_request(request: &JobSearchRequest) -> CommandResult<()> {
    validate_text("query", &request.query, MAX_SHORT_TEXT_BYTES)?;
    validate_text("location", &request.location, MAX_SHORT_TEXT_BYTES)?;
    if request.ats_boards.len() > MAX_JOB_SEARCH_BOARDS {
        return Err(format!(
            "Job search supports at most {MAX_JOB_SEARCH_BOARDS} company ATS boards per run."
        ));
    }
    if request.limit == 0 || request.limit > MAX_JOB_POSTINGS {
        return Err(format!(
            "Job search limit must be between 1 and {MAX_JOB_POSTINGS}."
        ));
    }
    if !request.include_adzuna
        && !request.include_jsearch
        && !request.include_himalayas
        && !request.include_remotive
        && !request.include_arbeitnow
        && request.ats_boards.is_empty()
    {
        return Err(
            "Enable at least one all-company job feed/aggregator or add a company ATS board before searching."
                .to_string(),
        );
    }
    for board in &request.ats_boards {
        validate_ats_slug(&board.slug)?;
        if board.kind == AtsBoardKind::Workday {
            parse_workday_slug(&board.slug)?;
        }
        if let Some(label) = &board.label {
            validate_text("board label", label, 120)?;
        }
    }
    Ok(())
}

fn fetch_json_capped(url: &str, timeout: Duration) -> CommandResult<Value> {
    fetch_json_with_headers_capped(url, &[], timeout)
}

fn read_json_response_capped(mut response: reqwest::blocking::Response) -> CommandResult<Value> {
    let status = response.status();
    let mut buffer = Vec::with_capacity(16 * 1024);
    let mut chunk = [0_u8; 8 * 1024];
    loop {
        let count = response
            .read(&mut chunk)
            .map_err(|error| format!("Failed reading response body: {error}"))?;
        if count == 0 {
            break;
        }
        if buffer.len() + count > MAX_SOURCE_RESPONSE_BYTES {
            return Err("Job board response exceeded the 32 MB safety cap.".to_string());
        }
        buffer.extend_from_slice(&chunk[..count]);
    }
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    serde_json::from_slice::<Value>(&buffer)
        .map_err(|error| format!("Invalid JSON response: {error}"))
}

fn fetch_json_with_headers_capped(
    url: &str,
    headers: &[(&str, &str)],
    timeout: Duration,
) -> CommandResult<Value> {
    let client = jobs_http_client()?;
    let mut req = client
        .get(url)
        .header("Accept", "application/json")
        .timeout(timeout);
    for (name, value) in headers {
        req = req.header(*name, *value);
    }
    let response = req
        .send()
        .map_err(|error| format!("Network request failed: {}", error.without_url()))?;
    read_json_response_capped(response)
}

fn post_json_capped(url: &str, payload: &Value, timeout: Duration) -> CommandResult<Value> {
    let client = jobs_http_client()?;
    let response = client
        .post(url)
        .header("Accept", "application/json")
        .json(payload)
        .timeout(timeout)
        .send()
        .map_err(|error| format!("Network request failed: {}", error.without_url()))?;
    read_json_response_capped(response)
}

fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(rel_end) = input[i..].find(';') {
                if rel_end <= 10 {
                    let entity = &input[i + 1..i + rel_end];
                    let decoded = match entity {
                        "amp" => Some("&".to_string()),
                        "lt" => Some("<".to_string()),
                        "gt" => Some(">".to_string()),
                        "quot" => Some("\"".to_string()),
                        "apos" | "#39" | "#x27" => Some("'".to_string()),
                        "nbsp" | "#160" => Some(" ".to_string()),
                        "mdash" => Some("—".to_string()),
                        "ndash" => Some("–".to_string()),
                        "bull" => Some("•".to_string()),
                        _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                            u32::from_str_radix(&entity[2..], 16)
                                .ok()
                                .and_then(char::from_u32)
                                .map(|c| c.to_string())
                        }
                        _ if entity.starts_with('#') => entity[1..]
                            .parse::<u32>()
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string()),
                        _ => None,
                    };
                    if let Some(text) = decoded {
                        out.push_str(&text);
                        i += rel_end + 1;
                        continue;
                    }
                }
            }
        }
        let Some(ch) = input[i..].chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub(crate) fn strip_html_to_plain_text(raw: &str) -> String {
    // Decode entities first because Greenhouse often double-encodes HTML tags as &lt;p&gt;.
    let decoded = decode_html_entities(raw);
    let mut text = String::with_capacity(decoded.len());
    let mut in_tag = false;
    let mut tag_buf = String::new();
    let mut skip_depth: usize = 0;

    for ch in decoded.chars() {
        if in_tag {
            if ch == '>' {
                in_tag = false;
                let tag_lower = tag_buf.trim().to_ascii_lowercase();
                let is_closing = tag_lower.starts_with('/');
                let tag_name = tag_lower
                    .trim_start_matches('/')
                    .split(|c: char| c.is_whitespace() || c == '/')
                    .next()
                    .unwrap_or("");
                if tag_lower.starts_with("script") || tag_lower.starts_with("style") {
                    skip_depth = skip_depth.saturating_add(1);
                } else if tag_lower.starts_with("/script") || tag_lower.starts_with("/style") {
                    skip_depth = skip_depth.saturating_sub(1);
                } else if skip_depth == 0 {
                    match tag_name {
                        "li" => {
                            if is_closing {
                                text.push('\n');
                            } else {
                                text.push_str("\n- ");
                            }
                        }
                        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                            if is_closing {
                                text.push('\n');
                            } else {
                                text.push_str("\n\n## ");
                            }
                        }
                        // Keep <li><p>Bullet text</p></li> on the same bullet line.
                        "br" | "p" | "div" | "section" | "article" | "tr" | "ul" | "ol"
                            if !text.ends_with("- ") && !text.ends_with("## ") =>
                        {
                            text.push('\n');
                        }
                        _ => {}
                    }
                }
                tag_buf.clear();
            } else if tag_buf.len() < 64 {
                tag_buf.push(ch);
            }
        } else if ch == '<' {
            in_tag = true;
            tag_buf.clear();
        } else if skip_depth == 0 {
            text.push(ch);
        }
    }

    let final_decoded = decode_html_entities(&text);
    let mut lines: Vec<String> = Vec::new();
    let mut blank_run = 0usize;
    for raw_line in final_decoded.replace('\r', "").lines() {
        let cleaned = raw_line.split_whitespace().collect::<Vec<_>>().join(" ");
        if cleaned == "-" || cleaned == "•" || cleaned == "##" {
            continue;
        }
        if cleaned.is_empty() {
            blank_run += 1;
            if blank_run == 1 && !lines.is_empty() {
                lines.push(String::new());
            }
        } else {
            // Keep consecutive list items tight without blank spacer lines between them.
            if cleaned.starts_with("- ")
                && lines.last().is_some_and(String::is_empty)
                && lines.len() >= 2
                && lines[lines.len() - 2].starts_with("- ")
            {
                lines.pop();
            }
            blank_run = 0;
            lines.push(cleaned);
        }
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    truncate_utf8(&lines.join("\n"), MAX_JOB_DESCRIPTION_TEXT_BYTES)
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    input[..end].trim_end().to_string()
}

const MAX_JOB_URL_BYTES: usize = 2_000;

fn sanitize_http_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_JOB_URL_BYTES {
        return String::new();
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return String::new();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        trimmed.to_string()
    } else {
        String::new()
    }
}

pub(crate) fn validate_external_http_url(raw: &str) -> CommandResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_JOB_URL_BYTES {
        return Err("External URL must be between 1 and 2000 bytes.".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("External URL contains unsupported characters.".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| "External URL is not a valid web address.".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err("Only http:// and https:// URLs can be opened externally.".to_string());
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return Err("External URL must include a valid host.".to_string());
    }
    Ok(parsed.to_string())
}

fn fnv1a_64(seed: u64, bytes: &[u8]) -> u64 {
    let mut hash = seed;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x1000_0000_01b3);
    }
    hash
}

/// Keeps every posting ID <= 96 bytes (fitting both the frontend schema and AI MAX_ID_BYTES=100),
/// hashing long external IDs such as JSearch's 400+ char base64 job_id or Himalayas URLs.
pub(crate) fn make_bounded_job_id(prefix: &str, raw: &str) -> String {
    let candidate = format!("{prefix}:{raw}");
    if candidate.len() <= 96 {
        return candidate;
    }
    let h1 = fnv1a_64(0xcbf2_9ce4_8422_2325, raw.as_bytes());
    let h2 = fnv1a_64(0x8422_2325_cbf2_9ce4, raw.as_bytes());
    let prefix_short = truncate_utf8(prefix, 60);
    format!("{prefix_short}:h{h1:016x}{h2:016x}")
}

fn clean_short(raw: &str, max_bytes: usize) -> String {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_utf8(&collapsed, max_bytes)
}

fn infer_remote(location: &str, title: &str, explicit_remote: Option<bool>) -> bool {
    if let Some(value) = explicit_remote {
        if value {
            return true;
        }
    }
    let combined = format!("{location} {title}").to_ascii_lowercase();
    combined.contains("remote")
        || combined.contains("work from home")
        || combined.contains("anywhere")
        || combined.contains("distributed")
}

fn display_company_from_slug(slug: &str, label: Option<&str>) -> String {
    if let Some(custom) = label.map(str::trim).filter(|value| !value.is_empty()) {
        return clean_short(custom, 120);
    }
    slug.split(['-', '_', '.'])
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn format_unix_timestamp_date(seconds: i64) -> String {
    // Convert Unix seconds into YYYY-MM-DD using civil-from-days (Howard Hinnant algorithm).
    if seconds <= 0 {
        return String::new();
    }
    let days = seconds.div_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}")
}

fn normalize_published_date(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 10 && trimmed.as_bytes()[4] == b'-' && trimmed.as_bytes()[7] == b'-' {
        return trimmed[..10].to_string();
    }
    clean_short(trimmed, 40)
}

fn collect_tags(raw_tags: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut tags = Vec::new();
    for raw in raw_tags {
        let cleaned = clean_short(&raw, 60);
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_ascii_lowercase();
        if seen.insert(key) {
            tags.push(cleaned);
            if tags.len() >= MAX_TAGS_PER_POSTING {
                break;
            }
        }
    }
    tags
}

pub(crate) fn parse_greenhouse_jobs(
    slug: &str,
    label: Option<&str>,
    value: &Value,
) -> Vec<JobPosting> {
    let company = display_company_from_slug(slug, label);
    let source_label = format!("Greenhouse · {company}");
    let Some(jobs) = value.get("jobs").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job
                .get("id")
                .map(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .unwrap_or_else(|| title.clone());
            let primary_location = clean_short(
                job.pointer("/location/name")
                    .and_then(Value::as_str)
                    .unwrap_or("Unspecified"),
                160,
            );
            let mut tags = Vec::new();
            let mut meta_locations: Vec<String> = Vec::new();
            if let Some(depts) = job.get("departments").and_then(Value::as_array) {
                for dept in depts {
                    if let Some(name) = dept.get("name").and_then(Value::as_str) {
                        tags.push(name.to_string());
                    }
                }
            }
            if let Some(meta_entries) = job.get("metadata").and_then(Value::as_array) {
                for entry in meta_entries {
                    let name_lower = entry
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    let values: Vec<String> = match entry.get("value") {
                        Some(Value::String(s)) if !s.trim().is_empty() => {
                            vec![s.trim().to_string()]
                        }
                        Some(Value::Array(arr)) => arr
                            .iter()
                            .filter_map(|v| v.as_str().map(str::trim))
                            .filter(|s| !s.is_empty())
                            .map(ToOwned::to_owned)
                            .collect(),
                        _ => Vec::new(),
                    };
                    if name_lower.contains("location") || name_lower.contains("office") {
                        meta_locations.extend(values);
                    } else if name_lower.contains("department") {
                        tags.extend(values);
                    }
                }
            }
            let location = if meta_locations.is_empty() {
                primary_location
            } else {
                let joined_meta = clean_short(&meta_locations.join("; "), 140);
                let primary_lower = primary_location.to_ascii_lowercase();
                if matches!(
                    primary_lower.as_str(),
                    "" | "unspecified" | "hybrid" | "in-office" | "on-site" | "onsite" | "remote"
                ) {
                    if matches!(primary_lower.as_str(), "hybrid" | "remote") {
                        clean_short(&format!("{joined_meta} ({primary_location})"), 160)
                    } else {
                        joined_meta
                    }
                } else {
                    clean_short(&format!("{primary_location}; {joined_meta}"), 160)
                }
            };
            let url = sanitize_http_url(
                job.get("absolute_url")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at = normalize_published_date(
                job.get("first_published")
                    .or_else(|| job.get("updated_at"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let description =
                strip_html_to_plain_text(job.get("content").and_then(Value::as_str).unwrap_or(""));
            let remote = infer_remote(&location, &title, None);
            Some(JobPosting {
                id: make_bounded_job_id(&format!("greenhouse:{slug}"), &raw_id),
                source: JobSourceKind::Greenhouse,
                source_label: source_label.clone(),
                title,
                company: company.clone(),
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

pub(crate) fn parse_lever_jobs(slug: &str, label: Option<&str>, value: &Value) -> Vec<JobPosting> {
    let company = display_company_from_slug(slug, label);
    let source_label = format!("Lever · {company}");
    let Some(jobs) = value.as_array() else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("text")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job.get("id").and_then(Value::as_str).unwrap_or(&title);
            let location = clean_short(
                job.pointer("/categories/location")
                    .and_then(Value::as_str)
                    .unwrap_or("Unspecified"),
                160,
            );
            let url = sanitize_http_url(
                job.get("hostedUrl")
                    .or_else(|| job.get("applyUrl"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at = job
                .get("createdAt")
                .and_then(Value::as_i64)
                .map(|ms| format_unix_timestamp_date(ms / 1000))
                .unwrap_or_default();

            let mut desc_parts = Vec::new();
            if let Some(plain) = job.get("descriptionPlain").and_then(Value::as_str) {
                if !plain.trim().is_empty() {
                    desc_parts.push(plain.trim().to_string());
                }
            } else if let Some(html) = job.get("description").and_then(Value::as_str) {
                let stripped = strip_html_to_plain_text(html);
                if !stripped.is_empty() {
                    desc_parts.push(stripped);
                }
            }
            if let Some(lists) = job.get("lists").and_then(Value::as_array) {
                for section in lists {
                    if let Some(heading) = section.get("text").and_then(Value::as_str) {
                        if !heading.trim().is_empty() {
                            desc_parts.push(heading.trim().to_string());
                        }
                    }
                    if let Some(content) = section.get("content").and_then(Value::as_str) {
                        let stripped = strip_html_to_plain_text(content);
                        if !stripped.is_empty() {
                            desc_parts.push(stripped);
                        }
                    }
                }
            }
            if let Some(extra) = job.get("additionalPlain").and_then(Value::as_str) {
                if !extra.trim().is_empty() {
                    desc_parts.push(extra.trim().to_string());
                }
            }
            let description =
                truncate_utf8(&desc_parts.join("\n\n"), MAX_JOB_DESCRIPTION_TEXT_BYTES);

            let mut tags = Vec::new();
            for ptr in [
                "/categories/department",
                "/categories/team",
                "/categories/commitment",
            ] {
                if let Some(val) = job.pointer(ptr).and_then(Value::as_str) {
                    tags.push(val.to_string());
                }
            }
            let workplace_remote = job
                .get("workplaceType")
                .and_then(Value::as_str)
                .map(|w| w.eq_ignore_ascii_case("remote"));
            let remote = infer_remote(&location, &title, workplace_remote);

            Some(JobPosting {
                id: make_bounded_job_id(&format!("lever:{slug}"), raw_id),
                source: JobSourceKind::Lever,
                source_label: source_label.clone(),
                title,
                company: company.clone(),
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

pub(crate) fn parse_ashby_jobs(slug: &str, label: Option<&str>, value: &Value) -> Vec<JobPosting> {
    let company = display_company_from_slug(slug, label);
    let source_label = format!("Ashby · {company}");
    let Some(jobs) = value.get("jobs").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job.get("id").and_then(Value::as_str).unwrap_or(&title);
            let location = clean_short(
                job.get("location")
                    .and_then(Value::as_str)
                    .unwrap_or("Unspecified"),
                160,
            );
            let url = sanitize_http_url(
                job.get("jobUrl")
                    .or_else(|| job.get("applyUrl"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at = normalize_published_date(
                job.get("publishedAt").and_then(Value::as_str).unwrap_or(""),
            );
            let description =
                if let Some(plain) = job.get("descriptionPlain").and_then(Value::as_str) {
                    truncate_utf8(plain.trim(), MAX_JOB_DESCRIPTION_TEXT_BYTES)
                } else {
                    strip_html_to_plain_text(
                        job.get("descriptionHtml")
                            .and_then(Value::as_str)
                            .unwrap_or(""),
                    )
                };
            let mut tags = Vec::new();
            for field in ["department", "team", "employmentType", "workplaceType"] {
                if let Some(val) = job.get(field).and_then(Value::as_str) {
                    tags.push(val.to_string());
                }
            }
            let explicit_remote = job.get("isRemote").and_then(Value::as_bool).or_else(|| {
                job.get("workplaceType")
                    .and_then(Value::as_str)
                    .map(|w| w.eq_ignore_ascii_case("remote"))
            });
            let remote = infer_remote(&location, &title, explicit_remote);

            Some(JobPosting {
                id: make_bounded_job_id(&format!("ashby:{slug}"), raw_id),
                source: JobSourceKind::Ashby,
                source_label: source_label.clone(),
                title,
                company: company.clone(),
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

pub(crate) fn parse_remotive_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value.get("jobs").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job
                .get("id")
                .map(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .unwrap_or_else(|| title.clone());
            let company = clean_short(
                job.get("company_name")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown company"),
                120,
            );
            let location = clean_short(
                job.get("candidate_required_location")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Remote"),
                160,
            );
            let url = sanitize_http_url(job.get("url").and_then(Value::as_str).unwrap_or(""));
            let published_at = normalize_published_date(
                job.get("publication_date")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let description = strip_html_to_plain_text(
                job.get("description").and_then(Value::as_str).unwrap_or(""),
            );
            let mut tags = Vec::new();
            if let Some(cat) = job.get("category").and_then(Value::as_str) {
                tags.push(cat.to_string());
            }
            if let Some(arr) = job.get("tags").and_then(Value::as_array) {
                for item in arr {
                    if let Some(tag) = item.as_str() {
                        tags.push(tag.to_string());
                    }
                }
            }
            Some(JobPosting {
                id: make_bounded_job_id("remotive", &raw_id),
                source: JobSourceKind::Remotive,
                source_label: "Remotive".to_string(),
                title,
                company,
                location,
                remote: true,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

pub(crate) fn parse_arbeitnow_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job.get("slug").and_then(Value::as_str).unwrap_or(&title);
            let company = clean_short(
                job.get("company_name")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown company"),
                120,
            );
            let location = clean_short(
                job.get("location")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Unspecified"),
                160,
            );
            let url = sanitize_http_url(job.get("url").and_then(Value::as_str).unwrap_or(""));
            let published_at = job
                .get("created_at")
                .and_then(Value::as_i64)
                .map(format_unix_timestamp_date)
                .unwrap_or_default();
            let description = strip_html_to_plain_text(
                job.get("description").and_then(Value::as_str).unwrap_or(""),
            );
            let mut tags = Vec::new();
            for field in ["tags", "job_types"] {
                if let Some(arr) = job.get(field).and_then(Value::as_array) {
                    for item in arr {
                        if let Some(tag) = item.as_str() {
                            tags.push(tag.to_string());
                        }
                    }
                }
            }
            let explicit_remote = job.get("remote").and_then(Value::as_bool);
            let remote = infer_remote(&location, &title, explicit_remote);
            Some(JobPosting {
                id: make_bounded_job_id("arbeitnow", raw_id),
                source: JobSourceKind::Arbeitnow,
                source_label: "Arbeitnow".to_string(),
                title,
                company,
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

fn encode_query_component(raw: &str) -> String {
    let mut out = String::new();
    for byte in raw.trim().as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char);
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

fn tokenize_filter_words(text: &str) -> Vec<String> {
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '+' | '#' | '.'))
        .filter(|tok| tok.len() >= 2)
        .map(ToOwned::to_owned)
        .collect()
}

pub(crate) fn contains_location_term(haystack: &str, term: &str) -> bool {
    let needle = term.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return false;
    }
    let bytes = haystack.as_bytes();
    let needle_bytes = needle.as_bytes();
    if needle_bytes.len() > bytes.len() {
        return false;
    }
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(&needle) {
        let abs = start + pos;
        let before_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let after_idx = abs + needle_bytes.len();
        let after_ok = after_idx == bytes.len() || !bytes[after_idx].is_ascii_alphanumeric();
        if before_ok && after_ok {
            return true;
        }
        start = abs + 1;
    }
    false
}

const US_METRO_ALIASES: &[(&[&str], &[&str])] = &[
    (
        &[
            "san francisco bay area",
            "sf bay area",
            "bay area",
            "san francisco",
            "south bay",
            "peninsula",
            "east bay",
            "silicon valley",
        ],
        &[
            "san francisco",
            "south san francisco",
            "sf",
            "bay area",
            "silicon valley",
            "oakland",
            "berkeley",
            "emeryville",
            "san jose",
            "palo alto",
            "mountain view",
            "menlo park",
            "sunnyvale",
            "redwood city",
            "san mateo",
            "santa clara",
            "cupertino",
            "fremont",
            "milpitas",
            "los altos",
            "campbell",
            "los gatos",
            "foster city",
            "burlingame",
            "san carlos",
            "newark",
        ],
    ),
    (
        &[
            "new york",
            "new york city",
            "new york metro",
            "nyc",
            "manhattan",
            "brooklyn",
        ],
        &[
            "new york",
            "nyc",
            "manhattan",
            "brooklyn",
            "queens",
            "jersey city",
            "hoboken",
        ],
    ),
    (
        &["seattle", "seattle area", "greater seattle", "puget sound"],
        &[
            "seattle", "bellevue", "redmond", "kirkland", "bothell", "tacoma",
        ],
    ),
    (
        &[
            "los angeles",
            "los angeles area",
            "greater los angeles",
            "la",
            "socal",
        ],
        &[
            "los angeles",
            "la",
            "santa monica",
            "culver city",
            "pasadena",
            "venice",
            "el segundo",
            "playa vista",
            "burbank",
            "glendale",
            "irvine",
        ],
    ),
    (
        &["boston", "greater boston", "boston area"],
        &["boston", "cambridge", "somerville", "waltham", "watertown"],
    ),
    (
        &["washington dc", "washington d.c.", "dc", "dmv"],
        &[
            "washington",
            "dc",
            "d.c.",
            "arlington",
            "alexandria",
            "mclean",
            "bethesda",
            "reston",
            "tysons",
        ],
    ),
    (
        &["chicago", "chicagoland", "greater chicago"],
        &["chicago", "evanston", "oak park"],
    ),
    (
        &["denver", "denver metro", "front range"],
        &["denver", "boulder", "broomfield", "golden"],
    ),
    (
        &["austin", "austin area"],
        &["austin", "round rock", "cedar park"],
    ),
    (
        &["atlanta", "atlanta area"],
        &["atlanta", "alpharetta", "sandy springs", "marietta"],
    ),
    (
        &["dallas", "dfw", "dallas fort worth"],
        &[
            "dallas",
            "fort worth",
            "plano",
            "irving",
            "frisco",
            "richardson",
        ],
    ),
    (
        &["miami", "south florida"],
        &["miami", "fort lauderdale", "boca raton", "coral gables"],
    ),
];

const US_STATE_ABBREVS: &[&str] = &[
    "al", "ak", "az", "ar", "ca", "co", "ct", "de", "dc", "fl", "ga", "hi", "id", "il", "in", "ia",
    "ks", "ky", "la", "me", "md", "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm",
    "ny", "nc", "nd", "oh", "ok", "or", "pa", "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa",
    "wv", "wi", "wy",
];

fn split_location_clauses(raw: &str) -> Vec<String> {
    // Support both "Mountain View, CA" (single city+state clause) and
    // "Mountain View, Seattle" or "San Francisco; New York" (multiple OR clauses).
    let mut clauses = Vec::new();
    for segment in raw.split(';') {
        let parts: Vec<&str> = segment
            .split(',')
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect();
        let mut i = 0;
        while i < parts.len() {
            if i + 1 < parts.len() {
                let next_lower = parts[i + 1].to_ascii_lowercase();
                if US_STATE_ABBREVS.contains(&next_lower.as_str())
                    || matches!(next_lower.as_str(), "us" | "usa" | "united states")
                {
                    clauses.push(format!("{}, {}", parts[i], parts[i + 1]));
                    i += 2;
                    continue;
                }
            }
            clauses.push(parts[i].to_string());
            i += 1;
        }
    }
    clauses
}

fn strip_trailing_us_state(normalized: &str) -> (String, bool) {
    let tokens: Vec<&str> = normalized.split_whitespace().collect();
    if tokens.len() >= 2 {
        let last = tokens[tokens.len() - 1];
        if US_STATE_ABBREVS.contains(&last) || matches!(last, "us" | "usa") {
            return (tokens[..tokens.len() - 1].join(" "), true);
        }
    }
    (normalized.to_string(), false)
}

fn expand_location_clause(clause: &str) -> (Vec<String>, bool) {
    let normalized = clause
        .to_ascii_lowercase()
        .replace([',', '.', '-', '/'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let (without_state, had_us_state) = strip_trailing_us_state(&normalized);
    let mut terms = vec![clause.trim().to_ascii_lowercase()];
    if !normalized.is_empty() && !terms.contains(&normalized) {
        terms.push(normalized.clone());
    }
    if without_state.len() >= 2 && !terms.contains(&without_state) {
        terms.push(without_state.clone());
    }

    let stripped = without_state
        .trim_start_matches("greater ")
        .trim_end_matches(" bay area")
        .trim_end_matches(" metro area")
        .trim_end_matches(" metro")
        .trim_end_matches(" area")
        .trim_end_matches(" region")
        .trim()
        .to_string();
    if stripped.len() >= 2 && !terms.contains(&stripped) {
        terms.push(stripped.clone());
    }

    let mut is_us_location = had_us_state
        || contains_location_term(&normalized, "us")
        || contains_location_term(&normalized, "usa")
        || normalized.contains("united states")
        || normalized.contains("california")
        || normalized.contains("texas")
        || normalized.contains("washington")
        || normalized.contains("massachusetts")
        || normalized.contains("colorado")
        || normalized.contains("illinois")
        || normalized.contains("florida")
        || normalized.contains("georgia")
        || normalized.contains("virginia");

    // Match any metro trigger OR any member city inside the metro cluster so typing
    // "Mountain View" or "Mountain View, CA" expands to nearby cities (Sunnyvale, San Jose, Palo Alto, etc.).
    for (triggers, aliases) in US_METRO_ALIASES {
        let matched = triggers
            .iter()
            .chain(aliases.iter())
            .any(|name| normalized == *name || without_state == *name || stripped == *name);
        if matched {
            is_us_location = true;
            for alias in *aliases {
                if !terms.iter().any(|t| t == alias) {
                    terms.push((*alias).to_string());
                }
            }
        }
    }

    (terms, is_us_location)
}

fn remote_posting_compatible_with_us(posting_loc_lower: &str) -> bool {
    let loc = posting_loc_lower.trim();
    loc.is_empty()
        || loc == "remote"
        || loc == "unspecified"
        || contains_location_term(loc, "worldwide")
        || contains_location_term(loc, "anywhere")
        || contains_location_term(loc, "global")
        || contains_location_term(loc, "us")
        || contains_location_term(loc, "usa")
        || loc.contains("u.s.")
        || loc.contains("united states")
        || loc.contains("north america")
        || loc.contains("americas")
}

pub(crate) fn matches_location_filter(posting: &JobPosting, location_filter: &str) -> bool {
    let trimmed = location_filter.trim();
    if trimmed.is_empty() {
        return true;
    }
    let posting_loc_lower = posting.location.to_ascii_lowercase();
    let loc_haystack = format!(
        "{} {}",
        posting_loc_lower,
        if posting.remote { "remote" } else { "" }
    );

    let clauses = split_location_clauses(trimmed);
    if clauses.is_empty() {
        return true;
    }

    clauses.iter().any(|clause| {
        let (expanded_terms, is_us_location) = expand_location_clause(clause);
        if expanded_terms
            .iter()
            .any(|term| contains_location_term(&loc_haystack, term))
        {
            return true;
        }
        // When searching a US city/metro without excluding remote, also include
        // remote postings eligible for US/Worldwide candidates.
        posting.remote && is_us_location && remote_posting_compatible_with_us(&posting_loc_lower)
    })
}

fn is_intern_or_new_grad_title(title_lower: &str) -> bool {
    contains_location_term(title_lower, "intern")
        || contains_location_term(title_lower, "internship")
        || contains_location_term(title_lower, "co-op")
        || title_lower.contains("new grad")
        || title_lower.contains("university grad")
}

fn matches_query_filter(posting: &JobPosting, query_trimmed: &str) -> bool {
    if query_trimmed.is_empty() {
        return true;
    }

    let query_lower = query_trimmed.to_ascii_lowercase();
    let title_lower = posting.title.to_ascii_lowercase();
    let query_wants_entry = query_lower.contains("intern")
        || query_lower.contains("new grad")
        || query_lower.contains("entry")
        || query_lower.contains("junior");
    let query_targets_experienced = query_lower.contains("senior")
        || query_lower.contains("staff")
        || query_lower.contains("principal")
        || query_lower.contains("manager")
        || query_lower.contains("director")
        || query_lower.contains("lead");
    if query_targets_experienced && !query_wants_entry && is_intern_or_new_grad_title(&title_lower)
    {
        return false;
    }

    let title_and_tags =
        format!("{} {}", posting.title, posting.tags.join(" ")).to_ascii_lowercase();
    let full_haystack = format!(
        "{title_and_tags} {} {}",
        posting.company.to_ascii_lowercase(),
        posting.description.to_ascii_lowercase()
    );

    // Comma-separated clauses act as OR alternatives (e.g. "staff engineer, systems engineer, rust").
    let clauses: Vec<Vec<String>> = query_trimmed
        .split(',')
        .map(tokenize_filter_words)
        .filter(|tokens| !tokens.is_empty())
        .collect();

    if clauses.is_empty() {
        return true;
    }

    clauses.iter().any(|tokens| {
        // Multi-word clauses are usually role titles (e.g. "Staff Software Engineer"); match them
        // against title/department tags so recruiter JDs that mention "hiring Software Engineers"
        // in their body do not leak into engineering searches.
        if tokens.len() >= 2 {
            let title_matches = tokens
                .iter()
                .filter(|token| contains_location_term(&title_and_tags, token))
                .count();
            let required = if tokens.len() == 2 {
                2
            } else {
                tokens.len().div_ceil(2)
            };
            title_matches >= required
        } else {
            // Single-word tokens (e.g. "rust", "kubernetes") may match title, tags, or description.
            let token = &tokens[0];
            contains_location_term(&full_haystack, token)
        }
    })
}

fn matches_filters(posting: &JobPosting, request: &JobSearchRequest) -> bool {
    if request.remote_only && !posting.remote {
        return false;
    }

    if !matches_location_filter(posting, &request.location) {
        return false;
    }

    matches_query_filter(posting, request.query.trim())
}

pub(crate) fn parse_amazon_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value.get("jobs").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job
                .get("id_icims")
                .or_else(|| job.get("id"))
                .map(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .unwrap_or_else(|| title.clone());
            let company = clean_short(
                job.get("company_name")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Amazon"),
                120,
            );
            let location = clean_short(
                job.get("normalized_location")
                    .or_else(|| job.get("location"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Unspecified"),
                160,
            );
            let url = job
                .get("job_path")
                .and_then(Value::as_str)
                .map(|path| {
                    if path.starts_with('/') {
                        sanitize_http_url(&format!("https://www.amazon.jobs{path}"))
                    } else {
                        sanitize_http_url(path)
                    }
                })
                .unwrap_or_default();
            let published_at = normalize_published_date(
                job.get("posted_date").and_then(Value::as_str).unwrap_or(""),
            );
            let mut desc_parts = Vec::new();
            if let Some(body) = job.get("description").and_then(Value::as_str) {
                let cleaned = strip_html_to_plain_text(body);
                if !cleaned.is_empty() {
                    desc_parts.push(cleaned);
                }
            }
            if let Some(bq) = job.get("basic_qualifications").and_then(Value::as_str) {
                let cleaned = strip_html_to_plain_text(bq);
                if !cleaned.is_empty() {
                    desc_parts.push(format!("## Basic Qualifications\n{cleaned}"));
                }
            }
            if let Some(pq) = job.get("preferred_qualifications").and_then(Value::as_str) {
                let cleaned = strip_html_to_plain_text(pq);
                if !cleaned.is_empty() {
                    desc_parts.push(format!("## Preferred Qualifications\n{cleaned}"));
                }
            }
            let description =
                truncate_utf8(&desc_parts.join("\n\n"), MAX_JOB_DESCRIPTION_TEXT_BYTES);
            let mut tags = Vec::new();
            for field in ["job_category", "job_family", "business_category"] {
                if let Some(val) = job.get(field).and_then(Value::as_str) {
                    tags.push(val.to_string());
                }
            }
            let remote = infer_remote(&location, &title, None);
            Some(JobPosting {
                id: make_bounded_job_id("amazon", &raw_id),
                source: JobSourceKind::Amazon,
                source_label: "Amazon Jobs".to_string(),
                title,
                company,
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

fn fetch_amazon_board(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let broad_q = broad_feed_query(&request.query);
    let q = if broad_q.is_empty() {
        "Software Engineer".to_string()
    } else {
        broad_q
    };
    let sep = if endpoints.amazon_search_url.contains('?') {
        '&'
    } else {
        '?'
    };
    let mut url = format!(
        "{}{sep}base_query={}&result_limit=50&offset=0",
        endpoints.amazon_search_url,
        encode_query_component(&q)
    );
    let first_loc = split_location_clauses(&request.location)
        .into_iter()
        .next()
        .unwrap_or_default();
    if !first_loc.is_empty() {
        url.push_str("&loc_query=");
        url.push_str(&encode_query_component(&first_loc));
    }

    match fetch_json_capped(&url, SOURCE_TIMEOUT) {
        Ok(json) => {
            let postings = parse_amazon_jobs(&json);
            let fetched_count = postings.len();
            (
                JobSourceStatus {
                    source: JobSourceKind::Amazon,
                    label: "Amazon / AWS".to_string(),
                    fetched_count,
                    matched_count: 0,
                    error: None,
                },
                postings,
            )
        }
        Err(error) => (
            JobSourceStatus {
                source: JobSourceKind::Amazon,
                label: "Amazon / AWS".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(error),
            },
            Vec::new(),
        ),
    }
}

pub(crate) fn parse_workday_detail_job(
    slug: &str,
    company: &str,
    list_item: &Value,
    detail: Option<&Value>,
    fallback_url: &str,
) -> Option<JobPosting> {
    let info = detail.and_then(|d| d.get("jobPostingInfo"));
    let title = clean_short(
        info.and_then(|i| i.get("title"))
            .or_else(|| list_item.get("title"))
            .and_then(Value::as_str)?,
        200,
    );
    if title.is_empty() {
        return None;
    }
    let raw_id = info
        .and_then(|i| i.get("jobReqId").or_else(|| i.get("id")))
        .or_else(|| list_item.get("externalPath"))
        .and_then(Value::as_str)
        .unwrap_or(&title);

    let mut loc_parts: Vec<String> = Vec::new();
    if let Some(loc) = info
        .and_then(|i| i.get("location"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        loc_parts.push(loc.to_string());
    }
    if let Some(extra) = info
        .and_then(|i| i.get("additionalLocations"))
        .and_then(Value::as_array)
    {
        for item in extra.iter().take(4) {
            if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                if !loc_parts.iter().any(|existing| existing == s) {
                    loc_parts.push(s.to_string());
                }
            }
        }
    }
    let location = if !loc_parts.is_empty() {
        clean_short(&loc_parts.join("; "), 160)
    } else {
        clean_short(
            list_item
                .get("locationsText")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Unspecified"),
            160,
        )
    };
    let url = sanitize_http_url(
        info.and_then(|i| i.get("externalUrl"))
            .and_then(Value::as_str)
            .unwrap_or(fallback_url),
    );
    let published_at = normalize_published_date(
        info.and_then(|i| i.get("startDate").or_else(|| i.get("postedOn")))
            .or_else(|| list_item.get("postedOn"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let description = strip_html_to_plain_text(
        info.and_then(|i| i.get("jobDescription"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let mut tags = Vec::new();
    if let Some(time_type) = info.and_then(|i| i.get("timeType")).and_then(Value::as_str) {
        tags.push(time_type.to_string());
    }
    let remote = infer_remote(&location, &title, None);
    Some(JobPosting {
        id: make_bounded_job_id(&format!("workday:{slug}"), raw_id),
        source: JobSourceKind::Workday,
        source_label: format!("Workday · {company}"),
        title,
        company: company.to_string(),
        location,
        remote,
        url,
        published_at,
        description,
        tags: collect_tags(tags),
    })
}

fn is_safe_workday_external_path(path: &str) -> bool {
    path.starts_with("/job/")
        && path.len() <= 400
        && !path.contains("..")
        && !path.chars().any(|c| c.is_control() || c.is_whitespace())
}

fn fetch_workday_board(
    board: &AtsBoardTarget,
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let (tenant, wd, site) = match parse_workday_slug(&board.slug) {
        Ok(parts) => parts,
        Err(error) => {
            return (
                JobSourceStatus {
                    source: JobSourceKind::Workday,
                    label: format!("Workday · {}", board.slug),
                    fetched_count: 0,
                    matched_count: 0,
                    error: Some(error),
                },
                Vec::new(),
            );
        }
    };
    let company = display_company_from_slug(&tenant, board.label.as_deref());
    let label = format!("Workday · {company}");
    let api_base = if endpoints.workday_domain.starts_with("http://")
        || endpoints.workday_domain.starts_with("https://")
    {
        format!(
            "{}/wday/cxs/{tenant}/{site}",
            endpoints.workday_domain.trim_end_matches('/')
        )
    } else {
        format!(
            "https://{tenant}.{wd}.{}/wday/cxs/{tenant}/{site}",
            endpoints.workday_domain.trim_matches('/')
        )
    };
    let web_base = if endpoints.workday_domain.starts_with("http://")
        || endpoints.workday_domain.starts_with("https://")
    {
        format!("{}/{site}", endpoints.workday_domain.trim_end_matches('/'))
    } else {
        format!(
            "https://{tenant}.{wd}.{}/{site}",
            endpoints.workday_domain.trim_matches('/')
        )
    };
    let list_url = format!("{api_base}/jobs");

    let broad_q = broad_feed_query(&request.query);
    let q_core = if broad_q.is_empty() {
        "Software Engineer".to_string()
    } else {
        broad_q
    };
    let first_loc = split_location_clauses(&request.location)
        .into_iter()
        .next()
        .unwrap_or_default();
    let search_with_loc = if first_loc.is_empty() {
        q_core.clone()
    } else {
        let (city_only, _) = strip_trailing_us_state(
            &first_loc
                .to_ascii_lowercase()
                .replace([',', '.'], " ")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" "),
        );
        format!("{q_core} {city_only}")
    };

    let fetch_list = |search_text: &str| {
        let body = serde_json::json!({
            "appliedFacets": {},
            "limit": 20,
            "offset": 0,
            "searchText": search_text,
        });
        post_json_capped(&list_url, &body, SOURCE_TIMEOUT)
    };

    let list_json = match fetch_list(&search_with_loc) {
        Ok(json) => {
            let count = json
                .get("jobPostings")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if count == 0 && search_with_loc != q_core {
                match fetch_list(&q_core) {
                    Ok(fallback) => fallback,
                    Err(_) => json,
                }
            } else {
                json
            }
        }
        Err(error) => {
            return (
                JobSourceStatus {
                    source: JobSourceKind::Workday,
                    label,
                    fetched_count: 0,
                    matched_count: 0,
                    error: Some(error),
                },
                Vec::new(),
            );
        }
    };

    let Some(items) = list_json.get("jobPostings").and_then(Value::as_array) else {
        return (
            JobSourceStatus {
                source: JobSourceKind::Workday,
                label,
                fetched_count: 0,
                matched_count: 0,
                error: None,
            },
            Vec::new(),
        );
    };
    let fetched_count = items.len();
    let mut postings = Vec::new();
    let mut details_fetched = 0usize;

    for item in items {
        let title = item.get("title").and_then(Value::as_str).unwrap_or("");
        let loc_text = item
            .get("locationsText")
            .and_then(Value::as_str)
            .unwrap_or("");
        let probe = JobPosting {
            id: "probe".to_string(),
            source: JobSourceKind::Workday,
            source_label: label.clone(),
            title: title.to_string(),
            company: company.clone(),
            location: loc_text.to_string(),
            remote: infer_remote(loc_text, title, None),
            url: String::new(),
            published_at: String::new(),
            description: String::new(),
            tags: Vec::new(),
        };
        if !matches_query_filter(&probe, request.query.trim()) {
            continue;
        }
        let is_multi_location_placeholder = loc_text.to_ascii_lowercase().ends_with("locations");
        if !is_multi_location_placeholder
            && !request.location.trim().is_empty()
            && !matches_location_filter(&probe, &request.location)
        {
            continue;
        }

        let ext_path = item
            .get("externalPath")
            .and_then(Value::as_str)
            .unwrap_or("");
        let fallback_url = if is_safe_workday_external_path(ext_path) {
            format!("{web_base}{ext_path}")
        } else {
            String::new()
        };
        let detail = if details_fetched < 8 && is_safe_workday_external_path(ext_path) {
            details_fetched += 1;
            fetch_json_capped(&format!("{api_base}{ext_path}"), SOURCE_TIMEOUT).ok()
        } else {
            None
        };
        if let Some(posting) =
            parse_workday_detail_job(&board.slug, &company, item, detail.as_ref(), &fallback_url)
        {
            postings.push(posting);
        }
    }

    (
        JobSourceStatus {
            source: JobSourceKind::Workday,
            label,
            fetched_count,
            matched_count: 0,
            error: None,
        },
        postings,
    )
}

pub(crate) fn parse_apple_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value
        .pointer("/res/searchResults")
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("postingTitle")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let pos_id = job
                .get("positionId")
                .and_then(Value::as_str)
                .unwrap_or(&title);
            let slug_title = job
                .get("transformedPostingTitle")
                .and_then(Value::as_str)
                .unwrap_or("");
            let url = if !pos_id.is_empty() && !slug_title.is_empty() {
                sanitize_http_url(&format!(
                    "https://jobs.apple.com/en-us/details/{pos_id}/{slug_title}"
                ))
            } else if !pos_id.is_empty() {
                sanitize_http_url(&format!("https://jobs.apple.com/en-us/details/{pos_id}"))
            } else {
                String::new()
            };
            let loc_strings: Vec<String> = job
                .get("locations")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|loc| {
                            let parts: Vec<&str> = ["city", "stateProvince", "countryName"]
                                .iter()
                                .filter_map(|k| {
                                    loc.get(*k)
                                        .and_then(Value::as_str)
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                })
                                .collect();
                            if !parts.is_empty() {
                                Some(parts.join(", "))
                            } else {
                                loc.get("name")
                                    .and_then(Value::as_str)
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                    .map(ToOwned::to_owned)
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let location = if loc_strings.is_empty() {
                "Cupertino, CA".to_string()
            } else {
                clean_short(&loc_strings.join("; "), 160)
            };
            let published_at = normalize_published_date(
                job.get("postDateInGMT")
                    .or_else(|| job.get("postingDate"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let description = strip_html_to_plain_text(
                job.get("jobSummary").and_then(Value::as_str).unwrap_or(""),
            );
            let mut tags = Vec::new();
            if let Some(team) = job.pointer("/team/teamName").and_then(Value::as_str) {
                tags.push(team.to_string());
            }
            let explicit_remote = job.get("homeOffice").and_then(Value::as_bool);
            let remote = infer_remote(&location, &title, explicit_remote);
            Some(JobPosting {
                id: make_bounded_job_id("apple", pos_id),
                source: JobSourceKind::Apple,
                source_label: "Apple Jobs".to_string(),
                title,
                company: "Apple".to_string(),
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

fn fetch_apple_board(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let broad_q = broad_feed_query(&request.query);
    let q_core = if broad_q.is_empty() {
        "Software Engineer".to_string()
    } else {
        broad_q
    };
    let first_loc = split_location_clauses(&request.location)
        .into_iter()
        .next()
        .unwrap_or_default();
    let (city_only, _) = strip_trailing_us_state(
        &first_loc
            .to_ascii_lowercase()
            .replace([',', '.'], " ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
    );
    let search_q = if city_only.is_empty() {
        q_core.clone()
    } else {
        format!("{q_core} {city_only}")
    };

    let fetch_page = |query_text: &str, page: usize| {
        let payload = serde_json::json!({
            "query": query_text,
            "filters": {},
            "page": page,
            "locale": "en-us",
            "sort": "relevance",
            "format": {
                "longDate": "MMMM D, YYYY",
                "mediumDate": "MMM D, YYYY"
            }
        });
        post_json_capped(&endpoints.apple_search_url, &payload, SOURCE_TIMEOUT)
    };

    let mut postings = Vec::new();
    let mut last_error: Option<String> = None;
    let mut effective_query = search_q.as_str();

    for page in 1..=2 {
        match fetch_page(effective_query, page) {
            Ok(json) => {
                let page_jobs = parse_apple_jobs(&json);
                if page == 1 && page_jobs.is_empty() && effective_query != q_core.as_str() {
                    effective_query = q_core.as_str();
                    if let Ok(fallback_json) = fetch_page(effective_query, 1) {
                        postings.extend(parse_apple_jobs(&fallback_json));
                    }
                    continue;
                }
                let count = page_jobs.len();
                postings.extend(page_jobs);
                if count < 18 {
                    break;
                }
            }
            Err(error) => {
                last_error = Some(error);
                break;
            }
        }
    }

    if postings.is_empty() && last_error.is_some() {
        (
            JobSourceStatus {
                source: JobSourceKind::Apple,
                label: "Apple".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: last_error,
            },
            Vec::new(),
        )
    } else {
        let fetched_count = postings.len();
        (
            JobSourceStatus {
                source: JobSourceKind::Apple,
                label: "Apple".to_string(),
                fetched_count,
                matched_count: 0,
                error: None,
            },
            postings,
        )
    }
}

pub(crate) fn parse_netflix_job(item: &Value, detail: Option<&Value>) -> Option<JobPosting> {
    let src = detail.unwrap_or(item);
    let title = clean_short(
        src.get("name")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)?,
        200,
    );
    if title.is_empty() {
        return None;
    }
    let raw_id = src
        .get("id")
        .or_else(|| item.get("id"))
        .map(|v| {
            v.as_str()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| v.to_string())
        })
        .unwrap_or_else(|| title.clone());
    let location = clean_short(
        src.get("location")
            .or_else(|| item.get("location"))
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Unspecified"),
        160,
    );
    let url = sanitize_http_url(
        src.get("canonicalPositionUrl")
            .or_else(|| item.get("canonicalPositionUrl"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let published_at = src
        .get("t_update")
        .or_else(|| src.get("t_create"))
        .or_else(|| item.get("t_update"))
        .and_then(Value::as_i64)
        .map(format_unix_timestamp_date)
        .unwrap_or_default();
    let description = strip_html_to_plain_text(
        src.get("job_description")
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let mut tags = Vec::new();
    for field in ["department", "business_unit", "type"] {
        if let Some(val) = src.get(field).and_then(Value::as_str) {
            tags.push(val.to_string());
        }
    }
    let remote = infer_remote(&location, &title, None);
    Some(JobPosting {
        id: make_bounded_job_id("netflix", &raw_id),
        source: JobSourceKind::Netflix,
        source_label: "Netflix Jobs".to_string(),
        title,
        company: "Netflix".to_string(),
        location,
        remote,
        url,
        published_at,
        description,
        tags: collect_tags(tags),
    })
}

fn fetch_netflix_board(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let broad_q = broad_feed_query(&request.query);
    let q = if broad_q.is_empty() {
        "Software Engineer".to_string()
    } else {
        broad_q
    };
    let base = endpoints.netflix_api_base.trim_end_matches('/');
    let mut list_url = format!(
        "{base}?domain=netflix.com&query={}&num=25",
        encode_query_component(&q)
    );
    let first_loc = split_location_clauses(&request.location)
        .into_iter()
        .next()
        .unwrap_or_default();
    if !first_loc.is_empty() {
        list_url.push_str("&location=");
        list_url.push_str(&encode_query_component(&first_loc));
    }

    let list_json = match fetch_json_capped(&list_url, SOURCE_TIMEOUT) {
        Ok(json) => json,
        Err(error) => {
            return (
                JobSourceStatus {
                    source: JobSourceKind::Netflix,
                    label: "Netflix".to_string(),
                    fetched_count: 0,
                    matched_count: 0,
                    error: Some(error),
                },
                Vec::new(),
            );
        }
    };

    let Some(items) = list_json.get("positions").and_then(Value::as_array) else {
        return (
            JobSourceStatus {
                source: JobSourceKind::Netflix,
                label: "Netflix".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: None,
            },
            Vec::new(),
        );
    };
    let fetched_count = items.len();
    let mut postings = Vec::new();
    let mut details_fetched = 0usize;

    for item in items {
        let Some(probe) = parse_netflix_job(item, None) else {
            continue;
        };
        if !matches_filters(&probe, request) {
            continue;
        }
        let id_str = item
            .get("id")
            .and_then(|v| {
                v.as_str()
                    .map(ToOwned::to_owned)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        let detail = if details_fetched < 10
            && !id_str.is_empty()
            && id_str.chars().all(|c| c.is_ascii_alphanumeric())
        {
            details_fetched += 1;
            fetch_json_capped(
                &format!("{base}/{id_str}?domain=netflix.com"),
                SOURCE_TIMEOUT,
            )
            .ok()
        } else {
            None
        };
        if let Some(full) = parse_netflix_job(item, detail.as_ref()) {
            postings.push(full);
        }
    }

    (
        JobSourceStatus {
            source: JobSourceKind::Netflix,
            label: "Netflix".to_string(),
            fetched_count,
            matched_count: 0,
            error: None,
        },
        postings,
    )
}

pub(crate) fn parse_atlassian_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value.as_array() else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job
                .get("id")
                .map(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .unwrap_or_else(|| title.clone());
            let locations: Vec<&str> = job
                .get("locations")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let location = if locations.is_empty() {
                "Unspecified".to_string()
            } else {
                clean_short(&locations.join("; "), 160)
            };
            let url = sanitize_http_url(
                job.pointer("/portalJobPost/portalUrl")
                    .or_else(|| job.get("applyUrl"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at = normalize_published_date(
                job.pointer("/portalJobPost/updatedDate")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let mut desc_parts = Vec::new();
            for (field, heading) in [
                ("overview", None),
                ("responsibilities", Some("## Responsibilities")),
                ("qualifications", Some("## Qualifications")),
            ] {
                if let Some(raw_html) = job.get(field).and_then(Value::as_str) {
                    let cleaned = strip_html_to_plain_text(raw_html);
                    if !cleaned.is_empty() {
                        if let Some(h) = heading {
                            desc_parts.push(format!("{h}\n{cleaned}"));
                        } else {
                            desc_parts.push(cleaned);
                        }
                    }
                }
            }
            let description =
                truncate_utf8(&desc_parts.join("\n\n"), MAX_JOB_DESCRIPTION_TEXT_BYTES);
            let mut tags = Vec::new();
            if let Some(cat) = job.get("category").and_then(Value::as_str) {
                tags.push(cat.to_string());
            }
            let remote = infer_remote(&location, &title, None);
            Some(JobPosting {
                id: make_bounded_job_id("atlassian", &raw_id),
                source: JobSourceKind::Atlassian,
                source_label: "Atlassian Jobs".to_string(),
                title,
                company: "Atlassian".to_string(),
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

fn fetch_atlassian_board(endpoints: &JobSourceEndpoints) -> (JobSourceStatus, Vec<JobPosting>) {
    match fetch_json_capped(&endpoints.atlassian_listings_url, SOURCE_TIMEOUT) {
        Ok(json) => {
            let postings = parse_atlassian_jobs(&json);
            let fetched_count = postings.len();
            (
                JobSourceStatus {
                    source: JobSourceKind::Atlassian,
                    label: "Atlassian".to_string(),
                    fetched_count,
                    matched_count: 0,
                    error: None,
                },
                postings,
            )
        }
        Err(error) => (
            JobSourceStatus {
                source: JobSourceKind::Atlassian,
                label: "Atlassian".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(error),
            },
            Vec::new(),
        ),
    }
}

fn fetch_ats_board(
    board: &AtsBoardTarget,
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    match board.kind {
        AtsBoardKind::Amazon => return fetch_amazon_board(request, endpoints),
        AtsBoardKind::Apple => return fetch_apple_board(request, endpoints),
        AtsBoardKind::Netflix => return fetch_netflix_board(request, endpoints),
        AtsBoardKind::Atlassian => return fetch_atlassian_board(endpoints),
        AtsBoardKind::Workday => return fetch_workday_board(board, request, endpoints),
        AtsBoardKind::Greenhouse | AtsBoardKind::Lever | AtsBoardKind::Ashby => {}
    }
    let slug = match validate_ats_slug(&board.slug) {
        Ok(s) => s,
        Err(error) => {
            return (
                JobSourceStatus {
                    source: board.kind.into(),
                    label: format!("{:?} · {}", board.kind, board.slug),
                    fetched_count: 0,
                    matched_count: 0,
                    error: Some(error),
                },
                Vec::new(),
            );
        }
    };
    let company = display_company_from_slug(&slug, board.label.as_deref());
    let (prefix, url) = match board.kind {
        AtsBoardKind::Greenhouse => (
            "Greenhouse",
            format!(
                "{}/{slug}/jobs?content=true",
                endpoints.greenhouse_base.trim_end_matches('/')
            ),
        ),
        AtsBoardKind::Lever => (
            "Lever",
            format!(
                "{}/{slug}?mode=json",
                endpoints.lever_base.trim_end_matches('/')
            ),
        ),
        AtsBoardKind::Ashby => (
            "Ashby",
            format!("{}/{slug}", endpoints.ashby_base.trim_end_matches('/')),
        ),
        AtsBoardKind::Workday
        | AtsBoardKind::Amazon
        | AtsBoardKind::Apple
        | AtsBoardKind::Netflix
        | AtsBoardKind::Atlassian => unreachable!(),
    };
    let label = format!("{prefix} · {company}");

    let fetch_result = match fetch_json_capped(&url, SOURCE_TIMEOUT) {
        Ok(json) => Ok(json),
        Err(error) if board.kind == AtsBoardKind::Greenhouse && error.contains("safety cap") => {
            let fallback_url = format!(
                "{}/{slug}/jobs",
                endpoints.greenhouse_base.trim_end_matches('/')
            );
            fetch_json_capped(&fallback_url, SOURCE_TIMEOUT)
        }
        Err(error) => Err(error),
    };

    match fetch_result {
        Ok(json) => {
            let postings = match board.kind {
                AtsBoardKind::Greenhouse => {
                    parse_greenhouse_jobs(&slug, board.label.as_deref(), &json)
                }
                AtsBoardKind::Lever => parse_lever_jobs(&slug, board.label.as_deref(), &json),
                AtsBoardKind::Ashby => parse_ashby_jobs(&slug, board.label.as_deref(), &json),
                AtsBoardKind::Workday
                | AtsBoardKind::Amazon
                | AtsBoardKind::Apple
                | AtsBoardKind::Netflix
                | AtsBoardKind::Atlassian => unreachable!(),
            };
            let fetched_count = postings.len();
            (
                JobSourceStatus {
                    source: board.kind.into(),
                    label,
                    fetched_count,
                    matched_count: 0,
                    error: None,
                },
                postings,
            )
        }
        Err(error) => (
            JobSourceStatus {
                source: board.kind.into(),
                label,
                fetched_count: 0,
                matched_count: 0,
                error: Some(error),
            },
            Vec::new(),
        ),
    }
}

pub(crate) fn parse_himalayas_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value.get("jobs").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job
                .get("guid")
                .or_else(|| job.get("applicationLink"))
                .and_then(Value::as_str)
                .unwrap_or(&title);
            let company = clean_short(
                job.get("companyName")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown company"),
                120,
            );
            let restrictions: Vec<&str> = job
                .get("locationRestrictions")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let location = if restrictions.is_empty() {
                "Worldwide (Remote)".to_string()
            } else {
                clean_short(&restrictions.join(", "), 160)
            };
            let url = sanitize_http_url(
                job.get("guid")
                    .or_else(|| job.get("applicationLink"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at = job
                .get("pubDate")
                .and_then(Value::as_i64)
                .map(format_unix_timestamp_date)
                .unwrap_or_default();
            let description = strip_html_to_plain_text(
                job.get("description")
                    .or_else(|| job.get("excerpt"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let mut tags = Vec::new();
            for field in ["seniority", "parentCategories", "categories"] {
                if let Some(arr) = job.get(field).and_then(Value::as_array) {
                    for item in arr {
                        if let Some(tag) = item.as_str() {
                            tags.push(tag.replace('-', " "));
                        }
                    }
                }
            }
            Some(JobPosting {
                id: make_bounded_job_id("himalayas", raw_id),
                source: JobSourceKind::Himalayas,
                source_label: "Himalayas".to_string(),
                title,
                company,
                location,
                remote: true,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

fn broad_feed_query(raw: &str) -> String {
    let first_clause = raw.split(',').next().unwrap_or("").trim();
    if first_clause.is_empty() {
        return String::new();
    }
    let stripped_tokens: Vec<&str> = first_clause
        .split_whitespace()
        .filter(|tok| {
            !matches!(
                tok.to_ascii_lowercase().as_str(),
                "principal"
                    | "distinguished"
                    | "staff"
                    | "senior"
                    | "sr"
                    | "sr."
                    | "lead"
                    | "junior"
                    | "jr"
                    | "jr."
                    | "associate"
            )
        })
        .collect();
    if stripped_tokens.is_empty() {
        first_clause.to_string()
    } else {
        stripped_tokens.join(" ")
    }
}

fn fetch_himalayas_feed(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let broad_q = broad_feed_query(&request.query);
    let mut postings = Vec::new();
    let mut last_error: Option<String> = None;

    for page in 1..=2 {
        let sep = if endpoints.himalayas_search_url.contains('?') {
            '&'
        } else {
            '?'
        };
        let url = if broad_q.is_empty() {
            format!("{}{sep}page={page}", endpoints.himalayas_search_url)
        } else {
            format!(
                "{}{sep}q={}&page={page}",
                endpoints.himalayas_search_url,
                encode_query_component(&broad_q)
            )
        };
        match fetch_json_capped(&url, SOURCE_TIMEOUT) {
            Ok(json) => {
                let page_jobs = parse_himalayas_jobs(&json);
                let count = page_jobs.len();
                postings.extend(page_jobs);
                if count < 15 {
                    break;
                }
            }
            Err(error) => {
                last_error = Some(error);
                break;
            }
        }
    }

    if postings.is_empty() {
        (
            JobSourceStatus {
                source: JobSourceKind::Himalayas,
                label: "Himalayas".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: last_error,
            },
            Vec::new(),
        )
    } else {
        let fetched_count = postings.len();
        (
            JobSourceStatus {
                source: JobSourceKind::Himalayas,
                label: "Himalayas".to_string(),
                fetched_count,
                matched_count: 0,
                error: None,
            },
            postings,
        )
    }
}

fn fetch_remotive_feed(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let broad_q = broad_feed_query(&request.query);
    let remotive_url = if broad_q.is_empty() {
        endpoints.remotive_url.clone()
    } else {
        let sep = if endpoints.remotive_url.contains('?') {
            '&'
        } else {
            '?'
        };
        format!(
            "{}{sep}search={}",
            endpoints.remotive_url,
            encode_query_component(&broad_q)
        )
    };
    match fetch_json_capped(&remotive_url, SOURCE_TIMEOUT) {
        Ok(json) => {
            let postings = parse_remotive_jobs(&json);
            let fetched_count = postings.len();
            (
                JobSourceStatus {
                    source: JobSourceKind::Remotive,
                    label: "Remotive".to_string(),
                    fetched_count,
                    matched_count: 0,
                    error: None,
                },
                postings,
            )
        }
        Err(error) => (
            JobSourceStatus {
                source: JobSourceKind::Remotive,
                label: "Remotive".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(error),
            },
            Vec::new(),
        ),
    }
}

fn fetch_arbeitnow_feed(endpoints: &JobSourceEndpoints) -> (JobSourceStatus, Vec<JobPosting>) {
    match fetch_json_capped(&endpoints.arbeitnow_url, SOURCE_TIMEOUT) {
        Ok(json) => {
            let postings = parse_arbeitnow_jobs(&json);
            let fetched_count = postings.len();
            (
                JobSourceStatus {
                    source: JobSourceKind::Arbeitnow,
                    label: "Arbeitnow".to_string(),
                    fetched_count,
                    matched_count: 0,
                    error: None,
                },
                postings,
            )
        }
        Err(error) => (
            JobSourceStatus {
                source: JobSourceKind::Arbeitnow,
                label: "Arbeitnow".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(error),
            },
            Vec::new(),
        ),
    }
}

pub(crate) fn parse_adzuna_jobs(value: &Value) -> Vec<JobPosting> {
    let Some(jobs) = value.get("results").and_then(Value::as_array) else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job
                .get("id")
                .map(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .unwrap_or_else(|| title.clone());
            let company = clean_short(
                job.pointer("/company/display_name")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown company"),
                120,
            );
            let location = clean_short(
                job.pointer("/location/display_name")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("United States"),
                160,
            );
            let url = sanitize_http_url(
                job.get("redirect_url")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at =
                normalize_published_date(job.get("created").and_then(Value::as_str).unwrap_or(""));
            let description = strip_html_to_plain_text(
                job.get("description").and_then(Value::as_str).unwrap_or(""),
            );
            let mut tags = Vec::new();
            if let Some(label) = job.pointer("/category/label").and_then(Value::as_str) {
                tags.push(label.to_string());
            }
            if let Some(contract) = job.get("contract_time").and_then(Value::as_str) {
                tags.push(contract.replace('_', " "));
            }
            let remote = infer_remote(&location, &title, None);
            Some(JobPosting {
                id: make_bounded_job_id("adzuna", &raw_id),
                source: JobSourceKind::Adzuna,
                source_label: "Adzuna".to_string(),
                title,
                company,
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

pub(crate) fn parse_jsearch_jobs(value: &Value) -> Vec<JobPosting> {
    // Support both JSearch v2 (`data.jobs`) and legacy v1 (`data` array).
    let Some(jobs) = value
        .pointer("/data/jobs")
        .and_then(Value::as_array)
        .or_else(|| value.get("data").and_then(Value::as_array))
    else {
        return Vec::new();
    };
    jobs.iter()
        .filter_map(|job| {
            let title = clean_short(job.get("job_title")?.as_str()?, 200);
            if title.is_empty() {
                return None;
            }
            let raw_id = job.get("job_id").and_then(Value::as_str).unwrap_or(&title);
            let company = clean_short(
                job.get("employer_name")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown company"),
                120,
            );
            let publisher = job
                .get("job_publisher")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let source_label = match publisher {
                Some(pub_name) => clean_short(&format!("JSearch · {pub_name}"), 120),
                None => "JSearch".to_string(),
            };
            let explicit_location = job
                .get("job_location")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let loc_parts: Vec<&str> = ["job_city", "job_state", "job_country"]
                .iter()
                .filter_map(|field| {
                    job.get(*field)
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
                .collect();
            let explicit_remote = job.get("job_is_remote").and_then(Value::as_bool);
            let location = if let Some(loc) = explicit_location {
                clean_short(loc, 160)
            } else if !loc_parts.is_empty() {
                clean_short(&loc_parts.join(", "), 160)
            } else if explicit_remote == Some(true) {
                "Remote".to_string()
            } else {
                "Unspecified".to_string()
            };
            let url = sanitize_http_url(
                job.get("job_apply_link")
                    .or_else(|| job.get("job_google_link"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let published_at = normalize_published_date(
                job.get("job_posted_at_datetime_utc")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let description = strip_html_to_plain_text(
                job.get("job_description")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let mut tags = Vec::new();
            if let Some(emp_type) = job.get("job_employment_type").and_then(Value::as_str) {
                tags.push(emp_type.to_string());
            }
            if let Some(pub_name) = publisher {
                tags.push(pub_name.to_string());
            }
            let remote = infer_remote(&location, &title, explicit_remote);
            Some(JobPosting {
                id: make_bounded_job_id("jsearch", raw_id),
                source: JobSourceKind::Jsearch,
                source_label,
                title,
                company,
                location,
                remote,
                url,
                published_at,
                description,
                tags: collect_tags(tags),
            })
        })
        .collect()
}

fn fetch_adzuna_feed(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
    credentials: &JobAggregatorCredentials,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let Some((app_id, app_key)) = &credentials.adzuna else {
        return (
            JobSourceStatus {
                source: JobSourceKind::Adzuna,
                label: "Adzuna".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(
                    "Configure your free Adzuna App ID & App Key in All-company job APIs."
                        .to_string(),
                ),
            },
            Vec::new(),
        );
    };
    let broad_q = broad_feed_query(&request.query);
    let where_clause = request.location.trim();
    let base = endpoints.adzuna_base.trim_end_matches('/');
    let mut postings = Vec::new();
    let mut last_error: Option<String> = None;

    for page in 1..=2 {
        let mut url = format!(
            "{base}/{page}?app_id={}&app_key={}&results_per_page=50&content-type=application/json",
            encode_query_component(app_id),
            encode_query_component(app_key),
        );
        if !broad_q.is_empty() {
            url.push_str("&what=");
            url.push_str(&encode_query_component(&broad_q));
        }
        if !where_clause.is_empty() {
            url.push_str("&where=");
            url.push_str(&encode_query_component(where_clause));
            // Include nearby cities within ~25 miles (40 km) of the chosen city.
            url.push_str("&distance=40");
        }
        match fetch_json_capped(&url, SOURCE_TIMEOUT) {
            Ok(json) => {
                let page_jobs = parse_adzuna_jobs(&json);
                let count = page_jobs.len();
                postings.extend(page_jobs);
                if count < 40 {
                    break;
                }
            }
            Err(error) => {
                last_error = Some(error);
                break;
            }
        }
    }

    if postings.is_empty() {
        (
            JobSourceStatus {
                source: JobSourceKind::Adzuna,
                label: "Adzuna".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: last_error,
            },
            Vec::new(),
        )
    } else {
        let fetched_count = postings.len();
        (
            JobSourceStatus {
                source: JobSourceKind::Adzuna,
                label: "Adzuna".to_string(),
                fetched_count,
                matched_count: 0,
                error: None,
            },
            postings,
        )
    }
}

fn fetch_jsearch_feed(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
    credentials: &JobAggregatorCredentials,
) -> (JobSourceStatus, Vec<JobPosting>) {
    let Some(api_key) = credentials.jsearch.as_deref() else {
        return (
            JobSourceStatus {
                source: JobSourceKind::Jsearch,
                label: "JSearch (Google Jobs)".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(
                    "Configure your JSearch RapidAPI Key in All-company job APIs.".to_string(),
                ),
            },
            Vec::new(),
        );
    };
    let broad_q = broad_feed_query(&request.query);
    let q_base = if broad_q.is_empty() {
        "Software Engineer".to_string()
    } else {
        broad_q
    };
    let full_query = if request.location.trim().is_empty() {
        q_base
    } else {
        format!("{q_base} in {}", request.location.trim())
    };
    let sep = if endpoints.jsearch_url.contains('?') {
        '&'
    } else {
        '?'
    };
    let mut url = format!(
        "{}{sep}query={}&num_pages=2",
        endpoints.jsearch_url,
        encode_query_component(&full_query)
    );
    if request.remote_only {
        url.push_str("&remote_jobs_only=true");
    }
    let headers = [
        ("X-RapidAPI-Key", api_key),
        ("X-RapidAPI-Host", "jsearch.p.rapidapi.com"),
    ];
    match fetch_json_with_headers_capped(&url, &headers, SOURCE_TIMEOUT) {
        Ok(json) => {
            let postings = parse_jsearch_jobs(&json);
            let fetched_count = postings.len();
            (
                JobSourceStatus {
                    source: JobSourceKind::Jsearch,
                    label: "JSearch (Google Jobs)".to_string(),
                    fetched_count,
                    matched_count: 0,
                    error: None,
                },
                postings,
            )
        }
        Err(error) => (
            JobSourceStatus {
                source: JobSourceKind::Jsearch,
                label: "JSearch (Google Jobs)".to_string(),
                fetched_count: 0,
                matched_count: 0,
                error: Some(error),
            },
            Vec::new(),
        ),
    }
}

enum SearchTask<'a> {
    Jsearch,
    Adzuna,
    Himalayas,
    Remotive,
    Arbeitnow,
    AtsBoard(&'a AtsBoardTarget),
}

type SourceFetchResult = (JobSourceStatus, Vec<JobPosting>);

const MAX_PARALLEL_JOB_FETCHERS: usize = 24;

pub(crate) fn search_public_jobs_with_endpoints(
    request: &JobSearchRequest,
    endpoints: &JobSourceEndpoints,
    credentials: &JobAggregatorCredentials,
) -> CommandResult<JobSearchResponse> {
    validate_job_search_request(request)?;

    let mut tasks: Vec<SearchTask<'_>> = Vec::new();
    if request.include_jsearch {
        tasks.push(SearchTask::Jsearch);
    }
    if request.include_adzuna {
        tasks.push(SearchTask::Adzuna);
    }
    if request.include_himalayas {
        tasks.push(SearchTask::Himalayas);
    }
    if request.include_remotive {
        tasks.push(SearchTask::Remotive);
    }
    if request.include_arbeitnow {
        tasks.push(SearchTask::Arbeitnow);
    }
    for board in &request.ats_boards {
        tasks.push(SearchTask::AtsBoard(board));
    }

    // Fetch across a bounded worker pool while preserving source order.
    let task_count = tasks.len();
    let slots: Mutex<Vec<Option<SourceFetchResult>>> =
        Mutex::new((0..task_count).map(|_| None).collect());
    let next_index = AtomicUsize::new(0);
    let worker_count = task_count.clamp(1, MAX_PARALLEL_JOB_FETCHERS);

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            let tasks_ref = &tasks;
            let slots_ref = &slots;
            let next_ref = &next_index;
            scope.spawn(move || loop {
                let idx = next_ref.fetch_add(1, Ordering::Relaxed);
                if idx >= tasks_ref.len() {
                    break;
                }
                let result = match tasks_ref[idx] {
                    SearchTask::Jsearch => fetch_jsearch_feed(request, endpoints, credentials),
                    SearchTask::Adzuna => fetch_adzuna_feed(request, endpoints, credentials),
                    SearchTask::Himalayas => fetch_himalayas_feed(request, endpoints),
                    SearchTask::Remotive => fetch_remotive_feed(request, endpoints),
                    SearchTask::Arbeitnow => fetch_arbeitnow_feed(endpoints),
                    SearchTask::AtsBoard(board) => fetch_ats_board(board, request, endpoints),
                };
                if let Ok(mut guard) = slots_ref.lock() {
                    guard[idx] = Some(result);
                }
            });
        }
    });

    let raw_results: Vec<(JobSourceStatus, Vec<JobPosting>)> = slots
        .into_inner()
        .unwrap_or_default()
        .into_iter()
        .flatten()
        .collect();

    let mut statuses = Vec::with_capacity(raw_results.len());
    let mut per_source_buckets: Vec<Vec<JobPosting>> = Vec::new();
    let mut seen_keys = HashSet::new();

    for (mut status, raw_postings) in raw_results {
        let mut bucket = Vec::new();
        for posting in raw_postings {
            if !matches_filters(&posting, request) {
                continue;
            }
            let dedup_key = if !posting.url.is_empty() {
                posting.url.to_ascii_lowercase()
            } else {
                format!(
                    "{}::{}",
                    posting.company.to_ascii_lowercase(),
                    posting.title.to_ascii_lowercase()
                )
            };
            if seen_keys.insert(dedup_key) {
                bucket.push(posting);
            }
        }
        status.matched_count = bucket.len();
        statuses.push(status);
        if !bucket.is_empty() {
            per_source_buckets.push(bucket);
        }
    }

    // Interleave postings round-robin across sources so a single large board (e.g. Stripe)
    // cannot consume the entire result cap and starve smaller boards/feeds.
    let total_matched: usize = per_source_buckets.iter().map(Vec::len).sum();
    let truncated = total_matched > request.limit;
    let mut all_matched = Vec::with_capacity(total_matched.min(request.limit));
    let mut cursors = vec![0usize; per_source_buckets.len()];
    while all_matched.len() < request.limit {
        let mut progressed = false;
        for (bucket_idx, bucket) in per_source_buckets.iter().enumerate() {
            let pos = cursors[bucket_idx];
            if pos < bucket.len() {
                all_matched.push(bucket[pos].clone());
                cursors[bucket_idx] = pos + 1;
                progressed = true;
                if all_matched.len() >= request.limit {
                    break;
                }
            }
        }
        if !progressed {
            break;
        }
    }

    Ok(JobSearchResponse {
        postings: all_matched,
        sources: statuses,
        truncated,
    })
}
