package com.sprouttrack.app.widget;

import android.content.SharedPreferences;
import com.sprouttrack.app.WidgetStorePlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.TimeZone;
import org.json.JSONException;
import org.json.JSONObject;

/** Blocking HTTP calls to the hooks API. Call off the main thread. */
public class WidgetApi {
    /** goAsync() allows ~10 s. Both GETs run in parallel, each <= 3 s connect + 3 s read = 6 s, joined with a 7 s overall deadline. */
    static final int TIMEOUT_MS = 3_000;
    public static final long FETCH_WINDOW_MS = 7_000;

    public static class Config {
        public final String baseUrl, key, babyId, caretakerName; // caretakerName may be null
        Config(String baseUrl, String key, String babyId, String caretakerName) {
            this.baseUrl = baseUrl; this.key = key; this.babyId = babyId; this.caretakerName = caretakerName;
        }

        /** null when no (or incomplete) config is stored. */
        public static Config load(SharedPreferences p) {
            String key = p.getString(WidgetStorePlugin.KEY, "");
            String base = p.getString(WidgetStorePlugin.BASE_URL, "");
            String baby = p.getString(WidgetStorePlugin.BABY_ID, "");
            if (key.isEmpty() || base.isEmpty() || baby.isEmpty()) return null;
            return new Config(base.replaceAll("/+$", ""), key, baby, p.getString(WidgetStorePlugin.CARETAKER_NAME, null));
        }
    }

    public static class HttpError extends IOException {
        public final int status;
        public HttpError(int status) { super("HTTP " + status); this.status = status; }
    }

    public static String getStatus(Config c, long deadlineMillis) throws IOException {
        String tz = URLEncoder.encode(TimeZone.getDefault().getID(), "UTF-8");
        return request(c, "GET", "/babies/" + c.babyId + "/status?timezone=" + tz, null, deadlineMillis);
    }

    public static String getLatestMeasurements(Config c, long deadlineMillis) throws IOException {
        return request(c, "GET", "/babies/" + c.babyId + "/measurements/latest", null, deadlineMillis);
    }

    /** Quick entry. The server dedupes completed entries on the body's externalId; null omits it (the server rejects it on timer actions). */
    public static String postActivity(Config c, String json, String externalId, long deadlineMillis) throws IOException {
        try {
            JSONObject o = new JSONObject(json);
            if (externalId != null) o.put("externalId", externalId);
            return request(c, "POST", "/babies/" + c.babyId + "/activities", o.toString(), deadlineMillis);
        } catch (JSONException e) {
            throw new IOException(e);
        }
    }

    private static String request(Config c, String method, String path, String body, long deadlineMillis) throws IOException {
        // ponytail: DNS resolution is not covered by the connect timeout or the deadline; it can overrun on a broken resolver.
        int budget = (int) Math.min(TIMEOUT_MS, deadlineMillis - System.currentTimeMillis());
        if (budget <= 0) throw new IOException("deadline passed");
        HttpURLConnection conn = (HttpURLConnection) new URL(c.baseUrl + "/api/hooks/v1" + path).openConnection();
        try {
            conn.setRequestMethod(method);
            conn.setConnectTimeout(budget);
            conn.setReadTimeout(budget);
            conn.setRequestProperty("Authorization", "Bearer " + c.key);
            if (body != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                try (OutputStream os = conn.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) throw new HttpError(code);
            try (InputStream in = conn.getInputStream()) {
                return readAll(in, deadlineMillis);
            }
        } finally {
            conn.disconnect();
        }
    }

    /** Reads to EOF, failing once the absolute deadline passes (setReadTimeout alone is per read, so a trickling server would never trip it). */
    static String readAll(InputStream in, long deadlineMillis) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            if (System.currentTimeMillis() > deadlineMillis) throw new IOException("deadline passed");
        }
        return out.toString("UTF-8");
    }
}
