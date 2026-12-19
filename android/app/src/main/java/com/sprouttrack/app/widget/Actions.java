package com.sprouttrack.app.widget;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONException;
import org.json.JSONObject;

/** Request bodies and debounce for the quick-entry buttons. Pure (no Android imports). */
public class Actions {
    static final long DEBOUNCE_MS = 5_000;

    public static String iso(long millis) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(millis));
    }

    public static String body(String action, String activeSide, long tapMillis) {
        return body(action, activeSide, tapMillis, null);
    }

    /** activeSide ("LEFT"/"RIGHT") is only used by SWITCH. caretakerName is only sent on diapers, when non-null. */
    public static String body(String action, String activeSide, long tapMillis, String caretakerName) {
        try {
            JSONObject o = new JSONObject();
            switch (action) {
                case "WET":
                case "DIRTY":
                    o.put("type", "diaper").put("diaperType", action).put("time", iso(tapMillis));
                    if (caretakerName != null) o.put("caretakerName", caretakerName);
                    return o.toString();
                case "FEED_L": return feed(o, "start").put("side", "LEFT").toString();
                case "FEED_R": return feed(o, "start").put("side", "RIGHT").toString();
                case "SWITCH": return feed(o, "switch").put("side", "LEFT".equals(activeSide) ? "RIGHT" : "LEFT").toString();
                case "STOP": return feed(o, "end").toString();
                default: throw new IllegalArgumentException("unknown action " + action);
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private static JSONObject feed(JSONObject o, String action) throws JSONException {
        return o.put("type", "feed").put("feedType", "BREAST").put("action", action);
    }

    public static boolean isDiaper(String action) { return "WET".equals(action) || "DIRTY".equals(action); }

    /** True when the same action was already handled less than 5 s ago. */
    public static boolean debounced(String lastAction, long lastAt, String action, long now) {
        return action.equals(lastAction) && now - lastAt < DEBOUNCE_MS;
    }
}
