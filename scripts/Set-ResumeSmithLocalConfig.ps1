<#
.SYNOPSIS
  Configures ResumeSmith API credentials on Windows from the "ResumeSmith" 1Password vault.

.DESCRIPTION
  Reads job-aggregator (Adzuna, JSearch) and optional AI provider (OpenAI, Anthropic,
  Google Gemini) API credentials from 1Password and stores them in Windows Credential
  Manager using the exact layout read by ResumeSmith's Rust keyring backend
  (Generic credential, TargetName "<account>.app.resumesmith.desktop", UTF-16LE secret).

  Any item not present in the 1Password vault is skipped cleanly. Secrets are never printed.

  Expected items in the "ResumeSmith" vault (category: API Credential):
    - ResumeSmith Adzuna    (fields: app_id, app_key)
    - ResumeSmith JSearch   (field:  api_key)
    - ResumeSmith OpenAI    (field:  api_key)  [optional]
    - ResumeSmith Anthropic (field:  api_key)  [optional]
    - ResumeSmith Gemini    (field:  api_key)  [optional]

  Requires the 1Password CLI (op) signed in, e.g. via the 1Password desktop app integration.

.EXAMPLE
  .\scripts\Set-ResumeSmithLocalConfig.ps1
#>
[CmdletBinding()]
param(
  [string]$Vault = 'ResumeSmith'
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Command op -ErrorAction SilentlyContinue)) {
  throw '1Password CLI (op) not found. Install it with: winget install AgileBits.1Password.CLI'
}

$ServiceName = 'app.resumesmith.desktop'

function Test-OpItemExists([string]$Item) {
  & op item get $Item --vault $Vault --format json *> $null
  return $LASTEXITCODE -eq 0
}

function Read-OpField([string]$Item, [string]$Field, [int]$MaxAttempts = 3) {
  $reference = "op://$Vault/$Item/$Field"
  for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
    $value = & op read --no-newline $reference
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrEmpty($value)) {
      return $value
    }
    if ($attempt -lt $MaxAttempts) {
      Write-Warning "Reading $reference failed (attempt $attempt of $MaxAttempts); retrying..."
      Start-Sleep -Seconds (2 * $attempt)
    }
  }
  throw "Could not read $reference from 1Password after $MaxAttempts attempts."
}

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class ResumeSmithCredentialStore {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct CREDENTIAL {
    public int Flags;
    public int Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist;
    public int AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  [DllImport("Advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredWrite(ref CREDENTIAL credential, int flags);

  // Matches Rust keyring v3 (windows-native): Generic credential,
  // TargetName "<account>.<service>", UTF-16LE secret, CRED_PERSIST_ENTERPRISE (3).
  public static void Write(string service, string account, string secret) {
    byte[] blob = System.Text.Encoding.Unicode.GetBytes(secret);
    IntPtr buffer = Marshal.AllocHGlobal(blob.Length);
    try {
      Marshal.Copy(blob, 0, buffer, blob.Length);
      CREDENTIAL credential = new CREDENTIAL {
        Type = 1,
        TargetName = account + "." + service,
        UserName = account,
        Comment = "ResumeSmith local credential",
        CredentialBlobSize = blob.Length,
        CredentialBlob = buffer,
        Persist = 3
      };
      if (!CredWrite(ref credential, 0)) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }
    } finally {
      for (int i = 0; i < blob.Length; i++) {
        Marshal.WriteByte(buffer, i, 0);
      }
      Marshal.FreeHGlobal(buffer);
      Array.Clear(blob, 0, blob.Length);
    }
  }
}
'@

$mappings = @(
  @{ Item = 'ResumeSmith Adzuna';    Fields = @(
      @{ Field = 'app_id';  Account = 'job_api_adzuna_app_id';  Label = 'Adzuna App ID' },
      @{ Field = 'app_key'; Account = 'job_api_adzuna_app_key'; Label = 'Adzuna App Key' }
    ) },
  @{ Item = 'ResumeSmith JSearch';   Fields = @(
      @{ Field = 'api_key'; Account = 'job_api_jsearch_key';    Label = 'JSearch RapidAPI Key' }
    ) },
  @{ Item = 'ResumeSmith OpenAI';    Fields = @(
      @{ Field = 'api_key'; Account = 'provider:openai';        Label = 'OpenAI API Key' }
    ) },
  @{ Item = 'ResumeSmith Anthropic'; Fields = @(
      @{ Field = 'api_key'; Account = 'provider:anthropic';     Label = 'Anthropic API Key' }
    ) },
  @{ Item = 'ResumeSmith Gemini';    Fields = @(
      @{ Field = 'api_key'; Account = 'provider:gemini';        Label = 'Google Gemini API Key' }
    ) }
)

$storedCount = 0

foreach ($entry in $mappings) {
  if (-not (Test-OpItemExists $entry.Item)) {
    Write-Host "Skipped '$($entry.Item)' (not found in vault '$Vault')"
    continue
  }
  foreach ($f in $entry.Fields) {
    $secret = Read-OpField $entry.Item $f.Field
    [ResumeSmithCredentialStore]::Write($ServiceName, $f.Account, $secret)
    Write-Host "Stored $($f.Label) in Windows Credential Manager ($($f.Account).$ServiceName)"
    $storedCount++
  }
}

if ($storedCount -eq 0) {
  Write-Warning "No ResumeSmith credential items were found in 1Password vault '$Vault'."
} else {
  Write-Host "Done. Synced $storedCount credential(s) from 1Password vault '$Vault'. Restart ResumeSmith if it is open."
}
