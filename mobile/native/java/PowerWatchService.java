package com.lightwatch.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Keeps running in the background (with a small notification) and tells the LightWatch server
 * when the charger is plugged in or removed. Changes made while there is no internet are kept
 * on the phone and sent later with the time they really happened.
 */
public class PowerWatchService extends Service {
    private static final String CHANNEL = "lightwatch_watch";
    private static final long HEARTBEAT_MS = 5 * 60 * 1000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private BroadcastReceiver powerReceiver;
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            report(isCharging(PowerWatchService.this), false);
            handler.postDelayed(this, HEARTBEAT_MS);
        }
    };

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("lightwatch", Context.MODE_PRIVATE);
    }

    static void start(Context c) {
        Intent i = new Intent(c, PowerWatchService.class);
        ContextCompat.startForegroundService(c, i);
    }

    static boolean isCharging(Context c) {
        Intent b = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b == null) return false;
        return b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }

    static synchronized int pendingCount(Context c) {
        try { return new JSONArray(prefs(c).getString("queue", "[]")).length(); } catch (Exception e) { return 0; }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        makeChannel();
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(4207, n, 0x40000000); // FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            startForeground(4207, n);
        }
        powerReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                boolean on = Intent.ACTION_POWER_CONNECTED.equals(intent.getAction());
                report(on, true);
            }
        };
        IntentFilter f = new IntentFilter();
        f.addAction(Intent.ACTION_POWER_CONNECTED);
        f.addAction(Intent.ACTION_POWER_DISCONNECTED);
        ContextCompat.registerReceiver(this, powerReceiver, f, ContextCompat.RECEIVER_EXPORTED);
        handler.post(tick);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!prefs(this).getBoolean("enabled", false)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        try { if (powerReceiver != null) unregisterReceiver(powerReceiver); } catch (Exception ignored) { }
        super.onDestroy();
    }

    private void makeChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Power watching", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shows that LightWatch is watching the charger to know when the light goes or comes back.");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);
        String area = prefs(this).getString("areaName", "");
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_charging)
                .setContentTitle("LightWatch is watching the power")
                .setContentText(area.isEmpty() ? "Plug in or unplug the charger and it reports by itself." : "Reporting for " + area)
                .setContentIntent(pi)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }

    /** change=true: a real plug/unplug. It is kept in the queue until the server has it. */
    private void report(final boolean charging, final boolean change) {
        final long at = System.currentTimeMillis();
        final Context c = getApplicationContext();
        new Thread(new Runnable() {
            @Override public void run() {
                synchronized (PowerWatchService.class) {
                    SharedPreferences p = prefs(c);
                    if (!p.getBoolean("enabled", false)) return;
                    try {
                        JSONArray q = new JSONArray(p.getString("queue", "[]"));
                        if (change) {
                            JSONObject o = new JSONObject();
                            o.put("charging", charging);
                            o.put("at", at);
                            q.put(o);
                            while (q.length() > 40) q.remove(0);
                            p.edit().putString("queue", q.toString()).apply();
                        }
                        JSONArray rest = new JSONArray();
                        boolean failed = false;
                        for (int i = 0; i < q.length(); i++) {
                            JSONObject o = q.getJSONObject(i);
                            if (failed || !post(p, o.getBoolean("charging"), o.getLong("at"))) {
                                failed = true;
                                rest.put(o);
                            }
                        }
                        if (!failed && !change) {
                            // Nothing waiting: this is the regular "still here" signal.
                            if (post(p, charging, 0L)) p.edit().putLong("lastOk", System.currentTimeMillis()).apply();
                            else failed = true;
                        } else if (!failed) {
                            p.edit().putLong("lastOk", System.currentTimeMillis()).apply();
                        }
                        p.edit().putString("queue", rest.toString()).apply();
                    } catch (Exception ignored) { }
                }
            }
        }).start();
    }

    private static boolean post(SharedPreferences p, boolean charging, long at) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(p.getString("api", "") + "/api/areas/" + p.getInt("areaId", 0) + "/beat");
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("X-Device", p.getString("device", ""));
            conn.setDoOutput(true);
            JSONObject body = new JSONObject();
            body.put("charging", charging);
            if (at > 0) body.put("at", at);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) { os.write(bytes); }
            int code = conn.getResponseCode();
            // 4xx other than "too many requests" will never succeed, so drop it instead of retrying forever.
            return (code >= 200 && code < 300) || (code >= 400 && code < 500 && code != 429 && code != 408);
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
