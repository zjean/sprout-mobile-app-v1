import WidgetKit
import SwiftUI
import Security
import AppIntents

/// Storage layout shared with App/WidgetStorePlugin.swift (which duplicates these constants); keep both in sync.
enum WidgetStorage {
    static let groupId = "group.com.sprouttrack.app"
    static let configKey = "widget.config"
    static let confirmText = "widget.confirmText", confirmUntil = "widget.confirmUntil"
    static let cacheStatus = "widget.cacheStatus", cacheMeasure = "widget.cacheMeasure", cacheAt = "widget.cacheAt"
    static let keychainService = "com.sprouttrack.app.widget", keychainAccount = "key"

    static var defaults: UserDefaults { UserDefaults(suiteName: groupId) ?? .standard }

    static func readKey() -> String? {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecReturnData as String: true,
        ]
        if let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String {
            q[kSecAttrAccessGroup as String] = prefix + "com.sprouttrack.app.shared"
        }
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
}

/// Stored config, minus the key (which lives in the Keychain).
struct WidgetConfig: Codable {
    var serverId: String, baseUrl: String, babyId: String, babyName: String
    var caretakerName: String?
    var invalid: Bool?
}

/// Mirrors android WidgetApi.java. Each GET has a 3 s request timeout; the whole fetch has a 7 s deadline.
enum WidgetApi {
    static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 3
        c.timeoutIntervalForResource = 7
        return URLSession(configuration: c)
    }()

    /// Per-request timeout is 3 s, capped by what is left of the caller's overall deadline.
    static func send(_ cfg: WidgetConfig, key: String, path: String, method: String = "GET", body: Data? = nil, deadline: Date) async throws -> Data {
        let base = cfg.baseUrl.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        guard let url = URL(string: base + "/api/hooks/v1/babies/\(cfg.babyId)" + path) else { throw URLError(.badURL) }
        let budget = min(3, deadline.timeIntervalSinceNow)
        if budget <= 0 { throw URLError(.timedOut) }
        var req = URLRequest(url: url, timeoutInterval: budget)
        req.httpMethod = method
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        if let body { req.httpBody = body; req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw HttpError(status: code) }
        return data
    }

    static func status(_ cfg: WidgetConfig, key: String, deadline: Date) async throws -> Data {
        let tz = TimeZone.current.identifier.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return try await send(cfg, key: key, path: "/status?timezone=\(tz)", deadline: deadline)
    }

    static func latestMeasurements(_ cfg: WidgetConfig, key: String, deadline: Date) async throws -> Data {
        try await send(cfg, key: key, path: "/measurements/latest", deadline: deadline)
    }

    /// Quick entry. The server dedupes completed entries on the body's externalId; nil omits it (the server rejects it on timer actions).
    static func postActivity(_ cfg: WidgetConfig, key: String, body: String, externalId: String?, deadline: Date) async throws {
        var o = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any] ?? [:]
        if let externalId { o["externalId"] = externalId }
        _ = try await send(cfg, key: key, path: "/activities", method: "POST", body: try JSONSerialization.data(withJSONObject: o), deadline: deadline)
    }

    /// Config + key, nil when not set up or signed out.
    static func load() -> (cfg: WidgetConfig, key: String)? {
        guard let data = WidgetStorage.defaults.data(forKey: WidgetStorage.configKey),
              let cfg = try? JSONDecoder().decode(WidgetConfig.self, from: data),
              let key = WidgetStorage.readKey(), !cfg.baseUrl.isEmpty, !cfg.babyId.isEmpty
        else { return nil }
        return (cfg, key)
    }
}

struct SproutEntry: TimelineEntry {
    let date: Date
    let babyName: String
    let state: WidgetState?
    let message: String?
    var status: String? = nil // dropped notice > timed confirmation > waiting count
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> SproutEntry {
        SproutEntry(date: Date(), babyName: "", state: nil, message: "Sprout Track")
    }

    func getSnapshot(in context: Context, completion: @escaping (SproutEntry) -> Void) {
        completion(placeholder(in: context))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SproutEntry>) -> Void) {
        Task { completion(await build()) }
    }

    private func build() async -> Timeline<SproutEntry> {
        let now = Date()
        let next = Date(timeIntervalSinceNow: 30 * 60)
        func msg(_ text: String.LocalizationValue, _ name: String = "") -> Timeline<SproutEntry> {
            Timeline(entries: [SproutEntry(date: now, babyName: name, state: nil, message: String(localized: text))], policy: .after(next))
        }
        let d = WidgetStorage.defaults
        guard var (cfg, key) = WidgetApi.load() else { return msg("Open Sprout Track to set up") }
        if cfg.invalid == true { return msg("Open Sprout Track and sign in again") }

        let deadline = now.addingTimeInterval(7) // one overall budget for the flush and the status fetch
        let outbox = Outbox(d)
        let c = cfg, k = key
        let dropped = await outbox.flush(baseUrl: c.baseUrl, babyId: c.babyId, deadline: deadline) { body, id in
            try await WidgetApi.postActivity(c, key: k, body: body, externalId: id, deadline: deadline)
        }.dropped

        do {
            // Measurements run in parallel; a failure just means no temperature this render.
            async let measure = try? WidgetApi.latestMeasurements(c, key: k, deadline: deadline)
            let status = try await WidgetApi.status(c, key: k, deadline: deadline)
            let m = await measure
            _ = try WidgetState.from(status: status, latest: m, fetchedAt: now, now: now) // validate before caching
            d.set(status, forKey: WidgetStorage.cacheStatus)
            d.set(m, forKey: WidgetStorage.cacheMeasure) // nil removes the old one
            d.set(now, forKey: WidgetStorage.cacheAt)
        } catch let e as HttpError where e.status == 401 {
            cfg.invalid = true
            d.set(try? JSONEncoder().encode(cfg), forKey: WidgetStorage.configKey)
            return msg("Open Sprout Track and sign in again")
        } catch {
            // fall through to the cached state
        }

        guard let cached = d.data(forKey: WidgetStorage.cacheStatus), let at = d.object(forKey: WidgetStorage.cacheAt) as? Date
        else { return msg("No data yet", cfg.babyName) }
        let measureData = d.data(forKey: WidgetStorage.cacheMeasure)
        let waiting = outbox.size()
        let confirmUntil = d.object(forKey: WidgetStorage.confirmUntil) as? Date ?? .distantPast
        let confirm = confirmUntil > now ? d.string(forKey: WidgetStorage.confirmText) : nil
        func entry(_ when: Date, _ status: String?) -> SproutEntry? {
            guard let s = try? WidgetState.from(status: cached, latest: measureData, fetchedAt: at, now: when) else { return nil }
            return SproutEntry(date: when, babyName: cfg.babyName, state: s, message: nil, status: status)
        }
        let waitingText = waiting > 0 ? String(localized: "⏳ \(waiting) waiting") : nil
        let shown = dropped > 0 ? String(localized: "\(dropped) entries not saved") : confirm ?? waitingText
        guard let first = entry(now, shown) else { return msg("No data yet", cfg.babyName) }
        var entries = [first]
        // The dropped notice shows once; the confirmation lasts until confirmUntil.
        let clearAt = dropped > 0 ? now.addingTimeInterval(10) : (confirm != nil ? confirmUntil : nil)
        if let clearAt, let e = entry(clearAt, waitingText) { entries.append(e) }
        let staleAt = at.addingTimeInterval(WidgetState.staleInterval + 1)
        if staleAt > now, let e = entry(staleAt, waitingText) { entries.append(e) }
        return Timeline(entries: entries.sorted { $0.date < $1.date }, policy: .after(next))
    }
}

struct SproutWidgetEntryView: View {
    let entry: SproutEntry

    // v1 storybook palette: ink, apricot, card, line
    static let normal = Color(red: 0x26 / 255, green: 0x38 / 255, blue: 0x2F / 255)
    private static let overdue = Color(red: 0xC2 / 255, green: 0x69 / 255, blue: 0x1E / 255)
    private static let card = Color(red: 0xFF / 255, green: 0xFD / 255, blue: 0xF6 / 255)
    private static let line = Color(red: 0xDD / 255, green: 0xD2 / 255, blue: 0xB8 / 255)

    var body: some View {
        if let s = entry.state { content(s) } else {
            Text(entry.message ?? "").font(.subheadline).multilineTextAlignment(.center).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func content(_ s: WidgetState) -> some View {
        let color = s.stale ? Color.gray : Self.normal
        let feedColor = s.stale ? Color.gray : (s.feedOverdue ? Self.overdue : Self.normal)
        let since = s.feedActive ? s.activeStart : s.lastFeedAt
        var label = s.feedActive ? String(localized: "Feeding") : String(localized: "Last feed")
        if s.feedActive {
            if s.activeSide == "LEFT" { label += " L" } else if s.activeSide == "RIGHT" { label += " R" }
        } else if let n = s.nextSide { label += " · " + String(localized: "next \(n)") }

        let info = VStack(alignment: .leading, spacing: 3) {
            Text(entry.babyName).font(.headline).foregroundColor(color)
            if let since = since {
                Text(label).font(.caption).foregroundColor(feedColor).lineLimit(1).minimumScaleFactor(0.7)
                Text(since, style: .timer).font(.title.monospacedDigit()).foregroundColor(feedColor)
            } else {
                Text("No feed logged").font(.caption).foregroundColor(feedColor)
            }
            Text("Wet \(s.wetToday) · Dirty \(s.dirtyToday)").font(.subheadline).foregroundColor(color)
            if let t = s.tempText { Text(t).font(.subheadline).foregroundColor(color) }
            if let t = entry.status { Text(t).font(.caption.bold()).foregroundColor(color) }
            else if s.stale { Text(s.staleText).font(.caption2).foregroundColor(.gray) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)

        return HStack(spacing: 8) {
            info
            VStack(spacing: 6) {
                HStack(spacing: 6) { button("Wet", "WET", "WidgetDiaper"); button("Dirty", "DIRTY", "WidgetDiaper") }
                HStack(spacing: 6) {
                    if s.feedActive { button("Switch", "SWITCH", s.activeSide == "LEFT" ? "WidgetFeedR" : "WidgetFeedL"); button("Stop", "STOP", nil) }
                    else { button("Feed L", "FEED_L", "WidgetFeedL"); button("Feed R", "FEED_R", "WidgetFeedR") }
                }
            }
            .frame(width: 150)
        }
    }

    private func button(_ title: LocalizedStringKey, _ action: String, _ icon: String?) -> some View {
        Button(intent: LogActionIntent(action: action)) {
            VStack(spacing: 2) {
                if let icon { Image(icon).resizable().scaledToFit().frame(width: 30, height: 30) }
                Text(title).font(.caption.bold()).foregroundColor(Self.normal).lineLimit(1).minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Self.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Self.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

struct SproutWidget: Widget {
    let kind: String = "SproutWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: Provider()) { entry in
            SproutWidgetEntryView(entry: entry)
                .containerBackground(Color(red: 0xF7 / 255, green: 0xF1 / 255, blue: 0xE2 / 255), for: .widget)
        }
        .configurationDisplayName("Sprout Track")
        .description("Last feed, diapers and temperature")
        .supportedFamilies([.systemMedium])
    }
}
