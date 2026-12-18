import Capacitor
import WidgetKit

/// Holds the widget device key (Keychain) and the rest of the config (App Group defaults) for the widget extension.
/// The storage constants below are duplicated in SproutWidget/SproutWidget.swift (WidgetStorage); keep both in sync.
@objc(WidgetStorePlugin)
public class WidgetStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WidgetStorePlugin"
    public let jsName = "WidgetStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    private static let groupId = "group.com.sprouttrack.app"
    private static let configKey = "widget.config"
    private static let cacheKeys = ["widget.cacheStatus", "widget.cacheMeasure", "widget.cacheAt"]
    private static let keychainService = "com.sprouttrack.app.widget"
    private static let keychainAccount = "key"

    private var defaults: UserDefaults { UserDefaults(suiteName: Self.groupId) ?? .standard }

    private var keychainQuery: [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: Self.keychainAccount,
        ]
        if let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String {
            q[kSecAttrAccessGroup as String] = prefix + "com.sprouttrack.app.shared"
        }
        return q
    }

    private func readKey() -> String? {
        var q = keychainQuery
        q[kSecReturnData as String] = true
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    private func writeKey(_ key: String) -> Bool {
        SecItemDelete(keychainQuery as CFDictionary)
        var q = keychainQuery
        q[kSecValueData as String] = Data(key.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    @objc func get(_ call: CAPPluginCall) {
        guard readKey() != nil, // the key itself never goes back to JS
              let data = defaults.data(forKey: Self.configKey),
              let config = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        else { return call.resolve(["config": NSNull()]) }
        call.resolve(["config": config])
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty else { return call.reject("key required") }
        guard writeKey(key) else { return call.reject("keychain write failed") }
        let config: [String: Any] = [
            "serverId": call.getString("serverId") ?? "",
            "baseUrl": call.getString("baseUrl") ?? "",
            "babyId": call.getString("babyId") ?? "",
            "babyName": call.getString("babyName") ?? "",
            "caretakerName": call.getString("caretakerName") ?? NSNull(),
            "invalid": call.getBool("invalid") ?? false,
        ]
        defaults.set(try? JSONSerialization.data(withJSONObject: config), forKey: Self.configKey)
        Self.cacheKeys.forEach { defaults.removeObject(forKey: $0) }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        SecItemDelete(keychainQuery as CFDictionary)
        defaults.removeObject(forKey: Self.configKey)
        Self.cacheKeys.forEach { defaults.removeObject(forKey: $0) }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
