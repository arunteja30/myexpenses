# SpendWise — Deployment & Configuration Guide

## 1. Render Deployment (Web Service — Node.js)

> **Important:** Render **Static Sites** cannot execute `/api/gemini` or `/api/notify`. Deploy SpendWise as a **Render Web Service (Node)** using `server.js` (configured in `render.yaml` and `package.json`).

1. In **Render Dashboard**, create a **Web Service** connected to your repo:
   - **Runtime / Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
2. Add the following **Environment Variables** in Render:
   - `GEMINI_API_KEY` — Your Google Gemini API key (enables Live AI Advisor & Receipt Scanner via `/api/gemini` for signed-in users).
   - `FIREBASE_SERVICE_ACCOUNT_JSON` — Full JSON content from **Firebase Console → Project Settings → Service Accounts → Generate new private key** (enables background push notifications via `/api/notify`).
   - *(Optional)* `REQUIRE_PRO` — Set to `true` to restrict Live AI strictly to users whose `users/<uid>/profile/plan` is `"pro"` or `"paid"`.
   - *(Optional)* `ALLOWED_ORIGIN` — Restrict CORS origin on `/api/*` when hosting frontend and `server.js` on separate domains (defaults to `*`).

### Keeping Render Free Web Service Awake (`cron-job.org`)
Render's free Web Service sleeps after 15 minutes of inactivity. To keep `/api/gemini` and `/api/notify` responsive 24/7:
1. Create a free cron job on **cron-job.org**.
2. Set URL to `https://<your-render-web-service>.onrender.com/health` (`GET`, returns `{"status":"ok","uptime":...}`).
3. Set schedule to every **14 minutes** (`*/14 * * * *`).

*(Alternative: Deploying to **Vercel** runs `index.html` + `api/gemini.js` + `api/notify.js` serverlessly without sleep delays.)*

---

## 2. Firebase Realtime Database & FCM Setup

1. Open **Firebase Console → Realtime Database → Rules**.
2. Paste the contents of `database.rules.json` and click **Publish** (enforces user isolation, `inviteCode`-verified family joins, `".indexOn": ["date"]` on expenses, and authenticated reads on `app_config`).
3. Enable **FCM Background Push Notifications**:
   - Go to **Firebase Console → Project Settings → Cloud Messaging → Web Push certificates** and generate/copy the **Key pair**.
   - In **Firebase Realtime Database → Data**, add:
     ```json
     "app_config": {
       "fcm_vapid_key": "<YOUR_PUBLIC_VAPID_KEY>"
     }
     ```
   - *(Do **not** store `gemini_key` in Firebase `app_config` — keep `GEMINI_API_KEY` strictly in Render/Vercel Environment Variables.)*

---

## 3. Notifications Overview

### Background Push Notifications (Works Even When App Is Closed)
Triggered via `/api/notify` (`api/notify.js`) + Firebase Cloud Messaging (`sw.js` `push` & `notificationclick` listeners) using `data`-only FCM payloads, per-device tokens (`users/<uid>/fcmTokens/<deviceId>`, auto-removed on sign-out), and deep-link routing (`/#family-splits`, `/#cards`) when tapped on web or mobile PWA:
- **New Family Split:** Notifies tagged family members when someone logs a shared expense.
- **Settlement Request:** Notifies the receiver when someone taps **Settle Up**.
- **Settlement Accepted / Declined:** Notifies the sender when the receiver responds.

### In-App & Local OS Notifications
Displayed in the **Bell Icon** (`#notificationsModal`) and via `ServiceWorkerRegistration.showNotification()`:
- **Credit Card Due Alerts:** Cards with an unpaid balance due within 5 days.
- **Credit Card Utilization Alerts:** Cards at `>= 30%` or `>= 70%` of credit limit.
- **Category Budget Alerts:** Categories at `>= 90%` or `>= 100%` of monthly cap.

---

## 4. Google Play Store Packaging (TWA)

1. Deploy the app to your live **HTTPS** domain.
2. Open **pwabuilder.com**, enter your live URL, and generate the **Android (TWA)** `.aab` bundle + `assetlinks.json`.
3. Host `.well-known/assetlinks.json` on your domain so Android hides the browser address bar.
4. Use `https://<your-domain>/privacy.html` as your **Privacy Policy URL** in Google Play Console (in-app account deletion is available under **Settings → Backup & Security → Danger Zone → Delete Account & Data**).

---

## 5. Local Development & Verification

```bash
# Run unified server locally (serves static app + /api/gemini + /api/notify + /health)
node server.js

# Run unit tests (date parsing, card due countdowns, family split settlements, HTML escaping)
node scratch/test_finance_logic.js
```
