package com.zhanshiqing.timetrace;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

public class WidgetActionActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        overridePendingTransition(0, 0);
        try {
            Intent intent = getIntent();
            String action = intent != null ? intent.getStringExtra("widget_action") : null;
            if ("complete".equals(action)) {
                String taskId = intent.getStringExtra("task_id");
                String taskTitle = intent.getStringExtra("task_title");
                if (taskId != null && !taskId.isEmpty()) {
                    TimeTraceWidgetProvider.handleCompleteTaskOnWidget(getApplicationContext(), taskId, taskTitle);
                }
            } else {
                Intent openIntent = new Intent(this, MainActivity.class);
                openIntent.setAction(TimeTraceWidgetProvider.ACTION_OPEN_FROM_WIDGET);
                openIntent.setData(Uri.parse("timetrace://open/schedule"));
                openIntent.putExtra("from_widget", true);
                openIntent.putExtra("target_tab", "todo");
                openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(openIntent);
            }
        } catch (Exception ignored) {}
        finish();
        overridePendingTransition(0, 0);
    }
}
