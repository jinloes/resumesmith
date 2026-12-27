// Lints shell scripts with ShellCheck and PowerShell scripts with
// PSScriptAnalyzer, which also checks PowerShell formatting. A missing tool is
// skipped with a notice locally and fails in CI, where both must be installed.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const settings = path.join(root, "scripts", "PSScriptAnalyzerSettings.psd1");
const MISSING_MODULE = 127;

const analyzePowerShell = `
if (-not (Get-Module -ListAvailable PSScriptAnalyzer)) { exit ${MISSING_MODULE} }
$ErrorActionPreference = 'Stop'
$findings = @($env:LINT_FILES -split [char]10 | ForEach-Object {
  Invoke-ScriptAnalyzer -Path $_ -Settings $env:LINT_SETTINGS
})
if ($findings.Count) {
  $findings | Format-Table -AutoSize -Wrap | Out-String -Width 160 | Write-Output
  exit 1
}
`;

const linters = [
  {
    name: "ShellCheck",
    extension: ".sh",
    install: "brew install shellcheck",
    run: (files) => spawnSync("shellcheck", files, { stdio: "inherit" }),
  },
  {
    name: "PSScriptAnalyzer",
    extension: ".ps1",
    install:
      "install PowerShell 7, then run: pwsh -Command Install-Module PSScriptAnalyzer",
    run: (files) =>
      spawnSync("pwsh", ["-NoProfile", "-Command", analyzePowerShell], {
        stdio: "inherit",
        env: {
          ...process.env,
          LINT_FILES: files.join("\n"),
          LINT_SETTINGS: settings,
        },
      }),
  },
];

const requested = process.argv.slice(2);
const candidates = requested.length
  ? requested
  : execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard"],
      { cwd: root, encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean)
      .map((file) => path.join(root, file));

let failed = false;
for (const { name, extension, install, run } of linters) {
  const files = candidates.filter((file) => file.endsWith(extension));
  if (!files.length) continue;
  const { error, status } = run(files);
  if (error?.code === "ENOENT" || status === MISSING_MODULE) {
    console.warn(
      `${name} is not installed, so ${extension} files were NOT checked. To check them: ${install}`,
    );
    failed ||= Boolean(process.env.CI);
  } else if (error || status !== 0) {
    if (error) console.error(`${name} could not run: ${error.message}`);
    failed = true;
  } else {
    console.log(`${name}: ${files.length} file(s) clean.`);
  }
}
process.exitCode = failed ? 1 : 0;
