package com.sprouttrack.app.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import com.sprouttrack.app.MainActivity;
import com.sprouttrack.app.R;
import com.sprouttrack.app.WidgetStorePlugin;

public class SproutWidgetProvider extends AppWidgetProvider {
    public static final String CACHE_STATUS = "cacheStatus", CACHE_MEASURE = "cacheMeasure", CACHE_AT = "cacheAt",
        OUTBOX = "outbox", CONFIRM_TEXT = "confirmText", CONFIRM_UNTIL = "confirmUntil", LAST_ACTION = "lastAction", LAST_ACTION_AT = "lastActionAt";
    private static final int COLOR_NORMAL = Color.parseColor("#26382F"), COLOR_OVERDUE = Color.parseColor("#C2691E"),
        COLOR_GREY = Color.parseColor("#8A8270");

    /** Asks every placed widget to refresh. Safe when none are placed. */
    public static void requestUpdate(Context ctx) {
        Intent i = updateIntent(ctx);
        if (i != null) ctx.sendBroadcast(i);
    }

    /** Like requestUpdate, but fires (inexactly) at atMillis. Used to clear a timed confirmation. */
    static void requestUpdateAt(Context ctx, long atMillis) {
        Intent i = updateIntent(ctx);
        if (i == null) return;
        ((AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE)).set(AlarmManager.RTC, atMillis,
            PendingIntent.getBroadcast(ctx, 99, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static Intent updateIntent(Context ctx) {
        int[] ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, SproutWidgetProvider.class));
        if (ids.length == 0) return null;
        return new Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE, null, ctx, SproutWidgetProvider.class)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
    }

    public static Outbox outbox(SharedPreferences p) {
        return new Outbox(new Outbox.Store() {
            public String get() { return p.getString(OUTBOX, null); }
            public void set(String json) { p.edit().putString(OUTBOX, json).apply(); }
        });
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        final BroadcastReceiver.PendingResult pending = goAsync();
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            try {
                RemoteViews rv = build(app);
                for (int id : ids) mgr.updateAppWidget(id, rv);
            } finally {
                pending.finish();
            }
        }).start();
    }

    private static RemoteViews build(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(WidgetStorePlugin.PREFS, Context.MODE_PRIVATE);
        RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget_sprout);
        rv.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(ctx, 0,
            new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

        WidgetApi.Config c = WidgetApi.Config.load(p);
        if (c == null) return message(rv, ctx.getString(R.string.widget_setup));
        if (p.getBoolean(WidgetStorePlugin.INVALID, false)) return message(rv, ctx.getString(R.string.widget_sign_in));

        int dropped = 0;
        try {
            final long deadline = System.currentTimeMillis() + WidgetApi.FETCH_WINDOW_MS;
            dropped = outbox(p).flush(c, (cfg, body, id) -> WidgetApi.postActivity(cfg, body, id, deadline), deadline).dropped;
            final String[] measureOut = new String[1];
            Thread mt = new Thread(() -> {
                try { measureOut[0] = WidgetApi.getLatestMeasurements(c, deadline); } catch (java.io.IOException ignored) { /* no temperature this render */ }
            });
            mt.start();
            String status = WidgetApi.getStatus(c, deadline);
            try { mt.join(Math.max(1, deadline - System.currentTimeMillis())); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            String measure = mt.isAlive() ? null : measureOut[0]; // failed/slow measurements: show no (rather than a stale) temperature
            WidgetState.from(status, measure, 0, 0); // validate before caching
            p.edit().putString(CACHE_STATUS, status).putString(CACHE_MEASURE, measure)
                .putLong(CACHE_AT, System.currentTimeMillis()).apply();
        } catch (WidgetApi.HttpError e) {
            if (e.status == 401) {
                p.edit().putBoolean(WidgetStorePlugin.INVALID, true).apply();
                return message(rv, ctx.getString(R.string.widget_sign_in));
            }
        } catch (java.io.IOException | IllegalArgumentException ignored) {
            // fall through to the cached state
        }

        String cached = p.getString(CACHE_STATUS, null);
        if (cached == null) return message(rv, ctx.getString(R.string.widget_no_data));
        WidgetState s;
        try {
            s = WidgetState.from(cached, p.getString(CACHE_MEASURE, null), p.getLong(CACHE_AT, 0), System.currentTimeMillis());
        } catch (IllegalArgumentException e) {
            return message(rv, ctx.getString(R.string.widget_no_data));
        }
        return render(ctx, rv, s, p, dropped);
    }

    private static RemoteViews message(RemoteViews rv, String text) {
        rv.setViewVisibility(R.id.widget_content, View.GONE);
        rv.setViewVisibility(R.id.widget_message, View.VISIBLE);
        rv.setTextViewText(R.id.widget_message, text);
        return rv;
    }

    private static RemoteViews render(Context ctx, RemoteViews rv, WidgetState s, SharedPreferences p, int dropped) {
        String babyName = p.getString(WidgetStorePlugin.BABY_NAME, "");
        rv.setViewVisibility(R.id.widget_content, View.VISIBLE);
        rv.setViewVisibility(R.id.widget_message, View.GONE);

        int color = s.stale ? COLOR_GREY : COLOR_NORMAL;
        int feedColor = s.stale ? COLOR_GREY : (s.feedOverdue ? COLOR_OVERDUE : COLOR_NORMAL);
        long now = System.currentTimeMillis();

        rv.setTextViewText(R.id.widget_baby, babyName);
        rv.setTextColor(R.id.widget_baby, color);

        long since = s.feedActive ? s.activeStartMillis : s.lastFeedAtMillis;
        if (since < 0) {
            rv.setViewVisibility(R.id.widget_feed_timer, View.GONE);
            rv.setTextViewText(R.id.widget_feed_label, ctx.getString(R.string.widget_no_feed));
        } else {
            rv.setViewVisibility(R.id.widget_feed_timer, View.VISIBLE);
            rv.setChronometer(R.id.widget_feed_timer, SystemClock.elapsedRealtime() - (now - since), "%s", !s.stale);
            String label = ctx.getString(s.feedActive ? R.string.widget_feeding : R.string.widget_last_feed);
            String side = s.feedActive
                ? ("LEFT".equals(s.activeSide) ? "L" : "RIGHT".equals(s.activeSide) ? "R" : null)
                : s.nextSide;
            if (side != null) label += s.feedActive ? " " + side : " · " + ctx.getString(R.string.widget_next_side, side);
            rv.setTextViewText(R.id.widget_feed_label, label);
        }
        rv.setTextColor(R.id.widget_feed_label, feedColor);
        rv.setTextColor(R.id.widget_feed_timer, feedColor);

        rv.setTextViewText(R.id.widget_diapers, ctx.getString(R.string.widget_diapers, s.wetToday, s.dirtyToday));
        rv.setTextColor(R.id.widget_diapers, color);

        rv.setTextViewText(R.id.widget_temp, s.tempText == null ? "" : s.tempText);
        rv.setTextColor(R.id.widget_temp, color);

        // One status line: dropped notice (shown once) > timed confirmation > waiting count.
        int waiting = outbox(p).size();
        String status = dropped > 0 ? ctx.getString(R.string.widget_dropped, dropped)
            : now < p.getLong(CONFIRM_UNTIL, 0) ? p.getString(CONFIRM_TEXT, null)
            : waiting > 0 ? ctx.getString(R.string.widget_waiting, waiting) : null;
        rv.setViewVisibility(R.id.widget_status, status == null ? View.GONE : View.VISIBLE);
        if (status != null) rv.setTextViewText(R.id.widget_status, status);

        button(ctx, rv, R.id.widget_btn_wet, R.id.widget_label_wet, R.string.widget_btn_wet, R.id.widget_icon_wet, R.drawable.widget_diaper, "WET", 1);
        button(ctx, rv, R.id.widget_btn_dirty, R.id.widget_label_dirty, R.string.widget_btn_dirty, R.id.widget_icon_dirty, R.drawable.widget_diaper, "DIRTY", 2);
        if (s.feedActive) {
            int other = "LEFT".equals(s.activeSide) ? R.drawable.widget_feed_r : R.drawable.widget_feed_l;
            button(ctx, rv, R.id.widget_btn_feed_a, R.id.widget_label_feed_a, R.string.widget_btn_switch, R.id.widget_icon_feed_a, other, "SWITCH", 5);
            button(ctx, rv, R.id.widget_btn_feed_b, R.id.widget_label_feed_b, R.string.widget_btn_stop, R.id.widget_icon_feed_b, 0, "STOP", 6);
        } else {
            button(ctx, rv, R.id.widget_btn_feed_a, R.id.widget_label_feed_a, R.string.widget_btn_feed_l, R.id.widget_icon_feed_a, R.drawable.widget_feed_l, "FEED_L", 3);
            button(ctx, rv, R.id.widget_btn_feed_b, R.id.widget_label_feed_b, R.string.widget_btn_feed_r, R.id.widget_icon_feed_b, R.drawable.widget_feed_r, "FEED_R", 4);
        }

        rv.setViewVisibility(R.id.widget_stale, s.stale ? View.VISIBLE : View.GONE);
        rv.setTextViewText(R.id.widget_stale, s.staleMinutes >= 60
            ? ctx.getString(R.string.widget_synced_h, s.staleMinutes / 60) : ctx.getString(R.string.widget_synced_m, s.staleMinutes));
        return rv;
    }

    /** icon 0 hides the icon (Stop). */
    private static void button(Context ctx, RemoteViews rv, int viewId, int labelId, int label, int iconId, int icon, String action, int requestCode) {
        rv.setTextViewText(labelId, ctx.getString(label));
        rv.setViewVisibility(iconId, icon == 0 ? View.GONE : View.VISIBLE);
        if (icon != 0) rv.setImageViewResource(iconId, icon);
        rv.setOnClickPendingIntent(viewId, PendingIntent.getBroadcast(ctx, requestCode,
            new Intent(ctx, WidgetActionReceiver.class).setAction(WidgetActionReceiver.ACTION).putExtra("action", action),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }
}
