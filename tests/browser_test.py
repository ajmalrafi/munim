"""Optional local smoke test. Starts a temporary server and uses Python Playwright."""
import atexit
import os
from pathlib import Path
import re
import subprocess
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(["node","--import","./tests/fixtures/voice.js","src/server.js"],cwd=root,
    env={**os.environ,"PORT":"4174","SARVAM_API_KEY":"test-only"},stdout=subprocess.PIPE)
atexit.register(server.terminate)
assert b"4174" in server.stdout.readline()

with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge",headless=True,args=["--use-fake-device-for-media-stream"])
    context = browser.new_context(permissions=["microphone"])
    errors = []
    owner = context.new_page()
    owner.on("pageerror",lambda e: errors.append(e))
    owner.goto("http://127.0.0.1:4174")
    def record(page, selector):
        page.bring_to_front()
        mic=page.locator(selector)
        mic.click()
        expect(mic).to_have_class(re.compile("recording"))
        page.wait_for_timeout(1400)
        mic.click()
        expect(mic).to_be_enabled(timeout=12000)
        assert not page.locator("#error").is_visible(), page.locator("#error").inner_text()
    record(owner,"#dictate")
    expect(owner.locator('[name="locality"]')).to_have_value("Pune")
    owner.reload()
    owner.locator("#mode").select_option("practice")
    owner.locator("#start").click()
    links = owner.locator("article a")
    expect(links).to_have_count(3)
    rooms = [context.new_page() for _ in range(3)]
    for index, room in enumerate(rooms):
        room.on("pageerror",lambda e: errors.append(e))
        room.goto(links.nth(index).evaluate("e => e.href"))
        room.locator('[data-action="join"]').click()
    def quote(room, amount, firm=False):
        room.locator('[name="total"]').fill(str(amount))
        room.locator('[name="firm"]').set_checked(firm)
        room.get_by_text("Offer total",exact=True).click()
    openings = [1300,1150,1500]
    for room, amount in zip(rooms,openings):
        quote(room,amount)
    expect(owner.locator("article .pulse")).to_have_count(3)
    # Confirm the first two all-in totals after Munim asks about extra fees.
    for room, amount in zip(rooms[:2],openings):
        quote(room,amount)
    rooms[2].get_by_text("Travel extra").click()
    expect(rooms[2].locator(".chat")).to_contain_text("साफ़")
    for room,amount in zip(rooms,[1050,1100,1250]):
        quote(room,amount,True)
        room.locator('[data-action="yes"]').click()
    expect(owner.locator(".saving")).to_contain_text("₹250")
    expect(owner.locator(".saving")).to_contain_text("₹100")
    expect(owner.locator(".quote").last).to_contain_text("Above your limit")
    owner.locator('[data-action="proof"]').first.click()
    expect(owner.locator("#d0")).to_have_attribute("open","")
    owner.locator('[data-action="book"]').first.click()
    expect(owner.locator(".receipt")).to_contain_text("Waiting")
    rooms[0].locator('[data-action="reject"]').click()
    expect(owner.locator(".receipt")).to_contain_text("declined")
    owner.locator('[data-action="book"]').first.click()
    rooms[1].locator('[data-action="accept"]').click()
    expect(owner.locator(".receipt")).to_contain_text("confirmed")
    expect(owner.locator('[data-action="book"]')).to_have_count(0)
    owner.set_viewport_size({"width":375,"height":810})
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    owner.on("dialog",lambda d:d.accept())
    owner.locator('[data-action="delete"]').click()
    expect(owner.locator("#setup")).to_be_visible()
    assert not errors, errors
    print("PASS: 3 concurrent rooms, clarifications, pricing, proof, declined and confirmed booking, mobile width, cleanup")

    owner.set_viewport_size({"width":1280,"height":900})
    owner.locator("#mode").select_option("live")
    owner.locator("#start").click()
    room = rooms[0]
    room.goto(links.first.evaluate("e => e.href"))
    room.locator('[data-action="join"]').click()
    expect(room.locator(".chat")).to_be_visible()
    record(room,"#mic")
    expect(room.locator(".chat")).to_contain_text("1000")
    room.locator('[name="reply"]').fill("हाँ")
    room.get_by_text("Send reply",exact=True).click()
    room.locator('[data-action="yes"]').click()
    expect(owner.locator(".saving")).to_contain_text("₹1,000")
    owner.locator('[data-action="proof"]').click()
    expect(owner.locator('#d0 [data-action="audio"]')).to_have_count(4)
    owner.locator('[data-action="delete"]').click()
    expect(owner.locator("#setup")).to_be_visible()
    assert not errors, errors
    print("PASS: synthetic browser microphone, WAV, stub STT/chat/TTS, playback controls")
    browser.close()
