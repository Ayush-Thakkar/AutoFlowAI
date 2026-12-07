$startupFolder = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startupFolder "AutoFlowAI Call Companion.lnk"
$credentialFile = Join-Path $env:LOCALAPPDATA "AutoFlowAI\CallCompanion\login.xml"
if (Test-Path -LiteralPath $shortcutPath) {
  Remove-Item -LiteralPath $shortcutPath -Force
}
if (Test-Path -LiteralPath $credentialFile) {
  Remove-Item -LiteralPath $credentialFile -Force
}

$companionPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "Call-Companion.ps1")).Path
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains($companionPath) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Write-Output "AutoFlowAI Call Companion has been removed from startup and stopped."
