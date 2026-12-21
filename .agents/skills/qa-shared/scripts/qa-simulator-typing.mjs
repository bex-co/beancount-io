// Native credential typing for qa-login.mjs --type-field. Xcode 27 shows the
// iOS simulator in DeviceHub (bundle com.apple.dt.Devices), which sends the Mac
// keyboard to the device only after a click on its device canvas; earlier
// Xcode uses Simulator.app. Both functions are serialized into one JXA script
// for osascript, so neither may use anything from module scope.
// typeIntoSimulator holds every decision and is tested against a fake Mac;
// macOS is the thin JXA side, checked on a real host.

export function typeIntoSimulator(mac, variable) {
  const value = mac.env(variable);
  if (!value) throw new Error(`QA_TYPING: ${variable} is empty; nothing was typed.`);
  const screen = mac.deviceHubScreen();
  const host = screen ? "com.apple.dt.Devices" : "com.apple.iphonesimulator";
  const name = screen ? "DeviceHub" : "Simulator";
  if (!screen && !mac.running(host))
    throw new Error(
      "QA_TYPING: no simulator is open; show the device in DeviceHub (Xcode 27 and later) or Simulator.",
    );
  const requireFront = () => {
    if (mac.frontmost() !== host)
      throw new Error(`QA_TYPING: ${name} is not the frontmost app; nothing was typed.`);
  };
  mac.activate(host);
  requireFront();
  if (screen && !mac.canvasFocused()) {
    // A click on the device screen is a touch in iOS, so click the canvas
    // beside it: left of its top edge, else just above it.
    const spot = [
      [screen.x - 8, screen.y + Math.min(24, screen.height / 2)],
      [screen.x + screen.width / 2, screen.y - 8],
    ].find(([x, y]) => mac.canvasAt(x, y));
    if (!spot)
      throw new Error(
        "QA_TYPING: DeviceHub's canvas beside the device screen is covered or off screen; bring the top of the device into view. Nothing was typed.",
      );
    mac.click(spot[0], spot[1]);
    if (!mac.canvasFocused())
      throw new Error(
        "QA_TYPING: the click did not give DeviceHub's device keyboard focus; nothing was typed.",
      );
    requireFront();
  }
  mac.keystroke(value);
}

export function macOS(deviceHubPid) {
  ObjC.import("CoreGraphics");
  ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
  ObjC.bindFunction("AXUIElementCreateSystemWide", ["id", []]);
  ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id *"]]);
  ObjC.bindFunction("AXUIElementCopyElementAtPosition", ["int", ["id", "float", "float", "id *"]]);
  ObjC.bindFunction("CFEqual", ["bool", ["id", "id"]]);
  const events = Application("System Events");
  const attr = (element, name) => {
    const ref = Ref();
    return $.AXUIElementCopyAttributeValue(element, $(name), ref) === 0 ? ref[0] : undefined;
  };
  const list = (element, name) => {
    const items = attr(element, name);
    return items ? Array.from({ length: items.count }, (_, i) => items.objectAtIndex(i)) : [];
  };
  const findScreen = (element, depth) => {
    const subrole = attr(element, "AXSubrole");
    if (subrole && ObjC.unwrap(subrole) === "iOSContentGroup") return element;
    if (depth > 12) return undefined;
    for (const child of list(element, "AXChildren")) {
      const found = findScreen(child, depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  // DeviceHub reports no pid to NSRunningApplication or System Events, so the
  // caller passes the one pgrep found; its windows are read through AX directly.
  const app = deviceHubPid ? $.AXUIElementCreateApplication(deviceHubPid) : undefined;
  let screen;
  for (const window of app ? list(app, "AXWindows") : []) {
    screen = findScreen(window, 0);
    if (screen) break;
  }
  const canvas = screen && attr(screen, "AXParent");
  const same = (element) => Boolean(element && canvas && $.CFEqual(element, canvas));
  return {
    env: (name) => {
      const value = $.NSProcessInfo.processInfo.environment.objectForKey(name);
      return value.isNil() ? "" : value.js;
    },
    deviceHubScreen: () => {
      if (!canvas) return null;
      // JXA cannot unpack an AXValue struct; its description carries the frame.
      const frame = /x:(-?[\d.]+) y:(-?[\d.]+) w:([\d.]+) h:([\d.]+)/.exec(
        attr(screen, "AXFrame").description.js,
      );
      if (!frame) throw new Error("QA_TYPING: cannot read DeviceHub's device screen frame.");
      return { x: +frame[1], y: +frame[2], width: +frame[3], height: +frame[4] };
    },
    running: (bundle) => events.processes.whose({ bundleIdentifier: bundle }).length > 0,
    activate: (bundle) => {
      Application(bundle).activate();
      delay(0.5);
    },
    frontmost: () => events.processes.whose({ frontmost: true })[0].bundleIdentifier(),
    canvasFocused: () => same(attr(app, "AXFocusedUIElement")),
    // The system-wide hit test answers for the topmost window, so a covered or
    // off-screen spot never matches DeviceHub's canvas.
    canvasAt: (x, y) => {
      const ref = Ref();
      return (
        $.AXUIElementCopyElementAtPosition($.AXUIElementCreateSystemWide(), x, y, ref) === 0 &&
        same(ref[0])
      );
    },
    click: (x, y) => {
      for (const type of [$.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
        const event = $.CGEventCreateMouseEvent($(), type, $.CGPointMake(x, y), $.kCGMouseButtonLeft);
        $.CGEventPost($.kCGHIDEventTap, event);
        delay(0.06);
      }
      delay(0.3);
    },
    keystroke: (value) => events.keystroke(value),
  };
}

// argv: the variable holding the value, then DeviceHub's pid or "".
export function typingScript() {
  return `${macOS}\n${typeIntoSimulator}\nfunction run(argv) {\n  typeIntoSimulator(macOS(Number(argv[1]) || 0), argv[0]);\n  return "typed";\n}\n`;
}
