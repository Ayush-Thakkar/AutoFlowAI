$ErrorActionPreference = "Stop"
$companionPath = Join-Path $PSScriptRoot "Call-Companion.ps1"
$startupFolder = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startupFolder "AutoFlowAI Call Companion.lnk"
$powershellPath = (Get-Command powershell.exe -ErrorAction Stop).Source

if (-not (Test-Path -LiteralPath $companionPath)) {
  throw "Call-Companion.ps1 was not found beside this installer."
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $powershellPath
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$companionPath`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = "Opens scheduled AutoFlowAI call actions through the Windows tel: handler."
$shortcut.WindowStyle = 7
$shortcut.Save()

Start-Process -FilePath $powershellPath -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", "`"$companionPath`"") -WindowStyle Hidden
Write-Output "AutoFlowAI Call Companion is installed for your Windows account and has been started."
Write-Output "It will start again when you sign in. To remove it, run Uninstall-Call-Companion.ps1."
