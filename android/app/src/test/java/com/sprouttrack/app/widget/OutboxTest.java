package com.sprouttrack.app.widget;

import static org.junit.Assert.*;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class OutboxTest {
    static final WidgetApi.Config C = new WidgetApi.Config("http://x", "k", "baby1", null);
    static final long FAR = Long.MAX_VALUE;

    static class Mem implements Outbox.Store {
        String s;
        public String get() { return s; }
        public void set(String v) { s = v; }
    }

    private Outbox box(Mem m, String baby) {
        Outbox o = new Outbox(m);
        o.add(new Outbox.Entry("id-1", "http://x", baby, "{\"type\":\"diaper\"}"));
        return o;
    }

    @Test public void networkErrorKeepsEntryAndRetryReusesId() {
        Mem m = new Mem();
        Outbox o = box(m, "baby1");
        List<String> ids = new ArrayList<>();
        Outbox.FlushResult r = o.flush(C, (c, body, id) -> { ids.add(id); throw new IOException("down"); }, FAR);
        assertEquals(1, r.remaining);
        o.flush(C, (c, body, id) -> { ids.add(id); return "{}"; }, FAR);
        assertEquals("id-1", ids.get(0));
        assertEquals(ids.get(0), ids.get(1));
        assertEquals(0, o.size());
    }

    @Test public void status400RemovesCountedDropped() {
        Mem m = new Mem();
        Outbox.FlushResult r = box(m, "baby1").flush(C, (c, b, id) -> { throw new WidgetApi.HttpError(400); }, FAR);
        assertEquals(0, r.remaining);
        assertEquals(1, r.dropped);
    }

    @Test public void status401And409And429And500Keep() {
        for (int code : new int[] {401, 409, 429, 500}) {
            Mem m = new Mem();
            Outbox.FlushResult r = box(m, "baby1").flush(C, (c, b, id) -> { throw new WidgetApi.HttpError(code); }, FAR);
            assertEquals(code + "", 1, r.remaining);
            assertEquals(0, r.dropped);
        }
    }

    @Test public void otherBabyIsDropped() {
        Mem m = new Mem();
        Outbox.FlushResult r = box(m, "other").flush(C, (c, b, id) -> { fail("must not post"); return ""; }, FAR);
        assertEquals(1, r.dropped);
        assertEquals(0, r.remaining);
        assertEquals(0, r.sent);
    }

    @Test public void passedDeadlineLeavesEntriesQueued() {
        Mem m = new Mem();
        Outbox.FlushResult r = box(m, "baby1").flush(C, (c, b, id) -> { fail("must not post"); return ""; }, 0);
        assertEquals(1, r.remaining);
    }

    @Test public void successCountsSent() {
        Mem m = new Mem();
        Outbox.FlushResult r = box(m, "baby1").flush(C, (c, b, id) -> "{}", FAR);
        assertEquals(1, r.sent);
        assertEquals(0, r.remaining);
    }

    private static Outbox.Entry entry() { return new Outbox.Entry("s-1", "http://x", "baby1", "{}"); }

    @Test public void submitQueuesBeforePostAndSentRemoves() {
        Outbox o = new Outbox(new Mem());
        int[] during = {-1};
        assertEquals(Outbox.Submit.SENT, o.submit(entry(), (c, b, id) -> { during[0] = o.size(); return "{}"; }, C));
        assertEquals(1, during[0]);
        assertEquals(0, o.size());
    }

    @Test public void submitKeepsRetryableDropsOthers() {
        for (int code : new int[] {401, 409, 429, 500}) {
            Outbox o = new Outbox(new Mem());
            assertEquals(Outbox.Submit.QUEUED, o.submit(entry(), (c, b, id) -> { throw new WidgetApi.HttpError(code); }, C));
            assertEquals(1, o.size());
        }
        Outbox o = new Outbox(new Mem());
        assertEquals(Outbox.Submit.QUEUED, o.submit(entry(), (c, b, id) -> { throw new IOException("down"); }, C));
        assertEquals(1, o.size());
        Outbox d = new Outbox(new Mem());
        assertEquals(Outbox.Submit.DROPPED, d.submit(entry(), (c, b, id) -> { throw new WidgetApi.HttpError(400); }, C));
        assertEquals(0, d.size());
    }

    @Test public void concurrentFlushRemovingFirstIsHarmless() {
        Outbox o = new Outbox(new Mem());
        Outbox.Submit r = o.submit(entry(), (c, b, id) -> { o.flush(C, (c2, b2, id2) -> "{}", FAR); throw new WidgetApi.HttpError(400); }, C);
        assertEquals(Outbox.Submit.DROPPED, r);
        assertEquals(0, o.size());
    }
}
