#!/usr/bin/env bash
# Configures ResumeSmith API credentials on macOS/Linux from the "ResumeSmith"
# 1Password vault, storing them directly in the OS keychain (macOS Keychain or
# Linux Secret Service) where ResumeSmith's Rust keyring backend reads them.
#
# Expected items in the "ResumeSmith" 1Password vault (API Credential):
#   - ResumeSmith Adzuna    (fields: app_id, app_key)
#   - ResumeSmith JSearch   (field:  api_key)
#   - ResumeSmith OpenAI    (field:  api_key)  [optional]
#   - ResumeSmith Anthropic (field:  api_key)  [optional]
#   - ResumeSmith Gemini    (field:  api_key)  [optional]
#
# Usage:
#   ./scripts/set-resumesmith-local-config.sh [--vault ResumeSmith]
#   ./scripts/set-resumesmith-local-config.sh --save-to-1password [--vault ResumeSmith]
#
# Secrets are never printed.

set -euo pipefail

VAULT="ResumeSmith"
MODE="pull"
SERVICE="app.resumesmith.desktop"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault)
      VAULT="${2:-}"
      shift 2
      ;;
    --save-to-1password)
      MODE="push"
      shift
      ;;
    -h | --help)
      sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if ! command -v op >/dev/null 2>&1; then
  echo "1Password CLI (op) not found. Install it with: brew install --cask 1password-cli" >&2
  exit 1
fi

OS_NAME="$(uname -s)"

store_os_secret() {
  local account="$1"
  local secret="$2"
  case "$OS_NAME" in
    Darwin)
      # Use stdin via `security -i` so secrets never appear in process arguments.
      local escaped_secret
      escaped_secret="$(printf '%s' "$secret" | sed 's/\\/\\\\/g; s/"/\\"/g')"
      printf 'add-generic-password -U -s "%s" -a "%s" -w "%s"\n' \
        "$SERVICE" "$account" "$escaped_secret" | security -i >/dev/null
      ;;
    Linux)
      if ! command -v secret-tool >/dev/null 2>&1; then
        echo "secret-tool (libsecret-tools) is required on Linux." >&2
        exit 1
      fi
      printf '%s' "$secret" | secret-tool store \
        --label="ResumeSmith ($account)" \
        service "$SERVICE" \
        username "$account"
      ;;
    *)
      echo "Unsupported OS: $OS_NAME. On Windows, run scripts/Set-ResumeSmithLocalConfig.ps1" >&2
      exit 1
      ;;
  esac
}

read_os_secret() {
  local account="$1"
  case "$OS_NAME" in
    Darwin)
      security find-generic-password -s "$SERVICE" -a "$account" -w 2>/dev/null || true
      ;;
    Linux)
      if command -v secret-tool >/dev/null 2>&1; then
        secret-tool lookup service "$SERVICE" username "$account" 2>/dev/null || true
      fi
      ;;
  esac
}

op_item_exists() {
  local item="$1"
  op item get "$item" --vault "$VAULT" --format json >/dev/null 2>&1
}

read_op_field() {
  local item="$1"
  local field="$2"
  local ref="op://${VAULT}/${item}/${field}"
  local attempt value
  for attempt in 1 2 3; do
    if value="$(op read --no-newline "$ref" 2>/dev/null)" && [[ -n "$value" ]]; then
      printf '%s' "$value"
      return 0
    fi
    if [[ "$attempt" -lt 3 ]]; then
      echo "Warning: reading $ref failed (attempt $attempt of 3); retrying..." >&2
      sleep $((2 * attempt))
    fi
  done
  echo "Error: could not read $ref from 1Password after 3 attempts." >&2
  return 1
}

upsert_op_single_key() {
  local item="$1"
  local field="$2"
  local value="$3"
  if op_item_exists "$item"; then
    op item edit "$item" --vault "$VAULT" "${field}[password]=${value}" >/dev/null
  else
    op item create --vault "$VAULT" --category "API Credential" --title "$item" \
      "${field}[password]=${value}" >/dev/null
  fi
}

upsert_op_adzuna() {
  local app_id="$1"
  local app_key="$2"
  if op_item_exists "ResumeSmith Adzuna"; then
    op item edit "ResumeSmith Adzuna" --vault "$VAULT" \
      "app_id[text]=${app_id}" "app_key[password]=${app_key}" >/dev/null
  else
    op item create --vault "$VAULT" --category "API Credential" --title "ResumeSmith Adzuna" \
      "app_id[text]=${app_id}" "app_key[password]=${app_key}" >/dev/null
  fi
}

if [[ "$MODE" == "push" ]]; then
  if ! op vault get "$VAULT" >/dev/null 2>&1; then
    op vault create "$VAULT" --description "ResumeSmith local API credentials" >/dev/null
    echo "Created 1Password vault '$VAULT'."
  fi

  echo "Saving ResumeSmith credentials into 1Password vault '$VAULT' and local keychain."
  echo "Leave any prompt blank to skip (existing OS keychain values are detected automatically)."
  echo

  # Adzuna
  existing_adz_id="$(read_os_secret job_api_adzuna_app_id)"
  existing_adz_key="$(read_os_secret job_api_adzuna_app_key)"
  if [[ -n "$existing_adz_id" && -n "$existing_adz_key" ]]; then
    upsert_op_adzuna "$existing_adz_id" "$existing_adz_key"
    echo "Backed up Adzuna credentials from local keychain -> 1Password ('ResumeSmith Adzuna')."
  else
    read -r -p "Adzuna App ID (leave blank to skip): " adz_id
    if [[ -n "$adz_id" ]]; then
      read -r -s -p "Adzuna App Key: " adz_key
      echo
      if [[ -n "$adz_key" ]]; then
        upsert_op_adzuna "$adz_id" "$adz_key"
        store_os_secret job_api_adzuna_app_id "$adz_id"
        store_os_secret job_api_adzuna_app_key "$adz_key"
        echo "Saved Adzuna credentials to 1Password and local keychain."
      fi
    fi
  fi

  # Single-key items
  for spec in \
    "ResumeSmith JSearch|api_key|job_api_jsearch_key|JSearch RapidAPI Key" \
    "ResumeSmith OpenAI|api_key|provider:openai|OpenAI API Key" \
    "ResumeSmith Anthropic|api_key|provider:anthropic|Anthropic API Key" \
    "ResumeSmith Gemini|api_key|provider:gemini|Google Gemini API Key"; do
    IFS='|' read -r item field account label <<<"$spec"
    existing_val="$(read_os_secret "$account")"
    if [[ -n "$existing_val" ]]; then
      upsert_op_single_key "$item" "$field" "$existing_val"
      echo "Backed up $label from local keychain -> 1Password ('$item')."
    else
      read -r -s -p "$label (leave blank to skip): " entered_val
      echo
      if [[ -n "$entered_val" ]]; then
        upsert_op_single_key "$item" "$field" "$entered_val"
        store_os_secret "$account" "$entered_val"
        echo "Saved $label to 1Password and local keychain."
      fi
    fi
  done

  echo "Done."
  exit 0
fi

# Default mode: pull from 1Password -> OS keychain
stored_count=0

if op_item_exists "ResumeSmith Adzuna"; then
  adz_id="$(read_op_field "ResumeSmith Adzuna" "app_id")"
  adz_key="$(read_op_field "ResumeSmith Adzuna" "app_key")"
  store_os_secret "job_api_adzuna_app_id" "$adz_id"
  store_os_secret "job_api_adzuna_app_key" "$adz_key"
  echo "Stored Adzuna App ID & App Key in OS keychain ($SERVICE)"
  stored_count=$((stored_count + 2))
else
  echo "Skipped 'ResumeSmith Adzuna' (not found in vault '$VAULT')"
fi

for spec in \
  "ResumeSmith JSearch|api_key|job_api_jsearch_key|JSearch RapidAPI Key" \
  "ResumeSmith OpenAI|api_key|provider:openai|OpenAI API Key" \
  "ResumeSmith Anthropic|api_key|provider:anthropic|Anthropic API Key" \
  "ResumeSmith Gemini|api_key|provider:gemini|Google Gemini API Key"; do
  IFS='|' read -r item field account label <<<"$spec"
  if op_item_exists "$item"; then
    secret="$(read_op_field "$item" "$field")"
    store_os_secret "$account" "$secret"
    echo "Stored $label in OS keychain ($SERVICE:$account)"
    stored_count=$((stored_count + 1))
  else
    echo "Skipped '$item' (not found in vault '$VAULT')"
  fi
done

if [[ "$stored_count" -eq 0 ]]; then
  echo "Warning: no ResumeSmith credential items were found in 1Password vault '$VAULT'." >&2
  echo "Run with --save-to-1password to interactively save keys to 1Password and your local keychain." >&2
else
  echo "Done. Synced $stored_count credential(s) from 1Password vault '$VAULT'. Restart ResumeSmith if it is open."
fi
