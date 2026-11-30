/**
 * Smart Expense Manager - Static Client App
 * Powered by Firebase Realtime Database & Firebase Auth
 */

// 1. Firebase Configuration (From your project credentials)
const firebaseConfig = {
    apiKey: "AIzaSyD7Hn3802C2S2TWchEJkUcJvCh_QxRWobs",
    authDomain: "myexpenses-6e185.firebaseapp.com",
    databaseURL: "https://myexpenses-6e185-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "myexpenses-6e185",
    storageBucket: "myexpenses-6e185.firebasestorage.app",
    messagingSenderId: "976505529382",
    appId: "1:976505529382:web:8595b4ed5a588c334932e7"
};

// Initialize Firebase
let firebaseApp, auth, db;
let isFirebaseReady = false;

try {
    firebaseApp = firebase.initializeApp(firebaseConfig);
    auth = firebase.auth();
    db = firebase.database();
    isFirebaseReady = true;
    console.log("✅ Firebase initialized successfully.");
} catch (e) {
    console.error("Firebase init failed:", e);
}

// 2. Application State
const state = {
    user: null,
    profile: {
        username: "Guest",
        email: "",
        monthly_income: 50000
    },
    goal: {
        target_amount: 100000,
        target_months: 3
    },
    expenses: [],
    activeView: "landing",
    authMode: "login",
    reportsChart: null,
    filter: {
        category: "",
        type: "",
        search: ""
    }
};

// ==========================================
// PWA & Service Worker Registration
// ==========================================
let deferredPrompt = null;

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(reg => console.log('✅ ServiceWorker registered at root scope'))
            .catch(err => {
                navigator.serviceWorker.register('static/sw.js')
                    .catch(e => console.warn('ServiceWorker registration notice:', e));
            });
    });
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
});

// ==========================================
// Theme Management
// ==========================================
function initTheme() {
    const savedTheme = localStorage.getItem('theme') || 'light';
    setTheme(savedTheme);
}

function setTheme(theme) {
    const body = document.getElementById('app-body');
    const themeIcon = document.getElementById('theme-icon');
    body.setAttribute('data-bs-theme', theme);
    localStorage.setItem('theme', theme);
    if (themeIcon) {
        themeIcon.className = theme === 'dark' ? 'bi bi-sun' : 'bi bi-moon-stars';
    }
}

function toggleTheme() {
    const current = document.getElementById('app-body').getAttribute('data-bs-theme') || 'light';
    setTheme(current === 'dark' ? 'light' : 'dark');
}

// ==========================================
// Notification Toast
// ==========================================
function showToast(message, type = 'primary') {
    const toastEl = document.getElementById('appToast');
    const toastMsg = document.getElementById('toastMessage');
    if (!toastEl || !toastMsg) return;

    toastEl.className = `toast align-items-center text-white bg-${type} border-0`;
    toastMsg.textContent = message;
    const toast = new bootstrap.Toast(toastEl, { delay: 3500 });
    toast.show();
}

// ==========================================
// View Router & Navigation
// ==========================================
function navigate(viewName, params = {}) {
    // If not authenticated, restrict protected views to auth or landing
    if (!state.user && !['landing', 'auth'].includes(viewName)) {
        viewName = 'landing';
    }

    state.activeView = viewName;

    // Hide all app views
    document.querySelectorAll('.app-view').forEach(view => {
        view.classList.add('d-none');
    });

    // Show target view
    const targetEl = document.getElementById(`view-${viewName}`);
    if (targetEl) {
        targetEl.classList.remove('d-none');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // Update active state in top nav
    document.querySelectorAll('.nav-page-btn').forEach(btn => {
        if (btn.getAttribute('data-view') === viewName) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Update active state in bottom nav
    document.querySelectorAll('.bottom-nav-item').forEach(btn => {
        if (btn.getAttribute('data-view') === viewName) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Handle view-specific initializations
    if (viewName === 'auth') {
        switchAuthMode(params.mode || 'login');
    } else if (viewName === 'dashboard') {
        renderDashboard();
    } else if (viewName === 'expenses') {
        renderExpensesTable();
    } else if (viewName === 'reports') {
        renderReportsChart();
    } else if (viewName === 'add-expense' && !params.editMode) {
        resetExpenseForm();
    }
}

// ==========================================
// Authentication Logic
// ==========================================
function switchAuthMode(mode) {
    state.authMode = mode;
    const isRegister = mode === 'register';

    document.getElementById('tab-login').classList.toggle('active', !isRegister);
    document.getElementById('tab-register').classList.toggle('active', isRegister);

    document.getElementById('auth-card-title').textContent = isRegister ? 'Create Account' : 'Welcome Back';
    document.getElementById('auth-card-subtitle').textContent = isRegister ? 'Start tracking your savings today' : 'Sign in to manage your finances';
    document.getElementById('auth-submit-btn').innerHTML = `<span class="spinner-border spinner-border-sm me-2 d-none" id="auth-spinner"></span>${isRegister ? 'Register & Start' : 'Sign In'}`;

    document.getElementById('auth-group-username').classList.toggle('d-none', !isRegister);
    document.getElementById('auth-group-income').classList.toggle('d-none', !isRegister);

    const alertEl = document.getElementById('auth-error-alert');
    alertEl.classList.add('d-none');
    alertEl.textContent = '';
}

async function handleAuthSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    const username = document.getElementById('auth-username').value.trim() || 'User';
    const income = parseFloat(document.getElementById('auth-income').value) || 50000;

    const spinner = document.getElementById('auth-spinner');
    const alertEl = document.getElementById('auth-error-alert');
    spinner.classList.remove('d-none');
    alertEl.classList.add('d-none');

    try {
        if (state.authMode === 'register') {
            const userCredential = await auth.createUserWithEmailAndPassword(email, password);
            const uid = userCredential.user.uid;

            // Save default profile and savings goal in Firebase Realtime DB
            await db.ref(`users/${uid}/profile`).set({
                username: username,
                email: email,
                monthly_income: income,
                createdAt: new Date().toISOString()
            });

            await db.ref(`users/${uid}/goal`).set({
                target_amount: 100000,
                target_months: 3,
                createdAt: new Date().toISOString()
            });

            showToast("Registration successful! Welcome.", "success");
        } else {
            await auth.signInWithEmailAndPassword(email, password);
            showToast("Welcome back!", "success");
        }
    } catch (err) {
        console.error("Auth error:", err);
        alertEl.textContent = getFriendlyAuthError(err);
        alertEl.classList.remove('d-none');
    } finally {
        spinner.classList.add('d-none');
    }
}

async function forgotPassword() {
    const email = document.getElementById('auth-email').value.trim();
    if (!email) {
        showToast("Please enter your email address first.", "warning");
        return;
    }
    try {
        await auth.sendPasswordResetEmail(email);
        showToast("Password reset email sent! Check your inbox.", "info");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

function logoutUser() {
    auth.signOut().then(() => {
        showToast("Signed out successfully.", "info");
        navigate('landing');
    });
}

function getFriendlyAuthError(err) {
    switch (err.code) {
        case 'auth/email-already-in-use':
            return 'This email address is already registered. Please sign in.';
        case 'auth/invalid-email':
            return 'Please enter a valid email address.';
        case 'auth/user-not-found':
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
            return 'Invalid email or password. Please try again.';
        case 'auth/weak-password':
            return 'Password should be at least 6 characters.';
        case 'auth/operation-not-allowed':
            return 'Email/Password sign-in is not yet enabled in Firebase Console. Please enable it under Firebase Auth -> Sign-in Method.';
        default:
            return err.message || 'An error occurred during authentication.';
    }
}

// ==========================================
// Firebase Realtime Listeners
// ==========================================
function setupUserDataListeners(uid) {
    // 1. Listen for user profile
    db.ref(`users/${uid}/profile`).on('value', snapshot => {
        const val = snapshot.val();
        if (val) {
            state.profile = { ...state.profile, ...val };
            updateUserUI();
        }
    });

    // 2. Listen for savings goal
    db.ref(`users/${uid}/goal`).on('value', snapshot => {
        const val = snapshot.val();
        if (val) {
            state.goal = { ...state.goal, ...val };
            if (state.activeView === 'dashboard') renderDashboard();
        }
    });

    // 3. Listen for expenses (realtime updates)
    db.ref(`users/${uid}/expenses`).on('value', snapshot => {
        const val = snapshot.val();
        const list = [];
        if (val) {
            Object.keys(val).forEach(id => {
                list.push({
                    id: id,
                    ...val[id]
                });
            });
        }
        // Sort descending by date
        list.sort((a, b) => new Date(b.date || b.createdAt) - new Date(a.date || a.createdAt));
        state.expenses = list;

        // Re-render whatever view is currently visible
        if (state.activeView === 'dashboard') renderDashboard();
        if (state.activeView === 'expenses') renderExpensesTable();
        if (state.activeView === 'reports') renderReportsChart();
    });
}

function updateUserUI() {
    const nameEl = document.getElementById('nav-user-name');
    const emailEl = document.getElementById('nav-user-email');
    const dashNameEl = document.getElementById('dash-user-name');

    if (nameEl) nameEl.textContent = state.profile.username || 'User';
    if (emailEl) emailEl.textContent = state.profile.email || '';
    if (dashNameEl) dashNameEl.textContent = state.profile.username || 'User';

    // Settings fields
    const setUsername = document.getElementById('settings-username');
    const setIncome = document.getElementById('settings-income');
    const setGoalTarget = document.getElementById('settings-goal-target');
    const setGoalMonths = document.getElementById('settings-goal-months');

    if (setUsername) setUsername.value = state.profile.username || '';
    if (setIncome) setIncome.value = state.profile.monthly_income || 0;
    if (setGoalTarget) setGoalTarget.value = state.goal.target_amount || 100000;
    if (setGoalMonths) setGoalMonths.value = state.goal.target_months || 3;
}

// ==========================================
// Dashboard Computations & UI
// ==========================================
function renderDashboard() {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    document.getElementById('dash-current-month').textContent = `${monthNames[currentMonth]} ${currentYear}`;

    // Filter current month expenses
    let monthlyExpenses = 0;
    let unwantedMonthly = 0;

    state.expenses.forEach(exp => {
        const d = new Date(exp.date);
        if (d.getMonth() === currentMonth && d.getFullYear() === currentYear) {
            monthlyExpenses += Number(exp.amount) || 0;
            if (exp.expense_type === 'unwanted') {
                unwantedMonthly += Number(exp.amount) || 0;
            }
        }
    });

    const income = Number(state.profile.monthly_income) || 0;
    const savings = income - monthlyExpenses;
    const savingsRate = income > 0 ? (savings / income) * 100 : 0;

    // Update Stat Cards
    document.getElementById('dash-income').textContent = `₹${income.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    document.getElementById('dash-spent').textContent = `₹${monthlyExpenses.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    document.getElementById('dash-savings').textContent = `₹${savings.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    document.getElementById('dash-savings-rate').textContent = `${savingsRate.toFixed(1)}%`;

    // Update Savings Goal Progress
    const targetAmount = Number(state.goal.target_amount) || 100000;
    const targetMonths = Number(state.goal.target_months) || 3;
    const monthlyNeeded = targetAmount / targetMonths;

    document.getElementById('dash-goal-target').textContent = `₹${targetAmount.toLocaleString('en-IN')}`;
    document.getElementById('dash-goal-months').textContent = targetMonths;

    const projectedSavings = savings * targetMonths;
    const progress = targetAmount > 0 ? Math.min(Math.max((projectedSavings / targetAmount) * 100, 0), 100) : 0;

    const progressBar = document.getElementById('dash-goal-bar');
    progressBar.style.width = `${progress.toFixed(1)}%`;
    document.getElementById('dash-goal-percent').textContent = `${progress.toFixed(1)}%`;

    const adviceEl = document.getElementById('dash-goal-advice');
    if (savings >= monthlyNeeded) {
        adviceEl.innerHTML = `<span class="text-success"><i class="bi bi-check-circle me-1"></i>On track! Saving ₹${monthlyNeeded.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo needed.</span>`;
    } else {
        const gap = monthlyNeeded - savings;
        adviceEl.innerHTML = `<span class="text-danger"><i class="bi bi-exclamation-triangle me-1"></i>Short by ₹${gap.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo to hit goal.</span>`;
    }

    // Render Recent 5 Expenses Table
    const recentTable = document.getElementById('dash-recent-table');
    const recentList = state.expenses.slice(0, 5);

    if (recentList.length === 0) {
        recentTable.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-4">No expenses logged yet. Tap "Add Expense" to get started!</td></tr>`;
        return;
    }

    recentTable.innerHTML = recentList.map(exp => `
        <tr>
            <td class="small">${formatDateDisplay(exp.date)}</td>
            <td><span class="badge bg-light text-dark border">${exp.category}</span></td>
            <td class="text-truncate" style="max-width: 150px;">${escapeHtml(exp.description || '-')}</td>
            <td>
                <span class="badge ${exp.expense_type === 'unwanted' ? 'bg-warning text-dark' : 'bg-success'}">
                    ${exp.expense_type === 'unwanted' ? 'Unwanted' : 'Wanted'}
                </span>
            </td>
            <td class="text-end fw-bold text-${exp.expense_type === 'unwanted' ? 'warning' : 'primary'}">
                ₹${Number(exp.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </td>
            <td class="text-center">
                <button class="btn btn-sm btn-link text-primary p-0 me-2" onclick="editExpense('${exp.id}')" title="Edit">
                    <i class="bi bi-pencil"></i>
                </button>
                <button class="btn btn-sm btn-link text-danger p-0" onclick="deleteExpense('${exp.id}')" title="Delete">
                    <i class="bi bi-trash"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

// ==========================================
// Expense Entry & Editing
// ==========================================
function resetExpenseForm() {
    document.getElementById('expense-edit-id').value = '';
    document.getElementById('expense-amount').value = '';
    document.getElementById('expense-category').value = '';
    document.getElementById('type-wanted').checked = true;
    document.getElementById('expense-desc').value = '';
    document.getElementById('expense-date').value = new Date().toISOString().split('T')[0];
    document.getElementById('expense-form-title').innerHTML = '<i class="bi bi-plus-circle text-primary me-2"></i>Add Expense';
    document.getElementById('expense-submit-btn').textContent = 'Save Expense';
}

function adjustAmount(delta) {
    const input = document.getElementById('expense-amount');
    const current = parseFloat(input.value) || 0;
    input.value = (current + delta).toFixed(2);
}

function quickAddExpense(amount, category, type, description) {
    if (!state.user) return;
    const newExpense = {
        amount: Number(amount),
        category: category,
        expense_type: type,
        description: description,
        date: new Date().toISOString().split('T')[0],
        createdAt: new Date().toISOString()
    };

    db.ref(`users/${state.user.uid}/expenses`).push(newExpense)
        .then(() => showToast(`Added ₹${amount} for ${category}!`, 'success'))
        .catch(err => showToast(err.message, 'danger'));
}

async function handleSaveExpense(e) {
    e.preventDefault();
    if (!state.user) return;

    const editId = document.getElementById('expense-edit-id').value;
    const amount = parseFloat(document.getElementById('expense-amount').value);
    const category = document.getElementById('expense-category').value;
    const type = document.querySelector('input[name="expenseType"]:checked').value;
    const date = document.getElementById('expense-date').value;
    const description = document.getElementById('expense-desc').value.trim();

    if (!amount || amount <= 0) {
        showToast("Please enter a valid expense amount.", "warning");
        return;
    }
    if (!category) {
        showToast("Please select a category.", "warning");
        return;
    }

    const expenseData = {
        amount: amount,
        category: category,
        expense_type: type,
        date: date,
        description: description,
        updatedAt: new Date().toISOString()
    };

    try {
        if (editId) {
            await db.ref(`users/${state.user.uid}/expenses/${editId}`).update(expenseData);
            showToast("Expense updated successfully!", "success");
        } else {
            expenseData.createdAt = new Date().toISOString();
            await db.ref(`users/${state.user.uid}/expenses`).push(expenseData);
            showToast("Expense added successfully!", "success");
        }
        resetExpenseForm();
        navigate('dashboard');
    } catch (err) {
        showToast(err.message, "danger");
    }
}

function editExpense(id) {
    const exp = state.expenses.find(e => e.id === id);
    if (!exp) return;

    document.getElementById('expense-edit-id').value = id;
    document.getElementById('expense-amount').value = exp.amount;
    document.getElementById('expense-category').value = exp.category;
    document.getElementById(exp.expense_type === 'unwanted' ? 'type-unwanted' : 'type-wanted').checked = true;
    document.getElementById('expense-date').value = exp.date;
    document.getElementById('expense-desc').value = exp.description || '';
    document.getElementById('expense-form-title').innerHTML = '<i class="bi bi-pencil-square text-primary me-2"></i>Edit Expense';
    document.getElementById('expense-submit-btn').textContent = 'Update Expense';

    navigate('add-expense', { editMode: true });
}

function deleteExpense(id) {
    if (!confirm("Are you sure you want to delete this expense?")) return;
    db.ref(`users/${state.user.uid}/expenses/${id}`).remove()
        .then(() => showToast("Expense deleted.", "info"))
        .catch(err => showToast(err.message, "danger"));
}

function confirmClearAllExpenses() {
    if (!confirm("⚠️ CAUTION: This will permanently delete ALL your recorded expenses. This cannot be undone. Continue?")) return;
    db.ref(`users/${state.user.uid}/expenses`).remove()
        .then(() => showToast("All expenses have been cleared.", "warning"))
        .catch(err => showToast(err.message, "danger"));
}

// ==========================================
// All Expenses Table & Filters
// ==========================================
function applyFilters() {
    state.filter.category = document.getElementById('filter-category').value;
    state.filter.type = document.getElementById('filter-type').value;
    state.filter.search = (document.getElementById('filter-search').value || '').toLowerCase().trim();
    renderExpensesTable();
}

function resetFilters() {
    document.getElementById('filter-category').value = '';
    document.getElementById('filter-type').value = '';
    document.getElementById('filter-search').value = '';
    state.filter = { category: '', type: '', search: '' };
    renderExpensesTable();
}

function renderExpensesTable() {
    const tableBody = document.getElementById('expenses-full-table');
    const { category, type, search } = state.filter;

    const filtered = state.expenses.filter(exp => {
        if (category && exp.category !== category) return false;
        if (type && exp.expense_type !== type) return false;
        if (search) {
            const desc = (exp.description || '').toLowerCase();
            const cat = (exp.category || '').toLowerCase();
            if (!desc.includes(search) && !cat.includes(search)) return false;
        }
        return true;
    });

    // Update count & total
    const totalAmount = filtered.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    document.getElementById('filter-count').textContent = filtered.length;
    document.getElementById('filter-total').textContent = `₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

    if (filtered.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-4">No matching expenses found.</td></tr>`;
        return;
    }

    tableBody.innerHTML = filtered.map(exp => `
        <tr>
            <td class="small text-nowrap">${formatDateDisplay(exp.date)}</td>
            <td><span class="badge bg-light text-dark border">${exp.category}</span></td>
            <td>${escapeHtml(exp.description || '-')}</td>
            <td>
                <span class="badge ${exp.expense_type === 'unwanted' ? 'bg-warning text-dark' : 'bg-success'}">
                    ${exp.expense_type === 'unwanted' ? 'Unwanted' : 'Wanted'}
                </span>
            </td>
            <td class="text-end fw-bold">
                ₹${Number(exp.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </td>
            <td class="text-center">
                <button class="btn btn-sm btn-link text-primary p-0 me-2" onclick="editExpense('${exp.id}')">
                    <i class="bi bi-pencil"></i>
                </button>
                <button class="btn btn-sm btn-link text-danger p-0" onclick="deleteExpense('${exp.id}')">
                    <i class="bi bi-trash"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

// ==========================================
// Reports & Chart.js Visualizations
// ==========================================
function renderReportsChart(selectedType) {
    const chartType = selectedType || document.querySelector('input[name="repChartType"]:checked')?.value || 'category';
    const ctx = document.getElementById('reportsCanvas');
    if (!ctx) return;

    if (state.reportsChart) {
        state.reportsChart.destroy();
    }

    let allTotal = 0;
    let wantedTotal = 0;
    let unwantedTotal = 0;

    const categoryTotals = {};
    const monthlyTotals = new Array(12).fill(0);
    const currentYear = new Date().getFullYear();

    state.expenses.forEach(exp => {
        const amt = Number(exp.amount) || 0;
        allTotal += amt;
        if (exp.expense_type === 'unwanted') {
            unwantedTotal += amt;
        } else {
            wantedTotal += amt;
        }

        categoryTotals[exp.category] = (categoryTotals[exp.category] || 0) + amt;

        const d = new Date(exp.date);
        if (d.getFullYear() === currentYear) {
            monthlyTotals[d.getMonth()] += amt;
        }
    });

    const unwantedPct = allTotal > 0 ? (unwantedTotal / allTotal * 100).toFixed(1) : 0;

    // Update Stats row
    document.getElementById('rep-total').textContent = `₹${allTotal.toLocaleString('en-IN')}`;
    document.getElementById('rep-wanted').textContent = `₹${wantedTotal.toLocaleString('en-IN')}`;
    document.getElementById('rep-unwanted').textContent = `₹${unwantedTotal.toLocaleString('en-IN')}`;
    document.getElementById('rep-unwanted-pct').textContent = `${unwantedPct}%`;

    // Render Chart based on type
    const colors = ['#007bff', '#28a745', '#ffc107', '#dc3545', '#17a2b8', '#6610f2', '#fd7e14', '#20c997'];

    let chartConfig;

    if (chartType === 'category') {
        document.getElementById('reports-chart-title').textContent = 'Expenses by Category';
        const labels = Object.keys(categoryTotals);
        const data = Object.values(categoryTotals);

        chartConfig = {
            type: 'doughnut',
            data: {
                labels: labels.length ? labels : ['No Expenses'],
                datasets: [{
                    data: data.length ? data : [0],
                    backgroundColor: colors
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } }
            }
        };
    } else if (chartType === 'monthly') {
        document.getElementById('reports-chart-title').textContent = `Monthly Spending Trend (${currentYear})`;
        chartConfig = {
            type: 'bar',
            data: {
                labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
                datasets: [{
                    label: `Expenses ${currentYear} (₹)`,
                    data: monthlyTotals,
                    backgroundColor: '#007bff',
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: { beginAtZero: true }
                }
            }
        };
    } else if (chartType === 'expense_type') {
        document.getElementById('reports-chart-title').textContent = 'Wanted (Essential) vs Unwanted (Avoidable)';
        chartConfig = {
            type: 'pie',
            data: {
                labels: ['Wanted (Essential)', 'Unwanted (Avoidable)'],
                datasets: [{
                    data: [wantedTotal, unwantedTotal],
                    backgroundColor: ['#28a745', '#ffc107']
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } }
            }
        };
    }

    state.reportsChart = new Chart(ctx, chartConfig);

    // Update Top 5 categories
    const sortedCats = Object.entries(categoryTotals)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);

    const topListEl = document.getElementById('rep-top-categories');
    if (sortedCats.length === 0) {
        topListEl.innerHTML = `<div class="p-3 text-muted text-center">No expenses recorded yet.</div>`;
    } else {
        topListEl.innerHTML = sortedCats.map(([cat, amt], idx) => `
            <div class="list-group-item d-flex justify-content-between align-items-center">
                <div>
                    <span class="badge bg-primary rounded-pill me-2">${idx + 1}</span>
                    <span class="fw-semibold">${cat}</span>
                </div>
                <span class="fw-bold">₹${amt.toLocaleString('en-IN')}</span>
            </div>
        `).join('');
    }

    // Update Savings Insights
    const adviceEl = document.getElementById('rep-savings-advice');
    const insights = [];

    if (unwantedTotal > 0) {
        const potentialSave = unwantedTotal * 0.5;
        insights.push(`
            <div class="alert alert-info py-2 mb-2">
                <i class="bi bi-lightbulb me-2"></i>
                You could save <strong>₹${potentialSave.toLocaleString('en-IN')}</strong> by reducing your unwanted impulse purchases by 50%.
            </div>
        `);
    }

    if (unwantedPct > 25) {
        insights.push(`
            <div class="alert alert-warning py-2 mb-2">
                <i class="bi bi-exclamation-triangle me-2"></i>
                ${unwantedPct}% of your spending is on avoidable items. Try creating a 24-hour cooling off rule before buying non-essentials.
            </div>
        `);
    } else {
        insights.push(`
            <div class="alert alert-success py-2 mb-2">
                <i class="bi bi-shield-check me-2"></i>
                Disciplined spending! Only ${unwantedPct}% went toward unwanted items.
            </div>
        `);
    }

    adviceEl.innerHTML = insights.join('');
}

// ==========================================
// Settings & Profile Handlers
// ==========================================
async function handleUpdateProfile(e) {
    e.preventDefault();
    if (!state.user) return;
    const username = document.getElementById('settings-username').value.trim();
    const income = parseFloat(document.getElementById('settings-income').value);

    try {
        await db.ref(`users/${state.user.uid}/profile`).update({
            username: username,
            monthly_income: income
        });
        showToast("Profile updated successfully!", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handleUpdateGoal(e) {
    e.preventDefault();
    if (!state.user) return;
    const target = parseFloat(document.getElementById('settings-goal-target').value);
    const months = parseInt(document.getElementById('settings-goal-months').value);

    try {
        await db.ref(`users/${state.user.uid}/goal`).set({
            target_amount: target,
            target_months: months
        });
        showToast("Savings goal updated successfully!", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

// ==========================================
// Data Export (CSV & JSON)
// ==========================================
function exportExpensesCSV() {
    if (state.expenses.length === 0) {
        showToast("No expenses to export.", "warning");
        return;
    }

    const headers = ["Expense ID", "Date", "Category", "Amount", "Priority", "Description", "Created At"];
    const rows = state.expenses.map(e => [
        `"${e.id}"`,
        `"${e.date}"`,
        `"${e.category}"`,
        e.amount,
        `"${e.expense_type}"`,
        `"${(e.description || '').replace(/"/g, '""')}"`,
        `"${e.createdAt || ''}"`
    ]);

    const csvContent = [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    downloadFile(csvContent, `expenses_${new Date().toISOString().split('T')[0]}.csv`, 'text/csv');
    showToast("CSV downloaded!", "success");
}

function exportExpensesJSON() {
    const exportData = {
        exportedAt: new Date().toISOString(),
        user: state.profile,
        savingsGoal: state.goal,
        expensesCount: state.expenses.length,
        expenses: state.expenses
    };

    const jsonContent = JSON.stringify(exportData, null, 2);
    downloadFile(jsonContent, `expenses_backup_${new Date().toISOString().split('T')[0]}.json`, 'application/json');
    showToast("JSON backup downloaded!", "success");
}

function downloadFile(content, fileName, contentType) {
    const blob = new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// ==========================================
// Utilities
// ==========================================
function formatDateDisplay(dateStr) {
    if (!dateStr) return '';
    try {
        const parts = dateStr.split('-');
        if (parts.length === 3) {
            const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${parts[2]} ${months[parseInt(parts[1], 10) - 1]} ${parts[0]}`;
        }
    } catch (e) {}
    return dateStr;
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ==========================================
// Initialization on Page Load
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    initTheme();

    // Default expense date to today
    const dateInput = document.getElementById('expense-date');
    if (dateInput) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }

    // Set up Firebase Auth state listener
    if (isFirebaseReady) {
        auth.onAuthStateChanged(user => {
            const unauthControls = document.getElementById('nav-unauth-controls');
            const authDropdown = document.getElementById('nav-user-dropdown');
            const authLinks = document.getElementById('nav-authenticated-links');
            const bottomNav = document.getElementById('bottom-nav');

            if (user) {
                state.user = user;
                state.profile.email = user.email;

                if (unauthControls) unauthControls.classList.add('d-none');
                if (authDropdown) authDropdown.classList.remove('d-none');
                if (authLinks) authLinks.classList.remove('d-none');
                if (bottomNav) bottomNav.classList.remove('d-none');

                setupUserDataListeners(user.uid);

                // If currently on landing or auth view, redirect to dashboard
                if (['landing', 'auth'].includes(state.activeView)) {
                    navigate('dashboard');
                }
            } else {
                state.user = null;
                state.expenses = [];

                if (unauthControls) unauthControls.classList.remove('d-none');
                if (authDropdown) authDropdown.classList.add('d-none');
                if (authLinks) authLinks.classList.add('d-none');
                if (bottomNav) bottomNav.classList.add('d-none');

                navigate('landing');
            }
        });
    } else {
        showToast("Firebase could not be connected. Please verify configuration.", "danger");
    }
});
