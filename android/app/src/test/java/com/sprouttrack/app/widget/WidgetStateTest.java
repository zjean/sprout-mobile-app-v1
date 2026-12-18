package com.sprouttrack.app.widget;

import static org.junit.Assert.*;

import org.junit.Test;

public class WidgetStateTest {
    static final long NOW = 1_800_000_000_000L;

    static String status(String feed, String diapers, boolean overdue, String active) {
        return "{\"success\":true,\"data\":{\"baby\":{\"firstName\":\"Mila\"},"
            + "\"lastActivities\":{\"feed\":" + feed + ",\"diaper\":null},"
            + "\"activeFeed\":" + active + ","
            + "\"dailyCounts\":{\"diapersByType\":" + diapers + "},"
            + "\"warnings\":{\"feedOverdue\":" + overdue + "}}}";
    }

    static String feed(String type, String side) {
        return "{\"time\":\"2027-01-15T08:00:00.000Z\",\"type\":\"" + type + "\",\"side\":" + side + "}";
    }

    static final String NO_TEMP = "{\"data\":{\"measurements\":{\"TEMPERATURE\":null}}}";

    static WidgetState from(String s, String m, long fetchedAt) {
        return WidgetState.from(s, m, fetchedAt, NOW);
    }

    @Test public void nextSideIsRightAfterLeft() {
        assertEquals("R", from(status(feed("BREAST", "\"LEFT\""), "{}", false, "null"), NO_TEMP, NOW).nextSide);
    }

    @Test public void nextSideIsLeftAfterRight() {
        assertEquals("L", from(status(feed("BREAST", "\"RIGHT\""), "{}", false, "null"), NO_TEMP, NOW).nextSide);
    }

    @Test public void nextSideNullAfterBottle() {
        assertNull(from(status(feed("BOTTLE", "null"), "{}", false, "null"), NO_TEMP, NOW).nextSide);
    }

    @Test public void countsIncludeBoth() {
        WidgetState s = from(status("null", "{\"WET\":2,\"DIRTY\":1,\"BOTH\":3}", false, "null"), NO_TEMP, NOW);
        assertEquals(5, s.wetToday);
        assertEquals(4, s.dirtyToday);
        assertEquals(-1, s.lastFeedAtMillis);
    }

    @Test public void lastFeedParsedAndOverdue() {
        WidgetState s = from(status(feed("BOTTLE", "null"), "{}", true, "null"), NO_TEMP, NOW);
        assertEquals(NOW, s.lastFeedAtMillis);
        assertTrue(s.feedOverdue);
    }

    @Test public void activeFeed() {
        String active = "{\"sessionStartTime\":\"2027-01-15T08:00:00.000Z\",\"activeSide\":\"LEFT\"}";
        WidgetState s = from(status("null", "{}", false, active), NO_TEMP, NOW);
        assertTrue(s.feedActive);
        assertEquals("LEFT", s.activeSide);
        assertEquals(NOW, s.activeStartMillis);
    }

    @Test public void staleBoundary() {
        String st = status("null", "{}", false, "null");
        assertTrue(from(st, NO_TEMP, NOW - 3_600_001L).stale);
        assertFalse(from(st, NO_TEMP, NOW - 59 * 60_000L).stale);
        assertEquals("synced 2h ago", from(st, NO_TEMP, NOW - 2 * 3_600_000L).staleText);
    }

    @Test public void tempNullWhenMissing() {
        assertNull(from(status("null", "{}", false, "null"), NO_TEMP, NOW).tempText);
        assertNull(from(status("null", "{}", false, "null"), null, NOW).tempText);
    }

    @Test public void tempTextFormatted() {
        String m = "{\"data\":{\"measurements\":{\"TEMPERATURE\":{\"value\":37.4,\"unit\":\"°C\",\"time\":\"2027-01-15T03:12:00.000Z\"}}}}";
        String t = from(status("null", "{}", false, "null"), m, NOW).tempText;
        assertTrue(t, t.startsWith("37.4° · "));
    }
}
