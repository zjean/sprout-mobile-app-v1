package com.sprouttrack.app.widget;

import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Offline queue of diaper entries, persisted as a JSON list through a Store. Pure (no Android imports). */
public class Outbox {
    public interface Store { String get(); void set(String json); }

    public interface Poster { String post(WidgetApi.Config c, String body, String externalId) throws IOException; }

    public static class Entry {
        public final String id, baseUrl, babyId, body;
        public Entry(String id, String baseUrl, String babyId, String body) {
            this.id = id; this.baseUrl = baseUrl; this.babyId = babyId; this.body = body;
        }
    }

    public static class FlushResult {
        public final int sent, dropped, remaining;
        FlushResult(int sent, int dropped, int remaining) { this.sent = sent; this.dropped = dropped; this.remaining = remaining; }
    }

    // One lock for the process: the receiver adds while the provider flushes.
    private static final Object LOCK = new Object();
    private final Store store;

    public Outbox(Store store) { this.store = store; }

    /** 401, 429, 5xx and network errors are worth retrying; other 4xx will never succeed. */
    public static boolean retryable(IOException e) {
        if (!(e instanceof WidgetApi.HttpError)) return true;
        int s = ((WidgetApi.HttpError) e).status;
        return s == 401 || s == 409 || s == 429 || s >= 500; // 409: EXTERNAL_ID_IN_PROGRESS, the next flush gets the duplicate 200
    }

    public void add(Entry e) {
        synchronized (LOCK) {
            JSONArray a = load();
            try {
                a.put(new JSONObject().put("id", e.id).put("baseUrl", e.baseUrl).put("babyId", e.babyId).put("body", e.body));
            } catch (JSONException ex) { throw new IllegalStateException(ex); }
            store.set(a.toString());
        }
    }

    public enum Submit { SENT, QUEUED, DROPPED }

    /** Queues the entry before posting, so a process kill mid-request loses nothing; removes it on success or a non-retryable error. */
    public Submit submit(Entry e, Poster p, WidgetApi.Config c) {
        add(e);
        try {
            p.post(c, e.body, e.id);
            remove(e.id);
            return Submit.SENT;
        } catch (IOException ex) {
            if (retryable(ex)) return Submit.QUEUED;
            remove(e.id);
            return Submit.DROPPED;
        }
    }

    public int size() { synchronized (LOCK) { return load().length(); } }

    /** Posts queued entries in order; stops at the first one that must be retried or once deadlineMillis has passed. */
    public FlushResult flush(WidgetApi.Config c, Poster p, long deadlineMillis) {
        JSONArray snapshot;
        synchronized (LOCK) { snapshot = load(); }
        int sent = 0, dropped = 0;
        for (int i = 0; i < snapshot.length(); i++) {
            if (System.currentTimeMillis() >= deadlineMillis) break;
            JSONObject o = snapshot.optJSONObject(i);
            if (o == null) continue;
            String id = o.optString("id");
            if (!c.baseUrl.equals(o.optString("baseUrl")) || !c.babyId.equals(o.optString("babyId"))) {
                remove(id);
                dropped++;
                continue;
            }
            try {
                p.post(c, o.optString("body"), id);
                remove(id);
                sent++;
            } catch (IOException e) {
                if (retryable(e)) break;
                remove(id);
                dropped++;
            }
        }
        return new FlushResult(sent, dropped, size());
    }

    private void remove(String id) {
        synchronized (LOCK) {
            JSONArray a = load(), keep = new JSONArray();
            for (int i = 0; i < a.length(); i++) if (!id.equals(a.optJSONObject(i).optString("id"))) keep.put(a.opt(i));
            store.set(keep.toString());
        }
    }

    private JSONArray load() {
        try {
            String s = store.get();
            return s == null ? new JSONArray() : new JSONArray(s);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
}
