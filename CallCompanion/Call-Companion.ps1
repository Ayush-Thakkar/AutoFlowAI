$ErrorActionPreference = "Stop"
$apiBaseUrl = "http://127.0.0.1:5000/api"
$pollSeconds = 10
$launchSpacingSeconds = 8
$stateDirectory = Join-Path $env:LOCALAPPDATA "AutoFlowAI\CallCompanion"
$stateFile = Join-Path $stateDirectory "opened-calls.json"
$logFile = Join-Path $stateDirectory "companion.log"
$credentialFile = Join-Path $stateDirectory "login.xml"

New-Item -ItemType Directory -Force -Path $stateDirectory | Out-Null

function Write-Log([string]$message) {
  $line = "{0:u} {1}" -f [DateTime]::UtcNow, $message
  Add-Content -LiteralPath $logFile -Value $line
}

function Connect-AutoFlow {
  if (-not (Test-Path -LiteralPath $credentialFile)) {
    throw "Companion login is missing. Run Setup-Call-Companion.ps1 first."
  }
  $savedCredential = Import-Clixml -LiteralPath $credentialFile
  $loginBody = @{
    email = $savedCredential.UserName
    password = $savedCredential.GetNetworkCredential().Password
  } | ConvertTo-Json -Compress
  $script:apiSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  Invoke-RestMethod -Uri "$apiBaseUrl/auth/login" -Method Post -Body $loginBody -ContentType "application/json" -WebSession $script:apiSession -TimeoutSec 15 | Out-Null
}

$mutex = New-Object System.Threading.Mutex($false, "Local\AutoFlowAI.CallCompanion")
$hasMutex = $false
try {
  try { $hasMutex = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $hasMutex = $true }
  if (-not $hasMutex) {
    Write-Log "Another companion instance is already running; this instance will exit."
    exit 0
  }

  $openedCalls = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $savedEntries = Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
      foreach ($entry in $savedEntries) { [void]$openedCalls.Add([string]$entry) }
    } catch {
      Write-Log "Could not read saved call history: $($_.Exception.Message)"
    }
  }

  Write-Log "Companion started. Watching $apiBaseUrl"
  try {
    Connect-AutoFlow
    Write-Log "Signed in to the AutoFlowAI account for this Windows user."
  } catch {
    Write-Log "Could not sign in to AutoFlowAI: $($_.Exception.Message)"
    exit 1
  }

  while ($true) {
    try {
      try {
        $workflows = Invoke-RestMethod -Uri "$apiBaseUrl/workflows" -Method Get -WebSession $script:apiSession -TimeoutSec 10
      } catch {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) {
          Connect-AutoFlow
          $workflows = Invoke-RestMethod -Uri "$apiBaseUrl/workflows" -Method Get -WebSession $script:apiSession -TimeoutSec 10
        } else {
          throw
        }
      }
      $nowUtc = [DateTime]::UtcNow
      $launchedThisPoll = 0

      foreach ($workflow in $workflows) {
        if ($workflow.status -ne "Active" -or -not $workflow.triggerAt) { continue }
        $triggerUtc = [DateTimeOffset]::Parse([string]$workflow.triggerAt).UtcDateTime
        if ($triggerUtc -gt $nowUtc) { continue }

        foreach ($action in $workflow.actions) {
          if ($action.type -ne "call" -or $action.executionStatus -ne "Ready") { continue }
          $phone = [string]$action.recipientPhone
          if ($phone -notmatch '^\+[1-9]\d{7,14}$') {
            Write-Log "Skipped a due call with an invalid international phone number."
            continue
          }

          $callKey = "{0}|{1}|{2}|{3}" -f $workflow._id, $action._id, $workflow.triggerAt, $phone
          if ($openedCalls.Contains($callKey)) { continue }

          try {
            if ($launchedThisPoll -gt 0) {
              Start-Sleep -Seconds $launchSpacingSeconds
            }
            Start-Process -FilePath "tel:$phone" -ErrorAction Stop
            [void]$openedCalls.Add($callKey)
            $launchedThisPoll++
            ConvertTo-Json -InputObject @($openedCalls) -Depth 3 | Set-Content -LiteralPath $stateFile -Encoding UTF8
            Write-Log "Opened the Windows tel: handler for a due call in workflow '$($workflow.name)'."
          } catch {
            Write-Log "Windows could not open the tel: handler: $($_.Exception.Message)"
          }
        }
      }
    } catch {
      Write-Log "Could not check the AutoFlowAI API: $($_.Exception.Message)"
    }

    Start-Sleep -Seconds $pollSeconds
  }
} finally {
  if ($hasMutex) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
