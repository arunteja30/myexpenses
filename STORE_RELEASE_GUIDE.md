# SpendWise — Google Play Store & Apple App Store Build & Release Guide

## 1. Pre-Release Checklist (Required for Both Stores)

Before packaging for Android or iOS, ensure your live backend & PWA are deployed:
- [ ] **Live HTTPS URL:** Render Web Service (`node server.js`) or Vercel is live at `https://<your-domain>`.
- [ ] **Environment Variables Set:** `GEMINI_API_KEY` and `FIREBASE_SERVICE_ACCOUNT_JSON` configured on the server.
- [ ] **Firebase Console Ready:**
  - `database.rules.json` published in **Realtime Database → Rules**.
  - `app_config/fcm_vapid_key` set in **Realtime Database → Data**.
- [ ] **Store Compliance Already Built In:**
  - Public **Privacy Policy** at `https://<your-domain>/privacy.html` (`privacy.html`).
  - In-app **Account & Data Deletion** under **Settings → Backup & Security → Danger Zone → Delete Account & Data**.
  - Split `"any"` and `"maskable"` `192×192` / `512×512` icons in `manifest.json`.

---

## 2. Google Play Store Build & Process (Android TWA)

Because SpendWise is a full PWA, **Trusted Web Activity (TWA)** wraps your live HTTPS site into a signed Android App Bundle (`.aab`) with automatic web updates.

### Option A: PWABuilder (Fastest — No Android Studio Required)
1. Go to **[pwabuilder.com](https://www.pwabuilder.com/)** and enter `https://<your-domain>`.
2. Click **Package For Stores → Android → Generate Package**.
3. Configure:
   - **Package ID:** e.g. `com.spendwise.app`
   - **App Name:** `SpendWise`
   - **Theme / Background Color:** `#10b981` / `#ffffff`
   - **Signing Key:** Choose *Create new* (download and **back up your `.keystore` file & passwords** — you need the same key for every future update).
4. Download the ZIP, which contains:
   - `app-release-bundle.aab` (upload to Play Console)
   - `assetlinks.json` (Digital Asset Links file)
5. **Verify Domain Ownership (Hides Chrome URL Bar):**
   - Create `.well-known/assetlinks.json` in the repo root, paste the generated `assetlinks.json`, commit, and redeploy so `https://<your-domain>/.well-known/assetlinks.json` returns HTTP `200`.

### Option B: Bubblewrap CLI (Local Build)
```bash
npm install -g @bubblewrap/cli
bubblewrap init --manifest https://<your-domain>/manifest.json
bubblewrap build
```
Upload the generated `app-release-bundle.aab` and copy the SHA-256 fingerprint into `.well-known/assetlinks.json`.

### Play Console Submission Steps
1. **Register:** Google Play Console developer account (\$25 one-time fee).
2. **Create App:** Category **Finance** (Personal Finance / Expense Tracker).
3. **Declarations:**
   - **Data Safety:** Declare Email (Auth), Financial Info (user-entered expenses/income/budgets stored in Firebase), and App Activity; state data is encrypted in transit (HTTPS) and user-deletable in-app.
   - **Financial Features Declaration:** Select *Personal finance / budgeting / expense tracking* (no lending, no banking credentials, no real-money transfers).
   - **Privacy Policy URL:** `https://<your-domain>/privacy.html`.
4. **Store Assets:**
   - App Icon (`512×512` PNG — `static/icons/icon-512x512.png`)
   - Feature Graphic (`1024×500` PNG)
   - At least 2–4 phone screenshots (`1080×1920` or similar)
5. **Closed Testing Gate (New Personal Accounts):**
   - Upload `.aab` to **Closed Testing**, opt in **12+ testers** for **14 continuous days**, then apply for **Production** release.

---

## 3. Apple App Store Build & Process (iOS via Capacitor)

> **Important:** Apple rejects pure URL-only wrappers (**Guideline 4.2**). Package the static web assets (`index.html`, `static/`, `privacy.html`) inside a **Capacitor** iOS project.

### Step 1: Prepare Web Assets for Native Bundle
1. Create a `www/` build folder containing `index.html`, `static/`, `privacy.html`, and `manifest.json`.
2. In `www/index.html`, set the API base URL before loading `static/js/app.js` so `/api/gemini` and `/api/notify` reach your Render server:
   ```html
   <script>
     window.SPENDWISE_API_BASE = "https://<your-render-url>.onrender.com";
   </script>
   ```

### Step 2: Initialize Capacitor & iOS Project (Requires macOS + Xcode or Mac CI)
```bash
npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/push-notifications
npx cap init SpendWise com.spendwise.app --web-dir www
npx cap add ios
npx cap sync ios
npx cap open ios
```

### Step 3: Native Push Notifications (APNs) on iOS
Inside a native iOS Capacitor app, replace browser `firebase-messaging` with `@capacitor/push-notifications`:
1. In **Apple Developer Portal → Certificates, Identifiers & Profiles → Keys**, create an **APNs Key (`.p8`)**.
2. Upload the `.p8` key to **Firebase Console → Project Settings → Cloud Messaging → Apple app configuration**.
3. Enable **Push Notifications** capability in Xcode (`Signing & Capabilities`).

### Step 4: App Store Connect Submission
1. **Account:** Apple Developer Program (\$99/year).
2. **Build & Archive:** In Xcode, select **Any iOS Device → Product → Archive → Distribute App → App Store Connect**. (If on Windows, use **Codemagic** or **GitHub Actions `macos-latest`** to run `xcodebuild`.)
3. **App Store Connect Setup:**
   - **Privacy Policy URL:** `https://<your-domain>/privacy.html`
   - **App Privacy:** Declare Email & Financial Info (linked to user, not used for tracking).
   - **Account Deletion:** Mention in **Review Notes** that users can delete their account & cloud data under **Settings → Backup & Security → Delete Account & Data**.
   - **Demo Account:** Provide a test email/password in **App Review Information** so Apple reviewers can test signed-in AI Advisor & Family Sharing.
4. Submit to **TestFlight** (optional) and **App Review**.

---

## 4. How Updates Work After Publishing

| Platform | Packaging | How Updates Ship |
|---|---|---|
| **Web / PWA** | Render / Vercel | Push to Git → live immediately (`sw.js` cache version bump) |
| **Android (TWA)** | PWABuilder / Bubblewrap | Web pushes update the app automatically — no new `.aab` needed unless changing icon/name/package |
| **iOS (Capacitor)** | Xcode `.ipa` | Requires rebuilding & submitting a new `.ipa` (or adding Capacitor Live Updates) |
