$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

function Step($message) { Write-Host "`n==> $message" -ForegroundColor Cyan }
function Fail($message) { Write-Host "`nERROR: $message" -ForegroundColor Red; exit 1 }

function Test-PortListening([int]$Port) {
  $connections = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  return [bool]$connections
}

try {
  Step 'Checking the standalone MySQL80 service'
  $service = Get-Service -Name 'MySQL80' -ErrorAction SilentlyContinue
  if (-not $service) {
    Fail 'MySQL80 service was not found. This project uses the standalone MySQL80 service, not XAMPP MySQL.'
  }
  if ($service.Status -ne 'Running') {
    Write-Host 'MySQL80 is stopped. Trying to start it...'
    try {
      Start-Service -Name 'MySQL80'
      Start-Sleep -Seconds 2
      $service.Refresh()
    } catch {
      Fail 'Could not start MySQL80. Open an elevated terminal and run: net start MySQL80'
    }
  }
  if ($service.Status -ne 'Running') { Fail 'MySQL80 is not running.' }
  Write-Host 'MySQL80 is running.'

  Step 'Checking Node.js and Python'
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed or not on PATH.' }
  if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { Fail 'npm is not installed or not on PATH.' }

  $pythonExe = $null
  $pythonArgs = @()
  if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3.10 --version *> $null
    if ($LASTEXITCODE -eq 0) { $pythonExe = 'py'; $pythonArgs = @('-3.10') }
  }
  if (-not $pythonExe -and (Get-Command python -ErrorAction SilentlyContinue)) {
    & python --version *> $null
    if ($LASTEXITCODE -eq 0) { $pythonExe = 'python' }
  }
  if (-not $pythonExe) { Fail 'Python 3.10 was not found. Install Python 3.10 and try again.' }

  & $pythonExe @pythonArgs -c "import cv2, face_recognition, numpy, requests" 2>$null
  if ($LASTEXITCODE -ne 0) {
    Fail "Python recognition packages are missing. Run: $pythonExe $($pythonArgs -join ' ') -m pip install -r ai-model\requirements.txt"
  }
  Write-Host "Node.js and Python are ready ($pythonExe $($pythonArgs -join ' '))."

  Step 'Checking backend configuration and database connection'
  $envPath = Join-Path $Root 'backend\.env'
  if (-not (Test-Path $envPath)) {
    Copy-Item (Join-Path $Root 'backend\.env.example') $envPath
    Fail 'Created backend\.env from .env.example. Set DB_PASSWORD (and other values), then run start-project.bat again.'
  }

  Push-Location (Join-Path $Root 'backend')
  try {
    & node scripts/setup-env.js | Out-Null
    & node -e "require('./config/db').query('SELECT 1').then(()=>process.exit(0)).catch(e=>{console.error(e.code||e.message);process.exit(1)})" 2>$null
    if ($LASTEXITCODE -ne 0) {
      Pop-Location
      Fail 'Could not connect to MySQL using backend\.env. Check DB_USER, DB_PASSWORD and DB_NAME. On a new machine run "npm run migrate" first.'
    }
  } finally {
    if ((Get-Location).Path -ne $Root) { Pop-Location }
  }
  Write-Host 'Environment and database connection OK.'

  Step 'Checking project dependencies'
  if (-not (Test-Path (Join-Path $Root 'backend\node_modules'))) {
    Write-Host 'Installing backend dependencies...'
    Push-Location (Join-Path $Root 'backend'); npm install; Pop-Location
  }
  if (-not (Test-Path (Join-Path $Root 'frontend\node_modules'))) {
    Write-Host 'Installing frontend dependencies...'
    Push-Location (Join-Path $Root 'frontend'); npm install; Pop-Location
  }

  Step 'Starting backend and frontend'
  if (Test-PortListening 5000) {
    Write-Host 'Backend is already listening on port 5000.'
  } else {
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', 'npm start' -WorkingDirectory (Join-Path $Root 'backend') | Out-Null
    Write-Host 'Backend window started.'
  }

  if (Test-PortListening 3000) {
    Write-Host 'Frontend is already listening on port 3000.'
  } else {
    $oldBrowser = $env:BROWSER
    $env:BROWSER = 'none'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', 'npm start' -WorkingDirectory (Join-Path $Root 'frontend') | Out-Null
    if ($null -eq $oldBrowser) { Remove-Item Env:BROWSER -ErrorAction SilentlyContinue } else { $env:BROWSER = $oldBrowser }
    Write-Host 'Frontend window started.'
  }

  Step 'Waiting for the application to become ready'
  $backendReady = $false
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $health = Invoke-RestMethod 'http://127.0.0.1:5000/api/system/health' -TimeoutSec 2
      if ($health.status -eq 'ok') { $backendReady = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  if (-not $backendReady) { Fail 'Backend did not become healthy on port 5000. Check the backend window for errors.' }

  $frontendReady = $false
  for ($i = 0; $i -lt 120; $i++) {
    try {
      $page = Invoke-WebRequest 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 2
      if ($page.StatusCode -eq 200) { $frontendReady = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  if (-not $frontendReady) { Fail 'Frontend did not start on port 3000. Check the frontend window for errors.' }

  Write-Host "`nSmart Attendance is ready: http://localhost:3000" -ForegroundColor Green
  Write-Host 'Backend API: http://localhost:5000  |  Database service: MySQL80 (XAMPP MySQL is not used)'
  Start-Process 'http://localhost:3000'
} catch {
  Fail $_.Exception.Message
}
