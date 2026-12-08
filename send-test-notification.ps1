# Fires one real Worklenz notification (bell row + Web Push) for a user's account.
# Usage:
#   .\send-test-notification.ps1
#   .\send-test-notification.ps1 -Email other@example.com
#   .\send-test-notification.ps1 -Email other@example.com -Message "<b>Hello</b> from a real event"

param(
  [string]$Email = "mahmoud.elshony43@gmail.com",
  [string]$Message = "",
  [string]$ProjectId = ""
)

$ErrorActionPreference = "Stop"
$repoRoot = $PSScriptRoot
Set-Location $repoRoot

$scriptPath = Join-Path $repoRoot "worklenz-backend/scripts/send-test-notification.js"
if (-not (Test-Path $scriptPath)) {
  throw "Script not found: $scriptPath"
}

# `docker compose cp` writes its progress to stderr; PS 5.1 turns that into a
# NativeCommandError under -ErrorAction Stop, so relax it for that one call.
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = "Continue"
docker compose cp $scriptPath "backend:/tmp/send-test-notification.js" 2>&1 | Out-Null
$copyExitCode = $LASTEXITCODE
$ErrorActionPreference = $previousPreference
if ($copyExitCode -ne 0) { throw "Could not copy the script into the backend container." }

$args_ = @("/tmp/send-test-notification.js", $Email)
if ($Message) { $args_ += $Message }
if ($ProjectId) { $args_ += $ProjectId }

docker compose exec -T backend node @args_
exit $LASTEXITCODE
