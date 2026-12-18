package com.sprouttrack.app.widget;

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
    public static final String CACHE_STATUS = "cacheStatus", CACHE_MEASURE = "cacheMeasure", CACHE_AT = "cacheAt";
    private static final int COLOR_NORMAL = Color.parseColor("#1F2937"), COLOR_OVERDUE = Color.parseColor("#B45309"),
        COLOR_GREY = Color.parseColor("#9CA3AF");

    /** Asks every placed widget to refresh. Safe when none are placed. */
    public static void requestUpdate(Context ctx) {
        ComponentName cn = new ComponentName(ctx, SproutWidgetProvider.class);
        int[] ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(cn);
        if (ids.length == 0) return;
        ctx.sendBroadcast(new Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE, null, ctx, SproutWidgetProvider.class)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids));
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

        try {
            final long deadline = System.currentTimeMillis() + WidgetApi.FETCH_WINDOW_MS;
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
        return render(ctx, rv, s, p.getString(WidgetStorePlugin.BABY_NAME, ""));
    }

    private static RemoteViews message(RemoteViews rv, String text) {
        rv.setViewVisibility(R.id.widget_content, View.GONE);
        rv.setViewVisibility(R.id.widget_message, View.VISIBLE);
        rv.setTextViewText(R.id.widget_message, text);
        return rv;
    }

    private static RemoteViews render(Context ctx, RemoteViews rv, WidgetState s, String babyName) {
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

        rv.setViewVisibility(R.id.widget_stale, s.stale ? View.VISIBLE : View.GONE);
        rv.setTextViewText(R.id.widget_stale, s.staleText);
        return rv;
    }
}
