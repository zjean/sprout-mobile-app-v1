import AppIntents
import WidgetKit

/// A quick-entry button. Mirrors android WidgetActionReceiver.java.
/// action: WET | DIRTY | FEED_L | FEED_R | SWITCH | STOP
struct LogActionIntent: AppIntent {
    static let title: LocalizedStringResource = "Log activity"
    static let isDiscoverable = false

    @Parameter(title: "Action") var action: String

    init() {}
    init(action: String) { self.action = action }

    func perform() async throws -> some IntentResult {
        await Self.handle(action)
        WidgetCenter.shared.reloadTimelines(ofKind: "SproutWidget")
        return .result()
    }

    private static func handle(_ action: String) async {
        let d = WidgetStorage.defaults
        let now = Date()
        guard let (cfg, key) = WidgetApi.load(), cfg.invalid != true,
              Debounce.claim(d, action: action, now: now) else { return }
        let deadline = now.addingTimeInterval(7)
        var confirm: String?

        if Actions.isDiaper(action) {
            let id = UUID().uuidString // externalId: a retry of this tap can never add a second diaper
            let body = Actions.body(action, activeSide: nil, tap: now, caretakerName: cfg.caretakerName)
            let entry = Outbox.Entry(id: id, baseUrl: cfg.baseUrl, babyId: cfg.babyId, body: body)
            switch await Outbox(d).submit(entry, post: { b, i in
                try await WidgetApi.postActivity(cfg, key: key, body: b, externalId: i, deadline: deadline)
            }) {
            case .sent:
                let hm = DateFormatter()
                hm.locale = Locale(identifier: "en_US_POSIX")
                hm.dateFormat = "HH:mm"
                confirm = "✓ \(action == "WET" ? String(localized: "Wet") : String(localized: "Dirty")) \(hm.string(from: now))"
            case .queued: break
            case .dropped: confirm = String(localized: "Not saved")
            }
        } else {
            var side: String?
            if action == "SWITCH", let cached = d.data(forKey: WidgetStorage.cacheStatus) { // the other side than the one running
                side = (try? WidgetState.from(status: cached, latest: nil, fetchedAt: now, now: now))?.activeSide
            }
            do {
                // Timer actions carry no externalId (the server rejects it) and are never queued.
                try await WidgetApi.postActivity(cfg, key: key, body: Actions.body(action, activeSide: side, tap: now, caretakerName: nil),
                                                 externalId: nil, deadline: deadline)
            } catch {
                // 409 (a feed is already running) just refreshes; anything else is shown.
                if (error as? HttpError)?.status != 409 { confirm = Outbox.retryable(error) ? "Offline, not started" : "Not saved" }
            }
        }
        if let confirm {
            d.set(confirm, forKey: WidgetStorage.confirmText)
            d.set(now.addingTimeInterval(10), forKey: WidgetStorage.confirmUntil)
        }
    }
}
