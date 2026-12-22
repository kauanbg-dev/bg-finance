package dev.bgfinance.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

/** Avisos do app: "Lançado: R$ 25,90 em PADARIA" com o botão Desfazer. */
final class Notifier {
    static final String CHANNEL = "lancamentos";
    private Notifier() {}

    static NotificationManager nm(Context c) {
        NotificationManager m = c.getSystemService(NotificationManager.class);
        if (m.getNotificationChannel(CHANNEL) == null) {
            m.createNotificationChannel(new NotificationChannel(CHANNEL, "Lançamentos automáticos", NotificationManager.IMPORTANCE_DEFAULT));
        }
        return m;
    }

    static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void launched(Context c, String message, String clientId) {
        int id = (int) (System.currentTimeMillis() & 0x7fffffff);
        Notification.Builder b = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Compra no débito lançada")
                .setContentText(message)
                .setStyle(new Notification.BigTextStyle().bigText(message))
                .setContentIntent(openApp(c))
                .setAutoCancel(true);
        if (clientId != null && !clientId.isEmpty()) {
            Intent undo = new Intent(c, UndoReceiver.class).putExtra("cid", clientId).putExtra("nid", id);
            PendingIntent pi = PendingIntent.getBroadcast(c, id, undo, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            b.addAction(new Notification.Action.Builder(null, "Desfazer", pi).build());
        }
        try { nm(c).notify(id, b.build()); } catch (SecurityException ignored) {}
    }

    static void alert(Context c, String message) {
        if (message == null || message.isEmpty()) return;
        int id = (int) ((System.currentTimeMillis() + message.hashCode()) & 0x7fffffff);
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Aviso do BG Finance")
                .setContentText(message)
                .setStyle(new Notification.BigTextStyle().bigText(message))
                .setContentIntent(openApp(c))
                .setAutoCancel(true)
                .build();
        try { nm(c).notify(id, n); } catch (SecurityException ignored) {}
    }

    static void undone(Context c, int id, boolean ok) {
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(ok ? "Lançamento desfeito" : "Não deu para desfazer")
                .setContentText(ok ? "A compra foi apagada do BG Finance." : "Sem conexão. Apague pelo app do BG Finance.")
                .setContentIntent(openApp(c))
                .setAutoCancel(true)
                .setTimeoutAfter(ok ? 8000 : 0)
                .build();
        try { nm(c).notify(id, n); } catch (SecurityException ignored) {}
    }

    static void keyProblem(Context c) {
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Abra o BG Finance")
                .setContentText("A conexão do app expirou. Abra o app uma vez para voltar a lançar as compras no débito.")
                .setContentIntent(openApp(c))
                .setAutoCancel(true)
                .build();
        try { nm(c).notify(1, n); } catch (SecurityException ignored) {}
    }
}
