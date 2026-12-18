import Foundation

/// View model for the status widget. Foundation only, so the check program
/// (ios/App/SproutWidgetChecks/main.swift) can compile it without WidgetKit.
/// Mirrors android WidgetState.java.
struct WidgetState {
    static let staleInterval: TimeInterval = 3600

    var lastFeedAt: Date?
    var nextSide: String?
    var feedActive = false
    var activeSide: String?
    var activeStart: Date?
    var wetToday = 0
    var dirtyToday = 0
    var feedOverdue = false
    var tempText: String?
    var stale = false
    var staleText = ""

    struct BadStatus: Error {}

    /// `latest` may be nil (fetch failed or not cached). Throws BadStatus on malformed status JSON.
    static func from(status: Data, latest: Data?, fetchedAt: Date, now: Date) throws -> WidgetState {
        guard let root = try? JSONSerialization.jsonObject(with: status) as? [String: Any],
              let data = root["data"] as? [String: Any],
              let last = data["lastActivities"] as? [String: Any],
              let counts = data["dailyCounts"] as? [String: Any],
              let warnings = data["warnings"] as? [String: Any]
        else { throw BadStatus() }

        var s = WidgetState()
        if let feed = last["feed"] as? [String: Any] {
            guard let t = feed["time"] as? String, let d = parseIso(t) else { throw BadStatus() }
            s.lastFeedAt = d
            if feed["type"] as? String == "BREAST" {
                switch feed["side"] as? String {
                case "LEFT": s.nextSide = "R"
                case "RIGHT": s.nextSide = "L"
                default: break
                }
            }
        }
        if let active = data["activeFeed"] as? [String: Any] {
            guard let t = active["sessionStartTime"] as? String, let d = parseIso(t) else { throw BadStatus() }
            s.feedActive = true
            s.activeSide = active["activeSide"] as? String
            s.activeStart = d
        }
        if let d = counts["diapersByType"] as? [String: Any] {
            let wet = d["WET"] as? Int ?? 0, dirty = d["DIRTY"] as? Int ?? 0, both = d["BOTH"] as? Int ?? 0
            s.wetToday = wet + both
            s.dirtyToday = dirty + both
        }
        s.feedOverdue = warnings["feedOverdue"] as? Bool ?? false
        s.tempText = tempText(latest)

        let age = now.timeIntervalSince(fetchedAt)
        s.stale = age > staleInterval
        let mins = Int(age / 60)
        s.staleText = mins >= 60 ? "synced \(mins / 60)h ago" : "synced \(mins)m ago"
        return s
    }

    private static func tempText(_ json: Data?) -> String? {
        guard let json,
              let root = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let m = (root["data"] as? [String: Any])?["measurements"] as? [String: Any],
              let t = m["TEMPERATURE"] as? [String: Any],
              let value = t["value"] as? Double,
              let time = t["time"] as? String, let d = parseIso(time)
        else { return nil }
        let hm = DateFormatter() // device timezone
        hm.locale = Locale(identifier: "en_US_POSIX")
        hm.dateFormat = "HH:mm"
        return "\(value)° · \(hm.string(from: d))"
    }

    static func parseIso(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso)
    }
}
