$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$deviceKey = Join-Path $HOME '.token-burn-dashboard\monitor-device.key'
if (-not (Test-Path -LiteralPath $deviceKey -PathType Leaf)) {
    throw 'Provision the device credential before enabling sync.'
}
$name = 'Token Burn Monitor Sync'
$node = (Get-Command node.exe).Source
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($existing -and ($existing.Actions.WorkingDirectory -ne $project)) {
    throw 'An unrelated task has this name.'
}
$hostPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$launcher = Join-Path $PSScriptRoot 'sync-hidden.js'
if (!(Test-Path -LiteralPath $hostPath) -or !(Test-Path -LiteralPath $launcher)) {
    throw 'Windows Script Host and the sync launcher are required.'
}
$action = New-ScheduledTaskAction -WorkingDirectory $project -Execute $hostPath -Argument (
    '//B //NoLogo "' + $launcher + '" "' + $node + '"'
)
if ($existing) {
    # Keep the existing schedule, account, power settings and enablement.
    Set-ScheduledTask -TaskName $name -TaskPath $existing.TaskPath -Action $action | Out-Null
    Get-ScheduledTaskInfo -TaskName $name | Select-Object LastRunTime, NextRunTime, LastTaskResult
    return
}
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Publish aggregate allowance and progress while signed in.' -Force | Out-Null
Start-ScheduledTask -TaskName $name
Get-ScheduledTaskInfo -TaskName $name | Select-Object LastRunTime, NextRunTime, LastTaskResult
