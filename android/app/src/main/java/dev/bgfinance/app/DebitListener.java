package dev.bgfinance.app;

import android.app.Notification;
import android.content.Context;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.text.Normalizer;

/**
 * Lê as notificações dos apps de banco. Só o que fala de compra no débito sai do celular
 * (título e texto da notificação), e quem decide e lança é o BG Finance (/phone/notification).
 */
public class DebitListener extends NotificationListenerService {
    static final String[] BANKS = {"nubank", "com.nu.", "itau", "bradesco", "santander", "intermedium", "bancointer", "bb.android",
            "c6bank", "mercadopago", "picpay", "caixa", "sicredi", "sicoob", "neon", "original", "btg", "pagbank", "pagseguro",
            "next", "will", "agibank", "banrisul", "walletnfc", "spay", "messaging", "mms"};

    static boolean bank(String pkg) {
        String p = pkg.toLowerCase();
        for (String k : BANKS) if (p.contains(k)) return true;
        return false;
    }

    static String plain(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase();
    }

    /** Filtro do celular: precisa ter valor, falar de compra e de débito, e não falar de crédito/fatura/parcela. */
    static boolean looksLikeDebit(String full) {
        String s = plain(full);
        return s.contains("r$") && s.contains("compra") && s.contains("debito")
                && !s.contains("credito") && !s.contains("fatura") && !s.contains("parcel");
    }

    static String str(CharSequence c) { return c == null ? "" : c.toString(); }

    @Override public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            final Context c = getApplicationContext();
            String pkg = sbn.getPackageName();
            if (pkg.equals(getPackageName()) || !bank(pkg)) return;
            if (!Api.autoDebit(c)) return;
            Notification n = sbn.getNotification();
            if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
            Bundle e = n.extras;
            final String title = str(e.getCharSequence(Notification.EXTRA_TITLE));
            CharSequence big = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
            final String text = str(big != null ? big : e.getCharSequence(Notification.EXTRA_TEXT));
            if (!looksLikeDebit(title + " " + text)) return;
            // "when" é a hora que o banco deu à notificação: repostar a mesma não conta duas vezes,
            // duas compras iguais (mesmo valor e lugar) ficam diferentes
            String id = pkg + ":" + Integer.toHexString((title + text).hashCode()) + ":" + n.when;
            if (!Api.firstTime(c, id)) return;
            new Thread(() -> Api.send(c, title, text)).start();
        } catch (Throwable ignored) {}
    }
}
