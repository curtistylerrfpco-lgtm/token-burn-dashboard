// Windows Script Host hides the console before Node starts.
if (WScript.Arguments.length !== 1) WScript.Quit(2);
var nodePath = WScript.Arguments.Item(0);
var shell = new ActiveXObject("WScript.Shell");
WScript.Quit(shell.Run('"' + nodePath + '" --experimental-strip-types scripts/gemini.mjs tick', 0, true));
