package com.sprouttrack.app.widget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import com.sprouttrack.app.R;
import com.sprouttrack.app.WidgetStorePlugin;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;

/** Handles the quick-entry buttons: debounce, POST, queue diapers when offline, then refresh the widget. */
public class WidgetActionReceiver extends BroadcastReceiver {
    public static final String ACTION = "com.sprouttrack.app.widget.ACTION";
    private static final long CONFIRM_MS = 10_000;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        final String action = intent.getStringExtra("action");
        if (action == null) return;
        final Context app = ctx.getApplicationContext();
        // Check and record on the main thread (receivers run serialized), so two quick taps can't both pass.
        SharedPreferences p = app.getSharedPreferences(WidgetStorePlugin.PREFS, Context.MODE_PRIVATE);
        final long now = System.currentTimeMillis();
        if (Actions.debounced(p.getString(SproutWidgetProvider.LAST_ACTION, null),
            p.getLong(SproutWidgetProvider.LAST_ACTION_AT, 0), action, now)) return;
        p.edit().putString(SproutWidgetProvider.LAST_ACTION, action).putLong(SproutWidgetProvider.LAST_ACTION_AT, now).commit();
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                handle(app, action, now);
            } finally {
                pending.finish();
            }
        }).start();
    }

    private static void handle(Context ctx, String action, long now) {
        SharedPreferences p = ctx.getSharedPreferences(WidgetStorePlugin.PREFS, Context.MODE_PRIVATE);
        WidgetApi.Config c = WidgetApi.Config.load(p);
        if (c == null) return;

        long deadline = now + WidgetApi.FETCH_WINDOW_MS;
        String confirm = null;
        if (Actions.isDiaper(action)) {
            String id = UUID.randomUUID().toString(); // externalId: a retry of this tap can never add a second diaper
            String body = Actions.body(action, null, now, c.caretakerName);
            Outbox.Submit r = SproutWidgetProvider.outbox(p).submit(new Outbox.Entry(id, c.baseUrl, c.babyId, body),
                (cfg, bd, xid) -> WidgetApi.postActivity(cfg, bd, xid, deadline), c);
            if (r == Outbox.Submit.SENT) {
                String hm = new SimpleDateFormat("HH:mm", Locale.US).format(new Date(now));
                confirm = ctx.getString(R.string.widget_confirm,
                    ctx.getString("WET".equals(action) ? R.string.widget_btn_wet : R.string.widget_btn_dirty), hm);
            } else if (r == Outbox.Submit.DROPPED) {
                confirm = ctx.getString(R.string.widget_not_saved);
            }
        } else {
            try {
                String side = null;
                if ("SWITCH".equals(action)) { // the other side than the one running, from the cached status
                    try { side = WidgetState.from(p.getString(SproutWidgetProvider.CACHE_STATUS, ""), null, 0, 0).activeSide; }
                    catch (IllegalArgumentException ignored) { /* send the default side */ }
                }
                WidgetApi.postActivity(c, Actions.body(action, side, now), null, deadline); // timer actions: no externalId
            } catch (IOException e) {
                // 409 (a feed is already running) just refreshes; anything else is shown and never queued.
                if (!(e instanceof WidgetApi.HttpError && ((WidgetApi.HttpError) e).status == 409)) {
                    confirm = ctx.getString(Outbox.retryable(e) ? R.string.widget_offline_not_started : R.string.widget_not_saved);
                }
            }
        }
        if (confirm != null) {
            long until = now + CONFIRM_MS;
            p.edit().putString(SproutWidgetProvider.CONFIRM_TEXT, confirm).putLong(SproutWidgetProvider.CONFIRM_UNTIL, until).commit();
            SproutWidgetProvider.requestUpdateAt(ctx, until); // clears the confirmation
        }
        SproutWidgetProvider.requestUpdate(ctx);
    }
}
