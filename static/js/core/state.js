/**
 * SpendWise Core State, Firebase Initialization & Local-First Storage.
 */

const firebaseConfig = {
    apiKey: "AIzaSyD7Hn3802C2S2TWchEJkUcJvCh_QxRWobs",
    authDomain: "myexpenses-6e185.firebaseapp.com",
    databaseURL: "https://myexpenses-6e185-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "myexpenses-6e185",
    storageBucket: "myexpenses-6e185.firebasestorage.app",
    messagingSenderId: "976505529382",
    appId: "1:976505529382:web:8595b4ed5a588c334932e7"
};

export let firebaseApp = null;
export let auth = null;
export let db = null;
export let isFirebaseReady = false;

try {
    firebaseApp = globalThis.firebase.initializeApp(firebaseConfig);
    auth = globalThis.firebase.auth();
    db = globalThis.firebase.database();
    isFirebaseReady = true;
    console.log("✅ Firebase initialized successfully.");
} catch (e) {
    console.error("Firebase init failed:", e);
}

export const state = {
    user: null,
    profile: {
        username: "Guest",
        email: "",
        currency: "₹",
        monthly_income: 0,
        emergency_fund_balance: 0,
        saved_by_control: 0
    },
    goal: {
        target_amount: 0,
        target_months: 1
    },
    budgets: {},
    netWorth: {
        cash: 0,
        stocks: 0,
        epf: 0,
        other: 0,
        cards: 0,
        personal: 0,
        vehicle: 0,
        home: 0
    },
    subscriptions: [],
    wishlist: [],
    customCategories: [],
    creditCards: [],
    incomes: [],
    expenses: [],
    workspaceMode: "personal",
    family: {
        id: null,
        name: "",
        inviteCode: "",
        owner: "",
        members: {},
        expenses: [],
        budgets: {},
        settlementRequests: {}
    },
    activeView: "landing",
    authMode: "login",
    activeAdvisorTab: "503020",
    selectedMonth: {
        month: new Date().getMonth(),
        year: new Date().getFullYear()
    },
    reportsChart: null,
    filter: {
        category: "",
        type: "",
        search: "",
        dateRange: "all",
        dateFrom: "",
        dateTo: "",
        sort: "date_desc"
    },
    guardrail_enabled: true,
    pendingExpense: null
};

export const STORAGE_KEYS = {
    EXPENSES: 'myexpenses_data_expenses',
    PROFILE: 'myexpenses_data_profile',
    GOAL: 'myexpenses_data_goal',
    BUDGETS: 'myexpenses_data_budgets',
    SUBSCRIPTIONS: 'myexpenses_data_subscriptions',
    WISHLIST: 'myexpenses_data_wishlist',
    NET_WORTH: 'myexpenses_data_networth',
    GUEST_USER: 'myexpenses_guest_user',
    GEMINI_KEY: 'myexpenses_gemini_key',
    GEMINI_MODEL: 'myexpenses_gemini_model',
    CUSTOM_CATEGORIES: 'myexpenses_data_custom_categories',
    CREDIT_CARDS: 'myexpenses_data_credit_cards',
    INCOMES: 'spendwise_data_incomes',
    FAMILY: 'spendwise_data_family',
    WORKSPACE_MODE: 'spendwise_workspace_mode',
    VISITED: 'myexpenses_visited'
};

export function getOrCreateGuestUser() {
    let guest = null;
    try {
        guest = JSON.parse(localStorage.getItem(STORAGE_KEYS.GUEST_USER));
    } catch (e) { }

    if (!guest || !guest.uid) {
        guest = {
            uid: 'guest_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            email: 'guest@device.local',
            displayName: 'Guest User',
            isGuest: true
        };
        try {
            localStorage.setItem(STORAGE_KEYS.GUEST_USER, JSON.stringify(guest));
        } catch (e) { }
    }
    return guest;
}

export function loadAllLocalData() {
    try {
        if (!state.user) {
            state.user = getOrCreateGuestUser();
        }

        const storedExpenses = JSON.parse(localStorage.getItem(STORAGE_KEYS.EXPENSES));
        if (Array.isArray(storedExpenses)) state.expenses = storedExpenses;

        const storedProfile = JSON.parse(localStorage.getItem(STORAGE_KEYS.PROFILE));
        if (storedProfile) state.profile = { ...state.profile, ...storedProfile };

        const storedGoal = JSON.parse(localStorage.getItem(STORAGE_KEYS.GOAL));
        if (storedGoal) state.goal = { ...state.goal, ...storedGoal };

        const storedBudgets = JSON.parse(localStorage.getItem(STORAGE_KEYS.BUDGETS));
        if (storedBudgets) state.budgets = { ...state.budgets, ...storedBudgets };

        const storedSubs = JSON.parse(localStorage.getItem(STORAGE_KEYS.SUBSCRIPTIONS));
        if (Array.isArray(storedSubs)) state.subscriptions = storedSubs;

        const storedWishlist = JSON.parse(localStorage.getItem(STORAGE_KEYS.WISHLIST));
        if (Array.isArray(storedWishlist)) state.wishlist = storedWishlist;

        const storedNetWorth = JSON.parse(localStorage.getItem(STORAGE_KEYS.NET_WORTH));
        if (storedNetWorth) state.netWorth = { ...state.netWorth, ...storedNetWorth };

        const storedCustomCats = JSON.parse(localStorage.getItem(STORAGE_KEYS.CUSTOM_CATEGORIES));
        if (Array.isArray(storedCustomCats)) state.customCategories = storedCustomCats;

        const storedCards = JSON.parse(localStorage.getItem(STORAGE_KEYS.CREDIT_CARDS));
        if (Array.isArray(storedCards)) state.creditCards = storedCards;

        const storedIncomes = JSON.parse(localStorage.getItem(STORAGE_KEYS.INCOMES));
        if (Array.isArray(storedIncomes)) state.incomes = storedIncomes;

        const storedFamily = JSON.parse(localStorage.getItem(STORAGE_KEYS.FAMILY));
        if (storedFamily && storedFamily.id) state.family = { ...state.family, ...storedFamily };

        const storedMode = localStorage.getItem(STORAGE_KEYS.WORKSPACE_MODE);
        if (storedMode === 'family' && state.family && state.family.id) {
            state.workspaceMode = 'family';
        }
    } catch (e) {
        console.warn("Failed loading from localStorage:", e);
    }
}

export function persistLocalData(key, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
        console.warn("Failed saving to localStorage key", key, e);
    }
}

export function isFamilyMode() {
    return state.workspaceMode === 'family' && Boolean(state.family && state.family.id);
}

export function getActiveExpenses() {
    return isFamilyMode() ? (state.family.expenses || []) : (state.expenses || []);
}

export function getActiveBudgets() {
    return isFamilyMode() ? (state.family.budgets || {}) : (state.budgets || {});
}
