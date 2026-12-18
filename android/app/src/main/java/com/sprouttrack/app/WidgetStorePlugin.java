package com.sprouttrack.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Holds the widget device key + target baby in SharedPreferences("sprout_widget"), readable by the widget provider. */
@CapacitorPlugin(name = "WidgetStore")
public class WidgetStorePlugin extends Plugin {
    static final String PREFS = "sprout_widget";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void get(PluginCall call) {
        SharedPreferences p = prefs();
        JSObject ret = new JSObject();
        String key = p.getString("key", null);
        if (key == null) {
            ret.put("config", JSObject.NULL);
        } else {
            JSObject c = new JSObject();
            c.put("serverId", p.getString("serverId", ""));
            c.put("baseUrl", p.getString("baseUrl", ""));
            c.put("key", key);
            c.put("babyId", p.getString("babyId", ""));
            c.put("babyName", p.getString("babyName", ""));
            c.put("caretakerName", p.getString("caretakerName", null));
            c.put("invalid", p.getBoolean("invalid", false));
            ret.put("config", c);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void save(PluginCall call) {
        prefs().edit()
            .putString("serverId", call.getString("serverId", ""))
            .putString("baseUrl", call.getString("baseUrl", ""))
            .putString("key", call.getString("key", ""))
            .putString("babyId", call.getString("babyId", ""))
            .putString("babyName", call.getString("babyName", ""))
            .putString("caretakerName", call.getString("caretakerName"))
            .putBoolean("invalid", Boolean.TRUE.equals(call.getBoolean("invalid", false)))
            .apply();
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs().edit().clear().apply();
        call.resolve();
    }
}
