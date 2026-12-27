package com.lightwatch.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the power watcher again after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (PowerWatchService.prefs(context).getBoolean("enabled", false)) {
            try { PowerWatchService.start(context); } catch (Exception ignored) { }
        }
    }
}
