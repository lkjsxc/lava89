# Animated images

## Purpose

Describe device-local animation playback and media ownership.

Reading settings: Autoplay animated images (on by default). It is a device
preference, not a relay setting. The usual settings store syncs it between
open browser tabs. Changing this field alone does not invalidate feed rows.

Off uses the browser's decoded image to draw a display-sized first-frame
canvas, at most 1024 pixels on either edge. The original image remains the
layout, focus and click target, and the original request is not restarted.
The canvas has no pointer events and is never read, encoded, or stored.
The GIF play button is separate from the image link; playback ends when
the image leaves the viewport or the view is removed. Emoji and faces have
no play button. The deliberate media viewer and video/audio controls are
unchanged. Existing reduced-motion avatar handling still applies.

Native HTML images do not expose animation frame counts or encoded bytes,
especially for opaque cross-origin responses. Without a second fetch the
interface cannot distinguish a static PNG/WebP/AVIF from its animated form.
The conservative candidate rule includes these and unknown image URLs;
obvious JPEG, BMP, ICO and SVG URLs are excluded. Some still pictures can
therefore have a redundant GIF control while autoplay is off. This is a
display still, not a guarantee that a browser has suspended its decoder.

The animation owner observes the app subtree only while off. Its references
are bounded by currently mounted image consumers and are cleared on source
changes, removal or enabling autoplay. It does not acquire any relay or
media requests; the existing media and avatar lanes retain their ownership.
