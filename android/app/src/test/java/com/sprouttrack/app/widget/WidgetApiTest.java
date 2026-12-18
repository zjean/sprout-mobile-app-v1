package com.sprouttrack.app.widget;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import org.junit.Test;

public class WidgetApiTest {
    @Test public void readAllReturnsBodyBeforeDeadline() throws IOException {
        assertEquals("hi", WidgetApi.readAll(new ByteArrayInputStream("hi".getBytes()), System.currentTimeMillis() + 5000));
    }

    @Test(expected = IOException.class)
    public void readAllFailsOnTricklingServerPastDeadline() throws IOException {
        InputStream trickle = new InputStream() { // one byte per read, never ends
            @Override public int read() throws IOException { return 'x'; }
            @Override public int read(byte[] b, int o, int l) throws IOException {
                try { Thread.sleep(20); } catch (InterruptedException e) { throw new IOException(e); }
                b[o] = 'x';
                return 1;
            }
        };
        WidgetApi.readAll(trickle, System.currentTimeMillis() + 100);
    }
}
