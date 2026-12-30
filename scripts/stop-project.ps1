$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$stopped = 0

Write-Host 'Stopping Smart Attendance dev servers...' -ForegroundColor Cyan

foreach ($port in 3000, 5000) {
  $connections = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($connection in $connections) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($connection.OwningProcess)" -ErrorAction SilentlyContinue
    if ($process -and $process.Name -match '^node' -and ($process.CommandLine -match 'smart-attendance' -or $process.CommandLine -match 'react-scripts' -or $process.CommandLine -match 'server\.js')) {
      Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
      Write-Host "Stopped Node process $($process.ProcessId) on port $port."
      $stopped++
    }
  }
}

$pythonProcesses = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^python' -and $_.CommandLine -match 'ai-model[\\/](recognize_face|register_face)\.py'
}
foreach ($process in $pythonProcesses) {
  Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  Write-Host "Stopped camera process $($process.ProcessId)."
  $stopped++
}

if ($stopped -eq 0) {
  Write-Host 'No Smart Attendance dev servers or camera processes were running.'
} else {
  Write-Host "`nStopped $stopped process(es). The MySQL80 service was left running." -ForegroundColor Green
}
Write-Host 'Note: a session that was active during a forced stop becomes "interrupted" the next time the backend starts.'
