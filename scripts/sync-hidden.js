// Windows Script Host runs without a console. Hide the child at creation time,
// before Windows Terminal can attach. Return Node's exit code to Task Scheduler.
if (WScript.Arguments.length !== 1) WScript.Quit(2);
var nodePath = WScript.Arguments.Item(0);
var shell = new ActiveXObject("WScript.Shell");
WScript.Quit(shell.Run('"' + nodePath + '" --experimental-strip-types scripts/sync-monitor.mjs', 0, true));
