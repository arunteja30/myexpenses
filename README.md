# 💰 Smart Expense Manager (Static PWA)

A modern, mobile-first Progressive Web App (PWA) built for individual and family expense tracking, savings management, and behavioral budgeting.

Deployed as a **100% Client-Side Static App** powered directly by **Firebase Realtime Database & Authentication** — requiring **zero backend server maintenance**, zero hosting costs, and no cold-start delays.

---

## 🌟 Key Features

### 🏛️ Financial Advisor & Wealth Tools
- **50 / 30 / 20 Cashflow Health Check**: Segmented allocation bar comparing your actual spending against the certified wealth standard (50% Needs, 30% Wants, 20% Savings).
- **48-Hour Impulse Cooling-Off Wishlist**: Pause impulse buys for 48 hours to curb avoidable spending. Track total **"Saved by Self-Control"** with 1-click decisions.
- **Emergency Survival Runway Shield**: Live runway calculator showing how many months your family can survive on liquid savings in case of emergency.
- **The "Latte Factor" Compounding Reality Checker**: Shows how small daily leakages (e.g. ₹150 coffee/cab) compound into ₹3.7 Lakhs in 5 years or ₹10.5 Lakhs in 10 years at 12% CAGR.
- **Net Worth Tracker**: Snapshot your total Assets (Cash, Stocks, EPF, Gold) vs. Liabilities (Credit cards, Loans) to track overall wealth accumulation.

### 🧠 Behavioral Budgeting & Insights
- **Wanted vs. Unwanted Classification**: Separate essential living expenses from avoidable impulse buys to immediately identify where to cut back.
- **Spending Pace & Month-End Forecast**: Real-time projection of your month-end spend based on daily run-rate.
- **Category Monthly Budgets & Spending Caps**: Set monthly limits per category (Food, Shopping, Bills) with visual progress bars and alert badges when approaching or exceeding limits.
- **Savings Goals Tracker**: Set quarterly financial targets (default: ₹1,00,000 in 3 months) and track monthly required savings.

### 🔄 Subscriptions & Recurring Bills
- Track recurring monthly commitments (Netflix, WiFi, Rent, Gym, Insurance).
- Real-time countdown to due dates and 1-click "Log Expense" action.
- Total fixed monthly commitment calculator.

### 📱 Mobile-First PWA & Offline Resilience
- **Installable PWA**: Add to Home Screen on iOS (Safari) and Android (Chrome) with standalone app experience.
- **Offline Mode & Auto-Sync**: Log expenses even when offline. Expenses are safely queued locally and automatically synced to the cloud upon reconnecting.
- **Live Network Status Indicator**: Real-time Online/Offline connectivity badge in the navigation bar.
- **Dark / Light Theme**: Comfortable viewing in any lighting, saved locally.

### 📊 Analytics & Data Portability
- **Interactive Visual Reports**: Chart.js doughnut breakdowns, monthly spending trends, and wanted vs. unwanted ratios.
- **Smart Recommendations**: Tailored savings advice based on spending patterns.
- **Instant Data Export**: Download all your records in **CSV** (Excel-compatible) or **JSON** anytime.

---

## 🚀 Quick Deployment to Render.com (100% Free)

Because this is a static web app, it deploys directly onto **Render Static Sites** with global CDN caching and unlimited uptime.

### Step 1: Push to GitHub
```bash
git add .
git commit -m "Deploy: Smart Expense Manager Static PWA"
git push origin main
```

### Step 2: Create a Static Site on Render
1. Go to your [Render Dashboard](https://dashboard.render.com/).
2. Click **New +** → Select **Static Site**.
3. Connect your repository (`myexpenses`).
4. Configure:
   - **Name**: `myexpenses`
   - **Branch**: `main`
   - **Build Command**: *(leave empty)*
   - **Publish Directory**: `.` *(a single dot)*
5. Click **Create Static Site**.

Render will deploy your application in under 30 seconds.

---

## 🔒 Firebase Security & Setup (One-Time)

The app connects to Firebase directly from the browser with user-isolated security rules.

### 1. Enable Email/Password Auth
1. Go to the [Firebase Console](https://console.firebase.google.com/) → Open your project (`myexpenses-6e185`).
2. Navigate to **Build** → **Authentication** → **Sign-in method**.
3. Click **Email/Password** → Enable it → Click **Save**.

### 2. Apply Realtime Database Security Rules
1. In Firebase Console, navigate to **Build** → **Realtime Database** → **Rules** tab.
2. Paste the rules from `database.rules.json`:
```json
{
  "rules": {
    "users": {
      "$uid": {
        ".read": "auth != null && auth.uid === $uid",
        ".write": "auth != null && auth.uid === $uid"
      }
    }
  }
}
```
3. Click **Publish**. This ensures each user can strictly access only their own expenses and budgets.

---

## 💻 Local Development

No virtual environment or Python dependencies required. Simply serve the directory with any local static server:

```bash
# Using Python
python -m http.server 8000

# Or using Node.js / npx
npx serve .
```

Open [http://localhost:8000](http://localhost:8000) in your browser.

---

## 🏗️ Project Structure

```text
myexpenses/
├── index.html            # Unified Single-Page Application (SPA) shell
├── render.yaml           # Render.com static site configuration
├── database.rules.json   # Firebase Realtime Database user-isolated security rules
├── sw.js                 # Root PWA Service Worker (offline shell & cache)
└── static/
    ├── css/
    │   └── style.css     # Mobile-first responsive styles + dark mode
    ├── js/
    │   └── app.js        # App state, Firebase Auth, Realtime DB, Charts & Budgets
    ├── icons/            # App icons (72x72 through 512x512)
    ├── manifest.json     # Web app manifest for mobile installation
    └── sw.js             # Fallback service worker
```

---

## 📄 License
MIT License. Free for personal and commercial use.
