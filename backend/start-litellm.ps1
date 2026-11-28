$rootEnvPath = Join-Path $PSScriptRoot "..\.env"
if (-not (Test-Path -LiteralPath $rootEnvPath)) { throw "Workspace .env file was not found." }

Get-Content -LiteralPath $rootEnvPath | ForEach-Object {
  if ($_ -match '^(GEMINI_API_KEY|LITELLM_API_KEY|ANTHROPIC_API_KEY)=(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
  }
}

[Environment]::SetEnvironmentVariable("LITELLM_MODE", "PRODUCTION", "Process")
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
[Environment]::SetEnvironmentVariable("PYTHON_DOTENV_DISABLED", "1", "Process")
[Environment]::SetEnvironmentVariable("PYTHONIOENCODING", "utf-8", "Process")
[Environment]::SetEnvironmentVariable("PYTHONUTF8", "1", "Process")
if (-not $env:GEMINI_API_KEY -or -not $env:LITELLM_API_KEY) { throw "GEMINI_API_KEY and LITELLM_API_KEY must be set in the workspace .env file." }
$litellmExe = Join-Path $PSScriptRoot ".venv\Scripts\litellm.exe"
$configPath = Join-Path $PSScriptRoot "litellm.config.yaml"
Push-Location $env:TEMP
& $litellmExe --config $configPath --host 127.0.0.1 --port 4000
$proxyExitCode = $LASTEXITCODE
Pop-Location
exit $proxyExitCode
exit $LASTEXITCODE
