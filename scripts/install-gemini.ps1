$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$name = 'Token Burn Gemini Excerpts'
$node = (Get-Command node.exe).Source
$launcher = Join-Path $PSScriptRoot 'gemini-hidden.js'
$hostPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
if (!(Test-Path -LiteralPath $hostPath) -or !(Test-Path -LiteralPath $launcher)) {
    throw 'Windows Script Host and the hidden launcher are required.'
}
$existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($existing) {
    if ($existing.Actions.WorkingDirectory -ne $project -or $existing.Actions.Arguments -notlike '*gemini-hidden.js*') {
        throw 'An unrelated task has this name.'
    }
    Get-ScheduledTaskInfo -TaskName $name
    return
}
$action = New-ScheduledTaskAction -WorkingDirectory $project -Execute $hostPath -Argument (
    '//B //NoLogo "' + $launcher + '" "' + $node + '"'
)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 3)
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Process one approved public transcript at a time when enabled in the local dashboard.' | Out-Null
Get-ScheduledTaskInfo -TaskName $name | Select-Object NextRunTime, LastTaskResult
