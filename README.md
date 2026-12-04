# 💰 SpendWise — Smart Expense & Family Finance PWA

A modern, mobile-first Progressive Web App (PWA) for personal and family expense tracking, credit card utilization monitoring, multi-source income logging, bill splitting, and AI-powered financial insights.

Built with **native ES Modules** (`static/js/app.js`, `core/state.js`, `core/utils.js`), **Firebase Realtime Database & Authentication**, and a **zero-dependency Node server** (`server.js` + `/api/gemini` + `/api/notify`) ready for **Render Web Service** or **Vercel**.

---

## 🌟 Key Features

### 💳 Cashflow, Credit Cards & Multi-Source Income
- **Income Spend vs CC Spend Tiles:** Separates Bank/UPI outflows (`In Bank` cash remaining) from Credit Card swipes (`CC Spend`).
- **Credit Cards Screen:** Track multiple cards with **Utilization %** progress bars (`<30%` green, `30–70%` yellow, `>=70%` red), Available Credit, **Due Date countdown alerts** (`<= 5 days`), and 1-tap **Pay Bill**.
- **Multi-Source Income & Lending:** Log Salary, Freelance, Business, Dividends, Cashback, or `🤝 Loan Repayment Received` from the `+` screen, and track IOUs under `🤝 Money Lent / Friend IOU`.
- **Transactions Ledger:** Filter by Category, Type (`Wanted`, `Unwanted`, `Income`), Date Range, Search Notes, and **Sort By** (`Newest`, `Oldest`, `Highest Amount`, `Lowest Amount`, `Category A–Z`).

### 👨‍👩‍👧‍👦 Family Sharing & Split & Settle
- **Invite-Code Family Groups:** Signed-in users can create or join a shared household workspace using a 6-character invite code while keeping personal income, cards, and net worth private.
- **Paid By & Split With Tagging:** Tag who paid and which family members share each bill, with live per-person share previews.
- **Dedicated Split & Settle Tab:** Shows itemized **Member Share Breakdown** (who owes whom for what) and a **two-step Settlement Approval** flow (`Settle Up → Receiver Accept/Decline → Mark Settled`).

### 🤖 AI Advisor & Receipt Scanner
- **Telemetry Radar & Ask Advisor:** Health score radial dial, 50/30/20 allocation, Emergency Runway, Affordability Simulator, and live Gemini chat via `/api/gemini`.
- **AI Receipt / UPI Scanner:** Snap or upload receipts to auto-fill amount, date, and category.

### 🔔 Notifications, Privacy & Mobile UX
- **In-App & Background Push Alerts:** Notification Bell center, Dashboard opt-in permission banner (`Allow` / `Not now`), and Firebase Cloud Messaging (FCM) background pushes via `/api/notify` and `sw.js` (`data`-only payload with per-device token deduplication and sign-out cleanup) for Family Splits, Settlement requests/responses, Credit Card due dates & utilization (`>=30%`), and Budget caps (`>=90%`). Tapping any notification deep-links directly to the relevant screen (e.g., **Split & Settle**) on both web and mobile PWA.
- **Privacy & Security:** 1-Tap `••••` balance masking, optional 4-digit PIN + WebAuthn Biometric lock, clean sign-out wipe, and in-app Account & Data Deletion.
- **Mobile-First PWA:** Installable PWA, Android hardware Back navigation (`popstate`), swipe-to-delete, and **CSV / JSON / Monthly PDF Statement** exports.

---

## 🚀 Deployment & Configuration

See **[DEPLOYMENT.md](DEPLOYMENT.md)** for full instructions covering:
- **Render Web Service (Node)** (`npm install` / `node server.js`) and `cron-job.org` `/health` keep-alive
- **Vercel** deployment
- Required Environment Variables (`GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`, optional `REQUIRE_PRO`, `ALLOWED_ORIGIN`)
- **Firebase Realtime Database Rules** (`database.rules.json`) and `app_config/fcm_vapid_key`
- **Google Play Store (TWA) & Apple App Store (iOS Capacitor):** See **[STORE_RELEASE_GUIDE.md](STORE_RELEASE_GUIDE.md)** (`manifest.json`, `privacy.html`, `.well-known/assetlinks.json`, Xcode/Capacitor)

---

## 💻 Local Development & Tests

```bash
# Start unified Node server (serves static PWA + /api/gemini + /api/notify + /health)
node server.js

# Run unit tests (date parsing, card due countdowns, family split settlements, HTML escaping)
node scratch/test_finance_logic.js
```

Open [http://localhost:5000](http://localhost:5000) in your browser.

---

## 🏗️ Project Structure

```text
myexpenses/
├── index.html                  # Single-Page Application (SPA) shell
├── privacy.html                # Public Privacy Policy page (Play Store requirement)
├── manifest.json               # Root PWA Web App Manifest (split any/maskable icons)
├── sw.js                       # Root PWA Service Worker (offline shell + FCM push)
├── server.js                   # Zero-dependency Node server for Render Web Service
├── package.json                # Node ESM manifest ("start": "node server.js")
├── render.yaml                 # Render Web Service configuration
├── database.rules.json         # Firebase RTDB security & indexing rules
├── DEPLOYMENT.md               # Production deployment & env var guide
├── api/
│   ├── gemini.js               # Secure Gemini AI proxy (/api/gemini)
│   └── notify.js               # FCM HTTP v1 background push sender (/api/notify)
├── scratch/
│   └── test_finance_logic.js   # Unit tests for core finance & utility logic
└── static/
    ├── css/style.css           # Custom responsive & Bento grid styles
    ├── icons/                  # PWA & Play Store app icons (72px–512px)
    └── js/
        ├── app.js              # ES Module entry & view controllers
        └── core/
            ├── state.js        # Firebase init, reactive state & localStorage sync
            └── utils.js        # Pure date, escaping, card & split math helpers
```
