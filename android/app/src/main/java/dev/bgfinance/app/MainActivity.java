package dev.bgfinance.app;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/** O app é o próprio site do BG Finance numa janela, mais a ponte "BGAndroid" para os ajustes do celular. */
public class MainActivity extends Activity {
    static final String HOST = Uri.parse(Api.BASE).getHost();
    static final int PICK_FILE = 7;
    WebView web;
    ValueCallback<Uri[]> fileCallback;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        setContentView(web);
        CookieManager.getInstance().setAcceptCookie(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " BGFinanceApp/" + version());
        web.addJavascriptInterface(new Bridge(), "BGAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost()) && "/auth/google".equals(u.getPath())) {
                    // o Google não deixa logar dentro do app: abre no Chrome e volta com bgfinance://login
                    openOutside(Uri.parse(Api.BASE + "/auth/google?app=1"));
                    return true;
                }
                if (HOST.equals(u.getHost())) return false;
                // link de fora (Telegram, e-mail, GitHub...): abre no app certo
                openOutside(u);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try { startActivityForResult(params.createIntent(), PICK_FILE); }
                catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });
        web.setDownloadListener((url, ua, cd, mime, len) -> {
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                Toast.makeText(this, "Para baixar arquivos, abra o BG Finance no navegador.", Toast.LENGTH_LONG).show();
            } else {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
            }
        });
        if (!openLogin(getIntent())) {
            if (saved != null) web.restoreState(saved);
            else web.loadUrl(Api.BASE + "/");
        }

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openLogin(intent);
    }

    /** Volta do login com Google no Chrome (bgfinance://login?code=... ou ?error=...). */
    boolean openLogin(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"bgfinance".equals(data.getScheme()) || !"login".equals(data.getHost())) return false;
        intent.setData(null);
        String code = data.getQueryParameter("code");
        String error = data.getQueryParameter("error");
        if (code != null && code.matches("[\\w-]{30,60}")) web.loadUrl(Api.BASE + "/auth/app-login?code=" + code);
        else web.loadUrl(Api.BASE + "/login.html?google=" + (error != null && error.matches("[a-z]{1,20}") ? error : "erro"));
        return true;
    }

    void openOutside(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
    }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        if (req == PICK_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(req, result, data);
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    @Override protected void onResume() {
        super.onResume();
        // voltou dos ajustes do Android: a página atualiza o que mostra
        web.evaluateJavascript("window.onAndroidResume && window.onAndroidResume()", null);
        new Thread(() -> Api.flush(getApplicationContext())).start();
    }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    String version() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
    }

    boolean notificationAccess() {
        String list = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        return list != null && list.contains(new ComponentName(this, DebitListener.class).flattenToString());
    }

    /** Usada pela página (só existe dentro do app). */
    class Bridge {
        @JavascriptInterface public String version() { return MainActivity.this.version(); }
        @JavascriptInterface public boolean hasKey() { return Api.hasKey(getApplicationContext()); }
        @JavascriptInterface public void setKey(String key) {
            Api.setKey(getApplicationContext(), key);
            new Thread(() -> Api.flush(getApplicationContext())).start();
        }
        @JavascriptInterface public boolean notificationAccess() { return MainActivity.this.notificationAccess(); }
        @JavascriptInterface public void openNotificationAccess() {
            runOnUiThread(() -> {
                try { startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
                catch (Exception e) { startActivity(new Intent(Settings.ACTION_SETTINGS)); }
            });
        }
        @JavascriptInterface public boolean autoDebit() { return Api.autoDebit(getApplicationContext()); }
        @JavascriptInterface public void setAutoDebit(boolean on) { Api.setAutoDebit(getApplicationContext(), on); }
        @JavascriptInterface public boolean batteryFree() {
            PowerManager pm = getSystemService(PowerManager.class);
            return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        }
        @JavascriptInterface public void openBattery() {
            runOnUiThread(() -> {
                try { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
                catch (Exception e) { startActivity(new Intent(Settings.ACTION_SETTINGS)); }
            });
        }
    }
}
