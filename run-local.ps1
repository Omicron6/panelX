# PanelX local standby: runs the backend (port 8001) and frontend (port 3000) on this laptop.
# Usage (from the project folder):
#   .\run-local.ps1                     # AI = Requesty (default standby)
#   .\run-local.ps1 -Provider bedrock   # AI = AWS Bedrock
#   .\run-local.ps1 -Provider auto      # AWS first, Requesty as backup
# Stop: close the two PowerShell windows this script opens.

param(
    [ValidateSet('requesty', 'bedrock', 'auto')]
    [string]$Provider = 'requesty'
)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$python = Join-Path $backend '.venv\Scripts\python.exe'

# 1) MongoDB must be running locally
$mongo = Get-Service -Name MongoDB -ErrorAction SilentlyContinue
if (-not $mongo) {
    Write-Host 'MongoDB service not found. Install MongoDB Community Server first.' -ForegroundColor Red
    exit 1
}
if ($mongo.Status -ne 'Running') {
    Write-Host 'Starting MongoDB service...'
    try { Start-Service MongoDB -ErrorAction Stop } catch {
        Write-Host 'Could not start MongoDB. Open PowerShell as Administrator and run: Start-Service MongoDB' -ForegroundColor Red
        exit 1
    }
}

if (-not (Test-Path $python)) {
    Write-Host "Backend venv missing at $python. See SETUP_GUIDE.md." -ForegroundColor Red
    exit 1
}
if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
    Write-Host 'Installing frontend packages (first run only)...'
    Push-Location $frontend
    npm install --legacy-peer-deps
    Pop-Location
}

# 2) Backend. Shell variables override backend/.env, so .env is never edited.
$order = if ($Provider -eq 'auto') { 'bedrock,requesty' } else { $Provider }
# Requesty rate-limits parallel calls, so preview questions are generated one at a time there.
$concurrency = if ($Provider -eq 'requesty') { '1' } else { '5' }
$backendCmd = "`$host.UI.RawUI.WindowTitle = 'PanelX backend ($Provider)'; " +
              "`$env:LLM_PROVIDER = '$Provider'; `$env:LLM_PROVIDER_ORDER = '$order'; `$env:PREVIEW_CONCURRENCY = '$concurrency'; " +
              "Set-Location '$backend'; & '$python' server.py"
Start-Process powershell -ArgumentList '-NoExit', '-Command', $backendCmd

# 3) Frontend, pointed at the local backend
$frontendCmd = "`$host.UI.RawUI.WindowTitle = 'PanelX frontend'; " +
               "`$env:REACT_APP_API_URL = 'http://localhost:8001'; `$env:BROWSER = 'none'; " +
               "Set-Location '$frontend'; npx craco start"
Start-Process powershell -ArgumentList '-NoExit', '-Command', $frontendCmd

# 4) Wait until both answer, then open the app
Write-Host "Starting PanelX locally with AI provider: $Provider"
$backendUp = $false
for ($i = 0; $i -lt 60 -and -not $backendUp; $i++) {
    Start-Sleep -Seconds 2
    try { $info = Invoke-RestMethod -Uri 'http://localhost:8001/api/agent/info' -TimeoutSec 3; $backendUp = $true } catch { }
}
if ($backendUp) { Write-Host "Backend ready: $($info.model)" -ForegroundColor Green }
else { Write-Host 'Backend did not answer in 2 minutes. Check the backend window for errors.' -ForegroundColor Yellow }

$frontendUp = $false
for ($i = 0; $i -lt 90 -and -not $frontendUp; $i++) {
    Start-Sleep -Seconds 2
    try { Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000' -TimeoutSec 3 | Out-Null; $frontendUp = $true } catch { }
}
if ($frontendUp) {
    Write-Host 'Frontend ready: http://localhost:3000' -ForegroundColor Green
    Start-Process 'http://localhost:3000'
} else {
    Write-Host 'Frontend did not answer in 3 minutes. Check the frontend window for errors.' -ForegroundColor Yellow
}
