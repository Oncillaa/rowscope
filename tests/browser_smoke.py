"""Opt-in real Chromium smoke test. Use --chromium for a custom browser binary."""
from __future__ import annotations

import argparse
import csv
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import threading
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "/apps/rowscope/"
ASSETS = {
    "", "index.html", "src/app.js", "src/csv.js", "src/demo.js", "src/i18n.js",
    "src/style.css", "assets/mark.svg", "manifest.webmanifest", "sw.js",
    "assets/icon-192.png", "assets/icon-512.png",
}


class FixtureServer(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        relative = urlsplit(path).path
        if not relative.startswith(PREFIX):
            return str(ROOT / "__missing__")
        asset = relative.removeprefix(PREFIX)
        if asset not in ASSETS:
            return str(ROOT / "__missing__")
        return str(ROOT / (asset or "index.html"))

    def log_message(self, *_):
        pass


def eq(locator, value):
    expect(locator).to_have_text(str(value))


def download(page):
    with page.expect_download() as info:
        page.locator("#run-export").click()
    artifact = info.value
    content = artifact.path().read_bytes()
    assert content
    return artifact.suggested_filename, content


def desktop(context, url, images):
    page = context.new_page()
    failures, requests = [], []
    page.on("pageerror", lambda error: failures.append(str(error)))
    page.on("console", lambda message: failures.append(message.text) if message.type == "error" else None)
    page.on("request", lambda request: requests.append(request.url))
    page.goto(url)
    assert page.title() == "RowScope · Local CSV explorer"
    for key, n in {"rows": 73, "columns": 7, "empty": 5, "duplicate": 2, "uneven": 1}.items():
        eq(page.locator(f"#stat-{key}"), n)
    eq(page.locator("#page-range"), "1–9 / 73")
    expect(page.locator("#tbody > tr")).to_have_count(9)
    eq(page.locator("#column-kind"), "Number")
    bars = page.locator(".hist-bar").all()
    assert sum(int(bar.text_content() or 0) for bar in bars) == 71
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    if images:
        page.screenshot(path=images / "desktop.png", animations="disabled")

    # Quality shortcut and typed scoped search are independently composable.
    page.locator("#metric-duplicate").click()
    eq(page.locator("#page-range"), "1–2 / 2")
    expect(page.locator("#tbody > tr")).to_have_count(2)
    page.locator("#search-column").select_option("0")
    page.locator("#search").fill("OR-1044")
    eq(page.locator("#page-range"), "1–1 / 1")
    page.locator("#search").fill("no matching value")
    expect(page.locator("#empty-view")).to_be_visible()
    page.locator("#empty-reset").click()
    eq(page.locator("#page-range"), "1–9 / 73")

    # Columns sort + expose aria-sort. Chart responds to the filtered dataset.
    page.locator('[data-sort="3"]').click()
    expect(page.locator('th[aria-sort="ascending"]')).to_have_count(1)
    first = page.locator("#tbody tr").first.locator("td").nth(5)
    assert int(first.text_content()) >= 0
    page.locator('[data-sort="3"]').click()
    expect(page.locator('th[aria-sort="descending"]')).to_have_count(1)
    assert int(first.text_content()) >= 128
    page.locator("#profile-column").select_option("5")
    eq(page.locator("#column-kind"), "Text")
    tags = page.locator(".category-count").all()
    assert sum(int(tag.text_content()) for tag in tags) == 73
    page.locator("#reset-filters").click()

    # Cross-page selection remains selected when filter hides rows.
    page.locator('[data-pick="0"]').check()
    page.locator("#next").click()
    page.locator('[data-pick="9"]').check()
    page.locator("#quality").select_option("uneven")
    eq(page.locator("#page-range"), "1–1 / 1")
    page.locator("#export-button").click()
    expect(page.locator("#export-selected")).to_be_checked()
    eq(page.locator("#export-selected-title"), "Selected rows (2)")
    filename, content = download(page)
    assert filename == "orbit-orders-selected.csv"
    matrix = list(csv.reader(io.StringIO(content.decode("utf-8-sig"))))
    assert [row[0] for row in matrix] == ["Order ID", "OR-1042", "OR-1051"]
    page.locator("#clear-selection").click()
    eq(page.locator("#page-range"), "1–1 / 1")
    page.locator("#export-button").click()
    expect(page.locator("#export-filtered")).to_be_checked()
    page.locator("#export-format").select_option("json")
    filename, content = download(page)
    assert filename == "orbit-orders-filtered.json"
    assert json.loads(content)["rows"][0][0] == "OR-1112"

    # Explicit file import through the file control with trusted UTF-8 only,
    # including a formula-like string and link-looking literal.
    page.locator("#import-button").click()
    fixture = (
        '\ufeffid;note;amount\r\n'
        'Один;"a; ""quote""";200\r\n'
        'Два;"<img src=https://invalid.test/not-an-image>";=1+2\r\n'
        'Три;"multi\r\nline";14\r\n'
    ).encode()
    page.locator("#csv-file").set_input_files({
        "name": "local-orders.csv", "mimeType": "text/csv", "buffer": fixture,
    })
    page.locator("#run-import").click()
    eq(page.locator("#source-name"), "local-orders.csv")
    eq(page.locator("#stat-rows"), 3)
    expect(page.locator("#tbody img")).to_have_count(0)
    expect(page.locator("#tbody")).to_contain_text("<img src=https://invalid.test/not-an-image>")
    page.get_by_role("button", name="Inspect row 2", exact=True).click()
    eq(page.locator("#record-title"), "Row 2")
    expect(page.locator("#record-values")).to_contain_text("=1+2")
    assert page.locator("#record-values img").count() == 0
    page.keyboard.press("Escape")
    assert not page.locator("#record-dialog").is_visible()
    page.locator("#export-button").click()
    page.locator("#export-format").select_option("csv")
    _, content = download(page)
    matrix = list(csv.reader(io.StringIO(content.decode("utf-8-sig")), strict=True))
    assert matrix[2] == ["Два", "<img src=https://invalid.test/not-an-image>", "'=1+2"]
    assert matrix[3][1] == "multi\r\nline"

    # A rejected input cannot mutate the current dataset.
    page.locator("#import-button").click()
    page.locator("#paste").fill('a,b\n1,"unclosed')
    page.locator("#run-import").click()
    expect(page.locator("#import-error")).to_contain_text("not closed")
    eq(page.locator("#source-name"), "local-orders.csv")
    page.locator("#import-dialog [data-close]").first.click()

    page.locator("#import-button").click()
    page.locator("#csv-file").set_input_files({
        "name": "not-utf8.csv", "mimeType": "text/csv", "buffer": b"a,\xff\xfe",
    })
    page.locator("#run-import").click()
    expect(page.locator("#import-error")).to_contain_text("UTF-8")
    page.keyboard.press("Escape")
    assert not page.locator("#import-dialog").is_visible()
    eq(page.locator("#source-name"), "local-orders.csv")

    # Scratch paste, language switch, explicit TSV and headerless case.
    page.locator("#language").click()
    assert page.locator("html").get_attribute("lang") == "ru"
    eq(page.locator("#title"), "Рабочая область CSV")
    page.locator("#import-button").click()
    eq(page.locator("#import-title"), "Открыть CSV")
    page.locator("#paste").fill('Первый\t12\nВторой\t23')
    page.locator("#delimiter").select_option("tab")
    page.locator("#has-header").uncheck()
    page.locator("#run-import").click()
    eq(page.locator("#stat-rows"), 2)
    expect(page.locator("th").filter(has_text="Столбец 2")).to_have_count(1)
    eq(page.locator("#column-kind"), "Числа")

    assert not failures, failures
    origin = urlsplit(url).netloc
    assert all(urlsplit(request).netloc == origin for request in requests), requests

    # Only the static allowlist is cached and the app reopens at its nested route while offline.
    for _ in range(50):
        if page.evaluate("navigator.serviceWorker.controller !== null"):
            break
        page.wait_for_timeout(100)
    assert page.evaluate("navigator.serviceWorker.controller !== null")
    cdp = context.new_cdp_session(page)
    assert not cdp.send("Page.getAppManifest")["errors"]
    assert not cdp.send("Page.getInstallabilityErrors")["installabilityErrors"]
    keys = page.evaluate("async () => (await (await caches.open((await caches.keys())[0])).keys()).map(r => new URL(r.url).pathname)")
    assert set(keys) == {PREFIX + path for path in ASSETS if path not in {"", "sw.js"}}, keys
    context.set_offline(True)
    page.reload()
    eq(page.locator("#stat-rows"), 73)
    eq(page.locator("#source-name"), "orbit-orders.csv")
    assert page.locator("html").get_attribute("lang") == "ru"
    page.locator("#import-button").click()
    page.locator("#paste").fill("x,y\n1,2")
    page.locator("#run-import").click()
    eq(page.locator("#stat-rows"), 1)
    assert not failures, failures
    context.set_offline(False)
    page.close()


def mobile(context, url, images):
    page = context.new_page()
    page.goto(url)
    page.locator("#language").tap()
    eq(page.locator("#title"), "Рабочая область CSV")
    eq(page.locator("#stat-rows"), 73)
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    assert page.locator(".table-scroll").evaluate("grid => grid.scrollWidth > grid.clientWidth")
    if images:
        page.screenshot(path=images / "mobile.png", animations="disabled", full_page=True)
    page.locator("#import-button").tap()
    expect(page.locator("#import-dialog")).to_be_visible()
    page.locator("#paste").fill('Категория;Количество\nОптика;41\nАудио;29')
    page.locator("#run-import").tap()
    eq(page.locator("#stat-rows"), 2)
    eq(page.locator("#column-kind"), "Числа")
    eq(page.locator("#number-mean"), "35")
    page.locator("#export-button").tap()
    expect(page.locator("#export-dialog")).to_be_visible()
    filename, content = download(page)
    assert filename == "pasted-filtered.csv"
    assert "Категория" in content.decode("utf-8-sig")
    for width in [320, 360, 390, 540, 768]:
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), width
    page.close()


def run():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--chromium", type=Path)
    cli.add_argument("--screenshots", type=Path, help="directory for generated screenshots")
    args = cli.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(FixtureServer, directory=ROOT))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}{PREFIX}"
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                headless=True,
                executable_path=str(args.chromium.resolve()) if args.chromium else None,
            )
            print("Chromium", browser.version)
            context = browser.new_context(viewport={"width": 1440, "height": 880}, accept_downloads=True)
            desktop(context, url, args.screenshots)
            context.close()
            context = browser.new_context(
                viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, accept_downloads=True,
            )
            mobile(context, url, args.screenshots)
            context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("Desktop and mobile smoke checks passed on the nested /apps/rowscope/ route.")


if __name__ == "__main__":
    run()
