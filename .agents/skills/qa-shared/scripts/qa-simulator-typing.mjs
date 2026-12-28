// Types into the iOS simulator for qa-login.mjs without disturbing whoever is
// using the Mac: keys are posted to the simulator app's own process, so the
// front app keeps its keyboard focus, and the pointer and clipboard are not used.
// Xcode 27 shows the device in DeviceHub; earlier Xcode uses Simulator.app.
import { spawnSync } from "node:child_process";

// Runs in osascript (JXA), so it may not use anything from module scope.
function typeIntoSimulator([variable, deviceHubPid, simulatorPid, target]) {
  ObjC.import("CoreGraphics");
  ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
  ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id *"]]);
  ObjC.bindFunction("AXUIElementSetAttributeValue", ["int", ["id", "id", "id"]]);
  ObjC.bindFunction("CFEqual", ["bool", ["id", "id"]]);
  const refuse = (reason) => {
    throw new Error(`QA_TYPING: ${reason}`);
  };

  const value = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey(variable));
  if (!value) refuse(`${variable} is empty; nothing was typed.`);
  // The device reads key codes, not characters: each index is a US key code.
  const plain = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\nlj'k;\\,/nm.\t `\b";
  const shifted = 'ASDFHGZXCV\0BQWERYT!@#$^%+(&_*)}OU{IP\0LJ"K:|<?NM>\0\0~\0';
  const keys = Array.from(value, (character) => {
    const code = plain.indexOf(character);
    return code < 0 ? [shifted.indexOf(character), true] : [code, false];
  });
  if (keys.some(([code]) => code < 0))
    refuse("the text has a character that is not on a US keyboard; nothing was typed.");

  const attr = (element, name) => {
    const ref = Ref();
    return $.AXUIElementCopyAttributeValue(element, $(name), ref) === 0 ? ref[0] : undefined;
  };
  const read = (element, name) => {
    const found = attr(element, name);
    return found && ObjC.unwrap(found);
  };
  const list = (element, name) => {
    const items = attr(element, name);
    return items ? Array.from({ length: items.count }, (_, i) => items.objectAtIndex(i)) : [];
  };
  const find = (element, matches, depth) => {
    if (matches(element)) return element;
    if (depth === 0) return undefined;
    for (const child of list(element, "AXChildren")) {
      const found = find(child, matches, depth - 1);
      if (found) return found;
    }
    return undefined;
  };
  const screenOf = (app) => {
    for (const window of app ? list(app, "AXWindows") : []) {
      const found = find(window, (e) => read(e, "AXSubrole") === "iOSContentGroup", 13);
      if (found) return found;
    }
    return undefined;
  };
  // DeviceHub reports no pid to NSRunningApplication or System Events, so the
  // caller passes the pids that pgrep found.
  const open = (pid) => (pid ? $.AXUIElementCreateApplication(Number(pid)) : undefined);
  const hub = open(deviceHubPid);
  const hubScreen = screenOf(hub);
  const pid = Number(hubScreen ? deviceHubPid : simulatorPid);
  if (!pid)
    refuse(
      "no simulator is open; show the device in DeviceHub (Xcode 27 and later) or Simulator. Nothing was typed.",
    );
  const screen = hubScreen ?? screenOf(open(simulatorPid));

  if (target === "native" && !(screen && find(screen, (e) => read(e, "AXFocused"), 40)))
    refuse("no field in the app has keyboard focus; tap the field first. Nothing was typed.");

  // DeviceHub passes keys to the device only while its canvas, the screen's
  // parent, holds DeviceHub's own keyboard focus; otherwise they land in
  // DeviceHub's window, such as its search box. Focusing (not pressing) a
  // button on the canvas hands the canvas that focus without a click.
  const canvas = hubScreen && attr(hubScreen, "AXParent");
  const ready = () => {
    const focused = canvas && attr(hub, "AXFocusedUIElement");
    return !canvas || Boolean(focused && $.CFEqual(focused, canvas));
  };
  if (!ready()) {
    const button = list(canvas, "AXChildren").find((e) => read(e, "AXRole") === "AXButton");
    if (button) $.AXUIElementSetAttributeValue(button, $("AXFocused"), $(true));
    delay(0.4);
  }
  if (!ready())
    refuse(
      "DeviceHub's keyboard focus is outside the device and could not be moved to it; click beside the device screen in DeviceHub. Nothing was typed.",
    );

  // A private source keeps modifiers held on the Mac's keyboard out of the text.
  const source = $.CGEventSourceCreate($.kCGEventSourceStatePrivate);
  const post = (code, down, shift) => {
    const event = $.CGEventCreateKeyboardEvent(source, code, down);
    $.CGEventSetFlags(event, shift ? $.kCGEventFlagMaskShift : 0);
    $.CGEventPostToPid(pid, event);
    delay(0.02);
  };
  const shiftKey = 56;
  for (const [code, shift] of keys) {
    // Someone can click elsewhere in DeviceHub at any moment.
    if (!ready())
      refuse("DeviceHub's keyboard focus left the device, so typing stopped part-way; clear the field.");
    if (shift) post(shiftKey, true, true);
    post(code, true, shift);
    post(code, false, shift);
    if (shift) post(shiftKey, false, false);
    delay(0.03);
  }
  return "typed";
}

export const typingScript = `${typeIntoSimulator}\nfunction run(argv) {\n  return typeIntoSimulator(argv);\n}\n`;

const pidOf = (name) => {
  const found = spawnSync("pgrep", ["-x", name], { encoding: "utf8", timeout: 5000 });
  return found.status === 0 ? found.stdout.split("\n")[0].trim() : "";
};

// Types process.env[variable]; returns undefined, or why it was not typed. The
// value travels in the child's environment, never in argv or the script. Target
// "native" requires a focused field; "web" cannot, because the simulator shows
// no web content to accessibility.
export function typeVariable(variable, target) {
  const result = spawnSync(
    "osascript",
    ["-l", "JavaScript", "-", variable, pidOf("DeviceHub"), pidOf("Simulator"), target],
    {
      input: typingScript,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 20000 + 250 * process.env[variable].length,
    },
  );
  if (result.status === 0) return undefined;
  // Only the script's own QA_TYPING reasons are shown; they never hold a value.
  return (
    /QA_TYPING: (.*?)(?: \(-?\d+\))?$/m.exec(result.stderr || "")?.[1] ||
    "Native typing failed; check that the simulator is on screen and Accessibility access."
  );
}
