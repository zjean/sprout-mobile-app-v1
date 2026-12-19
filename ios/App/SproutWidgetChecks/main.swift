// Assert-based checks for WidgetLogic.swift (no XCTest target in this project).
// Not part of any Xcode target. Run:
//   swiftc ios/App/SproutWidget/WidgetLogic.swift ios/App/SproutWidgetChecks/main.swift -o /tmp/widgetchecks && /tmp/widgetchecks
import Foundation

let now = Date(timeIntervalSince1970: 1_800_000_000)
let noTemp = Data("{\"data\":{\"measurements\":{\"TEMPERATURE\":null}}}".utf8)

func status(feed: String, diapers: String, overdue: Bool, active: String) -> Data {
    Data(("{\"success\":true,\"data\":{\"baby\":{\"firstName\":\"Mila\"},"
        + "\"lastActivities\":{\"feed\":\(feed),\"diaper\":null},"
        + "\"activeFeed\":\(active),"
        + "\"dailyCounts\":{\"diapersByType\":\(diapers)},"
        + "\"warnings\":{\"feedOverdue\":\(overdue)}}}").utf8)
}
func feed(_ type: String, _ side: String) -> String {
    "{\"time\":\"2027-01-15T08:00:00.000Z\",\"type\":\"\(type)\",\"side\":\(side)}"
}
func from(_ s: Data, _ m: Data?, fetchedAt: Date) -> WidgetState {
    try! WidgetState.from(status: s, latest: m, fetchedAt: fetchedAt, now: now)
}
let empty = status(feed: "null", diapers: "{}", overdue: false, active: "null")

assert(from(status(feed: feed("BREAST", "\"LEFT\""), diapers: "{}", overdue: false, active: "null"), noTemp, fetchedAt: now).nextSide == "R")
assert(from(status(feed: feed("BREAST", "\"RIGHT\""), diapers: "{}", overdue: false, active: "null"), noTemp, fetchedAt: now).nextSide == "L")
assert(from(status(feed: feed("BOTTLE", "null"), diapers: "{}", overdue: false, active: "null"), noTemp, fetchedAt: now).nextSide == nil)

let counts = from(status(feed: "null", diapers: "{\"WET\":2,\"DIRTY\":1,\"BOTH\":3}", overdue: false, active: "null"), noTemp, fetchedAt: now)
assert(counts.wetToday == 5 && counts.dirtyToday == 4 && counts.lastFeedAt == nil)

let overdue = from(status(feed: feed("BOTTLE", "null"), diapers: "{}", overdue: true, active: "null"), noTemp, fetchedAt: now)
assert(overdue.lastFeedAt == Date(timeIntervalSince1970: 1_800_000_000))
assert(overdue.feedOverdue)

let activeFeed = from(status(feed: "null", diapers: "{}", overdue: false,
    active: "{\"sessionStartTime\":\"2027-01-15T08:00:00.000Z\",\"activeSide\":\"LEFT\"}"), noTemp, fetchedAt: now)
assert(activeFeed.feedActive && activeFeed.activeSide == "LEFT" && activeFeed.activeStart == overdue.lastFeedAt)

assert(from(empty, noTemp, fetchedAt: now.addingTimeInterval(-3600.001)).stale)
assert(!from(empty, noTemp, fetchedAt: now.addingTimeInterval(-59 * 60)).stale)
assert(from(empty, noTemp, fetchedAt: now.addingTimeInterval(-7200)).staleText == "synced 2h ago")
assert(from(empty, noTemp, fetchedAt: now.addingTimeInterval(-5 * 60)).staleText == "synced 5m ago")

assert(from(empty, noTemp, fetchedAt: now).tempText == nil)
assert(from(empty, nil, fetchedAt: now).tempText == nil)
let m = Data("{\"data\":{\"measurements\":{\"TEMPERATURE\":{\"value\":37.4,\"unit\":\"°C\",\"time\":\"2027-01-15T03:12:00.000Z\"}}}}".utf8)
assert(from(empty, m, fetchedAt: now).tempText!.hasPrefix("37.4° · "))

assert((try? WidgetState.from(status: Data("nope".utf8), latest: nil, fetchedAt: now, now: now)) == nil)


// MARK: Actions (mirrors ActionsTest)
func json(_ s: String) -> [String: Any] { try! JSONSerialization.jsonObject(with: Data(s.utf8)) as! [String: Any] }
let tap = Date(timeIntervalSince1970: 1_766_000_000.123)
let wet = json(Actions.body("WET", activeSide: nil, tap: tap, caretakerName: nil))
assert(wet["type"] as? String == "diaper" && wet["diaperType"] as? String == "WET")
assert(wet["time"] as? String == Actions.iso(tap) && Actions.iso(tap).hasSuffix(".123Z"))
assert(WidgetState.parseIso(wet["time"] as! String) == tap)
assert(wet["caretakerName"] == nil && wet["externalId"] == nil)
assert(json(Actions.body("DIRTY", activeSide: nil, tap: tap, caretakerName: "Ann"))["caretakerName"] as? String == "Ann")
assert(json(Actions.body("DIRTY", activeSide: nil, tap: tap, caretakerName: nil))["diaperType"] as? String == "DIRTY")
let fl = json(Actions.body("FEED_L", activeSide: nil, tap: tap, caretakerName: nil))
assert(fl["action"] as? String == "start" && fl["side"] as? String == "LEFT" && fl["time"] == nil)
assert(json(Actions.body("FEED_R", activeSide: nil, tap: tap, caretakerName: nil))["side"] as? String == "RIGHT")
assert(json(Actions.body("SWITCH", activeSide: "LEFT", tap: tap, caretakerName: nil))["side"] as? String == "RIGHT")
assert(json(Actions.body("SWITCH", activeSide: "RIGHT", tap: tap, caretakerName: nil))["side"] as? String == "LEFT")
let stop = json(Actions.body("STOP", activeSide: "LEFT", tap: tap, caretakerName: "Ann"))
assert(stop["action"] as? String == "end" && stop["feedType"] as? String == "BREAST" && stop["externalId"] == nil && stop["caretakerName"] == nil)
assert(Actions.isDiaper("WET") && !Actions.isDiaper("STOP"))

// Debounce: claim() checks and writes atomically
let dd = UserDefaults(suiteName: "widgetchecks")!
dd.removePersistentDomain(forName: "widgetchecks")
let t0 = Date(timeIntervalSince1970: 1000)
assert(Debounce.claim(dd, action: "WET", now: t0))
assert(!Debounce.claim(dd, action: "WET", now: t0.addingTimeInterval(4.999)))
assert(Debounce.claim(dd, action: "DIRTY", now: t0.addingTimeInterval(4.999)))
assert(Debounce.claim(dd, action: "WET", now: t0.addingTimeInterval(10.5)))
dd.removePersistentDomain(forName: "widgetchecks")
assert(Debounce.claim(dd, action: "WET", now: t0))
assert(Debounce.claim(dd, action: "WET", now: t0.addingTimeInterval(5.001)))

// MARK: Outbox (mirrors OutboxTest)
let far = Date.distantFuture
func box(_ baby: String) -> Outbox {
    dd.removePersistentDomain(forName: "widgetchecks")
    let o = Outbox(dd)
    o.add(Outbox.Entry(id: "id-1", baseUrl: "http://x", babyId: baby, body: "{\"type\":\"diaper\"}"))
    return o
}
func flush(_ o: Outbox, baby: String = "baby1", deadline: Date = far, _ post: @escaping (String, String) async throws -> Void) async -> Outbox.FlushResult {
    await o.flush(baseUrl: "http://x", babyId: baby, deadline: deadline, post: post)
}
struct Down: Error {}

let o1 = box("baby1")
var ids: [String] = []
let r1 = await flush(o1) { _, id in ids.append(id); throw Down() }
assert(r1.remaining == 1 && r1.dropped == 0)
_ = await flush(o1) { _, id in ids.append(id); }
assert(ids == ["id-1", "id-1"] && o1.size() == 0)

let r2 = await flush(box("baby1")) { _, _ in throw HttpError(status: 400) }
assert(r2.remaining == 0 && r2.dropped == 1)

for code in [401, 409, 429, 500] {
    let r = await flush(box("baby1")) { _, _ in throw HttpError(status: code) }
    assert(r.remaining == 1 && r.dropped == 0, "\(code)")
}
let r3 = await flush(box("other")) { _, _ in fatalError("must not post") }
assert(r3.dropped == 1 && r3.remaining == 0 && r3.sent == 0)
let r4 = await flush(box("baby1"), deadline: Date(timeIntervalSince1970: 0)) { _, _ in fatalError("must not post") }
assert(r4.remaining == 1)
let r5 = await flush(box("baby1")) { _, _ in }
assert(r5.sent == 1 && r5.remaining == 0)

// submit: queued before the post, removed on success / non-retryable, kept on retryable; double remove is harmless
func entry1() -> Outbox.Entry { Outbox.Entry(id: "s-1", baseUrl: "http://x", babyId: "baby1", body: "{}") }
dd.removePersistentDomain(forName: "widgetchecks")
let sb = Outbox(dd)
var sizeDuringPost = -1
let s1 = await sb.submit(entry1()) { _, _ in sizeDuringPost = sb.size() }
assert(s1 == .sent && sizeDuringPost == 1 && sb.size() == 0)
let s2 = await sb.submit(entry1()) { _, _ in throw Down() }
assert(s2 == .queued && sb.size() == 1)
let s3 = await sb.submit(entry1()) { _, _ in throw HttpError(status: 409) }
assert(s3 == .queued)
dd.removePersistentDomain(forName: "widgetchecks")
// a concurrent flush finishes the same entry while the intent is still posting
_ = await sb.submit(entry1()) { _, _ in _ = await flush(sb) { _, _ in } ; throw HttpError(status: 400) }
assert(sb.size() == 0)
dd.removePersistentDomain(forName: "widgetchecks")
let s4 = await sb.submit(entry1()) { _, _ in throw HttpError(status: 400) }
assert(s4 == .dropped && sb.size() == 0)
dd.removePersistentDomain(forName: "widgetchecks")

print("WidgetLogic checks passed")
