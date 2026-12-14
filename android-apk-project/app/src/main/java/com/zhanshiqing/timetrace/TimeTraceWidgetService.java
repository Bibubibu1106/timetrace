package com.zhanshiqing.timetrace;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

public class TimeTraceWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new TimeTraceWidgetFactory(getApplicationContext());
    }

    private static class TimeTraceWidgetFactory implements RemoteViewsFactory {
        private final Context context;
        private JSONArray items = new JSONArray();

        TimeTraceWidgetFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            reloadData();
        }

        @Override
        public void onDataSetChanged() {
            reloadData();
        }

        private void reloadData() {
            try {
                SharedPreferences prefs = context.getSharedPreferences("timetrace_widget_prefs", Context.MODE_PRIVATE);
                String raw = prefs.getString("items_json", "[]");
                items = new JSONArray(raw);
            } catch (Exception e) {
                items = new JSONArray();
            }
        }

        @Override
        public void onDestroy() {
            items = new JSONArray();
        }

        @Override
        public int getCount() {
            return items != null ? items.length() : 0;
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (items == null || position < 0 || position >= items.length()) {
                return null;
            }
            JSONObject obj = items.optJSONObject(position);
            return TimeTraceWidgetProvider.buildItemRowViews(context, obj);
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            if (items != null && position >= 0 && position < items.length()) {
                JSONObject obj = items.optJSONObject(position);
                if (obj != null) {
                    String tid = obj.optString("id", "");
                    if (!tid.isEmpty()) {
                        return ((long) tid.hashCode()) & 0xFFFFFFFFL;
                    }
                }
            }
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return true;
        }
    }
}
