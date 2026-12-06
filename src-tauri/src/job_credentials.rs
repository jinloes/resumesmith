use crate::{contract::CommandResult, providers::KEYRING_SERVICE};
use serde::{Deserialize, Serialize};
use std::env;

const ACCOUNT_ADZUNA_APP_ID: &str = "job_api_adzuna_app_id";
const ACCOUNT_ADZUNA_APP_KEY: &str = "job_api_adzuna_app_key";
const ACCOUNT_JSEARCH_KEY: &str = "job_api_jsearch_key";
const MAX_CREDENTIAL_BYTES: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JobAggregatorKind {
    Adzuna,
    Jsearch,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JobAggregatorCredentialStatus {
    pub provider: JobAggregatorKind,
    pub configured: bool,
    pub has_stored_key: bool,
    pub has_env_key: bool,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct JobAggregatorCredentials {
    pub(crate) adzuna: Option<(String, String)>,
    pub(crate) jsearch: Option<String>,
}

fn validate_secret_piece(label: &str, value: &str) -> CommandResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_CREDENTIAL_BYTES {
        return Err(format!(
            "{label} must be between 1 and {MAX_CREDENTIAL_BYTES} characters."
        ));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(format!(
            "{label} cannot contain spaces or control characters."
        ));
    }
    Ok(trimmed.to_string())
}

fn keyring_get(account: &str) -> CommandResult<Option<String>> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account)
        .map_err(|error| format!("OS credential manager unavailable: {error}"))?;
    match entry.get_password() {
        Ok(value) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!("Unable to read OS credential: {error}")),
    }
}

fn keyring_set(account: &str, value: &str) -> CommandResult<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account)
        .map_err(|error| format!("OS credential manager unavailable: {error}"))?;
    entry
        .set_password(value)
        .map_err(|error| format!("Unable to store credential in OS keychain: {error}"))
}

fn keyring_clear(account: &str) -> CommandResult<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account)
        .map_err(|error| format!("OS credential manager unavailable: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Unable to remove credential from OS keychain: {error}"
        )),
    }
}

fn non_empty_env(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|val| val.trim().to_string())
        .filter(|val| !val.is_empty())
}

pub(crate) fn set_job_aggregator_credentials_in_keyring(
    provider: JobAggregatorKind,
    api_key: &str,
    app_id: Option<&str>,
) -> CommandResult<()> {
    match provider {
        JobAggregatorKind::Adzuna => {
            let valid_id = validate_secret_piece("Adzuna App ID", app_id.unwrap_or(""))?;
            let valid_key = validate_secret_piece("Adzuna App Key", api_key)?;
            keyring_set(ACCOUNT_ADZUNA_APP_ID, &valid_id)?;
            keyring_set(ACCOUNT_ADZUNA_APP_KEY, &valid_key)?;
            Ok(())
        }
        JobAggregatorKind::Jsearch => {
            let valid_key = validate_secret_piece("JSearch RapidAPI Key", api_key)?;
            keyring_set(ACCOUNT_JSEARCH_KEY, &valid_key)?;
            Ok(())
        }
    }
}

pub(crate) fn clear_job_aggregator_credentials_in_keyring(
    provider: JobAggregatorKind,
) -> CommandResult<()> {
    match provider {
        JobAggregatorKind::Adzuna => {
            keyring_clear(ACCOUNT_ADZUNA_APP_ID)?;
            keyring_clear(ACCOUNT_ADZUNA_APP_KEY)?;
            Ok(())
        }
        JobAggregatorKind::Jsearch => keyring_clear(ACCOUNT_JSEARCH_KEY),
    }
}

pub(crate) fn job_aggregator_statuses_from_keyring() -> Vec<JobAggregatorCredentialStatus> {
    let adzuna_stored = keyring_get(ACCOUNT_ADZUNA_APP_ID).ok().flatten().is_some()
        && keyring_get(ACCOUNT_ADZUNA_APP_KEY).ok().flatten().is_some();
    let adzuna_env =
        non_empty_env("ADZUNA_APP_ID").is_some() && non_empty_env("ADZUNA_APP_KEY").is_some();

    let jsearch_stored = keyring_get(ACCOUNT_JSEARCH_KEY).ok().flatten().is_some();
    let jsearch_env =
        non_empty_env("JSEARCH_API_KEY").is_some() || non_empty_env("RAPIDAPI_KEY").is_some();

    vec![
        JobAggregatorCredentialStatus {
            provider: JobAggregatorKind::Adzuna,
            configured: adzuna_stored || adzuna_env,
            has_stored_key: adzuna_stored,
            has_env_key: adzuna_env,
        },
        JobAggregatorCredentialStatus {
            provider: JobAggregatorKind::Jsearch,
            configured: jsearch_stored || jsearch_env,
            has_stored_key: jsearch_stored,
            has_env_key: jsearch_env,
        },
    ]
}

pub(crate) fn resolve_job_aggregator_credentials() -> JobAggregatorCredentials {
    let adzuna_id = keyring_get(ACCOUNT_ADZUNA_APP_ID)
        .ok()
        .flatten()
        .or_else(|| non_empty_env("ADZUNA_APP_ID"));
    let adzuna_key = keyring_get(ACCOUNT_ADZUNA_APP_KEY)
        .ok()
        .flatten()
        .or_else(|| non_empty_env("ADZUNA_APP_KEY"));
    let adzuna = match (adzuna_id, adzuna_key) {
        (Some(id), Some(key)) => Some((id, key)),
        _ => None,
    };

    let jsearch = keyring_get(ACCOUNT_JSEARCH_KEY)
        .ok()
        .flatten()
        .or_else(|| non_empty_env("JSEARCH_API_KEY"))
        .or_else(|| non_empty_env("RAPIDAPI_KEY"));

    JobAggregatorCredentials { adzuna, jsearch }
}

#[cfg(test)]
pub(crate) fn validate_job_credential_piece_for_test(
    label: &str,
    value: &str,
) -> CommandResult<String> {
    validate_secret_piece(label, value)
}
