package com.zhanshiqing.timetrace;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 2001;
    private static MainActivity activeInstance = null;

    private WebView webView;
    private boolean pageLoaded = false;
    private String pendingLaunchTab = "";
    private ValueCallback<Uri[]> filePathCallback;
    private int insetTopDp = 0;
    private int insetBotDp = 0;
    private int kbHeightDp = 0;

    public static boolean notifyWidgetTaskCompleted(final String taskId, final long completedAt) {
        final MainActivity inst = activeInstance;
        if (inst == null || inst.webView == null || !inst.pageLoaded) {
            return false;
        }
        inst.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    SharedPreferences prefs = inst.getSharedPreferences("timetrace_widget_prefs", MODE_PRIVATE);
                    String pendingRaw = prefs.getString("pending_completed_json", "{}");
                    JSONObject obj = new JSONObject(pendingRaw);
                    obj.remove(taskId);
                    prefs.edit().putString("pending_completed_json", obj.toString()).apply();

                    String js = "window.TimeTraceApp && window.TimeTraceApp.completeTaskFromWidget && window.TimeTraceApp.completeTaskFromWidget("
                        + JSONObject.quote(taskId) + ", " + completedAt + ");";
                    inst.webView.evaluateJavascript(js, null);
                } catch (Exception ignored) {}
            }
        });
        return true;
    }

    private boolean isSystemInNightMode() {
        try {
            int nightModeFlags = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            return nightModeFlags == Configuration.UI_MODE_NIGHT_YES;
        } catch (Exception ignored) {}
        return false;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = this;
        inspectLaunchIntent(getIntent(), false);
        boolean initDark = isSystemInNightMode();
        setupEdgeToEdge(initDark);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor(initDark ? "#0B091E" : "#2B1E54"));
        setContentView(webView);
        insetTopDp = getFallbackStatusBarDp();

        webView.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                float density = getResources().getDisplayMetrics().density;
                if (density <= 0f) density = 1f;
                int sysTopDp = Math.round(insets.getSystemWindowInsetTop() / density);
                int newTopDp = Math.max(getFallbackStatusBarDp(), sysTopDp);
                int rawBotDp = Math.round(insets.getSystemWindowInsetBottom() / density);
                int newBotDp = insetBotDp;
                int newKbDp = 0;
                if (rawBotDp <= 64) {
                    newBotDp = rawBotDp;
                    newKbDp = 0;
                } else {
                    newKbDp = Math.max(0, rawBotDp - insetBotDp);
                }
                if (newTopDp != insetTopDp || newBotDp != insetBotDp || newKbDp != kbHeightDp) {
                    insetTopDp = newTopDp;
                    insetBotDp = newBotDp;
                    kbHeightDp = newKbDp;
                    injectSafeInsets();
                }
                return insets;
            }
        });

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setTextZoom(100);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
                injectSafeInsets();
                flushWidgetEventsToWeb();
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择备份文件"), FILE_CHOOSER_REQ);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
        webView.loadUrl("file:///android_asset/index.html");
        registerModernBackDispatcher();
    }

    private void registerModernBackDispatcher() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Method getDispatcher = Activity.class.getMethod("getOnBackInvokedDispatcher");
                Object dispatcher = getDispatcher.invoke(this);
                Class<?> cbInterface = Class.forName("android.window.OnBackInvokedCallback");
                Object callback = Proxy.newProxyInstance(
                    cbInterface.getClassLoader(),
                    new Class<?>[]{cbInterface},
                    new InvocationHandler() {
                        @Override
                        public Object invoke(Object proxy, Method method, Object[] args) {
                            if ("onBackInvoked".equals(method.getName())) {
                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        handleUnifiedBack();
                                    }
                                });
                            }
                            return null;
                        }
                    }
                );
                Method registerMethod = dispatcher.getClass().getMethod("registerOnBackInvokedCallback", int.class, cbInterface);
                registerMethod.invoke(dispatcher, 0, callback);
            } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        inspectLaunchIntent(intent, true);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        final boolean isDark = (newConfig.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        setupEdgeToEdge(isDark);
        if (pageLoaded && webView != null) {
            webView.post(new Runnable() {
                @Override
                public void run() {
                    webView.evaluateJavascript(
                        "window.TimeTraceApp && window.TimeTraceApp.applySystemTheme && window.TimeTraceApp.applySystemTheme(" + (isDark ? "true" : "false") + ");",
                        null
                    );
                }
            });
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        activeInstance = this;
        final boolean isDark = isSystemInNightMode();
        setupEdgeToEdge(isDark);
        if (pageLoaded) {
            if (webView != null) {
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript(
                            "window.TimeTraceApp && window.TimeTraceApp.applySystemTheme && window.TimeTraceApp.applySystemTheme(" + (isDark ? "true" : "false") + ");",
                            null
                        );
                    }
                });
            }
            flushWidgetEventsToWeb();
        }
    }

    @Override
    protected void onDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.onDestroy();
    }

    private void inspectLaunchIntent(Intent intent, boolean isNewIntent) {
        if (intent == null) return;
        boolean fromWidget = TimeTraceWidgetProvider.ACTION_OPEN_FROM_WIDGET.equals(intent.getAction())
            || intent.getBooleanExtra("from_widget", false);
        if (fromWidget) {
            String tab = intent.getStringExtra("target_tab");
            pendingLaunchTab = (tab != null && !tab.isEmpty()) ? tab : "todo";
            intent.removeExtra("from_widget");
            if (isNewIntent && pageLoaded && webView != null) {
                final String target = pendingLaunchTab;
                pendingLaunchTab = "";
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript(
                            "window.TimeTraceApp && window.TimeTraceApp.openFromWidget && window.TimeTraceApp.openFromWidget(" + JSONObject.quote(target) + ");",
                            null
                        );
                    }
                });
            }
        }
    }

    private void flushWidgetEventsToWeb() {
        if (webView == null || !pageLoaded) return;
        webView.post(new Runnable() {
            @Override
            public void run() {
                webView.evaluateJavascript(
                    "window.TimeTraceApp && window.TimeTraceApp.syncPendingFromAndroidWidget && window.TimeTraceApp.syncPendingFromAndroidWidget();",
                    null
                );
            }
        });
    }

    private int getFallbackStatusBarDp() {
        try {
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
            if (resId > 0) {
                int px = getResources().getDimensionPixelSize(resId);
                return Math.max(28, Math.round(px / density));
            }
        } catch (Exception ignored) {}
        return 30;
    }

    private void injectSafeInsets() {
        if (webView == null) return;
        final boolean isKbOpen = kbHeightDp > 48;
        final String js = "document.documentElement.style.setProperty('--safe-top','" + insetTopDp + "px');"
            + "document.documentElement.style.setProperty('--safe-bot','" + insetBotDp + "px');"
            + "document.documentElement.style.setProperty('--kb-height','" + kbHeightDp + "px');"
            + "if(document.body){document.body.classList.toggle('kb-open'," + (isKbOpen ? "true" : "false") + ");}";
        webView.post(new Runnable() {
            @Override
            public void run() {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private void setupEdgeToEdge(final boolean isDark) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Window window = getWindow();
                int bg = Color.parseColor(isDark ? "#0B091E" : "#2B1E54");
                window.getDecorView().setBackgroundColor(bg);
                if (webView != null) webView.setBackgroundColor(bg);

                if (Build.VERSION.SDK_INT >= 30) {
                    window.setDecorFitsSystemWindows(false);
                }
                int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
                window.getDecorView().setSystemUiVisibility(flags);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    window.setStatusBarColor(Color.TRANSPARENT);
                    window.setNavigationBarColor(Color.TRANSPARENT);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.setNavigationBarContrastEnforced(false);
                }
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && event.getRepeatCount() == 0) {
            handleUnifiedBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        handleUnifiedBack();
    }

    private void handleUnifiedBack() {
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){if(window.TimeTraceApp&&window.TimeTraceApp.handleBackGesture){return window.TimeTraceApp.handleBackGesture();}return 'none';})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if ("\"closed\"".equals(value)) {
                            return;
                        }
                        if (value != null && value.startsWith("\"unsaved:")) {
                            String cnt = value.replace("\"", "").substring(8);
                            showUnsavedExitDialog(cnt);
                        } else {
                            finish();
                        }
                    }
                }
            );
        } else {
            super.onBackPressed();
        }
    }

    private void showUnsavedExitDialog(String countStr) {
        new AlertDialog.Builder(this)
            .setTitle("⚠️ 内容尚未云保存或备份")
            .setMessage("检测到你有 " + countStr + " 项事项尚未云同步或导出本地备份。\n\n若卸载应用或清理手机数据，未备份的内容将会丢失。建议先前往「我的」页面同步或导出备份！")
            .setPositiveButton("去同步 / 备份", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    if (webView != null) {
                        webView.evaluateJavascript("window.TimeTraceApp.switchTab('settings');", null);
                    }
                }
            })
            .setNegativeButton("仍要退出", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    MainActivity.super.onBackPressed();
                }
            })
            .show();
    }

    public class AndroidBridge {
        @JavascriptInterface
        public boolean isSystemDarkMode() {
            return isSystemInNightMode();
        }

        @JavascriptInterface
        public void setStatusBarDark(boolean isDark) {
            setupEdgeToEdge(isDark);
        }

        @JavascriptInterface
        public String consumeLaunchTab() {
            String tab = pendingLaunchTab != null ? pendingLaunchTab : "";
            pendingLaunchTab = "";
            return tab;
        }

        @JavascriptInterface
        public String consumeWidgetCompletions() {
            try {
                SharedPreferences prefs = getSharedPreferences("timetrace_widget_prefs", MODE_PRIVATE);
                String raw = prefs.getString("pending_completed_json", "{}");
                if (raw != null && !"{}".equals(raw)) {
                    prefs.edit().putString("pending_completed_json", "{}").apply();
                    return raw;
                }
            } catch (Exception ignored) {}
            return "{}";
        }

        @JavascriptInterface
        public void updateTodayWidgetV2(
            String title,
            String badge,
            String itemsJson,
            int doneCount,
            int totalCount,
            String giteeToken,
            String gistId
        ) {
            try {
                SharedPreferences prefs = getSharedPreferences("timetrace_widget_prefs", MODE_PRIVATE);
                prefs.edit()
                    .putString("title", title != null ? title : "今日待办")
                    .putString("badge", badge != null ? badge : "")
                    .putString("items_json", itemsJson != null ? itemsJson : "[]")
                    .putInt("done_count", doneCount)
                    .putInt("total_count", totalCount)
                    .putString("gitee_token", giteeToken != null ? giteeToken : "")
                    .putString("gist_id", gistId != null ? gistId : "")
                    .apply();
                TimeTraceWidgetProvider.updateAllWidgets(MainActivity.this);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void updateTodayWidget(String title, String badge, String itemsText) {
            try {
                SharedPreferences prefs = getSharedPreferences("timetrace_widget_prefs", MODE_PRIVATE);
                prefs.edit()
                    .putString("title", title != null ? title : "今日待办")
                    .putString("badge", badge != null ? badge : "")
                    .putString("items", itemsText != null ? itemsText : "")
                    .apply();
                TimeTraceWidgetProvider.updateAllWidgets(MainActivity.this);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public boolean saveBackupFile(String filename, String content) {
            try {
                byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
                String mime = filename.endsWith(".csv") ? "text/csv" : "application/json";
                return writeBytesToDownloads(filename, bytes, mime);
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public boolean saveBackupBase64(String filename, String base64Data, String mimeType) {
            try {
                byte[] bytes = android.util.Base64.decode(base64Data, android.util.Base64.DEFAULT);
                String mime = (mimeType != null && !mimeType.isEmpty())
                    ? mimeType
                    : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                return writeBytesToDownloads(filename, bytes, mime);
            } catch (Exception ignored) {}
            return false;
        }

        private boolean writeBytesToDownloads(String filename, byte[] bytes, String mimeType) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    ContentResolver resolver = getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        try (OutputStream os = resolver.openOutputStream(uri)) {
                            if (os != null) {
                                os.write(bytes);
                                os.flush();
                                return true;
                            }
                        }
                    }
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    File out = new File(dir, filename);
                    try (FileOutputStream fos = new FileOutputStream(out)) {
                        fos.write(bytes);
                        fos.flush();
                        return true;
                    }
                }
            } catch (Exception ignored) {}
            return false;
        }
    }
}
