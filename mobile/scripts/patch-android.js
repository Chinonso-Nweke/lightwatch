// Run from mobile/ after `npx cap add android`.
// Adds the permissions, the background power watcher, the phone icon and the signing key.
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const root = path.join(__dirname, "..");
const android = path.join(root, "android");
const manifestPath = path.join(android, "app/src/main/AndroidManifest.xml");
let m = fs.readFileSync(manifestPath, "utf8");

const perms = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
];
const permXml = perms.filter((p) => !m.includes(p)).map((p) => `    <uses-permission android:name="${p}" />`).join("\n");
const appXml = `
        <service android:name=".PowerWatchService" android:exported="false" android:foregroundServiceType="specialUse">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="Tells the LightWatch server when the charger is plugged in or removed, to show whether the mains power is on" />
        </service>
        <receiver android:name=".BootReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    `;
if (!m.includes("PowerWatchService")) {
  m = m.replace("<application", permXml + "\n    <application");
  m = m.replace("</application>", appXml + "</application>");
  fs.writeFileSync(manifestPath, m);
}

// Java sources go in the app's package folder.
const pkgDir = path.join(android, "app/src/main/java/com/lightwatch/app");
fs.mkdirSync(pkgDir, { recursive: true });
for (const f of fs.readdirSync(path.join(root, "native/java"))) {
  fs.copyFileSync(path.join(root, "native/java", f), path.join(pkgDir, f));
}

// App icon at every size.
const res = path.join(android, "app/src/main/res");
try {
  execSync("command -v convert", { stdio: "ignore" });
  fs.rmSync(path.join(res, "mipmap-anydpi-v26"), { recursive: true, force: true });
  const icon = path.join(root, "..", "public", "icon-512.png");
  for (const [d, px] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
    fs.mkdirSync(path.join(res, "mipmap-" + d), { recursive: true });
    for (const n of ["ic_launcher", "ic_launcher_round", "ic_launcher_foreground"]) {
      execSync(`convert "${icon}" -resize ${px}x${px} "${path.join(res, "mipmap-" + d, n + ".png")}"`);
    }
  }
} catch { console.log("No icon conversion available: keeping the default icon"); }

// Sign every build with the same key so a new APK installs over the old one. Sideload key, not for the Play Store.
const gradle = path.join(android, "app/build.gradle");
let g = fs.readFileSync(gradle, "utf8");
if (!g.includes("lightwatch-debug.jks")) {
  g += `
android {
    signingConfigs {
        debug {
            storeFile file('../../keystore/lightwatch-debug.jks')
            storePassword 'lightwatch'
            keyAlias 'lightwatch'
            keyPassword 'lightwatch'
        }
    }
}
`;
  fs.writeFileSync(gradle, g);
}
console.log("Patched the Android project");
