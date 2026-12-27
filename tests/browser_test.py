"""Run with npm run test:browser. No real microphone, calls or Sarvam traffic."""
import os
import re
import subprocess
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def record(page, selector):
    page.bring_to_front()
    mic = page.locator(selector)
    mic.click()
    expect(mic).to_have_class(re.compile("recording"))
    page.wait_for_timeout(1400)  # Collect a usable synthetic audio sample.
    mic.click()
    expect(mic).to_be_enabled(timeout=12000)
    expect(page.locator("#error")).to_be_hidden()


def reconnect(page, selector, draft):
    page.fill(selector, draft)
    status = page.locator("#status")
    before = status.inner_text()
    page.context.set_offline(True)
    expect(status).to_have_text("Offline")
    page.context.set_offline(False)
    expect(status).to_have_text(before)
    expect(page.locator("#error")).to_be_hidden()
    expect(page.locator(selector)).to_have_value(draft)


def navigation(page, base):
    page.goto(base)
    expect(page.locator("#setup")).to_be_visible()
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    reconnect(page, "#request", "Keep this draft")
    page.click(".scrollCue")
    expect(page).to_have_url(base + "#sarvamJourney")
    expect(page.locator("#setup")).to_be_visible()
    for i in range(1, 11):
        target = f"#svc-{i:02}"
        page.click(f'.cinemaDot[href="{target}"]')
        expect(page).to_have_url(base + target)
        expect(page.locator("#cinemaCounter")).to_have_text(f"{i:02} / 10")
        expect(page.locator(".cinemaDot.is-active")).to_have_attribute("href", target)
        expect(page.locator(target)).to_be_in_viewport()
    assert page.eval_on_selector("#cinemaProgressFill", "e => parseFloat(e.style.width)") > 80
    page.go_back()
    expect(page).to_have_url(base + "#svc-09")
    page.go_forward()
    expect(page.locator("#request")).to_have_value("Keep this draft")
    page.emulate_media(reduced_motion="reduce")
    page.goto(base + "#svc-06")
    page.reload()
    expect(page.locator("#cinemaCounter")).to_have_text("06 / 10")
    expect(page.locator("#svc-06 .reveal").first).to_be_in_viewport()
    page.set_viewport_size({"width": 360, "height": 800})
    languages = page.locator("#pageLanguage option").evaluate_all("l => l.map(e => e.value)")
    assert len(languages) == 13
    placeholder = page.locator("#request").get_attribute("placeholder")
    page.fill("#request", "50 chairs")
    title = page.locator("#cinemaTitle").inner_text()
    for lang in languages + ["en"]:
        page.select_option("#pageLanguage", lang)
        expect(page.locator("html")).to_have_attribute("lang", lang)
        expect(page.locator("#sarvamJourney")).to_have_css("direction", "ltr")
        assert page.locator("#cinemaTitle").inner_text() == title
        if lang != "en":
            expect(page.locator(".welcome em")).not_to_have_text("Compare offers.")
            expect(page.locator("#request")).not_to_have_attribute("placeholder", placeholder)
        expect(page.locator("#request")).to_have_value("50 chairs")
        assert "```" not in page.locator(".brand").inner_text()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), lang
    print("PASS navigation, history, reduced motion, offline recovery and 13 languages")


def workspace(page):
    page.goto(page.url.split("#")[0])
    page.reload()
    page.click("#guideButton")
    expect(page.locator("#guide")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#guideButton")).to_be_focused()
    expect(page.locator("#mode")).to_have_value("phone")
    expect(page.locator("#status")).to_be_hidden()
    expect(page.locator("#recipientNumbers")).to_be_visible()
    expect(page.locator(".board .market")).to_be_visible()
    page.select_option("#mode", "practice")
    expect(page.locator(".board .market")).to_be_visible()
    page.click("#start")
    expect(page.locator("#requestError")).to_be_visible()
    expect(page.locator("#request")).to_be_focused()
    page.fill("#request", "Chairs")
    expect(page.locator("#count")).to_have_text("6 / 1000")
    expect(page.locator("#requestError")).to_be_hidden()
    page.focus("[name=goal][value=bargain]")
    page.keyboard.press("ArrowRight")
    expect(page.locator("[name=goal][value=quote]")).to_be_checked()
    expect(page.locator("[name=persona], [name=target], [name=ceiling], #extras")).to_have_count(0)
    page.check("[name=goal][value=availability]")
    page.select_option("#mode", "phone")
    expect(page.locator("#brief #recipientNumbers")).to_be_visible()
    expect(page.locator("#start")).to_be_disabled()
    page.select_option("#mode", "practice")
    expect(page.locator("#start")).to_be_enabled()
    expect(page.locator("#request")).to_have_value("Chairs")
    page.check("[name=goal][value=bargain]")
    for width in [320, 375, 760, 761, 768, 1024, 1440, 375]:
        page.set_viewport_size({"width": width, "height": 810})
        graphic = page.locator(".market").bounding_box()
        request = page.locator(".requestPanel").bounding_box()
        if width <= 760:
            assert graphic["y"] + graphic["height"] <= request["y"]
            assert page.locator("#voiceOutput").bounding_box()["y"] >= request["y"] + request["height"]
        else:
            assert graphic["x"] >= request["x"] + request["width"]
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert page.eval_on_selector("#start", "e => e.getBoundingClientRect().height >= 44")
    print("PASS mobile form, guide, keyboard, validation, contact modes and conditional fields")


def join(owner, index=0):
    link = owner.locator("#room article a").nth(index)
    room = owner.context.new_page()
    room.goto(link.evaluate("el => el.href"))
    room.click('[data-action="join"]')
    expect(room.locator("#reply")).to_be_visible()
    return room


def offer(room, amount, firm=False):
    room.fill("[name=total]", str(amount))
    room.locator("[name=firm]").set_checked(firm)
    with room.expect_response("**/reply"):
        room.click("#reply .primary")
    if not firm:
        expect(room.locator("[name=total]")).to_have_value("")


def clear(owner, rooms):
    owner.bring_to_front()
    owner.click('[data-action="delete"]')
    expect(owner.locator("#setup")).to_be_visible()
    for room in rooms:
        expect(room.locator("#error")).to_contain_text("Session expired")
        room.close()


def bookings(owner):
    owner.select_option("#mode", "practice")
    owner.check("[name=goal][value=bargain]")
    day = str(date.today() + timedelta(days=2))
    owner.fill("#request", f"2 split ACs, {day} 10:00-13:00, budget 2000")
    expect(owner.locator("#vendorRequest")).not_to_contain_text("2000")
    expect(owner.locator("#privateTerms")).to_contain_text("2,000")
    owner.click("#start")
    expect(owner.locator("#room article a")).to_have_count(3)
    rooms = [join(owner, i) for i in range(3)]
    reconnect(rooms[0], "[name=total]", "1800")
    for room, amount in zip(rooms, [1800, 1750, 2400]):
        offer(room, amount)
    expect(owner.locator("article .pulse")).to_have_count(3)
    for room, amount, slot in zip(rooms, [1500, 1600, 2200], ["10:30", "11:15", "12:00"]):
        offer(room, amount, True)
        room.fill("[name=slot]", slot)
        room.click("#reply .primary")
        room.click("[data-action=yes]")
    expect(owner.locator(".saving")).to_contain_text("₹300")
    owner.click("[data-action=results]")
    expect(owner.locator(".quotes")).to_be_in_viewport()
    expect(owner.locator(".quotes")).to_be_focused()
    expect(owner.locator(".quote").last).to_contain_text("Above your limit")
    owner.locator("[data-action=proof]").first.click()
    expect(owner.locator("#d0")).to_have_attribute("open", "")
    owner.locator("[data-action=book]").first.click()
    receipt = owner.locator(".receipt")
    expect(receipt).to_contain_text(day + " 10:30 IST")
    expect(rooms[0].locator(".receipt")).to_contain_text(day + " 10:30 IST")
    rooms[0].click("[data-action=reject]")
    expect(receipt).to_contain_text("declined")
    expect(receipt).to_contain_text(day + " 10:30 IST")
    owner.locator("[data-action=book]").first.click()
    rooms[1].click("[data-action=accept]")
    expect(receipt).to_contain_text("Booking confirmed")
    expect(receipt).to_contain_text(day + " 11:15 IST")
    expect(owner.locator("[data-action=book]")).to_have_count(0)
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    clear(owner, rooms)
    print("PASS three vendors, ceiling, proof, rejection, rebooking, receipt and cleanup")


def availability(owner):
    owner.select_option("#mode", "practice")
    owner.fill("#request", "Check chair stock")
    owner.check("[name=goal][value=availability]")
    owner.click("#start")
    room = join(owner)
    room.fill("[name=details]", "12 units in stock")
    room.click("#reply .primary")
    expect(owner.locator(".quotes")).to_contain_text("12 units in stock")
    owner.bring_to_front()
    owner.click("[data-action=cowork]")
    expect(owner.locator("[data-action=cowork]")).to_contain_text("Copied")
    brief = owner.evaluate("navigator.clipboard.readText()")
    assert "Vendor A: Available · 12 units in stock" in brief, brief
    assert "Vendor B: Awaiting reply" in brief and "confirmation" not in brief
    clear(owner, [room])
    print("PASS availability and Cowork clipboard")


def document(owner):
    owner.select_option("#mode", "practice")
    expect(owner.locator(".board #chooseBill")).to_be_visible()
    owner.route("**/document?*", lambda route: route.fulfill(json={"extracted": {
        "vendor_name": "Sample Office Supplies", "item_summary": "Office chair, Desk lamp",
        "total_amount_inr": 2950, "taxes_or_fees_inr": 450,
        "line_items": [{"name": "Office chair", "quantity": "2", "price_inr": 1000},
                       {"name": "Desk lamp", "quantity": "1", "price_inr": 500}]
    }}))
    owner.set_input_files("#billFile", {"name": "sample.pdf", "mimeType": "application/pdf",
                                       "buffer": b"simulated file"})
    expect(owner.locator("#billPreview")).to_contain_text("₹2,950")
    expect(owner.locator("#request")).to_have_value("Quote for 2 × Office chair, 1 × Desk lamp")
    expect(owner.locator("#privateTerms")).to_contain_text("2,655")
    owner.click("#clearBill")
    expect(owner.locator("#request")).to_have_value("")
    expect(owner.locator("#requestPreview")).to_be_hidden()
    owner.unroute("**/document?*")
    print("PASS invoice line quantities, budget default and clearing the bill")


def voice(owner):
    owner.select_option("#mode", "practice")
    expect(owner.locator("#recipientNumbers")).to_be_hidden()
    record(owner, "#dictate")
    expect(owner.locator("#detectedGoal")).to_be_visible()
    expect(owner.locator("[name=goal][value=quote]")).to_be_checked()
    expect(owner.locator("#vendorRequest")).to_contain_text("Wholesale quotation for 50 chairs")
    # Exercise the simulated live room directly now that the testing UI is gone.
    base = owner.url.split("#")[0]
    response = owner.request.post(base + "start", headers={"X-Munim": "browser"},
                                  data={"live": True, "phone": False, "brief": {
                                      "request": owner.locator("#vendorRequest").inner_text(), "goal": "quote"}})
    assert response.ok
    owner.goto(base + "#" + response.json()["owner"])
    room = join(owner)
    record(room, "#mic")
    expect(room.locator(".chat")).to_contain_text("1000")
    room.fill("[name=reply]", "हाँ")
    room.click("#reply button:not([type])")
    room.click("[data-action=yes]")
    expect(owner.locator(".saving")).to_contain_text("₹1,000")
    expect(owner.locator("[data-action=book]")).to_have_count(0)
    clear(owner, [room])
    print("PASS simulated microphone, speech transcription, unscheduled quote")


def voice_settings(page, base):
    page.goto(base)
    page.reload()
    page.fill("#request", "Draft before settings")
    sel = page.locator(".board #voiceOutput")
    expect(sel).to_be_visible()
    expect(sel).to_have_value("builtin:shubh")
    opts = sel.locator("option").evaluate_all("els => els.map(e => [e.value, e.textContent])")
    assert opts[0][0] == "builtin:shubh" and "Male" in opts[0][1], opts
    assert opts[1][0] == "builtin:priya" and "Female" in opts[1][1], opts
    assert opts[-1] == ["__create__", "+ Create a new Voice"], opts
    sel.select_option("builtin:priya")
    expect(sel).to_have_value("builtin:priya")
    sel.select_option("__create__")
    expect(page).to_have_url(base + "#settings")
    expect(page.locator("#settings")).to_be_visible()
    expect(page.locator("#setup")).to_be_hidden()
    for width in [320, 360, 768, 1280]:
        page.set_viewport_size({"width": width, "height": 800})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    page.fill("#cloneName", "Founder Voice")
    wav_bytes = b"RIFF" + (1000).to_bytes(4, "little") + b"WAVEfmt " + bytes(1000)
    page.set_input_files("#cloneFile", {"name": "sample.wav", "mimeType": "audio/wav", "buffer": wav_bytes})
    expect(page.locator("#cloneSampleAudio")).to_be_visible()
    expect(page.locator("#cloneSubmitBtn")).to_be_enabled()
    page.click("#cloneSubmitBtn")
    expect(page.locator("#cloneStatus")).to_contain_text("Founder Voice")
    expect(page.locator("#clonedVoicesList")).to_contain_text("Founder Voice")
    page.click("#useClonedBtn")
    expect(page.locator("#setup")).to_be_visible()
    expect(page.locator("#request")).to_have_value("Draft before settings")
    opts2 = sel.locator("option").evaluate_all("els => els.map(e => [e.value, e.textContent])")
    assert opts2[0][0] == "builtin:shubh"
    assert opts2[1][0] == "builtin:priya"
    assert opts2[2][0].startswith("cloned:") and "Founder Voice" in opts2[2][1], opts2
    assert opts2[-1] == ["__create__", "+ Create a new Voice"], opts2
    expect(sel).to_have_value(opts2[2][0])
    page.click("#settingsLink")
    expect(page.locator("#settings")).to_be_visible()
    page.locator('#clonedVoicesList [data-voice-action="delete"]').first.click()
    expect(page.locator("#clonedVoicesList")).not_to_contain_text("Founder Voice")
    page.set_viewport_size({"width": 375, "height": 810})
    page.click("#backHome")
    expect(sel).to_have_value("builtin:shubh")
    print("PASS voice dropdown order, + Create redirect, Settings voice cloning, selection, delete and layout")


def run(base):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(permissions=["clipboard-read", "clipboard-write"])
        # Supply a deterministic stream without an audio device or microphone access.
        context.add_init_script("""if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
            const audio = new AudioContext()
            const source = audio.createOscillator()
            const output = audio.createMediaStreamDestination()
            source.connect(output)
            source.start()
            await audio.resume()
            const track = output.stream.getAudioTracks()[0]
            const stop = track.stop.bind(track)
            track.stop = () => { stop(); source.stop(); audio.close() }
            return output.stream
        }""")
        context.set_default_timeout(8000)
        errors = []
        context.on("weberror", lambda event: errors.append(str(event.error)))
        owner = context.new_page()
        owner.on("dialog", lambda dialog: dialog.accept())
        for test in [lambda page: navigation(page, base), workspace, lambda page: voice_settings(page, base), bookings, availability, document, voice]:
            test(owner)
            assert not errors, errors
        browser.close()


if __name__ == "__main__":
    env = dict(os.environ, HOST="127.0.0.1", PORT="0", VOICE_CALLBACK_PORT="0",
               SARVAM_API_KEY="test-only")
    with subprocess.Popen(["node", "--import", "./tests/fixtures/voice.js", "src/server.js"],
                          cwd=ROOT, env=env, stdout=subprocess.PIPE) as server:
        try:
            address = re.search(rb"http://127\.0\.0\.1:\d+", server.stdout.readline())
            assert address, "Server failed to start"
            run(address.group().decode() + "/")
        finally:
            server.terminate()
