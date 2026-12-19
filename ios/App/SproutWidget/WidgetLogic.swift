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
        s.staleText = mins >= 60 ? String(localized: "synced \(mins / 60)h ago") : String(localized: "synced \(mins)m ago")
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

struct HttpError: Error { let status: Int }

/// Request bodies for the quick-entry buttons. Mirrors android Actions.java.
enum Actions {
    static let debounce: TimeInterval = 5

    static func iso(_ d: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds] // UTC, "...:00.000Z"
        return f.string(from: d)
    }

    static func isDiaper(_ action: String) -> Bool { action == "WET" || action == "DIRTY" }

    /// activeSide ("LEFT"/"RIGHT") is only used by SWITCH. caretakerName is only sent on diapers, when non-nil.
    static func body(_ action: String, activeSide: String?, tap: Date, caretakerName: String?) -> String {
        var o: [String: Any]
        switch action {
        case "WET", "DIRTY":
            o = ["type": "diaper", "diaperType": action, "time": iso(tap)]
            if let n = caretakerName { o["caretakerName"] = n }
        case "FEED_L": o = feed("start"); o["side"] = "LEFT"
        case "FEED_R": o = feed("start"); o["side"] = "RIGHT"
        case "SWITCH": o = feed("switch"); o["side"] = activeSide == "LEFT" ? "RIGHT" : "LEFT"
        case "STOP": o = feed("end")
        default: preconditionFailure("unknown action \(action)")
        }
        return String(data: try! JSONSerialization.data(withJSONObject: o, options: .sortedKeys), encoding: .utf8)!
    }

    private static func feed(_ action: String) -> [String: Any] { ["type": "feed", "feedType": "BREAST", "action": action] }
}

/// Ignores the same action within 5 s. The check and the write happen under one lock (intents can run concurrently).
enum Debounce {
    private static let lock = NSLock()

    static func claim(_ d: UserDefaults, action: String, now: Date) -> Bool {
        lock.withLock {
            if d.string(forKey: "widget.lastAction") == action,
               let at = d.object(forKey: "widget.lastActionAt") as? Date, now.timeIntervalSince(at) < Actions.debounce { return false }
            d.set(action, forKey: "widget.lastAction")
            d.set(now, forKey: "widget.lastActionAt")
            return true
        }
    }
}

/// Offline queue of diaper entries in App Group defaults. Mirrors android Outbox.java.
final class Outbox {
    struct Entry: Codable { let id, baseUrl, babyId, body: String }
    struct FlushResult { let sent, dropped, remaining: Int }

    static let key = "widget.outbox"
    // One lock for the process: intents add while timeline builds flush.
    private static let lock = NSLock()
    private let d: UserDefaults

    init(_ d: UserDefaults) { self.d = d }

    /// 401, 409 (EXTERNAL_ID_IN_PROGRESS: the next flush gets the duplicate 200), 429, 5xx and network errors are worth retrying.
    static func retryable(_ e: Error) -> Bool {
        guard let h = e as? HttpError else { return true }
        return h.status == 401 || h.status == 409 || h.status == 429 || h.status >= 500
    }

    func add(_ e: Entry) { Self.lock.withLock { save(load() + [e]) } }
    func size() -> Int { Self.lock.withLock { load().count } }

    /// Posts queued entries in order; stops at the first one that must be retried or once `deadline` has passed.
    /// `post(body, externalId)` throws on failure.
    func flush(baseUrl: String, babyId: String, deadline: Date, post: (String, String) async throws -> Void) async -> FlushResult {
        var sent = 0, dropped = 0
        for e in Self.lock.withLock({ load() }) {
            if Date() >= deadline { break }
            if e.baseUrl != baseUrl || e.babyId != babyId { remove(e.id); dropped += 1; continue }
            do {
                try await post(e.body, e.id)
                remove(e.id); sent += 1
            } catch {
                if Self.retryable(error) { break }
                remove(e.id); dropped += 1
            }
        }
        return FlushResult(sent: sent, dropped: dropped, remaining: size())
    }

    enum Submit { case sent, queued, dropped }

    /// Queue first, then post, so a diaper survives the process being killed mid-request. remove(id) is idempotent,
    /// so a concurrent flush posting the same entry (same externalId: duplicate 200 or 409) is harmless.
    func submit(_ e: Entry, post: (String, String) async throws -> Void) async -> Submit {
        add(e)
        do {
            try await post(e.body, e.id)
            remove(e.id)
            return .sent
        } catch {
            if Self.retryable(error) { return .queued }
            remove(e.id)
            return .dropped
        }
    }

    private func remove(_ id: String) { Self.lock.withLock { save(load().filter { $0.id != id }) } }
    private func load() -> [Entry] { d.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? [] }
    private func save(_ a: [Entry]) { d.set(try? JSONEncoder().encode(a), forKey: Self.key) }
}
