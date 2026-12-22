package dev.bgfinance.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import org.json.JSONArray;
import org.json.JSONObject;

/** Conversa com o BG Finance. A chave do app fica só neste celular; o que falhar por falta de rede vai para uma fila. */
final class Api {
    static final String BASE = "https://bgfinancee.vercel.app";
    private static final Object LOCK = new Object();

    private Api() {}

    static SharedPreferences sp(Context c) { return c.getSharedPreferences("bgfinance", Context.MODE_PRIVATE); }

    static String key(Context c) { return sp(c).getString("key", ""); }
    static boolean hasKey(Context c) { return !key(c).isEmpty() && !sp(c).getBoolean("key_bad", false); }
    static void setKey(Context c, String k) { sp(c).edit().putString("key", k == null ? "" : k.trim()).putBoolean("key_bad", false).apply(); }

    /** Lançar sozinho as compras no débito (ligado por padrão). */
    static boolean autoDebit(Context c) { return sp(c).getBoolean("auto_debit", true); }
    static void setAutoDebit(Context c, boolean on) { sp(c).edit().putBoolean("auto_debit", on).apply(); }

    /** true só na primeira vez que essa notificação aparece (bancos repostam a mesma notificação). */
    static synchronized boolean firstTime(Context c, String id) {
        try {
            JSONArray seen = new JSONArray(sp(c).getString("seen", "[]"));
            for (int i = 0; i < seen.length(); i++) if (id.equals(seen.getString(i))) return false;
            seen.put(id);
            JSONArray keep = new JSONArray();
            for (int i = Math.max(0, seen.length() - 200); i < seen.length(); i++) keep.put(seen.get(i));
            sp(c).edit().putString("seen", keep.toString()).apply();
            return true;
        } catch (Exception e) { return true; }
    }

    /** Manda a notificação para o BG Finance (ele decide se é compra no débito). Roda fora da tela principal. */
    static void send(Context c, String title, String text) {
        synchronized (LOCK) {
            flushLocked(c);
            if (!deliver(c, title, text)) queue(c, title, text);
        }
    }

    /** Tenta de novo o que ficou na fila (sem rede, servidor fora do ar). */
    static void flush(Context c) {
        synchronized (LOCK) { flushLocked(c); }
    }

    private static void flushLocked(Context c) {
        JSONArray q = outbox(c), keep = new JSONArray();
        boolean stop = false;
        for (int i = 0; i < q.length(); i++) {
            JSONObject o = q.optJSONObject(i);
            if (o == null) continue;
            if (stop || !deliver(c, o.optString("title"), o.optString("text"))) { keep.put(o); stop = true; }
        }
        sp(c).edit().putString("outbox", keep.toString()).apply();
    }

    private static JSONArray outbox(Context c) {
        try { return new JSONArray(sp(c).getString("outbox", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    private static void queue(Context c, String title, String text) {
        try {
            JSONArray q = outbox(c);
            q.put(new JSONObject().put("title", title).put("text", text));
            while (q.length() > 50) q.remove(0);
            sp(c).edit().putString("outbox", q.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** false = tentar depois. true = resolvido (lançado, ignorado pelo servidor ou chave inválida). */
    private static boolean deliver(Context c, String title, String text) {
        if (!hasKey(c)) return false;
        String[] body = new String[1];
        int code = request(c, "POST", "/phone/notification", "title=" + enc(title) + "&text=" + enc(text), body);
        if (code == 401) {                      // chave revogada: o app pede outra quando você abrir o BG Finance
            sp(c).edit().putBoolean("key_bad", true).apply();
            Notifier.keyProblem(c);
            return false;
        }
        if (code == 201 && body[0] != null) {
            try {
                JSONObject r = new JSONObject(body[0]);
                Notifier.launched(c, r.optString("message", "Compra no débito lançada"), r.optString("client_id"));
                // avisos que essa compra gerou: limite do mês, duplicada, preço subiu, fora do padrão
                JSONArray alerts = r.optJSONArray("alerts");
                for (int i = 0; alerts != null && i < alerts.length(); i++) Notifier.alert(c, alerts.optString(i));
            } catch (Exception ignored) {}
            return true;
        }
        return code == 200 || code == 400;     // 200: não era débito / já lançado; 400: texto que não dá para ler
    }

    /** Desfaz um lançamento feito pelo app. */
    static boolean undo(Context c, String clientId) {
        int code = request(c, "DELETE", "/island/transactions/" + clientId, null, null);
        return code == 200 || code == 404;
    }

    private static String enc(String s) {
        try { return URLEncoder.encode(s == null ? "" : s, "UTF-8"); } catch (Exception e) { return ""; }
    }

    private static int request(Context c, String method, String path, String form, String[] out) {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(BASE + path).openConnection();
            h.setRequestMethod(method);
            h.setConnectTimeout(10000);
            h.setReadTimeout(15000);
            h.setRequestProperty("Authorization", "Bearer " + key(c));
            h.setRequestProperty("Accept", "application/json");
            if (form != null) {
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                try (OutputStream o = h.getOutputStream()) { o.write(form.getBytes("UTF-8")); }
            }
            int code = h.getResponseCode();
            if (out != null && code >= 200 && code < 300) {
                StringBuilder sb = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(h.getInputStream(), "UTF-8"))) {
                    String l;
                    while ((l = r.readLine()) != null) sb.append(l);
                }
                out[0] = sb.toString();
            }
            return code;
        } catch (Exception e) {
            return -1;
        } finally {
            if (h != null) h.disconnect();
        }
    }
}
