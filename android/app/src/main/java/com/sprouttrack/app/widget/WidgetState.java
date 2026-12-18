package com.sprouttrack.app.widget;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONException;
import org.json.JSONObject;

/** View model for the status widget. Pure (no Android imports) so it runs in host-JVM tests. */
public class WidgetState {
    static final long STALE_MILLIS = 3_600_000L;

    public long lastFeedAtMillis = -1;
    public String nextSide;
    public boolean feedActive;
    public String activeSide;
    public long activeStartMillis;
    public int wetToday;
    public int dirtyToday;
    public boolean feedOverdue;
    public String tempText;
    public boolean stale;
    public String staleText;

    /** latestMeasurementsJson may be null (fetch failed or not cached yet). Throws IllegalArgumentException on bad status JSON. */
    public static WidgetState from(String statusJson, String latestMeasurementsJson, long fetchedAtMillis, long nowMillis) {
        WidgetState s = new WidgetState();
        try {
            JSONObject data = new JSONObject(statusJson).getJSONObject("data");

            JSONObject feed = data.getJSONObject("lastActivities").optJSONObject("feed");
            if (feed != null) {
                s.lastFeedAtMillis = parseIso(feed.getString("time"));
                if ("BREAST".equals(feed.optString("type"))) {
                    String side = feed.isNull("side") ? "" : feed.optString("side");
                    if ("LEFT".equals(side)) s.nextSide = "R";
                    else if ("RIGHT".equals(side)) s.nextSide = "L";
                }
            }

            JSONObject active = data.optJSONObject("activeFeed");
            if (active != null) {
                s.feedActive = true;
                s.activeSide = active.isNull("activeSide") ? null : active.optString("activeSide");
                s.activeStartMillis = parseIso(active.getString("sessionStartTime"));
            }

            JSONObject d = data.getJSONObject("dailyCounts").optJSONObject("diapersByType");
            if (d != null) {
                s.wetToday = d.optInt("WET") + d.optInt("BOTH");
                s.dirtyToday = d.optInt("DIRTY") + d.optInt("BOTH");
            }

            s.feedOverdue = data.getJSONObject("warnings").optBoolean("feedOverdue");
        } catch (JSONException | java.text.ParseException e) {
            throw new IllegalArgumentException("bad status json", e);
        }

        s.tempText = tempText(latestMeasurementsJson);

        long age = nowMillis - fetchedAtMillis;
        s.stale = age > STALE_MILLIS;
        long mins = age / 60_000L;
        s.staleText = mins >= 60 ? "synced " + (mins / 60) + "h ago" : "synced " + mins + "m ago";
        return s;
    }

    private static String tempText(String json) {
        if (json == null) return null;
        try {
            JSONObject t = new JSONObject(json).getJSONObject("data").getJSONObject("measurements").optJSONObject("TEMPERATURE");
            if (t == null) return null;
            SimpleDateFormat hm = new SimpleDateFormat("HH:mm", Locale.US); // device timezone
            return t.getDouble("value") + "° · " + hm.format(new Date(parseIso(t.getString("time"))));
        } catch (JSONException | java.text.ParseException e) {
            return null;
        }
    }

    static long parseIso(String iso) throws java.text.ParseException {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.parse(iso).getTime();
    }
}
