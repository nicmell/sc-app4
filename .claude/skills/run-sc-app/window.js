// osascript -l JavaScript window.js win                 -> "<windowId> <pid> <width> <height>" of the sc-app window
// osascript -l JavaScript window.js click DX DY [shift|cmd] -> clicks DX, DY points from the window's top-left corner
// osascript -l JavaScript window.js move DX DY          -> moves the mouse there, which starts a hover
// osascript -l JavaScript window.js drag DX1 DY1 DX2 DY2 -> presses at the first point, drags to the second, releases
// osascript -l JavaScript window.js wheel DX DY DELTA [cmd] -> scrolls DELTA pixels there, up for a positive DELTA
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
  // The event lands on whatever window is on top, so refuse unless sc-app is the frontmost app.
  if (
    ["click", "move", "drag", "wheel"].includes(argv[0]) &&
    $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !==
      w.kCGWindowOwnerPID
  ) {
    throw new Error("sc-app is not frontmost: run app.sh front first");
  }
  const at = (dx, dy) => ({ x: b.X + Number(dx), y: b.Y + Number(dy) });
  const post = (type, point) => {
    $.CGEventPost(
      $.kCGHIDEventTap,
      $.CGEventCreateMouseEvent(null, type, point, $.kCGMouseButtonLeft),
    );
    delay(0.03);
  };
  if (argv[0] === "drag") {
    const from = at(argv[1], argv[2]);
    const to = at(argv[3], argv[4]);
    post($.kCGEventMouseMoved, from);
    post($.kCGEventLeftMouseDown, from);
    for (let step = 1; step <= 10; step++) {
      post($.kCGEventLeftMouseDragged, {
        x: from.x + ((to.x - from.x) * step) / 10,
        y: from.y + ((to.y - from.y) * step) / 10,
      });
    }
    post($.kCGEventLeftMouseUp, to);
    return "dragged";
  }
  if (argv[0] === "wheel") {
    const point = at(argv[1], argv[2]);
    post($.kCGEventMouseMoved, point);
    const event = $.CGEventCreateScrollWheelEvent2(
      null,
      $.kCGScrollEventUnitPixel,
      1,
      Number(argv[3]),
      0,
      0,
    );
    $.CGEventSetLocation(event, point);
    if (argv[4] === "cmd") {
      $.CGEventSetFlags(event, $.kCGEventFlagMaskCommand);
    }
    $.CGEventPost($.kCGHIDEventTap, event);
    delay(0.03);
    return "scrolled";
  }
  if (argv[0] === "click" || argv[0] === "move") {
    const point = at(argv[1], argv[2]);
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
    "usage: window.js win | click DX DY [shift|cmd] | move DX DY | drag DX1 DY1 DX2 DY2 | wheel DX DY DELTA [cmd]",
  );
}
