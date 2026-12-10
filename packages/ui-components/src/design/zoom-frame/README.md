# ZoomFrame

A view with a bar for time along its bottom edge and a bar for the levels along its right edge.

- `ZoomFrame` takes an axis `x` for time and an axis `y` for the levels. Each axis has a `label`, a `zoom` that grows as it zooms in, a `min`, a `max`, a `defaultZoom` and `onZoomChange`, on an exponential scale. The frame is controlled: the page keeps the zoom of each axis, as the scope of the plugin `displays` does.
- Its gestures follow the waveform of the audio editor of audio/ui. `mod` or Ctrl with the wheel zooms the levels over their bar, and time anywhere else. Chromium, and the WebKit of the app, send a trackpad pinch as a wheel with Ctrl. A plain wheel stays with the page, so the panel around the frame still scrolls. A drag along a bar puts the end of its thumb under the pointer.
- Each bar holds a range input that takes the focus, for the keyboard and screen readers. The arrows, `+` and `-` zoom by 1.25, as in the viewport of ui-sdk, and the Page keys by 4 such steps. Home and End go to the ends, and `0` and a double click go back to `defaultZoom`.
- Time zooms from the left edge of the view, and the levels around the middle. The thumbs show no number: the thumb of time starts at the left edge, and that of the levels sits in the middle.
