# LightWatch

Is there light on your street? LightWatch shows live power (NEPA) status for your area, based on one-tap reports from your neighbours.

## What it does

- **Live status per area**: ON, OFF or unknown, with a confidence level that rises as more neighbours agree.
- **One-tap reports**: "Light is ON" or "Light is OFF". Anonymous, one report per minute per phone.
- **History**: how long each cut or supply lasted, hours of light per day for the last week.
- **Usual pattern**: a 24-hour strip showing when light usually comes, and the chance of light right now.
- **Ranking**: which areas in your city get the most light.
- **Generator cost log**: litres, hours and price per day, with monthly totals.
- **Alerts** while the app is open, and a PWA you can add to your home screen.
- **Privacy**: no sign-up. Each phone has a random code, stored only as a salted hash on the server. "Delete everything" removes all of it.

## Run it

1. Create a Postgres database (a free one at neon.tech works) and copy its connection string.
2. `cp .env.example .env` and fill in `DATABASE_URL` and a long random `DEVICE_SALT`.
3. `npm install`, then `npm start`, and open http://localhost:3000.

## Tests

With the server running against a throwaway database:

```
npm test                         # API tests
node tests/ui.test.js            # phone-sized browser test (needs Playwright)
```

## How the status is worked out

Each phone's latest report in the last 45 minutes votes, and newer votes weigh more. More phones agreeing means higher confidence. With no report for 3 hours the status becomes "unknown". History, daily hours and the usual pattern come from the same votes (`src/power.js`).

## Roadmap

Push notifications when the app is closed, WhatsApp share cards, outage reports for generator and solar sellers (sponsored listings), more languages.

## Android app (automatic, no tapping)

`mobile/` wraps the website in a Capacitor app and adds a small background service (`mobile/native/java`). Once automatic mode is on, the phone reports by itself when the charger is plugged in or removed, even with the app closed, and keeps changes made while offline (sent later with their real time). It restarts after a reboot or update.

- Download: https://github.com/Chinonso-Nweke/lightwatch/releases/tag/android-latest (built by `.github/workflows/android.yml`).
- Find my area uses the phone's location. The server turns a rounded position into a state, town and area name through OpenStreetMap (`GET /api/geo`). Nothing is stored.
- On some phones (Xiaomi, Tecno, Infinix, Samsung) also allow "Autostart" and set battery to "No restrictions" so the system never stops the watcher.
