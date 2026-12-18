package com.sprouttrack.app.widget;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class ActionsTest {
    static final long T = 1_766_000_000_000L;

    @Test public void wetBodyHasIsoTimeAndOptionalCaretaker() throws Exception {
        JSONObject o = new JSONObject(Actions.body("WET", null, T));
        assertEquals("diaper", o.getString("type"));
        assertEquals("WET", o.getString("diaperType"));
        assertEquals(Actions.iso(T), o.getString("time"));
        assertEquals(T, WidgetState.parseIso(o.getString("time")));
        assertFalse(o.has("caretakerName"));
        assertEquals("Ann", new JSONObject(Actions.body("DIRTY", null, T, "Ann")).getString("caretakerName"));
        assertEquals("DIRTY", new JSONObject(Actions.body("DIRTY", null, T)).getString("diaperType"));
    }

    @Test public void feedBodiesHaveNoExternalIdOrTime() throws Exception {
        JSONObject l = new JSONObject(Actions.body("FEED_L", null, T));
        assertEquals("start", l.getString("action"));
        assertEquals("LEFT", l.getString("side"));
        assertEquals("RIGHT", new JSONObject(Actions.body("FEED_R", null, T)).getString("side"));
        assertEquals("RIGHT", new JSONObject(Actions.body("SWITCH", "LEFT", T)).getString("side"));
        assertEquals("LEFT", new JSONObject(Actions.body("SWITCH", "RIGHT", T)).getString("side"));
        JSONObject stop = new JSONObject(Actions.body("STOP", "LEFT", T));
        assertEquals("end", stop.getString("action"));
        assertEquals("BREAST", stop.getString("feedType"));
        assertFalse(stop.has("externalId"));
    }

    @Test public void debounceWindowIs5000ms() {
        assertTrue(Actions.debounced("WET", 1000, "WET", 1000 + 4999));
        assertFalse(Actions.debounced("WET", 1000, "WET", 1000 + 5001));
        assertFalse(Actions.debounced("WET", 1000, "DIRTY", 1001));
        assertFalse(Actions.debounced(null, 0, "WET", 1001));
    }
}
