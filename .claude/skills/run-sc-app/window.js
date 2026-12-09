// osascript -l JavaScript window.js win                 -> "<windowId> <pid> <width> <height>" of the sc-app window
// osascript -l JavaScript window.js click DX DY [shift|cmd] -> clicks DX, DY points from the window's top-left corner
// osascript -l JavaScript window.js move DX DY          -> moves the mouse there, which starts a hover
ObjC.import("AppKit");
ObjC.import("CoreGraphics");

function findWindow() {
  const list = ObjC.deepUnwrap(
    ObjC.castRefToObject(
      $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0),
    ),
  );
  return list.find(
    (w) =>
      w.kCGWindowOwnerName === "sc-app" &&
      w.kCGWindowLayer === 0 &&
      w.kCGWindowBounds.Width > 600,
  );
}

function run(argv) {
  const w = findWindow();
  if (!w) {
    throw new Error("no sc-app window on screen");
  }
  const b = w.kCGWindowBounds;
  if (argv[0] === "win") {
    return [w.kCGWindowNumber, w.kCGWindowOwnerPID, b.Width, b.Height].join(
      " ",
    );
  }
  if (argv[0] === "click" || argv[0] === "move") {
    // The event lands on whatever window is on top, so refuse unless sc-app is the frontmost app.
    if (
      $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !==
      w.kCGWindowOwnerPID
    ) {
      throw new Error("sc-app is not frontmost: run app.sh front first");
    }
    const point = { x: b.X + Number(argv[1]), y: b.Y + Number(argv[2]) };
    const flags = {
      shift: $.kCGEventFlagMaskShift,
      cmd: $.kCGEventFlagMaskCommand,
    }[argv[3]];
    const types =
      argv[0] === "move"
        ? [$.kCGEventMouseMoved]
        : [
            $.kCGEventMouseMoved,
            $.kCGEventLeftMouseDown,
            $.kCGEventLeftMouseUp,
          ];
    for (const type of types) {
      const event = $.CGEventCreateMouseEvent(
        null,
        type,
        point,
        $.kCGMouseButtonLeft,
      );
      if (flags) {
        $.CGEventSetFlags(event, flags);
      }
      $.CGEventPost($.kCGHIDEventTap, event);
      delay(0.06);
    }
    return argv[0] === "move" ? "moved" : "clicked";
  }
  throw new Error(
    "usage: window.js win | click DX DY [shift|cmd] | move DX DY",
  );
}
