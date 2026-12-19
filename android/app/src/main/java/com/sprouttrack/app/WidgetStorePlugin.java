package com.sprouttrack.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.sprouttrack.app.widget.SproutWidgetProvider;

/** Holds the widget device key + target baby in SharedPreferences("sprout_widget"), readable by the widget provider. */
@CapacitorPlugin(name = "WidgetStore")
public class WidgetStorePlugin extends Plugin {
    public static final String PREFS = "sprout_widget";
    public static final String SERVER_ID = "serverId", BASE_URL = "baseUrl", KEY = "key", BABY_ID = "babyId",
        BABY_NAME = "babyName", CARETAKER_NAME = "caretakerName", INVALID = "invalid";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void get(PluginCall call) {
        SharedPreferences p = prefs();
        JSObject ret = new JSObject();
        String key = p.getString(KEY, null);
        if (key == null) {
            ret.put("config", JSObject.NULL);
        } else {
            JSObject c = new JSObject();
            c.put("serverId", p.getString(SERVER_ID, ""));
            c.put("baseUrl", p.getString(BASE_URL, ""));
            c.put("babyId", p.getString(BABY_ID, ""));
            c.put("babyName", p.getString(BABY_NAME, ""));
            c.put("caretakerName", p.getString(CARETAKER_NAME, null));
            c.put("invalid", p.getBoolean(INVALID, false));
            ret.put("config", c);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void save(PluginCall call) {
        prefs().edit()
            .putString(SERVER_ID, call.getString("serverId", ""))
            .putString(BASE_URL, call.getString("baseUrl", ""))
            .putString(KEY, call.getString("key", ""))
            .putString(BABY_ID, call.getString("babyId", ""))
            .putString(BABY_NAME, call.getString("babyName", ""))
            .putString(CARETAKER_NAME, call.getString("caretakerName"))
            .putBoolean(INVALID, Boolean.TRUE.equals(call.getBoolean("invalid", false)))
            .remove(SproutWidgetProvider.CACHE_STATUS).remove(SproutWidgetProvider.CACHE_MEASURE).remove(SproutWidgetProvider.CACHE_AT)
            .apply();
        SproutWidgetProvider.requestUpdate(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        // Keep the outbox: a queued diaper survives a logout (a mismatched entry is dropped and shown once by flush).
        SharedPreferences.Editor e = prefs().edit();
        for (String k : prefs().getAll().keySet()) if (!SproutWidgetProvider.OUTBOX.equals(k)) e.remove(k);
        e.apply();
        SproutWidgetProvider.requestUpdate(getContext());
        call.resolve();
    }
}
