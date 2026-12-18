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
$action = New-ScheduledTaskAction -WorkingDirectory $project -Execute 'powershell.exe' -Argument (
    '-NoProfile -NonInteractive -WindowStyle Hidden -Command "& ''' + $node.Replace("'", "''") +
    ''' --experimental-strip-types scripts/sync-monitor.mjs; exit $LASTEXITCODE"'
)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Publish aggregate allowance and progress while signed in.' -Force | Out-Null
Start-ScheduledTask -TaskName $name
Get-ScheduledTaskInfo -TaskName $name | Select-Object LastRunTime, NextRunTime, LastTaskResult
