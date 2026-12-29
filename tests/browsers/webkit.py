"""The story from flow.js in WebKit, the engine behind Safari.

Needs WebKitGTK with Python bindings (on Debian and Ubuntu: gir1.2-webkit2-4.1).

    SERVE=1 PORTS=4920 node tests/e2e.mjs                       in one terminal
    GDK_BACKEND=x11 WEBKIT_DISABLE_COMPOSITING_MODE=1 \\
        python3 tests/browsers/webkit.py 4920 /tmp/screenshots  in another
"""

import json
import os
import sys
import urllib.parse
import urllib.request

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2  # noqa: E402

PORT = int(sys.argv[1])
OUT = sys.argv[2]
APP = f"http://localhost:{PORT}"
WALLET = f"http://127.0.0.1:{PORT + 2}"
os.makedirs(OUT, exist_ok=True)

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "flow.js"), encoding="utf8") as f:
    FLOW = f.read()

# WebKitGTK does not hand console messages to Python, so the page collects them.
COLLECT_MESSAGES = """
window.__messages = [];
for (const level of ['error', 'warn']) {
  const original = console[level];
  console[level] = (...args) => { window.__messages.push(args.join(' ')); original(...args); };
}
addEventListener('error', (e) => window.__messages.push('exception ' + e.message));
addEventListener('unhandledrejection', (e) => window.__messages.push('rejection ' + e.reason));
"""

failed = []


class Person:
    everybody = []

    def __init__(self, name, width=1200, height=850):
        self.name = name
        context = WebKit2.WebContext.new_ephemeral()
        context.set_preferred_languages(["de_DE"])
        scripts = WebKit2.UserContentManager()
        scripts.add_script(
            WebKit2.UserScript.new(
                COLLECT_MESSAGES,
                WebKit2.UserContentInjectedFrames.TOP_FRAME,
                WebKit2.UserScriptInjectionTime.START,
                None,
                None,
            )
        )
        self.view = WebKit2.WebView(web_context=context, user_content_manager=scripts)
        self.view.get_settings().set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.NEVER)
        self.view.set_size_request(width, height)
        self.window = Gtk.OffscreenWindow()
        self.window.set_default_size(width, height)
        self.window.add(self.view)
        self.window.show_all()
        Person.everybody.append(self)

    def wait(self, ms):
        loop = GLib.MainLoop()
        GLib.timeout_add(ms, loop.quit)
        loop.run()

    def goto(self, url):
        loop = GLib.MainLoop()

        def changed(_view, event):
            if event == WebKit2.LoadEvent.FINISHED:
                loop.quit()

        handler = self.view.connect("load-changed", changed)
        self.view.load_uri(url)
        GLib.timeout_add(15000, loop.quit)
        loop.run()
        self.view.disconnect(handler)
        self.wait(400)

    def reload(self):
        self.goto(self.view.get_uri())

    def run(self, body):
        loop = GLib.MainLoop()
        outcome = {}

        def done(view, result):
            try:
                outcome["value"] = view.call_async_javascript_function_finish(result).to_string()
            except GLib.Error as error:
                outcome["error"] = str(error)
            loop.quit()

        self.view.call_async_javascript_function(body, -1, None, None, None, None, done)
        loop.run()
        if "error" in outcome:
            raise RuntimeError(outcome["error"])
        return outcome["value"]

    def screenshot(self, name):
        loop = GLib.MainLoop()

        def done(view, result):
            try:
                view.get_snapshot_finish(result).write_to_png(f"{OUT}/{name}.png")
            except GLib.Error as error:
                print("screenshot:", error)
            loop.quit()

        self.view.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, done)
        loop.run()

    def step(self, name, *args):
        try:
            result = self.run(f"{FLOW}\nreturn await window.steps[{json.dumps(name)}](...{json.dumps(args)})")
            print(f"ok   {name}: {result[:60]}")
            return result
        except RuntimeError as error:
            failed.append(name)
            print(f"FAIL {name}: {str(error).splitlines()[0]}")
            self.screenshot(f"FAILED-{name}")
            return None


def ask_wallet(path):
    with urllib.request.urlopen(WALLET + path) as response:
        return json.load(response)


version = (WebKit2.get_major_version(), WebKit2.get_minor_version(), WebKit2.get_micro_version())
print("WebKitGTK", ".".join(map(str, version)))

nadine = Person("Nadine")
tarek = Person("Tarek")
nadine.goto(f"{APP}/?lang=de#/")
nadine.step("welcome")
nadine.step("pin")
nadine.reload()
nadine.step("setAddress", f"nadine@127.0.0.1:{PORT + 2}")
tarek.goto(f"{APP}/?lang=de#/")
tarek.step("welcome")
tarek.step("answer")
nadine.step("seeAnswer")

invoice = tarek.step("requestInvoice")
if invoice:
    ask_wallet("/test/settle?pr=" + urllib.parse.quote(invoice))
tarek.step("finishZap")
nadine.step("seeScore")

tarek.step("sendPrivately", "Wo wohnst du?")
nadine.step("sendPrivately", "Gartenweg 7")
tarek.step("receivePrivately", "Gartenweg 7")

club = Person("club", 1000, 950)
club.goto(f"{APP}/examples/verein.html")
club.step("embed")

phone = Person("phone", 320, 568)
phone.goto(f"{APP}/?lang=de#/")
phone.step("welcome")
phone.step("fitsScreen")

if "Gartenweg" in json.dumps(ask_wallet("/test/events")):
    failed.append("privacy")
    print("FAIL private text is readable on the relay")

messages = [
    f"{person.name}: {message}"
    for person in Person.everybody
    for message in json.loads(person.run("return JSON.stringify(window.__messages || [])"))
]
print("console:\n  " + "\n  ".join(messages) if messages else "console clean")
print(f"{len(failed)} steps failed" if failed else "all steps passed")
sys.exit(1 if failed or messages else 0)
