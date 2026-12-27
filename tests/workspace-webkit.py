"""Run after pnpm run build with Python, PyGObject, GTK3 and WebKitGTK 4.1."""
import os
import sys
import threading
from http.server import SimpleHTTPRequestHandler, HTTPServer
from pathlib import Path

os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
os.environ.setdefault("WEBKIT_DISABLE_COMPOSITING_MODE", "1")

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2

DIST = Path(__file__).resolve().parents[1] / "dist"


class Assets(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=DIST)

    def do_GET(self):
        if self.path.startswith("/read/") or self.path in ("/library", "/archive") or self.path.startswith("/archive/read/"):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *args):
        pass


SCRIPT = Path(__file__).with_name("workspace-webkit.js").read_text()


def run(url, width):
    result = []
    manager = WebKit2.UserContentManager()
    manager.register_script_message_handler("result")

    def report(_, message):
        result.append(message.get_js_value().to_string())
        Gtk.main_quit()

    manager.connect("script-message-received::result", report)
    manager.add_script(WebKit2.UserScript.new(
        SCRIPT, WebKit2.UserContentInjectedFrames.TOP_FRAME,
        WebKit2.UserScriptInjectionTime.START, None, None))
    view = WebKit2.WebView.new_with_user_content_manager(manager)
    def send_key(_, message):
        *modifiers, key = message.get_js_value().to_string().split('+')
        masks = {'Ctrl': Gdk.ModifierType.CONTROL_MASK, 'Alt': Gdk.ModifierType.MOD1_MASK,
                 'Shift': Gdk.ModifierType.SHIFT_MASK}
        state = Gdk.ModifierType(0)
        for modifier in modifiers:
            state |= masks[modifier]
        for kind in (Gdk.EventType.KEY_PRESS, Gdk.EventType.KEY_RELEASE):
            event = Gdk.Event.new(kind)
            event.window = view.get_window()
            event.keyval = Gdk.keyval_from_name(key)
            event.state = state
            event.set_device(view.get_display().get_default_seat().get_keyboard())
            view.event(event)

    manager.register_script_message_handler("key")
    manager.connect("script-message-received::key", send_key)
    def move_pointer(_, message):
        x, y = map(int, message.get_js_value().to_string().split(','))
        event = Gdk.Event.new(Gdk.EventType.MOTION_NOTIFY)
        event.motion.window = view.get_window()
        event.motion.x = x
        event.motion.y = y
        event.set_device(view.get_display().get_default_seat().get_pointer())
        view.event(event)

    manager.register_script_message_handler("motion")
    manager.connect("script-message-received::motion", move_pointer)
    window = Gtk.OffscreenWindow()
    window.set_default_size(width, 760)
    window.add(view)
    window.show_all()
    view.grab_focus()
    focus = Gdk.Event.new(Gdk.EventType.FOCUS_CHANGE)
    focus.focus_change.window = view.get_window()
    focus.focus_change.in_ = True
    view.send_focus_change(focus)
    view.load_uri(url if width in (960, 390) else url + 'read/20')
    deadline = GLib.timeout_add_seconds(12, lambda: Gtk.main_quit())
    Gtk.main()
    if result:
        GLib.source_remove(deadline)
    window.destroy()
    print(result[0] if result else f"{width}px timed out", flush=True)
    return result == [f"{width}px passed"]


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 0), Assets) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        sys.exit(0 if all(run(url, width) for width in (1280, 1100, 960, 959, 390)) else 1)
