import WidgetKit
import SwiftUI
import Security

/// Storage layout shared with App/WidgetStorePlugin.swift (which duplicates these constants); keep both in sync.
enum WidgetStorage {
    static let groupId = "group.com.sprouttrack.app"
    static let configKey = "widget.config"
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

struct HttpError: Error { let status: Int }

/// Mirrors android WidgetApi.java. Each GET has a 3 s request timeout; the whole fetch has a 7 s deadline.
enum WidgetApi {
    static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 3
        c.timeoutIntervalForResource = 7
        return URLSession(configuration: c)
    }()

    static func get(_ cfg: WidgetConfig, key: String, path: String) async throws -> Data {
        let base = cfg.baseUrl.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        guard let url = URL(string: base + "/api/hooks/v1/babies/\(cfg.babyId)" + path) else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw HttpError(status: code) }
        return data
    }

    static func status(_ cfg: WidgetConfig, key: String) async throws -> Data {
        let tz = TimeZone.current.identifier.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return try await get(cfg, key: key, path: "/status?timezone=\(tz)")
    }

    static func latestMeasurements(_ cfg: WidgetConfig, key: String) async throws -> Data {
        try await get(cfg, key: key, path: "/measurements/latest")
    }
}

struct SproutEntry: TimelineEntry {
    let date: Date
    let babyName: String
    let state: WidgetState?
    let message: String?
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
        func msg(_ text: String, _ name: String = "") -> Timeline<SproutEntry> {
            Timeline(entries: [SproutEntry(date: now, babyName: name, state: nil, message: text)], policy: .after(next))
        }
        let d = WidgetStorage.defaults
        guard let data = d.data(forKey: WidgetStorage.configKey),
              var cfg = try? JSONDecoder().decode(WidgetConfig.self, from: data),
              let key = WidgetStorage.readKey(), !cfg.baseUrl.isEmpty, !cfg.babyId.isEmpty
        else { return msg("Open Sprout Track to set up") }
        if cfg.invalid == true { return msg("Open Sprout Track to sign in") }

        do {
            // Measurements run in parallel; a failure just means no temperature this render.
            let c = cfg
            async let measure = try? WidgetApi.latestMeasurements(c, key: key)
            let status = try await WidgetApi.status(cfg, key: key)
            let m = await measure
            _ = try WidgetState.from(status: status, latest: m, fetchedAt: now, now: now) // validate before caching
            d.set(status, forKey: WidgetStorage.cacheStatus)
            d.set(m, forKey: WidgetStorage.cacheMeasure) // nil removes the old one
            d.set(now, forKey: WidgetStorage.cacheAt)
        } catch let e as HttpError where e.status == 401 {
            cfg.invalid = true
            d.set(try? JSONEncoder().encode(cfg), forKey: WidgetStorage.configKey)
            return msg("Open Sprout Track to sign in")
        } catch {
            // fall through to the cached state
        }

        guard let cached = d.data(forKey: WidgetStorage.cacheStatus), let at = d.object(forKey: WidgetStorage.cacheAt) as? Date
        else { return msg("No data yet", cfg.babyName) }
        let measureData = d.data(forKey: WidgetStorage.cacheMeasure)
        func entry(_ when: Date) -> SproutEntry? {
            guard let s = try? WidgetState.from(status: cached, latest: measureData, fetchedAt: at, now: when) else { return nil }
            return SproutEntry(date: when, babyName: cfg.babyName, state: s, message: nil)
        }
        guard let first = entry(now) else { return msg("No data yet", cfg.babyName) }
        var entries = [first]
        let staleAt = at.addingTimeInterval(WidgetState.staleInterval + 1)
        if staleAt > now, let e = entry(staleAt) { entries.append(e) }
        return Timeline(entries: entries, policy: .after(next))
    }
}

struct SproutWidgetEntryView: View {
    let entry: SproutEntry

    private static let normal = Color(red: 0x1F / 255, green: 0x29 / 255, blue: 0x37 / 255)
    private static let overdue = Color(red: 0xB4 / 255, green: 0x53 / 255, blue: 0x09 / 255)

    var body: some View {
        if let s = entry.state { content(s) } else {
            Text(entry.message ?? "").font(.subheadline).multilineTextAlignment(.center).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func content(_ s: WidgetState) -> some View {
        let color = s.stale ? Color.gray : Self.normal
        let feedColor = s.stale ? Color.gray : (s.feedOverdue ? Self.overdue : Self.normal)
        let since = s.feedActive ? s.activeStart : s.lastFeedAt
        var label = s.feedActive ? "Feeding" : "Last feed"
        if s.feedActive {
            if s.activeSide == "LEFT" { label += " L" } else if s.activeSide == "RIGHT" { label += " R" }
        } else if let n = s.nextSide { label += " · next \(n)" }

        return VStack(alignment: .leading, spacing: 4) {
            Text(entry.babyName).font(.headline).foregroundColor(color)
            if let since = since {
                Text(label).font(.caption).foregroundColor(feedColor)
                Text(since, style: .timer).font(.title.monospacedDigit()).foregroundColor(feedColor)
            } else {
                Text("No feed logged").font(.caption).foregroundColor(feedColor)
            }
            Text("Wet \(s.wetToday) · Dirty \(s.dirtyToday)").font(.subheadline).foregroundColor(color)
            if let t = s.tempText { Text(t).font(.subheadline).foregroundColor(color) }
            if s.stale { Text(s.staleText).font(.caption2).foregroundColor(.gray) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

struct SproutWidget: Widget {
    let kind: String = "SproutWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: Provider()) { entry in
            SproutWidgetEntryView(entry: entry)
                .widgetURL(URL(string: "sprouttrack://"))
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Sprout Track")
        .description("Last feed, diapers and temperature")
        .supportedFamilies([.systemMedium])
    }
}
