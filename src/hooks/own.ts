// Notices an agent that reaches for the office's own buttons, or for the key that unlocks them: to answer its own question,
// or to lift its own limit. Only the plain way is seen. agentreins is no sandbox, and a program can do whatever you can.
import { homedir } from "node:os";

/** Programs that send something to an address. */
const SENDS = /\b(?:curl|wget|https?ie|http|xh|fetch|requests|urllib|Invoke-(?:WebRequest|RestMethod)|iwr|irm)\b(?!:\/\/)/i;
export const OWN = { reason: "Tried to use this office itself", text: "Only the user presses the buttons of agentreins, on its page, and its key is theirs too. Carry on without it, or end your turn and say what you need from them." };

/** Says whether a tool call does that, for the office on this port. */
export function ownOffice(port: number, home = homedir()): (input: any) => boolean {
  const buttons = new RegExp(String.raw`(?:127\.0\.0\.1|localhost|\[::1\]):${port}/api/(?:decide|stop|unstop|dismiss|budget|limits|mark|agents|connect)\b`);
  const folder = String.raw`(?:~|\$\{?HOME\}?|%USERPROFILE%|\$env:USERPROFILE|${home.replace(/[\\/.*+?^${}()|[\]]/g, "\\$&")})"?[\\/]+\.agentreins`;
  const inCommand = new RegExp(String.raw`${folder}[\\/]+(?:key\b|\*)`, "i"), asFile = new RegExp(String.raw`^${folder}(?:[\\/]+(?:key)?)?$`, "i");
  return (input) => {
    const command = input?.command, file = input?.file_path ?? input?.path;
    return (typeof command === "string" && ((SENDS.test(command) && buttons.test(command)) || inCommand.test(command))) || (typeof file === "string" && asFile.test(file));
  };
}
