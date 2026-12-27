package com.lightwatch.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The web screens talk to the background power watcher through this plugin. */
@CapacitorPlugin(name = "PowerWatch")
public class PowerWatchPlugin extends Plugin {

    @PluginMethod
    public void enable(PluginCall call) {
        String api = call.getString("api");
        String device = call.getString("device");
        Integer areaId = call.getInt("areaId");
        if (api == null || device == null || areaId == null) {
            call.reject("Missing settings.");
            return;
        }
        Context c = getContext();
        SharedPreferences.Editor e = PowerWatchService.prefs(c).edit();
        e.putBoolean("enabled", true).putString("api", api.replaceAll("/+$", "")).putString("device", device)
         .putInt("areaId", areaId).putString("areaName", call.getString("areaName", ""));
        e.apply();
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7001);
        }
        PowerWatchService.start(c);
        call.resolve(statusObject(c));
    }

    @PluginMethod
    public void disable(PluginCall call) {
        Context c = getContext();
        PowerWatchService.prefs(c).edit().putBoolean("enabled", false).apply();
        c.stopService(new Intent(c, PowerWatchService.class));
        call.resolve(statusObject(c));
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject(getContext()));
    }

    /** Asks Android not to put the app to sleep, so the watcher keeps running with the screen off. */
    @PluginMethod
    public void allowBackground(PluginCall call) {
        Context c = getContext();
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        boolean already = pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName());
        if (!already) {
            try {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(i);
            } catch (Exception ex) {
                try {
                    Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    c.startActivity(i);
                } catch (Exception ignored) { }
            }
        }
        JSObject o = new JSObject();
        o.put("already", already);
        call.resolve(o);
    }

    static JSObject statusObject(Context c) {
        SharedPreferences p = PowerWatchService.prefs(c);
        JSObject o = new JSObject();
        o.put("enabled", p.getBoolean("enabled", false));
        o.put("areaId", p.getInt("areaId", 0));
        o.put("charging", PowerWatchService.isCharging(c));
        o.put("lastOk", p.getLong("lastOk", 0L));
        o.put("pending", PowerWatchService.pendingCount(c));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        o.put("unrestricted", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        return o;
    }
}
