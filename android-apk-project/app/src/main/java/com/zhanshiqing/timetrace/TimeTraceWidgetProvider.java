package com.zhanshiqing.timetrace;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

public class TimeTraceWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAllWidgets(Context context) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            ComponentName cn = new ComponentName(context, TimeTraceWidgetProvider.class);
            int[] ids = mgr.getAppWidgetIds(cn);
            if (ids != null && ids.length > 0) {
                for (int id : ids) {
                    updateSingleWidget(context, mgr, id);
                }
            }
        } catch (Exception ignored) {}
    }

    private static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_timetrace);
        SharedPreferences prefs = context.getSharedPreferences("timetrace_widget_prefs", Context.MODE_PRIVATE);
        String title = prefs.getString("title", "📅 今日待办");
        String badge = prefs.getString("badge", "点击打开");
        String rawItems = prefs.getString("items", "");

        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_badge, badge);

        int[] itemViewIds = new int[]{
            R.id.widget_item_1,
            R.id.widget_item_2,
            R.id.widget_item_3,
            R.id.widget_item_4,
            R.id.widget_item_5
        };

        for (int id : itemViewIds) {
            views.setViewVisibility(id, View.GONE);
        }

        String trimmed = rawItems != null ? rawItems.trim() : "";
        if (trimmed.isEmpty()) {
            views.setViewVisibility(R.id.widget_empty, View.VISIBLE);
        } else {
            views.setViewVisibility(R.id.widget_empty, View.GONE);
            String[] lines = trimmed.split("\n");
            int count = Math.min(lines.length, itemViewIds.length);
            for (int i = 0; i < count; i++) {
                views.setTextViewText(itemViewIds[i], lines[i]);
                views.setViewVisibility(itemViewIds[i], View.VISIBLE);
            }
        }

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(context, 0, intent, flags);
        views.setOnClickPendingIntent(R.id.widget_root, pi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}
