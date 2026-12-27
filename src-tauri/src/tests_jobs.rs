use crate::{
    contract::*,
    job_credentials::*,
    job_sources::*,
    prompts::*,
    responses::*,
    storage::{
        load_job_shortlist_from_path, serialize_valid_job_shortlist, validate_export_request,
        write_atomic,
    },
};
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
    net::TcpListener,
    thread,
};

fn sample_resume_for_jobs() -> Resume {
    Resume {
        id: "res-1".to_string(),
        title: "Staff Platform Engineer".to_string(),
        updated_at: "2026-01-01T00:00:00.000Z".to_string(),
        basics: Basics {
            name: "Jordan SecretName".to_string(),
            headline: "Staff Software Engineer".to_string(),
            email: "jordan.private@example.com".to_string(),
            phone: "555-0199".to_string(),
            location: "Seattle, WA".to_string(),
            website: "https://jordan-private.dev".to_string(),
            github: "https://github.com/jordan-private".to_string(),
        },
        summary: "Built distributed TypeScript and Rust developer platforms.".to_string(),
        experience: vec![Experience {
            id: "exp-1".to_string(),
            role: "Staff Software Engineer".to_string(),
            company: "Northwind".to_string(),
            location: "Remote".to_string(),
            start_date: "2022-01".to_string(),
            end_date: "Present".to_string(),
            bullets: vec![
                "Architected Rust and TypeScript API gateways handling 40k RPS.".to_string(),
            ],
            library_id: None,
        }],
        projects: vec![],
        education: vec![],
        certifications: vec![],
        custom_sections: vec![],
        skills: vec![
            "TypeScript".to_string(),
            "Rust".to_string(),
            "React".to_string(),
            "Kubernetes".to_string(),
        ],
        skill_groups: vec![],
        section_order: default_section_order(),
        skipped_keywords: vec![],
        job_description: "SECRET EXISTING JD SHOULD NOT LEAK INTO MULTI JOB PROMPT".to_string(),
        template: Template::Editorial,
        accent: Accent::Teal,
        page_size: PageSize::Letter,
        density: Density::Standard,
        text_size: TextSize::Small,
        bold_results: false,
    }
}

#[test]
fn ats_slug_validation_rejects_traversal_and_url_injection() {
    assert_eq!(validate_ats_slug("stripe").unwrap(), "stripe");
    assert_eq!(validate_ats_slug("open-ai_2.io").unwrap(), "open-ai_2.io");
    assert!(validate_ats_slug("").is_err());
    assert!(validate_ats_slug("../etc/passwd").is_err());
    assert!(validate_ats_slug("stripe/jobs").is_err());
    assert!(validate_ats_slug("stripe?foo=bar").is_err());
    assert!(validate_ats_slug("https://evil.com").is_err());
    assert!(validate_ats_slug("-leading-dash").is_err());
}

#[test]
fn html_stripper_decodes_double_encoded_greenhouse_html_and_strips_scripts() {
    let raw = "&lt;div&gt;&lt;h3&gt;Responsibilities&lt;/h3&gt;\
               &lt;p&gt;Build &amp; scale &lt;strong&gt;Rust&lt;/strong&gt; APIs.&lt;/p&gt;\
               &lt;script&gt;alert('xss')&lt;/script&gt;\
               &lt;ul&gt;&lt;li&gt;&lt;p&gt;TypeScript &amp; React&lt;/p&gt;&lt;/li&gt;\
               &lt;li&gt;Kubernetes infrastructure&lt;/li&gt;&lt;/ul&gt;&lt;/div&gt;";
    let cleaned = strip_html_to_plain_text(raw);
    assert!(cleaned.contains("## Responsibilities"));
    assert!(cleaned.contains("Build & scale Rust APIs."));
    assert!(cleaned.contains("- TypeScript & React\n- Kubernetes infrastructure"));
    assert!(!cleaned.lines().any(|line| line.trim() == "-"));
    assert!(!cleaned.contains("alert"));
    assert!(!cleaned.contains("<p>"));
}

#[test]
fn external_url_validation_allows_http_https_and_rejects_unsafe_schemes() {
    assert_eq!(
        validate_external_http_url("https://boards.greenhouse.io/stripe/jobs/1").unwrap(),
        "https://boards.greenhouse.io/stripe/jobs/1"
    );
    assert!(validate_external_http_url("javascript:alert(1)").is_err());
    assert!(validate_external_http_url("file:///etc/passwd").is_err());
    assert!(validate_external_http_url("https://example.com/a b").is_err());
    assert!(validate_external_http_url("").is_err());
}

#[test]
fn parses_all_five_public_ats_and_feed_formats_and_sanitizes_urls() {
    let gh = json!({
        "jobs": [{
            "id": 42,
            "title": "Staff Backend Engineer",
            "absolute_url": "https://boards.greenhouse.io/acme/jobs/42",
            "location": { "name": "Remote - US" },
            "first_published": "2026-03-14T12:00:00Z",
            "content": "&lt;p&gt;Rust and Kubernetes distributed systems.&lt;/p&gt;",
            "departments": [{ "name": "Platform" }]
        }, {
            "id": 43,
            "title": "Bad URL Role",
            "absolute_url": "javascript:alert(1)",
            "location": { "name": "Austin, TX" },
            "content": "<p>Test</p>"
        }]
    });
    let gh_jobs = parse_greenhouse_jobs("acme", Some("Acme Corp"), &gh);
    assert_eq!(gh_jobs.len(), 2);
    assert_eq!(gh_jobs[0].company, "Acme Corp");
    assert!(gh_jobs[0].remote);
    assert_eq!(gh_jobs[0].published_at, "2026-03-14");
    assert_eq!(gh_jobs[0].url, "https://boards.greenhouse.io/acme/jobs/42");
    assert_eq!(gh_jobs[1].url, "");

    let lever = json!([{
        "id": "lev-1",
        "text": "Senior Fullstack Engineer",
        "hostedUrl": "https://jobs.lever.co/beta/lev-1",
        "createdAt": 1735689600000_i64,
        "categories": { "location": "San Francisco", "department": "Engineering" },
        "workplaceType": "remote",
        "descriptionPlain": "Own TypeScript and React workflows.",
        "lists": [{ "text": "Requirements", "content": "<li>5+ years TypeScript</li>" }]
    }]);
    let lever_jobs = parse_lever_jobs("beta", None, &lever);
    assert_eq!(lever_jobs.len(), 1);
    assert_eq!(lever_jobs[0].company, "Beta");
    assert!(lever_jobs[0].remote);
    assert_eq!(lever_jobs[0].published_at, "2025-01-01");
    assert!(lever_jobs[0].description.contains("5+ years TypeScript"));

    let ashby = json!({
        "jobs": [{
            "id": "ash-1",
            "title": "Developer Tools Engineer",
            "jobUrl": "https://jobs.ashbyhq.com/gamma/ash-1",
            "location": "New York, NY",
            "isRemote": false,
            "department": "DX",
            "publishedAt": "2026-02-10T00:00:00Z",
            "descriptionPlain": "Build Rust CLI tooling."
        }]
    });
    let ashby_jobs = parse_ashby_jobs("gamma", None, &ashby);
    assert_eq!(ashby_jobs.len(), 1);
    assert!(!ashby_jobs[0].remote);
    assert_eq!(ashby_jobs[0].published_at, "2026-02-10");

    let remotive = json!({
        "jobs": [{
            "id": 900,
            "title": "Remote TypeScript Engineer",
            "company_name": "RemoteCo",
            "category": "Software Development",
            "tags": ["typescript", "react"],
            "publication_date": "2026-03-01T08:00:00",
            "candidate_required_location": "USA Only",
            "url": "https://remotive.com/remote-jobs/900",
            "description": "<p>React and TypeScript frontend.</p>"
        }]
    });
    let rem_jobs = parse_remotive_jobs(&remotive);
    assert_eq!(rem_jobs.len(), 1);
    assert!(rem_jobs[0].remote);
    assert_eq!(
        rem_jobs[0].tags,
        vec!["Software Development", "typescript", "react"]
    );

    let arbeitnow = json!({
        "data": [{
            "slug": "rust-platform-1",
            "company_name": "EuroCloud",
            "title": "Rust Platform Engineer",
            "description": "<p>Rust &amp; Kubernetes services.</p>",
            "remote": true,
            "url": "https://www.arbeitnow.com/jobs/rust-platform-1",
            "tags": ["Rust"],
            "location": "Berlin, Germany",
            "created_at": 1735689600_i64
        }]
    });
    let arb_jobs = parse_arbeitnow_jobs(&arbeitnow);
    assert_eq!(arb_jobs.len(), 1);
    assert!(arb_jobs[0].remote);
    assert_eq!(arb_jobs[0].published_at, "2025-01-01");
}

fn spawn_mock_job_server(routes: HashMap<String, (u16, String)>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let addr = listener.local_addr().expect("local addr");
    let expected_requests = routes.len();
    thread::spawn(move || {
        for _ in 0..expected_requests {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let mut buf = [0_u8; 4096];
            let read = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..read]);
            let path = req
                .lines()
                .next()
                .and_then(|line| line.split_whitespace().nth(1))
                .unwrap_or("/");
            let (status, body) = routes
                .get(path)
                .cloned()
                .unwrap_or((404, "{\"error\":\"not found\"}".to_string()));
            let reason = if status == 200 { "OK" } else { "Not Found" };
            let response = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
        }
    });
    format!("http://{addr}")
}

#[test]
fn search_public_jobs_fetches_filters_dedups_and_reports_partial_failures() {
    let mut routes = HashMap::new();
    routes.insert(
        "/gh/acme/jobs?content=true".to_string(),
        (
            200,
            json!({
                "jobs": [
                    {
                        "id": 1,
                        "title": "Staff Rust Engineer",
                        "absolute_url": "https://boards.greenhouse.io/acme/jobs/1",
                        "location": { "name": "Remote - US" },
                        "content": "<p>Build Rust and Kubernetes systems.</p>"
                    },
                    {
                        "id": 2,
                        "title": "Account Executive",
                        "absolute_url": "https://boards.greenhouse.io/acme/jobs/2",
                        "location": { "name": "Remote - US" },
                        "content": "<p>Enterprise SaaS sales.</p>"
                    }
                ]
            })
            .to_string(),
        ),
    );
    routes.insert(
        "/lever/missing?mode=json".to_string(),
        (404, "{\"error\":\"not found\"}".to_string()),
    );
    routes.insert(
        "/remotive?search=rust".to_string(),
        (
            200,
            json!({
                "jobs": [
                    {
                        "id": 50,
                        "title": "Staff Rust Engineer",
                        "company_name": "Acme",
                        "candidate_required_location": "USA Only",
                        "url": "https://boards.greenhouse.io/acme/jobs/1",
                        "description": "<p>Duplicate URL should dedup.</p>"
                    },
                    {
                        "id": 51,
                        "title": "Rust Systems Engineer",
                        "company_name": "CloudWorks",
                        "candidate_required_location": "Worldwide",
                        "url": "https://remotive.com/jobs/51",
                        "description": "<p>Rust distributed systems.</p>"
                    }
                ]
            })
            .to_string(),
        ),
    );

    let base = spawn_mock_job_server(routes);
    let endpoints = JobSourceEndpoints {
        greenhouse_base: format!("{base}/gh"),
        lever_base: format!("{base}/lever"),
        ashby_base: format!("{base}/ashby"),
        amazon_search_url: format!("{base}/amazon"),
        apple_search_url: format!("{base}/apple"),
        netflix_api_base: format!("{base}/netflix"),
        atlassian_listings_url: format!("{base}/atlassian"),
        workday_domain: format!("{base}/workday"),
        adzuna_base: format!("{base}/adzuna"),
        jsearch_url: format!("{base}/jsearch"),
        himalayas_search_url: format!("{base}/himalayas"),
        remotive_url: format!("{base}/remotive"),
        arbeitnow_url: format!("{base}/arbeitnow"),
    };

    let request = JobSearchRequest {
        query: "rust".to_string(),
        location: String::new(),
        remote_only: true,
        include_adzuna: false,
        include_jsearch: false,
        include_himalayas: false,
        include_remotive: true,
        include_arbeitnow: false,
        ats_boards: vec![
            AtsBoardTarget {
                kind: AtsBoardKind::Greenhouse,
                slug: "acme".to_string(),
                label: Some("Acme".to_string()),
            },
            AtsBoardTarget {
                kind: AtsBoardKind::Lever,
                slug: "missing".to_string(),
                label: None,
            },
        ],
        limit: 50,
    };

    let response = search_public_jobs_with_endpoints(
        &request,
        &endpoints,
        &JobAggregatorCredentials::default(),
    )
    .expect("search succeeds");
    assert_eq!(response.postings.len(), 2);
    assert!(!response.truncated);
    assert_eq!(response.sources.len(), 3);
    assert_eq!(response.sources[0].label, "Remotive");
    assert_eq!(response.sources[0].matched_count, 2);
    assert_eq!(response.sources[1].fetched_count, 2);
    assert_eq!(response.sources[1].matched_count, 0);
    assert!(response.sources[1].error.is_none());
    assert!(response.sources[2]
        .error
        .as_deref()
        .is_some_and(|msg| msg.contains("404")));
}

#[test]
fn job_match_ai_prompt_redacts_contact_pii_and_existing_jd() {
    let resume = sample_resume_for_jobs();
    let candidates = vec![JobMatchAiCandidate {
        job_id: "greenhouse:acme:1".to_string(),
        title: "Staff Rust Engineer".to_string(),
        company: "Acme".to_string(),
        location: "Remote".to_string(),
        description: "Build Rust APIs and Kubernetes operators.".to_string(),
    }];
    let prompt = build_job_match_ai_prompt(&resume, &candidates).expect("prompt builds");
    assert!(prompt.contains("<job_match_data>"));
    assert!(prompt.contains("Staff Rust Engineer"));
    assert!(!prompt.contains("Jordan SecretName"));
    assert!(!prompt.contains("jordan.private@example.com"));
    assert!(!prompt.contains("555-0199"));
    assert!(!prompt.contains("jordan-private.dev"));
    assert!(!prompt.contains("SECRET EXISTING JD"));
}

#[test]
fn parse_job_match_ai_response_validates_exact_job_ids() {
    let expected: HashSet<&str> = ["job-1", "job-2"].into_iter().collect();
    let valid_json = json!({
        "items": [
            {
                "jobId": "job-1",
                "verdict": "strong",
                "fitSummary": "Strong alignment on Rust and TypeScript platforms.",
                "strengths": ["Rust API gateway experience", "TypeScript fullstack skills"],
                "gaps": ["No explicit Terraform listed"],
                "tailoringAngle": "Lead with your 40k RPS gateway architecture."
            },
            {
                "jobId": "job-2",
                "verdict": "stretch",
                "fitSummary": "Partial overlap on backend engineering.",
                "strengths": ["Kubernetes experience"],
                "gaps": ["Requires Python ML background"],
                "tailoringAngle": "Highlight distributed systems reliability."
            }
        ]
    })
    .to_string();
    let parsed = parse_job_match_ai_response(valid_json.as_bytes(), &expected).expect("valid");
    assert_eq!(parsed.items.len(), 2);
    assert_eq!(parsed.items[0].verdict, JobFitVerdict::Strong);

    let missing_id = json!({
        "items": [
            {
                "jobId": "job-1",
                "verdict": "good",
                "fitSummary": "Good fit.",
                "strengths": ["Rust"],
                "gaps": [],
                "tailoringAngle": "Highlight Rust."
            }
        ]
    })
    .to_string();
    assert!(parse_job_match_ai_response(missing_id.as_bytes(), &expected).is_err());
}

#[test]
fn markdown_export_validation_enforces_extension_and_utf8() {
    validate_export_request("job-matches.md", b"# Report\n", &ExportKind::Markdown)
        .expect("valid markdown export");
    assert!(
        validate_export_request("job-matches.txt", b"# Report\n", &ExportKind::Markdown).is_err()
    );
    assert!(
        validate_export_request("job-matches.md", &[0xff, 0xfe], &ExportKind::Markdown).is_err()
    );
}

#[test]
fn location_filter_expands_metro_areas_and_us_remote_compatibility() {
    let make_posting = |location: &str, remote: bool| JobPosting {
        id: "test:1".to_string(),
        source: JobSourceKind::Greenhouse,
        source_label: "Greenhouse · Stripe".to_string(),
        title: "Staff Software Engineer".to_string(),
        company: "Stripe".to_string(),
        location: location.to_string(),
        remote,
        url: "https://boards.greenhouse.io/stripe/jobs/1".to_string(),
        published_at: "2026-04-01".to_string(),
        description: "Distributed systems.".to_string(),
        tags: vec![],
    };

    assert!(matches_location_filter(
        &make_posting("South San Francisco, CA", false),
        "San Francisco Bay Area"
    ));
    assert!(matches_location_filter(
        &make_posting("SF / Hybrid", false),
        "San Francisco Bay Area"
    ));
    assert!(matches_location_filter(
        &make_posting("Palo Alto, CA", false),
        "San Francisco Bay Area"
    ));
    assert!(matches_location_filter(
        &make_posting("Remote - US", true),
        "San Francisco Bay Area"
    ));
    assert!(matches_location_filter(
        &make_posting("USA Only", true),
        "San Francisco Bay Area"
    ));
    assert!(matches_location_filter(
        &make_posting("Worldwide", true),
        "San Francisco Bay Area"
    ));
    assert!(!matches_location_filter(
        &make_posting("Berlin, Germany", false),
        "San Francisco Bay Area"
    ));
    assert!(!matches_location_filter(
        &make_posting("Remote - EMEA", true),
        "San Francisco Bay Area"
    ));
    // Word-boundary check: "sf" must not match inside "Transfer"
    assert!(!matches_location_filter(
        &make_posting("Transfer Office, UK", false),
        "San Francisco Bay Area"
    ));

    // Nearby-city expansion works from any city in a metro (with or without ", CA")
    assert!(matches_location_filter(
        &make_posting("Sunnyvale, CA", false),
        "Mountain View"
    ));
    assert!(matches_location_filter(
        &make_posting("San Jose, CA", false),
        "Mountain View, CA"
    ));
    assert!(matches_location_filter(
        &make_posting("Palo Alto, CA", false),
        "Mountain View, CA"
    ));
    assert!(matches_location_filter(
        &make_posting("Cupertino, CA", false),
        "Mountain View"
    ));
    // ", CA" stays attached to Mountain View and must not falsely match Los Angeles, CA or Canada
    assert!(!matches_location_filter(
        &make_posting("Los Angeles, CA", false),
        "Mountain View, CA"
    ));
    assert!(!matches_location_filter(
        &make_posting("Toronto, Canada", false),
        "Mountain View, CA"
    ));
}

#[test]
fn job_profile_prompt_redacts_pii_and_parser_validates_level_mappings() {
    let resume = sample_resume_for_jobs();
    let companies = vec!["Stripe".to_string(), "Cloudflare".to_string()];
    let prompt = build_job_profile_prompt(&resume, &companies).expect("prompt builds");
    assert!(prompt.contains("<profile_data>"));
    assert!(prompt.contains("Stripe"));
    assert!(prompt.contains("Cloudflare"));
    assert!(!prompt.contains("Jordan SecretName"));
    assert!(!prompt.contains("jordan.private@example.com"));
    assert!(!prompt.contains("SECRET EXISTING JD"));

    let valid = json!({
        "targetLevel": "staff",
        "levelLabel": "Staff Software Engineer (L6 equivalent)",
        "levelRationale": "Leads distributed Rust and TypeScript API gateways at 40k RPS.",
        "suggestedQueries": ["Staff Software Engineer", "Senior Software Engineer", "Systems Engineer"],
        "coreSkills": ["Rust", "TypeScript", "Kubernetes"],
        "companyLevels": [
            {
                "company": "Stripe",
                "level": "L4 (Staff)",
                "titleEquivalent": "Staff Software Engineer",
                "rationale": "Stripe L4 maps to Staff IC scope."
            }
        ]
    })
    .to_string();
    let parsed = parse_job_profile_response(valid.as_bytes()).expect("valid profile");
    assert_eq!(parsed.target_level, CareerLevelTier::Staff);
    assert_eq!(parsed.company_levels.len(), 1);
    assert_eq!(parsed.company_levels[0].level, "L4 (Staff)");

    let invalid = json!({
        "targetLevel": "staff",
        "levelLabel": "Staff",
        "levelRationale": "Good.",
        "suggestedQueries": [],
        "coreSkills": [],
        "companyLevels": []
    })
    .to_string();
    assert!(parse_job_profile_response(invalid.as_bytes()).is_err());
}

#[test]
fn multi_word_role_query_does_not_match_recruiter_descriptions_and_interleaves_sources() {
    let mut routes = HashMap::new();
    routes.insert(
        "/gh/bigco/jobs?content=true".to_string(),
        (
            200,
            json!({
                "jobs": [
                    {
                        "id": 1,
                        "title": "GTM Recruiter (Fixed Term)",
                        "absolute_url": "https://boards.greenhouse.io/bigco/jobs/1",
                        "location": { "name": "San Francisco, CA" },
                        "content": "<p>You will recruit Senior Software Engineers and Staff Software Engineers.</p>"
                    },
                    {
                        "id": 10,
                        "title": "Software Engineer, Intern (Summer)",
                        "absolute_url": "https://boards.greenhouse.io/bigco/jobs/10",
                        "location": { "name": "San Francisco, CA" },
                        "content": "<p>Summer internship in software engineering.</p>"
                    },
                    {
                        "id": 2,
                        "title": "Staff Software Engineer, Core",
                        "absolute_url": "https://boards.greenhouse.io/bigco/jobs/2",
                        "location": { "name": "San Francisco, CA" },
                        "content": "<p>Build distributed systems.</p>"
                    },
                    {
                        "id": 3,
                        "title": "Senior Software Engineer, API",
                        "absolute_url": "https://boards.greenhouse.io/bigco/jobs/3",
                        "location": { "name": "San Francisco, CA" },
                        "content": "<p>Build backend APIs.</p>"
                    }
                ]
            })
            .to_string(),
        ),
    );
    routes.insert(
        "/ashby/smallco".to_string(),
        (
            200,
            json!({
                "jobs": [
                    {
                        "id": "a1",
                        "title": "Staff Software Engineer",
                        "jobUrl": "https://jobs.ashbyhq.com/smallco/a1",
                        "location": "Remote - US",
                        "isRemote": true,
                        "descriptionPlain": "Own platform architecture."
                    }
                ]
            })
            .to_string(),
        ),
    );

    let base = spawn_mock_job_server(routes);
    let endpoints = JobSourceEndpoints {
        greenhouse_base: format!("{base}/gh"),
        lever_base: format!("{base}/lever"),
        ashby_base: format!("{base}/ashby"),
        amazon_search_url: format!("{base}/amazon"),
        apple_search_url: format!("{base}/apple"),
        netflix_api_base: format!("{base}/netflix"),
        atlassian_listings_url: format!("{base}/atlassian"),
        workday_domain: format!("{base}/workday"),
        adzuna_base: format!("{base}/adzuna"),
        jsearch_url: format!("{base}/jsearch"),
        himalayas_search_url: format!("{base}/himalayas"),
        remotive_url: format!("{base}/remotive"),
        arbeitnow_url: format!("{base}/arbeitnow"),
    };

    let request = JobSearchRequest {
        query: "Senior Software Engineer, Staff Software Engineer".to_string(),
        location: "San Francisco Bay Area".to_string(),
        remote_only: false,
        include_adzuna: false,
        include_jsearch: false,
        include_himalayas: false,
        include_remotive: false,
        include_arbeitnow: false,
        ats_boards: vec![
            AtsBoardTarget {
                kind: AtsBoardKind::Greenhouse,
                slug: "bigco".to_string(),
                label: Some("BigCo".to_string()),
            },
            AtsBoardTarget {
                kind: AtsBoardKind::Ashby,
                slug: "smallco".to_string(),
                label: Some("SmallCo".to_string()),
            },
        ],
        limit: 2,
    };

    let response = search_public_jobs_with_endpoints(
        &request,
        &endpoints,
        &JobAggregatorCredentials::default(),
    )
    .expect("search succeeds");
    // Recruiter must be excluded; with limit=2, round-robin interleaving includes both BigCo and SmallCo
    assert_eq!(response.postings.len(), 2);
    assert!(response.truncated);
    assert!(!response
        .postings
        .iter()
        .any(|p| p.title.contains("Recruiter") || p.title.contains("Intern")));
    assert!(response.postings.iter().any(|p| p.company == "BigCo"));
    assert!(response.postings.iter().any(|p| p.company == "SmallCo"));
}

#[test]
fn greenhouse_metadata_locations_and_himalayas_parser_work() {
    let cf = json!({
        "jobs": [{
            "id": 77,
            "title": "Distributed Systems Engineer",
            "absolute_url": "https://boards.greenhouse.io/cloudflare/jobs/77",
            "location": { "name": "Hybrid" },
            "metadata": [
                { "name": "Job Posting Location", "value": ["San Francisco, CA", "Austin, TX"] },
                { "name": "Career Site Department", "value": ["Engineering"] }
            ],
            "content": "<p>Build Rust systems.</p>"
        }]
    });
    let cf_jobs = parse_greenhouse_jobs("cloudflare", Some("Cloudflare"), &cf);
    assert_eq!(cf_jobs.len(), 1);
    assert!(cf_jobs[0].location.contains("San Francisco, CA"));
    assert!(matches_location_filter(
        &cf_jobs[0],
        "San Francisco Bay Area"
    ));
    assert!(cf_jobs[0].tags.contains(&"Engineering".to_string()));

    let him = json!({
        "jobs": [{
            "title": "Principal Software Systems Engineer",
            "companyName": "Posit Software",
            "locationRestrictions": ["United States"],
            "seniority": ["Principal"],
            "categories": ["Software-Engineering"],
            "pubDate": 1735689600_i64,
            "guid": "https://himalayas.app/companies/posit/jobs/principal-swe",
            "description": "<p>Build distributed Rust and Go systems.</p>"
        }]
    });
    let him_jobs = parse_himalayas_jobs(&him);
    assert_eq!(him_jobs.len(), 1);
    assert_eq!(him_jobs[0].source, JobSourceKind::Himalayas);
    assert_eq!(him_jobs[0].company, "Posit Software");
    assert_eq!(him_jobs[0].location, "United States");
    assert!(him_jobs[0].remote);
    assert!(matches_location_filter(
        &him_jobs[0],
        "San Francisco Bay Area"
    ));
}

#[test]
fn adzuna_and_jsearch_parsers_and_credential_validation_work() {
    assert!(validate_job_credential_piece_for_test("Adzuna App ID", "abc123").is_ok());
    assert!(validate_job_credential_piece_for_test("Adzuna App ID", "").is_err());
    assert!(validate_job_credential_piece_for_test("Adzuna App Key", "bad key").is_err());

    let adzuna = json!({
        "results": [{
            "id": "555",
            "title": "Staff Software Engineer",
            "company": { "display_name": "BayTech Inc" },
            "location": { "display_name": "San Francisco, San Francisco County" },
            "description": "<p>Build Go and Kubernetes services.</p>",
            "redirect_url": "https://www.adzuna.com/land/ad/555",
            "created": "2026-04-02T10:00:00Z",
            "category": { "label": "IT Jobs" }
        }]
    });
    let adz_jobs = parse_adzuna_jobs(&adzuna);
    assert_eq!(adz_jobs.len(), 1);
    assert_eq!(adz_jobs[0].source, JobSourceKind::Adzuna);
    assert_eq!(adz_jobs[0].company, "BayTech Inc");
    assert!(matches_location_filter(
        &adz_jobs[0],
        "San Francisco Bay Area"
    ));

    let long_jsearch_id = "A".repeat(420);
    let jsearch = json!({
        "data": {
            "cursor": "next-page",
            "jobs": [{
                "job_id": long_jsearch_id,
                "job_title": "Principal Software Engineer",
                "employer_name": "AnyCompany Corp",
                "job_publisher": "LinkedIn",
                "job_location": "Mountain View, CA",
                "job_city": "Mountain View",
                "job_state": "CA",
                "job_country": "US",
                "job_is_remote": false,
                "job_apply_link": "https://www.linkedin.com/jobs/view/123",
                "job_posted_at_datetime_utc": "2026-04-03T00:00:00Z",
                "job_description": "Lead distributed systems architecture in Rust and AWS."
            }]
        }
    });
    let js_jobs = parse_jsearch_jobs(&jsearch);
    assert_eq!(js_jobs.len(), 1);
    assert!(js_jobs[0].id.len() <= MAX_ID_BYTES);
    assert_eq!(js_jobs[0].source, JobSourceKind::Jsearch);
    assert_eq!(js_jobs[0].source_label, "JSearch · LinkedIn");
    assert_eq!(js_jobs[0].company, "AnyCompany Corp");
    assert!(matches_location_filter(
        &js_jobs[0],
        "San Francisco Bay Area"
    ));

    // Missing credentials report clear source warnings without failing the search
    let req = JobSearchRequest {
        query: "Software Engineer".to_string(),
        location: "San Francisco Bay Area".to_string(),
        remote_only: false,
        include_adzuna: true,
        include_jsearch: true,
        include_himalayas: false,
        include_remotive: false,
        include_arbeitnow: false,
        ats_boards: vec![],
        limit: 50,
    };
    let resp = search_public_jobs_with_endpoints(
        &req,
        &JobSourceEndpoints::default(),
        &JobAggregatorCredentials::default(),
    )
    .expect("graceful warning");
    assert_eq!(resp.postings.len(), 0);
    assert_eq!(resp.sources.len(), 2);
    assert!(resp.sources[0]
        .error
        .as_deref()
        .is_some_and(|e| e.contains("JSearch")));
    assert!(resp.sources[1]
        .error
        .as_deref()
        .is_some_and(|e| e.contains("Adzuna")));
}

#[test]
fn amazon_and_workday_parsers_and_slug_validation_work() {
    assert_eq!(
        parse_workday_slug("nvidia.wd5.NVIDIAExternalCareerSite").unwrap(),
        (
            "nvidia".to_string(),
            "wd5".to_string(),
            "NVIDIAExternalCareerSite".to_string()
        )
    );
    assert!(parse_workday_slug("nvidia.evil.site").is_err());
    assert!(parse_workday_slug("nvidia/wd5/site").is_err());
    assert!(parse_workday_slug("onlytwo.wd5").is_err());

    let amz = json!({
        "jobs": [{
            "id_icims": "10573768",
            "title": "Principal Software Engineer, AWS",
            "company_name": "Amazon Web Services, Inc.",
            "normalized_location": "Sunnyvale, California, USA",
            "job_path": "/en/jobs/10573768/principal-swe",
            "posted_date": "October 8, 2026",
            "description": "<p>Build distributed cloud systems.</p>",
            "basic_qualifications": "<ul><li>10+ years Rust or Java</li></ul>",
            "preferred_qualifications": "<ul><li>Kubernetes at scale</li></ul>",
            "job_category": "Software Development"
        }]
    });
    let amz_jobs = parse_amazon_jobs(&amz);
    assert_eq!(amz_jobs.len(), 1);
    assert_eq!(amz_jobs[0].source, JobSourceKind::Amazon);
    assert_eq!(
        amz_jobs[0].url,
        "https://www.amazon.jobs/en/jobs/10573768/principal-swe"
    );
    assert!(amz_jobs[0].description.contains("Basic Qualifications"));
    assert!(matches_location_filter(&amz_jobs[0], "Mountain View, CA"));

    let wd_list = json!({
        "title": "Senior Software Engineer, Chips System Software",
        "locationsText": "US, CA, Santa Clara",
        "externalPath": "/job/US-CA-Santa-Clara/Senior-SWE_JR123",
        "postedOn": "Posted Today"
    });
    let wd_detail = json!({
        "jobPostingInfo": {
            "jobReqId": "JR123",
            "title": "Senior Software Engineer, Chips System Software",
            "location": "US, CA, Santa Clara",
            "additionalLocations": ["US, CA, San Jose"],
            "startDate": "2026-10-01",
            "timeType": "Full time",
            "externalUrl": "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Senior-SWE_JR123",
            "jobDescription": "<p>Develop CUDA and distributed C++/Python infrastructure.</p>"
        }
    });
    let wd_job = parse_workday_detail_job(
        "nvidia.wd5.NVIDIAExternalCareerSite",
        "Nvidia",
        &wd_list,
        Some(&wd_detail),
        "",
    )
    .expect("workday job parses");
    assert_eq!(wd_job.source, JobSourceKind::Workday);
    assert_eq!(wd_job.company, "Nvidia");
    assert!(wd_job.location.contains("Santa Clara"));
    assert!(wd_job.description.contains("CUDA"));
    assert!(matches_location_filter(&wd_job, "Mountain View, CA"));

    let apple = json!({
        "res": {
            "searchResults": [{
                "positionId": "200600111",
                "postingTitle": "Staff Software Engineer, Cloud Storage",
                "transformedPostingTitle": "staff-software-engineer-cloud-storage",
                "locations": [{ "city": "Cupertino", "stateProvince": "California", "countryName": "United States" }],
                "postDateInGMT": "2026-10-10T00:00:00Z",
                "jobSummary": "Lead distributed storage architecture in Rust and Go.",
                "team": { "teamName": "Cloud Services" }
            }]
        }
    });
    let apple_jobs = parse_apple_jobs(&apple);
    assert_eq!(apple_jobs.len(), 1);
    assert_eq!(apple_jobs[0].source, JobSourceKind::Apple);
    assert!(apple_jobs[0]
        .url
        .contains("jobs.apple.com/en-us/details/200600111"));
    assert!(matches_location_filter(&apple_jobs[0], "Mountain View, CA"));

    let netflix_item = json!({
        "id": 790319372667_i64,
        "name": "Staff Software Engineer (L6), Streaming",
        "location": "Los Gatos, CA",
        "canonicalPositionUrl": "https://explore.jobs.netflix.net/careers/job/790319372667",
        "t_update": 1735689600_i64
    });
    let netflix_detail = json!({
        "id": 790319372667_i64,
        "name": "Staff Software Engineer (L6), Streaming",
        "location": "Los Gatos, CA",
        "canonicalPositionUrl": "https://explore.jobs.netflix.net/careers/job/790319372667",
        "job_description": "<p>Build Java and Kubernetes streaming pipelines.</p>"
    });
    let nf_job = parse_netflix_job(&netflix_item, Some(&netflix_detail)).expect("netflix parses");
    assert_eq!(nf_job.source, JobSourceKind::Netflix);
    assert!(nf_job.description.contains("Kubernetes"));
    assert!(matches_location_filter(&nf_job, "Mountain View, CA"));

    let atlassian = json!([{
        "id": 30738,
        "title": "Principal Software Engineer, Jira Platform",
        "locations": ["San Francisco, CA - Remote"],
        "category": "Engineering",
        "overview": "<p>Architect distributed collaboration services.</p>",
        "responsibilities": "<ul><li>Lead architecture across teams</li></ul>",
        "qualifications": "<ul><li>10+ years Java/Go</li></ul>",
        "portalJobPost": {
            "portalUrl": "https://www.atlassian.com/company/careers/details/30738",
            "updatedDate": "2026-12-04 01:44 AM"
        }
    }]);
    let atl_jobs = parse_atlassian_jobs(&atlassian);
    assert_eq!(atl_jobs.len(), 1);
    assert_eq!(atl_jobs[0].source, JobSourceKind::Atlassian);
    assert!(atl_jobs[0].description.contains("Responsibilities"));
    assert!(matches_location_filter(&atl_jobs[0], "Mountain View, CA"));
}

fn shortlist_posting(id: &str, source: JobSourceKind) -> JobPosting {
    JobPosting {
        id: id.to_string(),
        source,
        source_label: "Greenhouse · Figma".to_string(),
        title: "Product Designer".to_string(),
        company: "Figma".to_string(),
        location: "Remote".to_string(),
        remote: true,
        url: "https://boards.greenhouse.io/figma/jobs/1".to_string(),
        published_at: "2026-04-01".to_string(),
        description: "Design systems.".to_string(),
        tags: vec![],
    }
}

#[test]
fn job_shortlist_round_trips_and_missing_file_is_empty() {
    let path = crate::tests_workspace::test_directory("shortlist").join(JOB_SHORTLIST_FILE);
    assert_eq!(load_job_shortlist_from_path(&path).expect("missing"), None);

    let shortlist = JobShortlist {
        version: JOB_SHORTLIST_VERSION,
        postings: vec![
            shortlist_posting("greenhouse:figma:1", JobSourceKind::Greenhouse),
            shortlist_posting("manual:1", JobSourceKind::Manual),
        ],
        saved_ids: vec!["greenhouse:figma:1".to_string()],
    };
    let bytes = serialize_valid_job_shortlist(&shortlist).expect("serialize");
    write_atomic(&path, &bytes).expect("write");
    assert_eq!(
        load_job_shortlist_from_path(&path).expect("load"),
        Some(shortlist)
    );
}

#[test]
fn job_shortlist_rejects_malformed_and_inconsistent_files() {
    let path = crate::tests_workspace::test_directory("shortlist-bad").join(JOB_SHORTLIST_FILE);
    write_atomic(&path, b"{not json").expect("write");
    assert!(load_job_shortlist_from_path(&path)
        .expect_err("malformed")
        .contains("malformed"));

    let base = JobShortlist {
        version: JOB_SHORTLIST_VERSION,
        postings: vec![shortlist_posting("a", JobSourceKind::Greenhouse)],
        saved_ids: vec!["a".to_string()],
    };
    let mut future = base.clone();
    future.version = 2;
    let mut orphan = base.clone();
    orphan.saved_ids.push("missing".to_string());
    let mut unsaved = base.clone();
    unsaved.saved_ids.clear();
    let mut duplicate = base.clone();
    duplicate.postings.push(base.postings[0].clone());
    let mut oversized = base.clone();
    oversized.postings[0].description = "x".repeat(20_001);
    let mut too_many = base.clone();
    too_many.postings = (0..=MAX_SHORTLIST_JOBS)
        .map(|index| shortlist_posting(&format!("manual:{index}"), JobSourceKind::Manual))
        .collect();
    too_many.saved_ids.clear();
    for invalid in [future, orphan, unsaved, duplicate, oversized, too_many] {
        assert!(serialize_valid_job_shortlist(&invalid).is_err());
    }
}

#[test]
fn job_match_ai_prompt_includes_requirements_at_the_end_of_long_postings() {
    let description = format!("{} Requires LAST-LINE-SKILL.", "About us. ".repeat(1_490));
    assert!(description.len() > 14_000 && description.len() <= MAX_JOB_DESCRIPTION_TEXT_BYTES);
    let candidates = vec![JobMatchAiCandidate {
        job_id: "greenhouse:acme:1".to_string(),
        title: "Staff Rust Engineer".to_string(),
        company: "Acme".to_string(),
        location: "Remote".to_string(),
        description,
    }];
    let prompt =
        build_job_match_ai_prompt(&sample_resume_for_jobs(), &candidates).expect("prompt builds");
    assert!(prompt.contains("LAST-LINE-SKILL"));
}
