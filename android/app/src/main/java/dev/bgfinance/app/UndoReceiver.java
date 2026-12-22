package dev.bgfinance.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Botão "Desfazer" da notificação: apaga o lançamento no BG Finance. */
public class UndoReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        final String cid = intent.getStringExtra("cid");
        final int nid = intent.getIntExtra("nid", 2);
        if (cid == null) return;
        final Context c = context.getApplicationContext();
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { Notifier.undone(c, nid, Api.undo(c, cid)); } finally { pr.finish(); }
        }).start();
    }
}
