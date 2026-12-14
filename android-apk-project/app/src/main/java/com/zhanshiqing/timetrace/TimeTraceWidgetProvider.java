package com.zhanshiqing.timetrace;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;

public class TimeTraceWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_COMPLETE_TASK = "com.zhanshiqing.timetrace.ACTION_COMPLETE_TASK";
    public static final String ACTION_OPEN_FROM_WIDGET = "com.zhanshiqing.timetrace.ACTION_OPEN_FROM_WIDGET";

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_COMPLETE_TASK.equals(intent.getAction())) {
            String taskId = intent.getStringExtra("task_id");
            String taskTitle = intent.getStringExtra("task_title");
            if (taskId != null && !taskId.isEmpty()) {
                handleCompleteTaskOnWidget(context, taskId, taskTitle);
            }
        }
    }

    public static void handleCompleteTaskOnWidget(final Context context, final String taskId, final String taskTitle) {
        final long nowMs = System.currentTimeMillis();
        try {
            SharedPreferences prefs = context.getSharedPreferences("timetrace_widget_prefs", Context.MODE_PRIVATE);
            String pendingRaw = prefs.getString("pending_completed_json", "{}");
            JSONObject pendingObj;
            try {
                pendingObj = new JSONObject(pendingRaw);
            } catch (Exception e) {
                pendingObj = new JSONObject();
            }
            pendingObj.put(taskId, nowMs);

            String itemsRaw = prefs.getString("items_json", "[]");
            JSONArray nextArr = new JSONArray();
            try {
                JSONArray curArr = new JSONArray(itemsRaw);
                for (int i = 0; i < curArr.length(); i++) {
                    JSONObject obj = curArr.optJSONObject(i);
                    if (obj != null && !taskId.equals(obj.optString("id"))) {
                        nextArr.put(obj);
                    }
                }
            } catch (Exception ignored) {}

            int doneCount = prefs.getInt("done_count", 0) + 1;
            int totalCount = Math.max(doneCount + nextArr.length(), prefs.getInt("total_count", doneCount + nextArr.length()));
            String badge = nextArr.length() > 0
                ? ("待办 " + nextArr.length() + "/" + totalCount)
                : ("已完成 " + doneCount + "/" + totalCount);

            prefs.edit()
                .putString("pending_completed_json", pendingObj.toString())
                .putString("items_json", nextArr.toString())
                .putInt("done_count", doneCount)
                .putInt("total_count", totalCount)
                .putString("badge", badge)
                .apply();

            updateAllWidgets(context);

            String shortTitle = (taskTitle != null && !taskTitle.isEmpty()) ? taskTitle : "事项";
            Toast.makeText(context, "✓ 已完成：" + shortTitle, Toast.LENGTH_SHORT).show();

            boolean handledByLiveWebView = MainActivity.notifyWidgetTaskCompleted(taskId, nowMs);
            if (!handledByLiveWebView) {
                syncCompletionToGiteeAsync(context, taskId, nowMs);
            }
        } catch (Exception ignored) {}
    }

    private static void syncCompletionToGiteeAsync(final Context context, final String taskId, final long completedAt) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    SharedPreferences prefs = context.getSharedPreferences("timetrace_widget_prefs", Context.MODE_PRIVATE);
                    String token = prefs.getString("gitee_token", "");
                    String gistId = prefs.getString("gist_id", "");
                    if (token == null || token.isEmpty() || gistId == null || gistId.isEmpty()) return;

                    String getUrlStr = "https://gitee.com/api/v5/gists/"
                        + URLEncoder.encode(gistId, "UTF-8")
                        + "?access_token=" + URLEncoder.encode(token, "UTF-8")
                        + "&_t=" + System.currentTimeMillis();
                    HttpURLConnection getConn = (HttpURLConnection) new URL(getUrlStr).openConnection();
                    getConn.setRequestMethod("GET");
                    getConn.setConnectTimeout(8000);
                    getConn.setReadTimeout(8000);
                    if (getConn.getResponseCode() != 200) return;

                    StringBuilder sb = new StringBuilder();
                    try (InputStream is = getConn.getInputStream();
                         BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                    }
                    JSONObject gistObj = new JSONObject(sb.toString());
                    JSONObject filesObj = gistObj.optJSONObject("files");
                    if (filesObj == null) return;
                    JSONObject syncFile = filesObj.optJSONObject("timetrace_todo_sync_v1.json");
                    if (syncFile == null) return;
                    String content = syncFile.optString("content", "");
                    if (content.isEmpty()) return;

                    JSONObject storeObj = new JSONObject(content);
                    JSONArray tasks = storeObj.optJSONArray("tasks");
                    if (tasks == null) return;
                    boolean modified = false;
                    for (int i = 0; i < tasks.length(); i++) {
                        JSONObject t = tasks.optJSONObject(i);
                        if (t != null && taskId.equals(t.optString("id"))) {
                            t.put("completedAt", completedAt);
                            t.put("expiredAt", JSONObject.NULL);
                            t.put("updatedAt", completedAt);
                            modified = true;
                            break;
                        }
                    }
                    if (!modified) return;
                    storeObj.put("updatedAt", completedAt);

                    JSONObject patchBody = new JSONObject();
                    patchBody.put("access_token", token);
                    JSONObject patchFiles = new JSONObject();
                    JSONObject patchFileContent = new JSONObject();
                    patchFileContent.put("content", storeObj.toString());
                    patchFiles.put("timetrace_todo_sync_v1.json", patchFileContent);
                    patchBody.put("files", patchFiles);

                    String patchUrlStr = "https://gitee.com/api/v5/gists/" + URLEncoder.encode(gistId, "UTF-8");
                    HttpURLConnection patchConn = (HttpURLConnection) new URL(patchUrlStr).openConnection();
                    patchConn.setRequestMethod("PATCH");
                    patchConn.setConnectTimeout(8000);
                    patchConn.setReadTimeout(8000);
                    patchConn.setDoOutput(true);
                    patchConn.setRequestProperty("Content-Type", "application/json;charset=UTF-8");
                    byte[] outBytes = patchBody.toString().getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = patchConn.getOutputStream()) {
                        os.write(outBytes);
                        os.flush();
                    }
                    patchConn.getResponseCode();
                } catch (Exception ignored) {}
            }
        }).start();
    }

    public static RemoteViews buildItemRowViews(Context context, JSONObject item) {
        RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_item_timetrace);
        String taskId = item != null ? item.optString("id", "") : "";
        String itemTitle = item != null ? item.optString("title", "未命名事项") : "未命名事项";
        String itemSub = item != null ? item.optString("sub", "") : "";
        boolean isOverdue = item != null && item.optBoolean("isOverdue", false);

        row.setTextViewText(R.id.widget_row_title, itemTitle);
        row.setTextViewText(R.id.widget_row_sub, itemSub);
        row.setTextColor(R.id.widget_row_sub, isOverdue ? Color.parseColor("#FCA5A5") : Color.parseColor("#CBD5E1"));

        Intent openFill = new Intent();
        openFill.putExtra("widget_action", "open");
        row.setOnClickFillInIntent(R.id.widget_row_content, openFill);

        if (!taskId.isEmpty()) {
            Intent checkFill = new Intent();
            checkFill.putExtra("widget_action", "complete");
            checkFill.putExtra("task_id", taskId);
            checkFill.putExtra("task_title", itemTitle);
            row.setOnClickFillInIntent(R.id.widget_row_check, checkFill);
        } else {
            row.setOnClickFillInIntent(R.id.widget_row_check, openFill);
        }
        return row;
    }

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
        String title = prefs.getString("title", "今日待办");
        String badge = prefs.getString("badge", "");
        String itemsJson = prefs.getString("items_json", "[]");

        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_badge, badge);
        views.setEmptyView(R.id.widget_list, R.id.widget_empty);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        // 点击小组件主体/标题/空状态：直接打开 App 内的「日程」界面
        Intent openScheduleIntent = new Intent(context, MainActivity.class);
        openScheduleIntent.setAction(ACTION_OPEN_FROM_WIDGET);
        openScheduleIntent.setData(Uri.parse("timetrace://open/schedule"));
        openScheduleIntent.putExtra("from_widget", true);
        openScheduleIntent.putExtra("target_tab", "todo");
        openScheduleIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openSchedulePi = PendingIntent.getActivity(context, 1, openScheduleIntent, piFlags);

        views.setOnClickPendingIntent(R.id.widget_root, openSchedulePi);
        views.setOnClickPendingIntent(R.id.widget_header, openSchedulePi);
        views.setOnClickPendingIntent(R.id.widget_empty, openSchedulePi);

        // 列表行内点击模板：必须使用 FLAG_MUTABLE (API 31+) 以保留 fillInIntent 参数
        int templateFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) {
            templateFlags |= PendingIntent.FLAG_MUTABLE;
        }
        Intent templateIntent = new Intent(context, WidgetActionActivity.class);
        templateIntent.setData(Uri.parse("timetrace://widget/action"));
        templateIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
        PendingIntent templatePi = PendingIntent.getActivity(context, 2001, templateIntent, templateFlags);
        views.setPendingIntentTemplate(R.id.widget_list, templatePi);

        JSONArray arr = null;
        try {
            arr = new JSONArray(itemsJson);
        } catch (Exception ignored) {}

        if (Build.VERSION.SDK_INT >= 31) {
            RemoteViews.RemoteCollectionItems.Builder builder = new RemoteViews.RemoteCollectionItems.Builder()
                .setHasStableIds(true)
                .setViewTypeCount(1);
            if (arr != null) {
                HashSet<Long> usedIds = new HashSet<>();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item == null) continue;
                    String tid = item.optString("id", "");
                    long stableId = tid.isEmpty() ? (long) i : (((long) tid.hashCode()) & 0xFFFFFFFFL);
                    if (!usedIds.add(stableId)) {
                        stableId = 0x4000000000000000L + i;
                        usedIds.add(stableId);
                    }
                    builder.addItem(stableId, buildItemRowViews(context, item));
                }
            }
            views.setRemoteAdapter(R.id.widget_list, builder.build());
            mgr.updateAppWidget(appWidgetId, views);
        } else {
            Intent svcIntent = new Intent(context, TimeTraceWidgetService.class);
            svcIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            svcIntent.setData(Uri.parse(svcIntent.toUri(Intent.URI_INTENT_SCHEME)));
            views.setRemoteAdapter(R.id.widget_list, svcIntent);
            mgr.updateAppWidget(appWidgetId, views);
            mgr.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_list);
        }
    }
}
