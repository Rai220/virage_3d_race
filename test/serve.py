"""What the browser tests need around the page: its files and a private game server."""

import os
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from subprocess import PIPE, Popen
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]


class Files(SimpleHTTPRequestHandler):
    # Browsers refuse modules that the system calls plain text.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
    }

    def log_message(self, *args):
        pass


@contextmanager
def site():
    """The files of the game on a free local port."""
    files = partial(Files, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 0), files) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/"
        finally:
            server.shutdown()


@contextmanager
def service(url, records):
    """The game server for one local page. The public one is never involved."""
    env = dict(
        os.environ,
        HOST="127.0.0.1",
        PORT="0",
        ORIGINS=url.rstrip("/"),
        RECORDS_DIR=str(records),
    )
    with Popen(
        ["node", "server.mjs"], cwd=ROOT, env=env, stdout=PIPE, text=True
    ) as server:
        try:
            line = server.stdout.readline()
            assert line, "server.mjs has not started"
            yield "http://127.0.0.1:" + line.split()[-1]
        finally:
            server.terminate()
            server.wait(timeout=10)


def use_service(browser, address):
    """Every new page of this browser plays through the given server."""
    code = (ROOT / "online.js").read_text()
    code = (
        f"export const onlineBase = '{address}'\n"
        + code[code.index("export const onlineSocket") :]
    )
    new_page = browser.new_page

    def page(**kwargs):
        p = new_page(**kwargs)
        p.route(
            "**/online.js",
            lambda r: r.fulfill(content_type="text/javascript", body=code),
        )
        return p

    browser.new_page = page
