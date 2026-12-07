$ErrorActionPreference = "Stop"
$stateDirectory = Join-Path $env:LOCALAPPDATA "AutoFlowAI\CallCompanion"
$credentialFile = Join-Path $stateDirectory "login.xml"
New-Item -ItemType Directory -Force -Path $stateDirectory | Out-Null

$credential = Get-Credential -Message "Enter the AutoFlowAI account the call companion should monitor."
if (-not $credential -or -not $credential.UserName -or -not $credential.Password) {
  throw "An AutoFlowAI email and password are required."
}

# Export-Clixml protects the password with Windows DPAPI for this Windows user.
$credential | Export-Clixml -LiteralPath $credentialFile -Force
Write-Output "Companion sign-in saved for this Windows account. Run Install-Call-Companion.ps1 to start it."
