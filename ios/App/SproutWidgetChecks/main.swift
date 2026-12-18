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

print("WidgetLogic checks passed")
