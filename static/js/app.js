/**
 * Smart Expense Manager - Static Client App (ES Module Entry)
 * Powered by Firebase Realtime Database & Firebase Auth
 */
import {
    parseLocalDate,
    escapeHtml,
    getDueDaysInfo,
    computeFamilySettlements
} from './core/utils.js';

import {
    firebaseApp,
    auth,
    db,
    isFirebaseReady,
    state,
    STORAGE_KEYS,
    getOrCreateGuestUser,
    loadAllLocalData,
    persistLocalData,
    isFamilyMode,
    getActiveExpenses,
    getActiveBudgets
} from './core/state.js';

// ==========================================
// PWA & Service Worker Registration
// ==========================================
let deferredPrompt = null;

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(reg => console.log('✅ ServiceWorker registered at root scope'))
            .catch(err => console.warn('ServiceWorker registration notice:', err));
    });
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const installBtn = document.getElementById('btn-install-app');
    const drawerInstallBtn = document.getElementById('drawer-install-app-btn');
    if (installBtn) installBtn.classList.remove('d-none');
    if (drawerInstallBtn) drawerInstallBtn.classList.remove('d-none');
});

window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    const installBtn = document.getElementById('btn-install-app');
    const drawerInstallBtn = document.getElementById('drawer-install-app-btn');
    if (installBtn) installBtn.classList.add('d-none');
    if (drawerInstallBtn) drawerInstallBtn.classList.add('d-none');
});

async function promptInstallApp() {
    if (!deferredPrompt) return;
    triggerHaptic(15);
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
        showToast("Installing SpendWise app to your Home Screen!", "success");
    }
    deferredPrompt = null;
    const installBtn = document.getElementById('btn-install-app');
    const drawerInstallBtn = document.getElementById('drawer-install-app-btn');
    if (installBtn) installBtn.classList.add('d-none');
    if (drawerInstallBtn) drawerInstallBtn.classList.add('d-none');
}

function closeMobileDrawer() {
    const drawerEl = document.getElementById('mobileLeftDrawer');
    if (drawerEl && typeof bootstrap !== 'undefined' && bootstrap.Offcanvas) {
        const instance = bootstrap.Offcanvas.getInstance(drawerEl);
        if (instance) instance.hide();
    }
}

function triggerHaptic(ms = 10) {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && window.innerWidth < 992) {
        try {
            navigator.vibrate(ms);
        } catch (e) {}
    }
}

// Core Unified Expense Persistence (Local First + Cloud Sync)

let activeFamilyListenerRef = null;

function setupFamilyListeners(familyId) {
    if (!isFirebaseReady || !db || !familyId) return;
    if (activeFamilyListenerRef) {
        try { activeFamilyListenerRef.off(); } catch (e) {}
        activeFamilyListenerRef = null;
    }

    const ref = db.ref(`families/${familyId}`);
    activeFamilyListenerRef = ref;
    ref.on('value', snapshot => {
        const val = snapshot.val();
        if (!val) return;
        const expObj = val.expenses || {};
        const expList = Object.keys(expObj).map(id => ({ id, ...expObj[id] }));
        expList.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));

        state.family = {
            id: familyId,
            name: val.name || 'Family Household',
            inviteCode: val.inviteCode || '',
            owner: val.owner || '',
            members: val.members || {},
            expenses: expList,
            budgets: val.budgets || {},
            settlementRequests: val.settlementRequests || {}
        };
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
        renderFamilyUI();

        if (isFamilyMode()) {
            if (state.activeView === 'dashboard') renderDashboard();
            if (state.activeView === 'expenses') renderExpensesTable();
            if (state.activeView === 'reports') renderReportsChart();
            if (state.activeView === 'family-splits') renderFamilySplitSummary();
            updateBudgetsUI();
        }
    }, err => {
        console.warn("Family listener notice:", err);
    });
}

function getMemberDisplayName(uid, memberObj) {
    const isMe = Boolean(state.user && uid === state.user.uid);
    const liveMyName = (state.profile?.username && state.profile.username !== 'Guest')
        ? state.profile.username
        : (state.user?.displayName || (state.user?.email ? state.user.email.split('@')[0] : ''));
    const rawName = (memberObj?.name && memberObj.name !== 'Guest') ? memberObj.name : '';
    if (isMe && liveMyName) return liveMyName;
    return rawName || memberObj?.email || (isMe ? 'You' : 'Member');
}

function renderFamilySplitFormOptions(selectedPaidByUid = null, selectedSplitUids = null) {
    const box = document.getElementById('family-split-options');
    const paidBySel = document.getElementById('expense-paid-by');
    const splitBox = document.getElementById('expense-split-members');
    if (!box || !paidBySel || !splitBox) return;

    if (!isFamilyMode()) {
        box.classList.add('d-none');
        return;
    }

    box.classList.remove('d-none');
    const membersObj = state.family?.members || {};
    const entries = Object.entries(membersObj);
    if (entries.length === 0 && state.user) {
        entries.push([state.user.uid, { name: state.profile.username || state.user.email || 'You' }]);
    }

    const defaultPaidUid = selectedPaidByUid || (state.user ? state.user.uid : entries[0]?.[0]);
    paidBySel.innerHTML = entries.map(([uid, m]) => {
        const label = getMemberDisplayName(uid, m);
        const isMe = state.user && uid === state.user.uid;
        return `<option value="${escapeHtml(uid)}" ${uid === defaultPaidUid ? 'selected' : ''}>${escapeHtml(label)}${isMe ? ' (You)' : ''}</option>`;
    }).join('');

    const splitSet = Array.isArray(selectedSplitUids) && selectedSplitUids.length > 0
        ? new Set(selectedSplitUids)
        : new Set(entries.map(([uid]) => uid));

    splitBox.innerHTML = entries.map(([uid, m]) => {
        const label = getMemberDisplayName(uid, m);
        const checked = splitSet.has(uid) ? 'checked' : '';
        const safeId = `split-mem-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
        return `
            <div>
                <input type="checkbox" class="btn-check split-member-cb" id="${safeId}" value="${escapeHtml(uid)}" ${checked} onchange="updateFamilySplitPreview()">
                <label class="btn btn-outline-success btn-sm rounded-pill py-1 px-2" for="${safeId}" style="font-size: 0.72rem;">
                    👤 ${escapeHtml(label)}
                </label>
            </div>
        `;
    }).join('');
    updateFamilySplitPreview();
}

function updateFamilySplitPreview() {
    const previewEl = document.getElementById('family-split-preview');
    if (!previewEl || !isFamilyMode()) return;
    const amt = parseFloat(document.getElementById('expense-amount')?.value) || 0;
    const checked = Array.from(document.querySelectorAll('.split-member-cb:checked')).map(cb => cb.value);
    const count = checked.length;
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();
    if (count === 0) {
        previewEl.innerHTML = `<span class="text-warning">Select at least 1 person to split with.</span>`;
        return;
    }
    const perPerson = amt > 0 ? amt / count : 0;
    previewEl.textContent = amt > 0
        ? `Split between ${count} ${count === 1 ? 'person' : 'people'} • ${sym}${perPerson.toLocaleString(loc, { maximumFractionDigits: 2 })} each`
        : `Splitting equally between ${count} ${count === 1 ? 'person' : 'people'}`;
}

function selectAllSplitMembers(checked = true) {
    document.querySelectorAll('.split-member-cb').forEach(cb => {
        cb.checked = !!checked;
    });
    updateFamilySplitPreview();
}

function renderFamilySplitSummary() {
    const container = document.getElementById('family-split-summary');
    const breakdownBox = document.getElementById('family-member-breakdown');
    if (!container) return;

    if (!isFamilyMode()) {
        container.innerHTML = `<div class="text-muted">Switch to Family Workspace to view split settlements.</div>`;
        if (breakdownBox) breakdownBox.innerHTML = '';
        return;
    }

    const membersObj = state.family?.members || {};
    const memberUids = Object.keys(membersObj);
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();

    const { net, paidByMember, shareByMember, settlements } = computeFamilySettlements(state.family.expenses || [], memberUids);

    const nameOf = (uid) => {
        const base = getMemberDisplayName(uid, membersObj[uid]);
        return (state.user && uid === state.user.uid) ? `${base} (You)` : base;
    };

    const pendingBox = document.getElementById('family-pending-settlements');
    const pendingReqs = Object.entries(state.family?.settlementRequests || {})
        .map(([id, r]) => ({ id, ...r }))
        .filter(r => r.status === 'pending');

    const incomingForMe = pendingReqs.filter(r => state.user && r.toUid === state.user.uid);
    document.querySelectorAll('.family-settle-notif-badge').forEach(b => {
        b.textContent = incomingForMe.length;
        b.classList.toggle('d-none', incomingForMe.length === 0);
    });

    if (pendingBox) {
        if (pendingReqs.length === 0) {
            pendingBox.classList.add('d-none');
            pendingBox.innerHTML = '';
        } else {
            const symP = getCurrencySymbol();
            const locP = getCurrencyLocale();
            pendingBox.classList.remove('d-none');
            pendingBox.innerHTML = pendingReqs.map(req => {
                const isReceiver = state.user && req.toUid === state.user.uid;
                const isSender = state.user && req.fromUid === state.user.uid;
                const fromLabel = getMemberDisplayName(req.fromUid, state.family?.members?.[req.fromUid] || { name: req.fromName });
                const toLabel = getMemberDisplayName(req.toUid, state.family?.members?.[req.toUid] || { name: req.toName });
                const amtStr = `${symP}${(Number(req.amount) || 0).toLocaleString(locP, { maximumFractionDigits: 2 })}`;

                if (isReceiver) {
                    return `
                        <div class="alert alert-warning d-flex justify-content-between align-items-center gap-2 py-2 px-3 rounded-4 shadow-sm mb-2 flex-wrap">
                            <div class="small">
                                <i class="bi bi-bell-fill text-warning me-1"></i>
                                <strong>${escapeHtml(fromLabel)}</strong> sent a settlement of <strong>${amtStr}</strong> to you. Accept to mark settled?
                            </div>
                            <div class="d-flex align-items-center gap-1 flex-shrink-0">
                                <button type="button" class="btn btn-sm btn-success rounded-pill px-3 fw-semibold" data-settle-accept="${escapeHtml(req.id)}">
                                    <i class="bi bi-check2 me-1"></i>Accept
                                </button>
                                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill px-2" data-settle-decline="${escapeHtml(req.id)}">
                                    Decline
                                </button>
                            </div>
                        </div>
                    `;
                }
                return `
                    <div class="alert alert-info d-flex justify-content-between align-items-center gap-2 py-2 px-3 rounded-4 shadow-xs mb-2 flex-wrap">
                        <div class="small">
                            <i class="bi bi-hourglass-split me-1"></i>
                            Pending approval: <strong>${escapeHtml(fromLabel)}</strong> → <strong>${escapeHtml(toLabel)}</strong> (${amtStr})
                        </div>
                        ${isSender || req.requestedByUid === state.user?.uid ? `
                            <button type="button" class="btn btn-sm btn-outline-secondary rounded-pill px-2 py-0" style="font-size: 0.72rem;" data-settle-decline="${escapeHtml(req.id)}">
                                Cancel
                            </button>
                        ` : ''}
                    </div>
                `;
            }).join('');
        }
    }

    if ((state.family.expenses || []).length === 0) {
        container.innerHTML = `<div class="text-center text-muted py-3"><i class="bi bi-inbox fs-4 d-block mb-1 opacity-50"></i>No records to settle yet.</div>`;
        if (breakdownBox) {
            breakdownBox.innerHTML = `<div class="col-12 text-center text-muted py-2 small">No split records yet.</div>`;
        }
        return;
    }

    if (breakdownBox) {
        const famExps = state.family.expenses || [];
        breakdownBox.innerHTML = memberUids.map(uid => {
            const paid = paidByMember[uid] || 0;
            const share = shareByMember[uid] || 0;
            const bal = net[uid] || 0;
            const balClass = bal > 0.5 ? 'text-success' : (bal < -0.5 ? 'text-danger' : 'text-muted');
            const balPrefix = bal > 0.5 ? '+' : '';

            // Who this member should pay or receive from
            const memberTransfers = [
                ...settlements.filter(s => s.from === uid).map(s =>
                    `<div class="text-danger fw-semibold" style="font-size: 0.72rem;"><i class="bi bi-arrow-right-circle me-1"></i>Should pay <strong>${escapeHtml(nameOf(s.to))}</strong> ${sym}${s.amount.toLocaleString(loc, { maximumFractionDigits: 2 })}</div>`
                ),
                ...settlements.filter(s => s.to === uid).map(s =>
                    `<div class="text-success fw-semibold" style="font-size: 0.72rem;"><i class="bi bi-arrow-left-circle me-1"></i>Should receive ${sym}${s.amount.toLocaleString(loc, { maximumFractionDigits: 2 })} from <strong>${escapeHtml(nameOf(s.from))}</strong></div>`
                )
            ].join('') || `<div class="text-success" style="font-size: 0.72rem;"><i class="bi bi-check-circle me-1"></i>Settled (₹0 due)</div>`;

            // Itemized "For What" expenses involving this member
            const itemRows = famExps.map(exp => {
                const amt = Number(exp.amount) || 0;
                if (amt <= 0) return '';
                const payer = exp.paidByUid || exp.addedByUid || memberUids[0];
                let splitList = Array.isArray(exp.splitWithUids) && exp.splitWithUids.length > 0
                    ? exp.splitWithUids.filter(u => memberUids.includes(u))
                    : memberUids;
                if (splitList.length === 0) splitList = memberUids;
                const iPaid = payer === uid;
                const iShare = splitList.includes(uid);
                if (!iPaid && !iShare) return '';

                const eachShare = iShare ? (amt / splitList.length) : 0;
                const itemNet = (iPaid ? amt : 0) - eachShare;
                const title = escapeHtml(exp.description || exp.category || 'Expense');
                const meta = getCategoryMeta(exp.category);
                const emoji = meta?.emoji || '🧾';
                const payerTxt = iPaid ? 'You paid' : `Paid by ${escapeHtml(nameOf(payer))}`;
                const netBadge = itemNet > 0.5
                    ? `<span class="text-success fw-semibold">+${sym}${itemNet.toLocaleString(loc, { maximumFractionDigits: 0 })}</span>`
                    : (itemNet < -0.5 ? `<span class="text-danger fw-semibold">-${sym}${Math.abs(itemNet).toLocaleString(loc, { maximumFractionDigits: 0 })}</span>` : `<span class="text-muted">₹0</span>`);

                return `
                    <div class="d-flex justify-content-between align-items-center gap-2 py-1 border-top" style="font-size: 0.7rem;">
                        <div class="min-w-0">
                            <div class="text-truncate fw-semibold">${emoji} ${title}</div>
                            <div class="text-muted text-truncate" style="font-size: 0.65rem;">${formatDateDisplay(exp.date)} • ${payerTxt}${iShare ? ` • Share ${sym}${eachShare.toLocaleString(loc, { maximumFractionDigits: 0 })}` : ''}</div>
                        </div>
                        <div class="flex-shrink-0">${netBadge}</div>
                    </div>
                `;
            }).filter(Boolean).join('');

            return `
                <div class="col-12 col-md-6">
                    <div class="p-3 rounded-3 border bg-body-tertiary h-100 d-flex flex-column justify-content-between">
                        <div>
                            <div class="d-flex justify-content-between align-items-center mb-1">
                                <span class="fw-bold small">👤 ${escapeHtml(nameOf(uid))}</span>
                                <span class="fw-bold small ${balClass}">${balPrefix}${sym}${bal.toLocaleString(loc, { maximumFractionDigits: 2 })}</span>
                            </div>
                            <div class="d-flex justify-content-between text-muted mb-2" style="font-size: 0.74rem;">
                                <span>Paid: <strong>${sym}${paid.toLocaleString(loc, { maximumFractionDigits: 2 })}</strong></span>
                                <span>Share: <strong>${sym}${share.toLocaleString(loc, { maximumFractionDigits: 2 })}</strong></span>
                            </div>
                            <div class="p-2 rounded-2 bg-body border mb-2">
                                ${memberTransfers}
                            </div>
                        </div>
                        ${itemRows ? `<div class="mt-1"><div class="text-muted fw-semibold mb-1" style="font-size: 0.66rem;">FOR WHAT (${famExps.length > 0 ? 'ITEMIZED' : ''}):</div>${itemRows}</div>` : ''}
                    </div>
                </div>
            `;
        }).join('');
    }

    if (memberUids.length < 2) {
        container.innerHTML = `<div class="text-muted">Invite at least 1 more family member to calculate automatic bill splits.</div>`;
        return;
    }

    const myUid = state.user?.uid;
    const myNet = myUid && net[myUid] !== undefined ? net[myUid] : 0;
    let mySummaryHtml = '';
    if (myNet > 0.5) {
        mySummaryHtml = `<div class="p-2 px-3 rounded-3 bg-success-subtle text-success fw-bold mb-2"><i class="bi bi-arrow-down-left-circle me-1"></i>Overall, you get back ${sym}${myNet.toLocaleString(loc, { maximumFractionDigits: 2 })}</div>`;
    } else if (myNet < -0.5) {
        mySummaryHtml = `<div class="p-2 px-3 rounded-3 bg-danger-subtle text-danger fw-bold mb-2"><i class="bi bi-arrow-up-right-circle me-1"></i>Overall, you need to pay ${sym}${Math.abs(myNet).toLocaleString(loc, { maximumFractionDigits: 2 })}</div>`;
    } else {
        mySummaryHtml = `<div class="p-2 px-3 rounded-3 bg-body-tertiary text-success fw-semibold mb-2"><i class="bi bi-check-circle-fill me-1"></i>Your family balance is ₹0 (settled)</div>`;
    }

    if (settlements.length === 0) {
        container.innerHTML = `${mySummaryHtml}<div class="text-success fw-semibold"><i class="bi bi-check-circle-fill me-1"></i>All settled up! Everyone's family share is balanced.</div>`;
        return;
    }

    container.innerHTML = mySummaryHtml + settlements.map(s => {
        const isPending = pendingReqs.some(r => r.fromUid === s.from && r.toUid === s.to);
        return `
        <div class="d-flex justify-content-between align-items-center gap-2 py-2 border-bottom last-border-0 flex-wrap">
            <div>
                <span class="fw-bold text-danger">${escapeHtml(nameOf(s.from))}</span>
                <span class="text-muted"> owes </span>
                <span class="fw-bold text-success">${escapeHtml(nameOf(s.to))}</span>
                <strong class="ms-1">${sym}${s.amount.toLocaleString(loc, { maximumFractionDigits: 2 })}</strong>
            </div>
            <button type="button" class="btn btn-sm ${isPending ? 'btn-outline-secondary' : 'btn-outline-success'} rounded-pill py-0 px-2" style="font-size: 0.72rem;"
                data-settle-from="${escapeHtml(s.from)}" data-settle-to="${escapeHtml(s.to)}" data-settle-amount="${s.amount}" ${isPending ? 'disabled' : ''}>
                ${isPending ? 'Pending Approval' : 'Settle Up'}
            </button>
        </div>
    `;
    }).join('');
}

async function recordFamilySettlement(fromUid, toUid, amount) {
    if (!isFamilyMode() || !state.user) return;
    const membersObj = state.family?.members || {};
    const fromName = getMemberDisplayName(fromUid, membersObj[fromUid]);
    const toName = getMemberDisplayName(toUid, membersObj[toUid]);
    const sym = getCurrencySymbol();
    if (!confirm(`Send settlement request: ${fromName} paid ${toName} ${sym}${amount}?\n\n${toName} will be notified to accept and mark it as settled.`)) return;

    const reqId = 'stl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    const reqObj = {
        id: reqId,
        fromUid,
        fromName,
        toUid,
        toName,
        amount: Number(amount),
        status: 'pending',
        requestedByUid: state.user.uid,
        requestedByName: getMemberDisplayName(state.user.uid, membersObj[state.user.uid]),
        createdAt: new Date().toISOString()
    };

    if (!state.family.settlementRequests) state.family.settlementRequests = {};
    state.family.settlementRequests[reqId] = reqObj;
    persistLocalData(STORAGE_KEYS.FAMILY, state.family);
    renderFamilySplitSummary();
    showToast(`Settlement request sent to ${toName} for approval.`, "info");

    if (isFirebaseReady && db && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`families/${state.family.id}/settlementRequests/${reqId}`).set(reqObj);
            sendBackgroundPush([toUid], 'Settlement Request', `${fromName} sent ${sym}${amount} for your approval.`, '/#family-splits', `stl_${reqId}`);
        } catch (err) {
            console.warn("Settlement request cloud sync failed:", err);
        }
    }
}

async function acceptFamilySettlement(reqId) {
    if (!isFamilyMode() || !state.family?.settlementRequests?.[reqId]) return;
    const req = state.family.settlementRequests[reqId];
    if (req.status !== 'pending') return;

    req.status = 'accepted';
    req.acceptedAt = new Date().toISOString();
    persistLocalData(STORAGE_KEYS.FAMILY, state.family);

    await saveExpenseRecord({
        amount: Number(req.amount),
        category: 'Debt',
        expense_type: 'wanted',
        date: new Date().toISOString().split('T')[0],
        description: `Settlement: ${req.fromName} → ${req.toName}`,
        payment_method: 'savings',
        paidByUid: req.fromUid,
        paidByName: req.fromName,
        splitWithUids: [req.toUid],
        isSettlement: true
    });

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`families/${state.family.id}/settlementRequests/${reqId}`).update({
                status: 'accepted',
                acceptedAt: req.acceptedAt
            });
            sendBackgroundPush([req.fromUid], 'Settlement Accepted', `${req.toName} accepted your ${getCurrencySymbol()}${req.amount} settlement.`, '/#family-splits', `stl_acc_${reqId}`);
        } catch (err) {
            console.warn("Accept settlement cloud sync failed:", err);
        }
    }

    renderFamilySplitSummary();
    showToast("Settlement accepted and marked as settled!", "success");
}

async function declineFamilySettlement(reqId) {
    if (!isFamilyMode() || !state.family?.settlementRequests?.[reqId]) return;
    const req = state.family.settlementRequests[reqId];
    const isReceiverDeclining = Boolean(state.user && req.toUid === state.user.uid && req.status === 'pending');

    if (isReceiverDeclining) {
        req.status = 'declined';
        req.declinedAt = new Date().toISOString();
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
        renderFamilySplitSummary();
        showToast("Settlement request declined.", "info");

        if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
            try {
                await db.ref(`families/${state.family.id}/settlementRequests/${reqId}`).update({
                    status: 'declined',
                    declinedAt: req.declinedAt
                });
                sendBackgroundPush([req.fromUid], 'Settlement Declined', `${req.toName} declined your ${getCurrencySymbol()}${req.amount} settlement.`, '/#family-splits', `stl_dec_${reqId}`);
            } catch (err) {
                console.warn("Decline settlement cloud sync failed:", err);
            }
        }
        return;
    }

    delete state.family.settlementRequests[reqId];
    persistLocalData(STORAGE_KEYS.FAMILY, state.family);
    renderFamilySplitSummary();
    showToast("Settlement request removed.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`families/${state.family.id}/settlementRequests/${reqId}`).remove();
        } catch (err) {
            console.warn("Remove settlement request cloud sync failed:", err);
        }
    }
}

function setWorkspaceMode(mode) {
    if (mode === 'family' && !(state.family && state.family.id)) {
        showToast("Create or join a Family Group in Settings first.", "info");
        navigate('settings');
        switchSettingsTab('profile');
        return;
    }
    state.workspaceMode = mode === 'family' ? 'family' : 'personal';
    try { localStorage.setItem(STORAGE_KEYS.WORKSPACE_MODE, state.workspaceMode); } catch (e) {}
    renderFamilyUI();
    updateBudgetsUI();
    if (state.activeView === 'dashboard') renderDashboard();
    if (state.activeView === 'expenses') renderExpensesTable();
    if (state.activeView === 'reports') renderReportsChart();
    showToast(isFamilyMode() ? `Switched to Family: ${state.family.name}` : "Switched to Personal workspace.", "info");
}

function toggleWorkspaceMode() {
    setWorkspaceMode(isFamilyMode() ? 'personal' : 'family');
}

function handleFamilyWorkspaceClick() {
    if (state.family && state.family.id) {
        setWorkspaceMode('family');
    } else {
        navigate('settings');
        switchSettingsTab('profile');
        setTimeout(() => {
            document.getElementById('family-sharing-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 120);
        showToast("Create or join a Family Group here.", "info");
    }
}

function renderFamilyUI() {
    const isLoggedIn = Boolean(state.user && !state.user.isGuest);
    if (!isLoggedIn && state.workspaceMode === 'family') {
        state.workspaceMode = 'personal';
        try { localStorage.setItem(STORAGE_KEYS.WORKSPACE_MODE, 'personal'); } catch (e) {}
    }

    const sidebarSwitcher = document.getElementById('sidebar-workspace-switcher');
    const drawerSwitcher = document.getElementById('drawer-workspace-switcher');
    const familyCard = document.getElementById('family-sharing-card');
    if (sidebarSwitcher) sidebarSwitcher.classList.toggle('d-none', !isLoggedIn);
    if (drawerSwitcher) drawerSwitcher.classList.toggle('d-none', !isLoggedIn);
    if (familyCard) familyCard.classList.toggle('d-none', !isLoggedIn);

    const hasFamily = isLoggedIn && Boolean(state.family && state.family.id);
    const inFamilyMode = isLoggedIn && isFamilyMode();

    document.querySelectorAll('.workspace-btn-personal').forEach(btn => {
        btn.classList.toggle('btn-primary', !inFamilyMode);
        btn.classList.toggle('btn-light', inFamilyMode);
    });
    document.querySelectorAll('.workspace-btn-family').forEach(btn => {
        btn.classList.toggle('btn-success', inFamilyMode);
        btn.classList.toggle('btn-light', !inFamilyMode);
    });

    const banner = document.getElementById('family-mode-banner');
    const bannerName = document.getElementById('family-banner-name');
    const sidebarSplits = document.getElementById('sidebar-family-splits-link');
    const drawerSplits = document.getElementById('drawer-family-splits-link');
    if (banner) banner.classList.toggle('d-none', !inFamilyMode);
    if (bannerName) bannerName.textContent = state.family?.name || 'Household';
    if (sidebarSplits) sidebarSplits.classList.toggle('d-none', !inFamilyMode);
    if (drawerSplits) drawerSplits.classList.toggle('d-none', !inFamilyMode);
    if (!inFamilyMode && state.activeView === 'family-splits') {
        navigate('dashboard');
    }
    renderFamilySplitFormOptions();
    renderFamilySplitSummary();
    refreshNotificationsBadge();

    const statusBadge = document.getElementById('family-status-badge');
    const setupBox = document.getElementById('family-setup-box');
    const activeBox = document.getElementById('family-active-box');
    if (statusBadge) {
        statusBadge.textContent = hasFamily ? (inFamilyMode ? 'Family Active' : 'Joined') : 'Personal Only';
        statusBadge.className = `badge small ${hasFamily ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-body-tertiary text-muted border'}`;
    }
    if (setupBox) setupBox.classList.toggle('d-none', hasFamily);
    if (activeBox) activeBox.classList.toggle('d-none', !hasFamily);

    if (hasFamily) {
        const nameEl = document.getElementById('family-active-name');
        const codeEl = document.getElementById('family-active-code');
        const membersEl = document.getElementById('family-members-list');
        const toggleBtn = document.getElementById('btn-toggle-family-mode');
        if (nameEl) nameEl.textContent = state.family.name || 'Family Household';
        if (codeEl) codeEl.textContent = state.family.inviteCode || '------';
        if (toggleBtn) {
            toggleBtn.innerHTML = inFamilyMode
                ? '<i class="bi bi-person me-1"></i>Switch to Personal View'
                : '<i class="bi bi-people me-1"></i>Switch to Family View';
            toggleBtn.className = `btn btn-${inFamilyMode ? 'primary' : 'success'} btn-sm rounded-pill px-3 fw-semibold`;
        }
        if (membersEl) {
            const entries = Object.entries(state.family.members || {});
            membersEl.innerHTML = entries.map(([uid, m]) => `
                <span class="badge bg-body border text-body rounded-pill px-2 py-1" style="font-size: 0.7rem;">
                    👤 ${escapeHtml(getMemberDisplayName(uid, m))}${m.role === 'owner' ? ' (Owner)' : ''}
                </span>
            `).join('') || '<span class="text-muted small">Only you so far</span>';
        }
    }
}

async function handleCreateFamily(e) {
    e.preventDefault();
    if (!isFirebaseReady || !db || !state.user || state.user.isGuest) {
        showToast("Please sign in first to create a Family Group.", "warning");
        navigate('auth');
        return;
    }
    const nameInput = document.getElementById('family-create-name');
    const familyName = (nameInput?.value || '').trim();
    if (!familyName) return;

    const uid = state.user.uid;
    const familyId = 'fam_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
    const inviteCode = 'SW' + Math.random().toString(36).substring(2, 6).toUpperCase();
    const memberObj = {
        name: state.profile.username || state.user.displayName || 'Owner',
        email: state.user.email || '',
        role: 'owner',
        joinedAt: new Date().toISOString()
    };

    try {
        await db.ref(`families/${familyId}`).set({
            name: familyName,
            inviteCode,
            owner: uid,
            members: { [uid]: memberObj },
            budgets: {},
            expenses: {}
        });
        await db.ref(`familyInvites/${inviteCode}`).set({
            familyId,
            owner: uid,
            familyName
        });
        await db.ref(`users/${uid}/profile`).update({ familyId });
        state.profile.familyId = familyId;
        persistLocalData(STORAGE_KEYS.PROFILE, state.profile);

        state.family = { id: familyId, name: familyName, inviteCode, owner: uid, members: { [uid]: memberObj }, expenses: [], budgets: {} };
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
        setupFamilyListeners(familyId);
        setWorkspaceMode('family');
        if (nameInput) nameInput.value = '';
        showToast(`Family "${familyName}" created! Code: ${inviteCode}`, "success");
    } catch (err) {
        console.error("Create family failed:", err);
        showToast("Could not create family. Check Firebase RTDB rules.", "danger");
    }
}

async function handleJoinFamily(e) {
    e.preventDefault();
    if (!isFirebaseReady || !db || !state.user || state.user.isGuest) {
        showToast("Please sign in first to join a Family Group.", "warning");
        navigate('auth');
        return;
    }
    const codeInput = document.getElementById('family-join-code');
    const code = (codeInput?.value || '').trim().toUpperCase();
    if (!code) return;

    try {
        const invSnap = await db.ref(`familyInvites/${code}`).once('value');
        const inv = invSnap.val();
        if (!inv || !inv.familyId) {
            showToast("Invalid or expired invite code.", "warning");
            return;
        }
        const uid = state.user.uid;
        const memberObj = {
            name: state.profile.username || state.user.displayName || 'Member',
            email: state.user.email || '',
            role: 'member',
            inviteCode: code,
            joinedAt: new Date().toISOString()
        };
        await db.ref(`families/${inv.familyId}/members/${uid}`).set(memberObj);
        await db.ref(`users/${uid}/profile`).update({ familyId: inv.familyId });
        state.profile.familyId = inv.familyId;
        persistLocalData(STORAGE_KEYS.PROFILE, state.profile);

        state.family = { id: inv.familyId, name: inv.familyName || 'Family', inviteCode: code, owner: inv.owner || '', members: {}, expenses: [], budgets: {} };
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
        setupFamilyListeners(inv.familyId);
        setWorkspaceMode('family');
        if (codeInput) codeInput.value = '';
        showToast(`Joined family "${inv.familyName || 'Household'}"!`, "success");
    } catch (err) {
        console.error("Join family failed:", err);
        showToast("Could not join family. Check invite code or RTDB rules.", "danger");
    }
}

function copyFamilyInviteCode() {
    const code = state.family?.inviteCode;
    if (!code) return;
    navigator.clipboard?.writeText(code).then(() => {
        showToast(`Invite code ${code} copied!`, "success");
    }).catch(() => {
        showToast(`Invite code: ${code}`, "info");
    });
}

async function leaveFamilyGroup() {
    if (!state.family?.id) return;
    if (!confirm(`Leave "${state.family.name}"? Your personal data will remain untouched.`)) return;
    const famId = state.family.id;
    const uid = state.user?.uid;

    if (activeFamilyListenerRef) {
        try { activeFamilyListenerRef.off(); } catch (e) {}
        activeFamilyListenerRef = null;
    }

    if (isFirebaseReady && db && uid && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`families/${famId}/members/${uid}`).remove();
            await db.ref(`users/${uid}/profile/familyId`).remove();
        } catch (err) {
            console.warn("Leave family notice:", err);
        }
    }

    delete state.profile.familyId;
    persistLocalData(STORAGE_KEYS.PROFILE, state.profile);
    state.family = { id: null, name: '', inviteCode: '', owner: '', members: {}, expenses: [], budgets: {} };
    localStorage.removeItem(STORAGE_KEYS.FAMILY);
    setWorkspaceMode('personal');
    renderFamilyUI();
    showToast("Left family group.", "info");
}

async function saveExpenseRecord(expenseData, editId = null) {
    if (!state.user) {
        state.user = getOrCreateGuestUser();
    }

    const familyMode = isFamilyMode();
    const id = editId || ('exp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6));
    const fullExpense = {
        ...expenseData,
        id: id,
        amount: Number(expenseData.amount) || 0,
        updatedAt: new Date().toISOString()
    };
    if (familyMode) {
        fullExpense.addedByUid = state.user.uid;
        fullExpense.addedByName = state.profile.username || state.user.email || 'Member';
    }
    if (!editId) {
        fullExpense.createdAt = fullExpense.createdAt || new Date().toISOString();
    }

    const targetList = familyMode ? state.family.expenses : state.expenses;
    const oldExpense = editId ? targetList.find(e => e.id === editId) : null;

    // 1. Immediate Optimistic Local Update
    if (editId) {
        const idx = targetList.findIndex(e => e.id === editId);
        if (idx !== -1) {
            targetList[idx] = fullExpense;
        } else {
            targetList.unshift(fullExpense);
        }
    } else {
        targetList.unshift(fullExpense);
    }

    targetList.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));

    if (familyMode) {
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
    } else {
        persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);
        if (oldExpense && oldExpense.payment_method === 'credit_card') {
            adjustCreditCardBalance(oldExpense.card_id, -(Number(oldExpense.amount) || 0));
        }
        if (fullExpense.payment_method === 'credit_card') {
            adjustCreditCardBalance(fullExpense.card_id, Number(fullExpense.amount) || 0);
        }
    }

    // Refresh UI immediately
    if (state.activeView === 'dashboard') renderDashboard();
    if (state.activeView === 'expenses') renderExpensesTable();
    if (state.activeView === 'reports') renderReportsChart();

    showToast(editId ? "Expense updated successfully!" : (familyMode ? "Added to Family workspace!" : "Expense added successfully!"), "success");

    // 2. Cloud Sync (if authenticated with Firebase)
    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        const cloudPath = familyMode
            ? `families/${state.family.id}/expenses/${id}`
            : `users/${state.user.uid}/expenses/${id}`;
        try {
            await db.ref(cloudPath).set(fullExpense);
            if (familyMode && !editId && !fullExpense.isSettlement) {
                const splitTargets = (Array.isArray(fullExpense.splitWithUids) && fullExpense.splitWithUids.length > 0
                    ? fullExpense.splitWithUids
                    : Object.keys(state.family?.members || {})
                ).filter(u => u && u !== state.user.uid);
                if (splitTargets.length > 0) {
                    const payerLabel = fullExpense.paidByName || fullExpense.addedByName || 'Member';
                    sendBackgroundPush(
                        splitTargets,
                        'New Family Split',
                        `${payerLabel} added ${getCurrencySymbol()}${fullExpense.amount} (${fullExpense.description || fullExpense.category})`,
                        '/#family-splits',
                        `famsplit_${id}`
                    );
                }
            }
        } catch (err) {
            console.warn("Cloud sync queued for expense:", err);
            if (!familyMode) saveExpenseOffline(fullExpense);
        }
    } else if (state.user && !state.user.isGuest && !familyMode) {
        saveExpenseOffline(fullExpense);
    }

    return id;
}

async function deleteExpenseRecord(id) {
    const familyMode = isFamilyMode();
    const targetList = familyMode ? state.family.expenses : state.expenses;
    const idx = targetList.findIndex(e => String(e.id) === String(id));
    if (idx !== -1) {
        const removed = targetList[idx];
        targetList.splice(idx, 1);
        if (familyMode) {
            persistLocalData(STORAGE_KEYS.FAMILY, state.family);
        } else {
            persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);
            if (removed && removed.payment_method === 'credit_card') {
                adjustCreditCardBalance(removed.card_id, -(Number(removed.amount) || 0));
            }
        }

        if (state.activeView === 'dashboard') renderDashboard();
        if (state.activeView === 'expenses') renderExpensesTable();
        if (state.activeView === 'reports') renderReportsChart();
    }

    showToast("Expense deleted.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        const cloudPath = familyMode
            ? `families/${state.family.id}/expenses/${id}`
            : `users/${state.user.uid}/expenses/${id}`;
        try {
            await db.ref(cloudPath).remove();
        } catch (err) {
            console.warn("Cloud delete failed:", err);
        }
    }
}

function getMonthlyLoggedIncome(month, year) {
    return (state.incomes || []).reduce((sum, inc) => {
        const d = parseLocalDate(inc.date);
        if (!isNaN(d.getTime()) && d.getMonth() === month && d.getFullYear() === year) {
            return sum + (Number(inc.amount) || 0);
        }
        return sum;
    }, 0);
}

function getTotalMonthlyIncome(month, year) {
    return (Number(state.profile?.monthly_income) || 0) + getMonthlyLoggedIncome(month, year);
}

async function saveIncomeRecord(incomeData, editId = null) {
    if (!state.user) {
        state.user = getOrCreateGuestUser();
    }

    const id = editId || ('inc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6));
    const fullIncome = {
        ...incomeData,
        id: id,
        amount: Number(incomeData.amount) || 0,
        updatedAt: new Date().toISOString()
    };
    if (!editId) {
        fullIncome.createdAt = fullIncome.createdAt || new Date().toISOString();
    }

    if (!Array.isArray(state.incomes)) state.incomes = [];
    if (editId) {
        const idx = state.incomes.findIndex(i => i.id === editId);
        if (idx !== -1) {
            state.incomes[idx] = fullIncome;
        } else {
            state.incomes.unshift(fullIncome);
        }
    } else {
        state.incomes.unshift(fullIncome);
    }

    state.incomes.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));
    persistLocalData(STORAGE_KEYS.INCOMES, state.incomes);

    if (state.activeView === 'dashboard') renderDashboard();
    if (state.activeView === 'expenses') renderExpensesTable();
    if (state.activeView === 'reports') renderReportsChart();

    showToast(editId ? "Income updated successfully!" : "Income logged successfully!", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/incomes/${id}`).set(fullIncome);
        } catch (err) {
            console.warn("Cloud sync failed for income:", err);
        }
    }

    return id;
}

async function deleteIncomeRecord(id) {
    if (!Array.isArray(state.incomes)) return;
    const idx = state.incomes.findIndex(i => i.id === id);
    if (idx !== -1) {
        state.incomes.splice(idx, 1);
        persistLocalData(STORAGE_KEYS.INCOMES, state.incomes);

        if (state.activeView === 'dashboard') renderDashboard();
        if (state.activeView === 'expenses') renderExpensesTable();
        if (state.activeView === 'reports') renderReportsChart();
    }

    showToast("Income entry deleted.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/incomes/${id}`).remove();
        } catch (err) {
            console.warn("Cloud income delete failed:", err);
        }
    }
}

async function syncLocalDataToCloud(uid) {
    if (!isFirebaseReady || !db || !uid) return;

    try {
        // Sync profile safely: never overwrite existing cloud income/balance with 0 on login/refresh
        if (state.profile) {
            const cloudProfileSnap = await db.ref(`users/${uid}/profile`).once('value');
            const cloudProfile = cloudProfileSnap.val() || {};
            const localIncome = Number(state.profile.monthly_income) || 0;
            const cloudIncome = Number(cloudProfile.monthly_income) || 0;
            const localEmergency = Number(state.profile.emergency_fund_balance) || 0;
            const cloudEmergency = Number(cloudProfile.emergency_fund_balance) || 0;
            const localSavedCtrl = Number(state.profile.saved_by_control) || 0;
            const cloudSavedCtrl = Number(cloudProfile.saved_by_control) || 0;

            const cloudUsername = (cloudProfile.username && cloudProfile.username !== 'Guest') ? cloudProfile.username : '';
            const localUsername = (state.profile.username && state.profile.username !== 'Guest') ? state.profile.username : '';
            const mergedProfile = {
                username: cloudUsername || localUsername || 'User',
                monthly_income: cloudIncome > 0 && localIncome === 0 ? cloudIncome : (localIncome > 0 ? localIncome : cloudIncome),
                emergency_fund_balance: cloudEmergency > 0 && localEmergency === 0 ? cloudEmergency : (localEmergency > 0 ? localEmergency : cloudEmergency),
                saved_by_control: Math.max(localSavedCtrl, cloudSavedCtrl)
            };

            if (!cloudProfileSnap.exists() || (!cloudUsername && localUsername) || localIncome > 0 || localEmergency > 0 || localSavedCtrl > 0) {
                await db.ref(`users/${uid}/profile`).update(mergedProfile);
            }
        }

        // Sync goal safely: never overwrite existing cloud goal with 0
        if (state.goal) {
            const cloudGoalSnap = await db.ref(`users/${uid}/goal`).once('value');
            const cloudGoal = cloudGoalSnap.val() || {};
            const localTarget = Number(state.goal.target_amount) || 0;
            const cloudTarget = Number(cloudGoal.target_amount) || 0;

            if (!cloudGoalSnap.exists() || localTarget > 0) {
                await db.ref(`users/${uid}/goal`).update({
                    target_amount: cloudTarget > 0 && localTarget === 0 ? cloudTarget : (localTarget > 0 ? localTarget : cloudTarget),
                    target_months: Number(state.goal.target_months) || Number(cloudGoal.target_months) || 1
                });
            }
        }

        // Sync budgets
        if (state.budgets) {
            await db.ref(`users/${uid}/budgets`).update(state.budgets);
        }

        // Sync custom categories
        if (state.customCategories && state.customCategories.length > 0) {
            await db.ref(`users/${uid}/customCategories`).set(state.customCategories);
        }

        // Sync credit cards
        if (state.creditCards && state.creditCards.length > 0) {
            await db.ref(`users/${uid}/creditCards`).set(state.creditCards);
        }

        // Sync incomes
        if (state.incomes && state.incomes.length > 0) {
            for (const inc of state.incomes) {
                if (inc.id) {
                    await db.ref(`users/${uid}/incomes/${inc.id}`).set(inc);
                }
            }
        }

        // Sync net worth
        if (state.netWorth) {
            await db.ref(`users/${uid}/net_worth`).update(state.netWorth);
        }

        // Sync wishlist
        if (state.wishlist && state.wishlist.length > 0) {
            for (const item of state.wishlist) {
                if (item.id) {
                    await db.ref(`users/${uid}/wishlist/${item.id}`).set(item);
                }
            }
        }

        // Sync subscriptions
        if (state.subscriptions && state.subscriptions.length > 0) {
            for (const sub of state.subscriptions) {
                if (sub.id) {
                    await db.ref(`users/${uid}/subscriptions/${sub.id}`).set(sub);
                }
            }
        }

        // Sync expenses
        const snapshot = await db.ref(`users/${uid}/expenses`).once('value');
        const cloudExpenses = snapshot.val() || {};
        const cloudIds = Object.keys(cloudExpenses);

        const localExpenses = state.expenses || [];
        for (const exp of localExpenses) {
            if (!cloudIds.includes(exp.id)) {
                await db.ref(`users/${uid}/expenses/${exp.id}`).set(exp);
            }
        }
    } catch (e) {
        console.warn("Error syncing local data to cloud:", e);
    }
}

// ==========================================
// Network Status & Offline Sync
// ==========================================
function initNetworkListeners() {
    window.addEventListener('online', updateNetworkStatus);
    window.addEventListener('offline', updateNetworkStatus);
    updateNetworkStatus();
}

function updateNetworkStatus() {
    const isOnline = navigator.onLine;
    const badge = document.getElementById('network-status');
    const drawerBadge = document.getElementById('drawer-network-badge');

    if (isOnline) {
        if (badge) {
            badge.className = 'badge rounded-pill bg-light text-dark py-1 px-2 border d-none d-lg-inline-flex align-items-center';
            badge.innerHTML = '<i class="bi bi-wifi text-success"></i><span class="d-none d-lg-inline ms-1">Online</span>';
        }
        if (drawerBadge) {
            drawerBadge.className = 'badge bg-success-subtle text-success border border-success-subtle';
            drawerBadge.textContent = 'Online';
        }
        syncOfflineQueue();
    } else {
        if (badge) {
            badge.className = 'badge rounded-pill bg-warning-subtle text-warning py-1 px-2 border border-warning d-none d-lg-inline-flex align-items-center';
            badge.innerHTML = '<i class="bi bi-wifi-off"></i><span class="d-none d-lg-inline ms-1">Offline</span>';
        }
        if (drawerBadge) {
            drawerBadge.className = 'badge bg-warning-subtle text-warning border border-warning-subtle';
            drawerBadge.textContent = 'Offline';
        }
        showToast("You are offline. Data saved locally and will sync once reconnected.", "warning");
    }
}

function saveExpenseOffline(expenseData) {
    const queue = JSON.parse(localStorage.getItem('myexpenses_offline_queue') || '[]');
    const tempId = expenseData.id || ('offline_' + Date.now());
    if (!queue.some(item => item.id === tempId)) {
        queue.push({ ...expenseData, id: tempId, isOffline: true });
        localStorage.setItem('myexpenses_offline_queue', JSON.stringify(queue));
    }
}

async function syncOfflineQueue() {
    if (!state.user || state.user.isGuest || !db || !isFirebaseReady) return;
    const queue = JSON.parse(localStorage.getItem('myexpenses_offline_queue') || '[]');
    if (queue.length === 0) return;

    const successful = [];
    for (const item of queue) {
        try {
            const { id, isOffline, ...cleanData } = item;
            await db.ref(`users/${state.user.uid}/expenses/${id}`).set({ id, ...cleanData });
            successful.push(id);
        } catch (err) {
            console.error("Failed to sync item:", item, err);
        }
    }

    if (successful.length > 0) {
        const remaining = queue.filter(item => !successful.includes(item.id));
        localStorage.setItem('myexpenses_offline_queue', JSON.stringify(remaining));
        showToast(`Synced ${successful.length} offline expenses to cloud!`, "success");
    }
}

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
    const drawerThemeIcon = document.getElementById('drawer-theme-icon');
    const drawerThemeLabel = document.getElementById('drawer-theme-label');

    body.setAttribute('data-bs-theme', theme);
    localStorage.setItem('theme', theme);
    if (themeIcon) {
        themeIcon.className = theme === 'dark' ? 'bi bi-sun' : 'bi bi-moon-stars';
    }
    if (drawerThemeIcon) {
        drawerThemeIcon.className = theme === 'dark' ? 'bi bi-sun text-warning' : 'bi bi-moon-stars text-warning';
    }
    if (drawerThemeLabel) {
        drawerThemeLabel.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    }
    if (typeof Chart !== 'undefined') {
        Chart.defaults.color = theme === 'dark' ? '#cbd5e1' : '#64748b';
        Chart.defaults.borderColor = theme === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)';
    }
    if (state.activeView === 'dashboard') {
        renderDashboard();
    } else if (state.activeView === 'reports') {
        renderReportsChart();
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

    toastEl.className = `toast align-items-center text-white bg-${type} border-0 shadow`;
    toastMsg.textContent = message;
    if (typeof bootstrap !== 'undefined' && bootstrap.Toast) {
        const toast = new bootstrap.Toast(toastEl, { delay: 3500 });
        toast.show();
    }
}

// ==========================================
// View Router & Navigation
// ==========================================
function navigate(viewName, params = {}) {
    if (!state.user) {
        state.user = getOrCreateGuestUser();
    }

    const prevView = state.activeView;
    if (prevView !== viewName) {
        triggerHaptic(8);
    }
    state.activeView = viewName;

    if (!params.fromPopState && typeof history !== 'undefined' && history.pushState) {
        try {
            if (!history.state || !history.state.view) {
                history.replaceState({ view: prevView || 'dashboard' }, '', `#${prevView || 'dashboard'}`);
            }
            if (prevView !== viewName) {
                history.pushState({ view: viewName }, '', `#${viewName}`);
            }
        } catch (e) {}
    }

    // Update Mobile Top Bar Tab Title
    const navTitleEl = document.getElementById('nav-brand-title');
    const navSubEl = document.getElementById('nav-brand-subtitle');
    const tabTitles = {
        'landing': 'SpendWise',
        'auth': params.mode === 'register' ? 'Create Account' : 'Sign In',
        'dashboard': 'Dashboard',
        'expenses': 'Expenses',
        'reports': 'Analytics',
        'cards': 'Credit Cards',
        'family-splits': 'Split & Settle',
        'ai': 'AI Advisor',
        'add-expense': params.editMode ? 'Edit Expense' : 'Add Expense',
        'settings': 'Settings'
    };
    if (navTitleEl) {
        navTitleEl.textContent = tabTitles[viewName] || 'SpendWise';
    }
    if (navSubEl) {
        navSubEl.textContent = viewName === 'landing' ? 'Track. Guard. Grow.' : 'SpendWise';
    }

    document.querySelectorAll('.app-view').forEach(view => {
        view.classList.add('d-none');
    });

    const targetEl = document.getElementById(`view-${viewName}`);
    if (targetEl) {
        targetEl.classList.remove('d-none');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    document.querySelectorAll('.nav-page-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });

    document.querySelectorAll('.bottom-nav-item, .bottom-nav-fab').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });

    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) {
        bottomNav.classList.toggle('d-none', ['landing', 'auth'].includes(viewName));
    }
    const appSidebar = document.getElementById('app-sidebar');
    if (appSidebar) {
        appSidebar.classList.toggle('d-none', ['landing', 'auth'].includes(viewName));
    }

    if (viewName === 'auth') {
        switchAuthMode(params.mode || 'login');
    } else if (viewName === 'dashboard') {
        renderDashboard();
    } else if (viewName === 'expenses') {
        renderExpensesTable();
    } else if (viewName === 'reports') {
        renderReportsChart();
        updateNetWorthDisplay();
    } else if (viewName === 'cards') {
        renderCardsView();
    } else if (viewName === 'family-splits') {
        renderFamilySplitSummary();
    } else if (viewName === 'ai') {
        const ctx = buildFinancialContextPayload();
        renderAiStatusBanner();
        updateAiHeroMetrics(ctx);
        generateLocalAiSpendingAudit(ctx);
        renderAiActionPlan(ctx);
        runAffordabilitySimulation();
    } else if (viewName === 'add-expense' && !params.editMode) {
        resetExpenseForm();
    } else if (viewName === 'settings') {
        updateUserUI();
        updateBudgetsUI();
        initGeminiSettingsUI();
    }
}

function openAiPageWithQuestion(promptText) {
    navigate('ai');
    switchAiStudioMode('copilot');
    askAiQuestion(promptText);
}

// ==========================================
// Advisor Hub Tab Switcher
// ==========================================
function switchAdvisorTab(tabKey) {
    // Redirect legacy 'ai' key to the dedicated AI view
    if (tabKey === 'ai') {
        navigate('ai');
        return;
    }
    // Map legacy tab keys to the consolidated 'controls' tab
    if (['wishlist', 'health', 'tools'].includes(tabKey)) {
        tabKey = 'controls';
    }
    state.activeAdvisorTab = tabKey;
    const tabs = ['503020', 'runway', 'controls'];

    tabs.forEach(k => {
        const btn = document.getElementById(`tab-btn-${k}`);
        const panel = document.getElementById(`panel-tab-${k}`);
        if (btn) btn.classList.toggle('active', k === tabKey);
        if (panel) panel.classList.toggle('d-none', k !== tabKey);
    });

    const badge = document.getElementById('dash-advisor-status-badge');
    if (badge) {
        if (tabKey === '503020') badge.textContent = 'Cashflow & Budgets';
        else if (tabKey === 'runway') badge.textContent = 'Runway & Goals';
        else if (tabKey === 'controls') badge.textContent = 'Controls, Audit & Bills';
    }
}

function switchSettingsTab(tabKey) {
    const tabs = ['profile', 'categories', 'ai', 'backup'];
    tabs.forEach(k => {
        const btn = document.getElementById(`set-btn-${k}`);
        const panel = document.getElementById(`settings-tab-${k}`);
        if (btn) btn.classList.toggle('active', k === tabKey);
        if (panel) panel.classList.toggle('d-none', k !== tabKey);
    });
}

// ==========================================
// Category Metadata (Icons & Styling)
// Category Metadata & Dynamic Custom Categories
// ==========================================
const DEFAULT_CATEGORIES = [
    { id: 'Food', name: 'Food', label: 'Food & Groceries (Veggies, Fruits, Supermarket)', icon: 'bi-cup-hot', emoji: '🍔', defaultType: 'wanted' },
    { id: 'Bills', name: 'Bills', label: 'Bills & Recharges (Mobile, WiFi, DTH, Electricity)', icon: 'bi-lightning-charge', emoji: '💡', defaultType: 'wanted' },
    { id: 'Debt', name: 'Debt', label: 'Credit Card & Loans (CC Bill, EMIs, Repayments)', icon: 'bi-credit-card-2-front', emoji: '💳', defaultType: 'wanted' },
    { id: 'Lent', name: 'Lent', label: 'Money Lent / Friend IOU (Receivable)', icon: 'bi-people', emoji: '🤝', defaultType: 'wanted' },
    { id: 'Investments', name: 'Investments', label: 'Investments & Savings (Gold, Silver, SIPs, Mutual Funds)', icon: 'bi-coin', emoji: '🪙', defaultType: 'wanted' },
    { id: 'Transportation', name: 'Transportation', label: 'Transportation & Fuel', icon: 'bi-car-front', emoji: '🚗', defaultType: 'wanted' },
    { id: 'Shopping', name: 'Shopping', label: 'Shopping & Lifestyle', icon: 'bi-bag-check', emoji: '🛍️', defaultType: 'unwanted' },
    { id: 'Gifts', name: 'Gifts', label: 'Gifts & Celebrations', icon: 'bi-gift', emoji: '🎁', defaultType: 'unwanted' },
    { id: 'Entertainment', name: 'Entertainment', label: 'Entertainment & Leisure', icon: 'bi-film', emoji: '🎬', defaultType: 'unwanted' },
    { id: 'Healthcare', name: 'Healthcare', label: 'Healthcare & Pharmacy', icon: 'bi-heart-pulse', emoji: '💊', defaultType: 'wanted' },
    { id: 'Education', name: 'Education', label: 'Education & Courses', icon: 'bi-book', emoji: '📚', defaultType: 'wanted' },
    { id: 'Other', name: 'Other', label: 'Miscellaneous & Other', icon: 'bi-tag', emoji: '📦', defaultType: 'unwanted' }
];

function getAllCategories() {
    const custom = (state.customCategories || []).map(c => ({
        id: c.id,
        name: c.name,
        label: `${c.emoji || '🏷️'} ${c.name}`,
        icon: c.icon || 'bi-tag',
        emoji: c.emoji || '🏷️',
        defaultType: c.defaultType || 'wanted',
        isCustom: true
    }));
    return [...DEFAULT_CATEGORIES, ...custom];
}

function getCategoryMeta(category) {
    if (!category) return { icon: 'bi-tag', emoji: '📦', class: 'cat-avatar-other' };

    // Check custom categories first
    const custom = (state.customCategories || []).find(c => (c.name || '').toLowerCase() === category.toLowerCase());
    if (custom) {
        return {
            icon: custom.icon || 'bi-tag',
            emoji: custom.emoji || '🏷️',
            class: 'cat-avatar-custom',
            name: custom.name
        };
    }

    switch (category) {
        case 'Food':
            return { icon: 'bi-cup-hot', emoji: '🍔', class: 'cat-avatar-food' };
        case 'Transportation':
            return { icon: 'bi-car-front', emoji: '🚗', class: 'cat-avatar-transport' };
        case 'Entertainment':
            return { icon: 'bi-film', emoji: '🎬', class: 'cat-avatar-entertainment' };
        case 'Shopping':
            return { icon: 'bi-bag-check', emoji: '🛍️', class: 'cat-avatar-shopping' };
        case 'Bills':
            return { icon: 'bi-lightning-charge', emoji: '💡', class: 'cat-avatar-bills' };
        case 'Healthcare':
            return { icon: 'bi-heart-pulse', emoji: '💊', class: 'cat-avatar-healthcare' };
        case 'Education':
            return { icon: 'bi-book', emoji: '📚', class: 'cat-avatar-education' };
        case 'Investments':
            return { icon: 'bi-coin', emoji: '🪙', class: 'cat-avatar-investments' };
        case 'Debt':
            return { icon: 'bi-credit-card-2-front', emoji: '💳', class: 'cat-avatar-debt' };
        case 'Lent':
            return { icon: 'bi-people', emoji: '🤝', class: 'cat-avatar-investments' };
        case 'Gifts':
            return { icon: 'bi-gift', emoji: '🎁', class: 'cat-avatar-gifts' };
        default:
            return { icon: 'bi-tag', emoji: '📦', class: 'cat-avatar-other' };
    }
}

function renderCategoryDropdowns() {
    const expenseCatSelect = document.getElementById('expense-category');
    const filterCatSelect = document.getElementById('filter-category');

    const customCats = state.customCategories || [];

    if (expenseCatSelect) {
        const curVal = expenseCatSelect.value;
        let html = '<option value="" disabled selected>Select category...</option>';
        html += '<optgroup label="Standard Categories">';
        DEFAULT_CATEGORIES.forEach(c => {
            html += `<option value="${escapeHtml(c.name)}">${c.emoji} ${escapeHtml(c.label)}</option>`;
        });
        html += '</optgroup>';

        if (customCats.length > 0) {
            html += '<optgroup label="Your Custom Categories">';
            customCats.forEach(c => {
                html += `<option value="${escapeHtml(c.name)}">${c.emoji || '🏷️'} ${escapeHtml(c.name)}</option>`;
            });
            html += '</optgroup>';
        }

        html += '<option value="__NEW_CATEGORY__" class="fw-bold text-primary">➕ + Add New Category...</option>';
        expenseCatSelect.innerHTML = html;
        if (curVal && curVal !== '__NEW_CATEGORY__') {
            expenseCatSelect.value = curVal;
        }
    }

    if (filterCatSelect) {
        const curVal = filterCatSelect.value;
        let html = '<option value="">All Categories</option>';
        html += '<optgroup label="Standard Categories">';
        DEFAULT_CATEGORIES.forEach(c => {
            html += `<option value="${escapeHtml(c.name)}">${c.emoji} ${escapeHtml(c.name)}</option>`;
        });
        html += '</optgroup>';

        if (customCats.length > 0) {
            html += '<optgroup label="Your Custom Categories">';
            customCats.forEach(c => {
                html += `<option value="${escapeHtml(c.name)}">${c.emoji || '🏷️'} ${escapeHtml(c.name)}</option>`;
            });
            html += '</optgroup>';
        }

        filterCatSelect.innerHTML = html;
        if (curVal) {
            filterCatSelect.value = curVal;
        }
    }
}

function renderCustomCategoriesManager() {
    const container = document.getElementById('custom-categories-list');
    if (!container) return;

    const customCats = state.customCategories || [];
    if (customCats.length === 0) {
        container.innerHTML = `
            <div class="p-3 text-center border rounded-3 bg-light text-muted small">
                <i class="bi bi-tag text-muted fs-4 d-block mb-1"></i>
                No custom categories added yet. Tap <strong>"+ Add Category"</strong> above to create personalized categories (e.g. Pet Care, Gym, Travel, House Rent).
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="row g-2">
            ${customCats.map(cat => {
        const limit = Number(state.budgets[cat.name]) || 0;
        const isNeed = cat.defaultType === 'wanted';
        return `
                    <div class="col-12 col-sm-6 col-md-4">
                        <div class="p-2 border rounded-3 bg-white h-100 d-flex align-items-center justify-content-between shadow-xs">
                            <div class="d-flex align-items-center gap-2 min-w-0">
                                <div class="cat-avatar cat-avatar-custom flex-shrink-0" style="width: 36px; height: 36px; font-size: 1.15rem;">
                                    ${cat.emoji || '🏷️'}
                                </div>
                                <div class="min-w-0">
                                    <div class="fw-bold small text-truncate">${escapeHtml(cat.name)}</div>
                                    <div class="text-muted text-truncate" style="font-size: 0.72rem;">
                                        <span class="badge ${isNeed ? 'bg-success' : 'bg-warning text-dark'}" style="font-size: 0.62rem;">
                                            ${isNeed ? 'Essential' : 'Discretionary'}
                                        </span>
                                        ${limit > 0 ? `• Cap: ₹${limit.toLocaleString('en-IN')}` : ''}
                                    </div>
                                </div>
                            </div>
                            <div class="d-flex align-items-center gap-1 flex-shrink-0 ms-1">
                                <button type="button" class="btn btn-sm btn-link text-primary p-1" title="Edit Category" onclick="openEditCategoryModal('${cat.id}')">
                                    <i class="bi bi-pencil"></i>
                                </button>
                                <button type="button" class="btn btn-sm btn-link text-danger p-1" title="Delete Category" onclick="handleDeleteCustomCategory('${cat.id}')">
                                    <i class="bi bi-trash"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                `;
    }).join('')}
        </div>
    `;
}

function renderCategoryLimitsInputs() {
    const container = document.getElementById('category-limits-container');
    if (!container) return;

    const allCategories = getAllCategories();
    container.innerHTML = allCategories.map(cat => {
        const currentLimit = state.budgets[cat.name] ? state.budgets[cat.name] : '';
        return `
            <div class="col-6 col-sm-4">
                <label class="form-label small text-truncate d-block mb-1" title="${escapeHtml(cat.name)}">
                    ${cat.emoji || '🏷️'} ${escapeHtml(cat.name)}
                </label>
                <div class="input-group input-group-sm">
                    <span class="input-group-text">₹</span>
                    <input type="number" step="500" class="form-control form-control-sm budget-category-input" data-category="${escapeHtml(cat.name)}" id="budget-${escapeHtml(cat.name)}" placeholder="0" value="${currentLimit}">
                </div>
            </div>
        `;
    }).join('');
}

function openAddCategoryModal(prefillName = '') {
    const modalEl = document.getElementById('addCategoryModal');
    if (!modalEl) return;

    const editIdInput = document.getElementById('edit-cat-id');
    const titleEl = document.getElementById('addCategoryModalLabel');
    const saveBtn = document.getElementById('btn-save-category');
    const nameInput = document.getElementById('new-cat-name');
    const budgetInput = document.getElementById('new-cat-budget');
    const emojiInput = document.getElementById('new-cat-emoji');
    const customEmojiInput = document.getElementById('new-cat-custom-emoji');
    const previewBadge = document.getElementById('new-cat-emoji-preview');

    if (editIdInput) editIdInput.value = '';
    if (titleEl) titleEl.innerHTML = '<i class="bi bi-folder-plus text-primary me-2"></i>Create Custom Category';
    if (saveBtn) saveBtn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Create Category';
    if (nameInput) nameInput.value = prefillName;
    if (budgetInput) budgetInput.value = '';
    if (emojiInput) emojiInput.value = '🏷️';
    if (customEmojiInput) customEmojiInput.value = '';
    if (previewBadge) previewBadge.textContent = 'Selected: 🏷️';

    document.querySelectorAll('.emoji-chip-btn').forEach((btn, idx) => {
        btn.classList.toggle('active', idx === 0);
    });
    const radWanted = document.getElementById('new-cat-type-wanted');
    if (radWanted) radWanted.checked = true;

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
        setTimeout(() => {
            if (nameInput) nameInput.focus();
        }, 300);
    }
}

function openEditCategoryModal(id) {
    const cat = (state.customCategories || []).find(c => c.id === id);
    if (!cat) return;

    const modalEl = document.getElementById('addCategoryModal');
    if (!modalEl) return;

    const editIdInput = document.getElementById('edit-cat-id');
    const titleEl = document.getElementById('addCategoryModalLabel');
    const saveBtn = document.getElementById('btn-save-category');
    const nameInput = document.getElementById('new-cat-name');
    const budgetInput = document.getElementById('new-cat-budget');
    const emojiInput = document.getElementById('new-cat-emoji');
    const customEmojiInput = document.getElementById('new-cat-custom-emoji');
    const previewBadge = document.getElementById('new-cat-emoji-preview');

    if (editIdInput) editIdInput.value = cat.id;
    if (titleEl) titleEl.innerHTML = '<i class="bi bi-pencil-square text-primary me-2"></i>Edit Custom Category';
    if (saveBtn) saveBtn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Update Category';
    if (nameInput) nameInput.value = cat.name;
    if (budgetInput) budgetInput.value = state.budgets[cat.name] ? state.budgets[cat.name] : '';
    const emoji = cat.emoji || '🏷️';
    if (emojiInput) emojiInput.value = emoji;
    if (customEmojiInput) customEmojiInput.value = '';
    if (previewBadge) previewBadge.textContent = `Selected: ${emoji}`;

    document.querySelectorAll('.emoji-chip-btn').forEach(btn => {
        btn.classList.toggle('active', btn.textContent.trim() === emoji);
    });
    const radWanted = document.getElementById('new-cat-type-wanted');
    const radUnwanted = document.getElementById('new-cat-type-unwanted');
    if (cat.defaultType === 'unwanted') {
        if (radUnwanted) radUnwanted.checked = true;
    } else {
        if (radWanted) radWanted.checked = true;
    }

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
        setTimeout(() => {
            if (nameInput) nameInput.focus();
        }, 300);
    }
}

function selectCategoryEmoji(emoji, btnEl) {
    const emojiInput = document.getElementById('new-cat-emoji');
    const previewBadge = document.getElementById('new-cat-emoji-preview');
    const customEmojiInput = document.getElementById('new-cat-custom-emoji');

    if (emojiInput) emojiInput.value = emoji;
    if (previewBadge) previewBadge.textContent = `Selected: ${emoji}`;
    if (customEmojiInput) customEmojiInput.value = '';

    document.querySelectorAll('.emoji-chip-btn').forEach(b => b.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
}

function handleCustomEmojiInput(val) {
    const emojiInput = document.getElementById('new-cat-emoji');
    const previewBadge = document.getElementById('new-cat-emoji-preview');
    const trimmed = (val || '').trim();

    if (trimmed) {
        if (emojiInput) emojiInput.value = trimmed;
        if (previewBadge) previewBadge.textContent = `Selected: ${trimmed}`;
        document.querySelectorAll('.emoji-chip-btn').forEach(b => b.classList.remove('active'));
    }
}

function handleCategorySelectChange(selectEl) {
    if (!selectEl) return;
    if (selectEl.value === '__NEW_CATEGORY__') {
        selectEl.value = '';
        openAddCategoryModal();
        return;
    }

    const all = getAllCategories();
    const matched = all.find(c => c.name === selectEl.value);
    if (matched && matched.defaultType) {
        const radWanted = document.getElementById('type-wanted');
        const radUnwanted = document.getElementById('type-unwanted');
        if (matched.defaultType === 'unwanted') {
            if (radUnwanted) radUnwanted.checked = true;
        } else {
            if (radWanted) radWanted.checked = true;
        }
    }
}

async function handleCreateCustomCategory(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();

    const editIdInput = document.getElementById('edit-cat-id');
    const editId = editIdInput ? editIdInput.value.trim() : '';
    const nameInput = document.getElementById('new-cat-name');
    const emojiInput = document.getElementById('new-cat-emoji');
    const budgetInput = document.getElementById('new-cat-budget');
    const typeRadio = document.querySelector('input[name="newCatType"]:checked');

    const name = (nameInput ? nameInput.value : '').trim();
    const emoji = (emojiInput ? emojiInput.value : '').trim() || '🏷️';
    const defaultType = typeRadio ? typeRadio.value : 'wanted';
    const budget = budgetInput ? parseFloat(budgetInput.value) || 0 : 0;

    if (!name) {
        showToast("Please enter a category name.", "warning");
        return;
    }

    const all = getAllCategories();
    if (all.some(c => c.name.toLowerCase() === name.toLowerCase() && c.id !== editId)) {
        showToast(`Category "${name}" already exists!`, "warning");
        return;
    }

    if (!Array.isArray(state.customCategories)) {
        state.customCategories = [];
    }

    let actionLabel = 'created';
    if (editId) {
        const existingIdx = state.customCategories.findIndex(c => c.id === editId);
        if (existingIdx !== -1) {
            const oldName = state.customCategories[existingIdx].name;
            state.customCategories[existingIdx] = {
                ...state.customCategories[existingIdx],
                name,
                emoji,
                defaultType,
                updatedAt: new Date().toISOString()
            };
            // Migrate existing expenses & budget if category was renamed
            if (oldName !== name) {
                state.expenses.forEach(exp => {
                    if (exp.category === oldName) exp.category = name;
                });
                persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);
                if (state.budgets[oldName]) {
                    if (budget <= 0) state.budgets[name] = state.budgets[oldName];
                    delete state.budgets[oldName];
                }
            }
            actionLabel = 'updated';
        }
    } else {
        state.customCategories.push({
            id: 'cat_custom_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
            name: name,
            emoji: emoji,
            defaultType: defaultType,
            createdAt: new Date().toISOString()
        });
    }

    persistLocalData(STORAGE_KEYS.CUSTOM_CATEGORIES, state.customCategories);

    if (budget > 0) {
        state.budgets[name] = budget;
        persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
    } else if (editId && state.budgets[name]) {
        delete state.budgets[name];
        persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
    }

    renderCategoryDropdowns();
    renderCustomCategoriesManager();
    renderCategoryLimitsInputs();
    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateBudgetsUI();
    if (state.activeView === 'dashboard') renderDashboard();

    const expCatSelect = document.getElementById('expense-category');
    if (expCatSelect && !editId) {
        expCatSelect.value = name;
        handleCategorySelectChange(expCatSelect);
    }

    const modalEl = document.getElementById('addCategoryModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    showToast(`Category "${name}" ${actionLabel}!`, "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/customCategories`).set(state.customCategories);
            await db.ref(`users/${state.user.uid}/budgets`).set(state.budgets);
        } catch (err) {
            console.warn("Cloud custom category save failed:", err);
        }
    }
}

async function handleDeleteCustomCategory(id) {
    const cat = (state.customCategories || []).find(c => c.id === id);
    if (!cat) return;

    const count = (state.expenses || []).filter(e => e.category === cat.name).length;
    let confirmMsg = `Delete the custom category "${cat.name}"?`;
    if (count > 0) {
        confirmMsg += `\n\nNotice: You have ${count} expense(s) recorded under this category. Existing records will be preserved.`;
    }

    if (!confirm(confirmMsg)) return;

    state.customCategories = state.customCategories.filter(c => c.id !== id);
    if (state.budgets[cat.name]) {
        delete state.budgets[cat.name];
        persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
    }
    persistLocalData(STORAGE_KEYS.CUSTOM_CATEGORIES, state.customCategories);

    renderCategoryDropdowns();
    renderCustomCategoriesManager();
    renderCategoryLimitsInputs();
    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateBudgetsUI();
    if (state.activeView === 'dashboard') renderDashboard();

    showToast(`Category "${cat.name}" deleted.`, "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/customCategories`).set(state.customCategories);
            await db.ref(`users/${state.user.uid}/budgets`).set(state.budgets);
        } catch (err) {
            console.warn("Cloud custom category delete failed:", err);
        }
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
    document.getElementById('auth-card-subtitle').textContent = isRegister ? 'Start tracking your wealth today' : 'Sign in to manage your finances';
    document.getElementById('auth-submit-btn').innerHTML = `<span class="spinner-border spinner-border-sm me-2 d-none" id="auth-spinner"></span>${isRegister ? 'Register & Start' : 'Sign In'}`;

    document.getElementById('auth-group-username').classList.toggle('d-none', !isRegister);
    document.getElementById('auth-group-income').classList.toggle('d-none', !isRegister);

    const alertEl = document.getElementById('auth-error-alert');
    alertEl.classList.add('d-none');
    alertEl.textContent = '';
}

async function handleAuthSubmit(e) {
    e.preventDefault();
    let email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    const username = document.getElementById('auth-username').value.trim() || 'User';
    const income = parseFloat(document.getElementById('auth-income').value) || 0;

    const spinner = document.getElementById('auth-spinner');
    const alertEl = document.getElementById('auth-error-alert');
    if (spinner) spinner.classList.remove('d-none');
    if (alertEl) alertEl.classList.add('d-none');

    // Support plain username login from legacy Flask app by mapping to standard email domain
    if (!email.includes('@')) {
        email = `${email.toLowerCase().replace(/[^a-z0-9_]/g, '')}@myexpenses.app`;
    }

    try {
        if (state.authMode === 'register') {
            const userCredential = await auth.createUserWithEmailAndPassword(email, password);
            const uid = userCredential.user.uid;

            state.profile = {
                ...state.profile,
                username: username,
                email: email,
                monthly_income: income,
                emergency_fund_balance: income * 2
            };
            persistLocalData(STORAGE_KEYS.PROFILE, state.profile);

            await db.ref(`users/${uid}/profile`).set({
                username: username,
                email: email,
                monthly_income: income,
                emergency_fund_balance: income * 2,
                saved_by_control: 0,
                createdAt: new Date().toISOString()
            });

            await db.ref(`users/${uid}/goal`).set({
                target_amount: state.goal.target_amount || 0,
                target_months: state.goal.target_months || 1,
                createdAt: new Date().toISOString()
            });

            await db.ref(`users/${uid}/budgets`).set(state.budgets);
            await db.ref(`users/${uid}/net_worth`).set(state.netWorth);

            showToast("Registration successful! Welcome.", "success");
        } else {
            await auth.signInWithEmailAndPassword(email, password);
            showToast("Welcome back!", "success");
        }
    } catch (err) {
        console.error("Auth error:", err);
        if (alertEl) {
            alertEl.textContent = getFriendlyAuthError(err);
            alertEl.classList.remove('d-none');
        }
    } finally {
        if (spinner) spinner.classList.add('d-none');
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

function clearSessionDataOnLogout(prevUid) {
    if (isFirebaseReady && db && prevUid) {
        try {
            ['profile', 'goal', 'creditCards', 'incomes', 'budgets', 'net_worth', 'subscriptions', 'wishlist', 'customCategories', 'expenses'].forEach(node => {
                db.ref(`users/${prevUid}/${node}`).off();
            });
        } catch (e) {}
    }
    if (activeFamilyListenerRef) {
        try { activeFamilyListenerRef.off(); } catch (e) {}
        activeFamilyListenerRef = null;
    }

    const keysToClear = [
        STORAGE_KEYS.EXPENSES,
        STORAGE_KEYS.PROFILE,
        STORAGE_KEYS.GOAL,
        STORAGE_KEYS.BUDGETS,
        STORAGE_KEYS.SUBSCRIPTIONS,
        STORAGE_KEYS.WISHLIST,
        STORAGE_KEYS.NET_WORTH,
        STORAGE_KEYS.CUSTOM_CATEGORIES,
        STORAGE_KEYS.CREDIT_CARDS,
        STORAGE_KEYS.INCOMES,
        STORAGE_KEYS.FAMILY,
        STORAGE_KEYS.WORKSPACE_MODE
    ];
    keysToClear.forEach(k => {
        try { localStorage.removeItem(k); } catch (e) {}
    });
    try { localStorage.removeItem('myexpenses_offline_queue'); } catch (e) {}

    state.expenses = [];
    state.incomes = [];
    state.creditCards = [];
    state.budgets = {};
    state.subscriptions = [];
    state.wishlist = [];
    state.customCategories = [];
    state.netWorth = { cash: 0, stocks: 0, epf: 0, other: 0, cards: 0, personal: 0, vehicle: 0, home: 0 };
    state.profile = {
        username: "Guest",
        email: "",
        currency: "₹",
        monthly_income: 0,
        emergency_fund_balance: 0,
        saved_by_control: 0
    };
    state.goal = { target_amount: 0, target_months: 1 };
    state.workspaceMode = 'personal';
    state.family = { id: null, name: '', inviteCode: '', owner: '', members: {}, expenses: [], budgets: {} };
    state.user = getOrCreateGuestUser();

    updateUserUI();
    updateBudgetsUI();
    renderCategoryDropdowns();
    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateNetWorthDisplay();
    renderDashboard();
    renderExpensesTable();
    renderReportsChart();
}

function logoutUser() {
    const prevUid = (state.user && !state.user.isGuest) ? state.user.uid : null;
    if (isFirebaseReady && auth) {
        auth.signOut().then(() => {
            clearSessionDataOnLogout(prevUid);
            showToast("Signed out and local session cleared.", "info");
            navigate('landing');
        }).catch(() => {
            clearSessionDataOnLogout(prevUid);
            navigate('landing');
        });
    } else {
        clearSessionDataOnLogout(prevUid);
        navigate('landing');
    }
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
    db.ref(`users/${uid}/profile`).on('value', snapshot => {
        const val = snapshot.val();
        if (val) {
            const cleaned = { ...val };
            if (cleaned.username === 'Guest') delete cleaned.username;
            state.profile = { ...state.profile, ...cleaned };
            persistLocalData(STORAGE_KEYS.PROFILE, state.profile);
            if (val.familyId) {
                setupFamilyListeners(val.familyId);
            }
            updateUserUI();
            if (state.activeView === 'dashboard') renderDashboard();
        }
    });

    db.ref(`users/${uid}/goal`).on('value', snapshot => {
        const val = snapshot.val();
        if (val) {
            state.goal = { ...state.goal, ...val };
            persistLocalData(STORAGE_KEYS.GOAL, state.goal);
            if (state.activeView === 'dashboard') renderDashboard();
        }
    });

    db.ref(`users/${uid}/creditCards`).on('value', snapshot => {
        const val = snapshot.val();
        if (Array.isArray(val)) {
            state.creditCards = val;
            persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);
            renderCreditCardsDropdown();
            renderCreditCardsSummary();
        }
    });

    db.ref(`users/${uid}/incomes`).on('value', snapshot => {
        const val = snapshot.val();
        const list = [];
        if (val) {
            Object.keys(val).forEach(id => list.push({ id, ...val[id] }));
        }
        list.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));
        state.incomes = list;
        persistLocalData(STORAGE_KEYS.INCOMES, state.incomes);
        if (state.activeView === 'dashboard') renderDashboard();
        if (state.activeView === 'expenses') renderExpensesTable();
    });

    db.ref(`users/${uid}/budgets`).on('value', snapshot => {
        const val = snapshot.val();
        if (val) {
            state.budgets = { ...state.budgets, ...val };
            persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
            updateBudgetsUI();
            if (state.activeView === 'dashboard') renderCategoryBudgets();
        }
    });

    db.ref(`users/${uid}/customCategories`).on('value', snapshot => {
        const val = snapshot.val();
        if (val && Array.isArray(val)) {
            state.customCategories = val;
            persistLocalData(STORAGE_KEYS.CUSTOM_CATEGORIES, state.customCategories);
            renderCategoryDropdowns();
            renderCustomCategoriesManager();
            renderCategoryLimitsInputs();
            updateBudgetsUI();
        }
    });

    db.ref(`users/${uid}/subscriptions`).on('value', snapshot => {
        const val = snapshot.val();
        const subs = [];
        if (val) {
            Object.keys(val).forEach(id => subs.push({ id, ...val[id] }));
        }
        state.subscriptions = subs;
        persistLocalData(STORAGE_KEYS.SUBSCRIPTIONS, state.subscriptions);
        if (state.activeView === 'dashboard') renderSubscriptions();
    });

    db.ref(`users/${uid}/wishlist`).on('value', snapshot => {
        const val = snapshot.val();
        const items = [];
        if (val) {
            Object.keys(val).forEach(id => items.push({ id, ...val[id] }));
        }
        state.wishlist = items;
        persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
        if (state.activeView === 'dashboard') renderWishlist();
    });

    db.ref(`users/${uid}/net_worth`).on('value', snapshot => {
        const val = snapshot.val();
        if (val) {
            state.netWorth = { ...state.netWorth, ...val };
            persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);
            updateNetWorthDisplay();
        }
    });

    db.ref(`users/${uid}/expenses`).orderByChild('date').limitToLast(500).on('value', snapshot => {
        const val = snapshot.val();
        const list = [];
        if (val) {
            Object.keys(val).forEach(id => {
                list.push({ id, ...val[id] });
            });
        }
        const offlineQueue = JSON.parse(localStorage.getItem('myexpenses_offline_queue') || '[]');
        offlineQueue.forEach(item => {
            if (!list.some(e => e.id === item.id)) list.unshift(item);
        });

        list.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));
        state.expenses = list;
        persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);

        if (state.activeView === 'dashboard') renderDashboard();
        if (state.activeView === 'expenses') renderExpensesTable();
        if (state.activeView === 'reports') renderReportsChart();
    });
}

function getCurrencySymbol() {
    return (state.profile && state.profile.currency) ? state.profile.currency : '₹';
}

function getCurrencyLocale() {
    return getCurrencySymbol() === '₹' ? 'en-IN' : 'en-US';
}

function formatCurrency(val, minDecimals = 0, maxDecimals = 2) {
    const sym = getCurrencySymbol();
    const num = Number(val) || 0;
    return `${sym}${num.toLocaleString(getCurrencyLocale(), { minimumFractionDigits: minDecimals, maximumFractionDigits: maxDecimals })}`;
}

function applyCurrencySymbolsToUI() {
    const sym = getCurrencySymbol();
    document.querySelectorAll('.currency-sym').forEach(el => {
        el.textContent = sym;
    });
}

async function handleCurrencyChange(newCurrency) {
    if (!newCurrency) return;
    state.profile.currency = newCurrency;
    persistLocalData(STORAGE_KEYS.PROFILE, state.profile);
    applyCurrencySymbolsToUI();
    renderDashboard();
    renderExpensesTable();
    renderReportsChart();
    updateNetWorthDisplay();
    showToast(`Currency switched to ${newCurrency}`, "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/profile`).update({ currency: newCurrency });
        } catch (e) {}
    }
}

function updateUserUI() {
    const nameEl = document.getElementById('nav-user-name');
    const emailEl = document.getElementById('nav-user-email');
    const dashNameEl = document.getElementById('dash-user-name');
    const drawerNameEl = document.getElementById('drawer-user-name');
    const drawerEmailEl = document.getElementById('drawer-user-email');

    const isGuest = !state.user || state.user.isGuest;
    let displayName = state.profile.username || 'User';
    if (!isGuest && (!displayName || displayName === 'Guest')) {
        displayName = state.user.displayName || (state.user.email ? state.user.email.split('@')[0] : 'User');
    }
    const displayEmail = state.profile.email || (isGuest ? 'Local Device Mode' : '');

    if (nameEl) nameEl.textContent = displayName;
    if (emailEl) emailEl.textContent = state.profile.email || '';
    if (dashNameEl) dashNameEl.textContent = displayName;
    if (drawerNameEl) drawerNameEl.textContent = displayName;
    if (drawerEmailEl) drawerEmailEl.textContent = displayEmail;

    const setUsername = document.getElementById('settings-username');
    const setCurrency = document.getElementById('settings-currency');
    const setIncome = document.getElementById('settings-income');
    const setGoalTarget = document.getElementById('settings-goal-target');
    const setGoalMonths = document.getElementById('settings-goal-months');
    const setEmergency = document.getElementById('settings-emergency-fund');

    if (setUsername) setUsername.value = state.profile.username || '';
    if (setCurrency) setCurrency.value = state.profile.currency || '₹';
    if (setIncome) setIncome.value = state.profile.monthly_income ? state.profile.monthly_income : '';
    if (setGoalTarget) setGoalTarget.value = state.goal.target_amount ? state.goal.target_amount : '';
    if (setGoalMonths) setGoalMonths.value = state.goal.target_months || 1;
    if (setEmergency) setEmergency.value = state.profile.emergency_fund_balance ? state.profile.emergency_fund_balance : '';

    applyCurrencySymbolsToUI();
    renderFamilyUI();
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

function updateBudgetsUI() {
    renderCategoryLimitsInputs();
    const activeBudgets = getActiveBudgets();
    document.querySelectorAll('.budget-category-input').forEach(input => {
        const cat = input.dataset.category;
        if (cat) {
            input.value = activeBudgets[cat] ? activeBudgets[cat] : '';
        }
    });
}

// ==========================================
// Dashboard Computations & Mobile Hub
// ==========================================
function changeDashboardMonth(delta) {
    if (!state.selectedMonth) {
        const now = new Date();
        state.selectedMonth = { month: now.getMonth(), year: now.getFullYear() };
    }
    let m = state.selectedMonth.month + delta;
    let y = state.selectedMonth.year;
    if (m < 0) {
        m = 11;
        y -= 1;
    } else if (m > 11) {
        m = 0;
        y += 1;
    }
    state.selectedMonth = { month: m, year: y };
    renderDashboard();
}

function selectDashboardMonth(month, year) {
    state.selectedMonth = { month: Number(month), year: Number(year) };
    triggerHaptic(8);
    renderDashboard();
}

function handleDashboardMonthPicker(val) {
    if (!val || !val.includes('-')) return;
    const [yStr, mStr] = val.split('-');
    const year = parseInt(yStr, 10);
    const month = parseInt(mStr, 10) - 1;
    if (!isNaN(year) && !isNaN(month)) {
        selectDashboardMonth(month, year);
    }
}

function renderDashboardMonthStrip(selectedMonth, selectedYear) {
    const strip = document.getElementById('dash-month-strip');
    if (!strip) return;

    const now = new Date();
    const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const chips = [];

    // Last 5 months + current month (oldest -> newest so current is at right or newest first? Chronological left-to-right feels natural, or current first!)
    // Putting current month first (leftmost) makes 1-tap access effortless on mobile without scrolling!
    for (let i = 0; i < 6; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        chips.push({ month: d.getMonth(), year: d.getFullYear() });
    }

    // If user picked an older month via the calendar picker, include it at the front
    if (!chips.some(c => c.month === selectedMonth && c.year === selectedYear)) {
        chips.unshift({ month: selectedMonth, year: selectedYear });
    }

    strip.innerHTML = chips.map(c => {
        const isActive = (c.month === selectedMonth && c.year === selectedYear);
        const yearSuffix = c.year !== now.getFullYear() ? ` '${String(c.year).slice(-2)}` : '';
        const label = `${shortMonths[c.month]}${yearSuffix}`;
        return `
            <button type="button"
                class="btn btn-sm rounded-pill px-3 text-nowrap fw-semibold flex-shrink-0 ${isActive ? 'btn-primary shadow-xs' : 'btn-outline-secondary bg-body-tertiary'}"
                style="font-size: 0.76rem;"
                onclick="selectDashboardMonth(${c.month}, ${c.year})">
                ${label}
            </button>
        `;
    }).join('');
}

function resetDashboardMonth() {
    const now = new Date();
    state.selectedMonth = { month: now.getMonth(), year: now.getFullYear() };
    triggerHaptic(8);
    renderDashboard();
}

function renderDashboard() {
    const now = new Date();
    const sel = state.selectedMonth || { month: now.getMonth(), year: now.getFullYear() };
    const currentMonth = sel.month;
    const currentYear = sel.year;
    const isCurrentCalendarMonth = (currentMonth === now.getMonth() && currentYear === now.getFullYear());

    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const monthBadge = document.getElementById('dash-current-month');
    if (monthBadge) monthBadge.textContent = `${monthNames[currentMonth]} ${currentYear}`;
    const pickerEl = document.getElementById('dash-month-picker');
    if (pickerEl) pickerEl.value = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const todayBtn = document.getElementById('btn-dash-today');
    if (todayBtn) todayBtn.classList.toggle('d-none', isCurrentCalendarMonth);
    renderDashboardMonthStrip(currentMonth, currentYear);

    let monthlyExpenses = 0;
    let monthlyBankSpend = 0;
    let monthlyCCSpend = 0;
    let monthlyNeeds = 0;
    let monthlyWants = 0;
    const categoryMonthTotals = {};

    getActiveExpenses().forEach(exp => {
        const d = parseLocalDate(exp.date);
        if (d.getMonth() === currentMonth && d.getFullYear() === currentYear) {
            const amt = Number(exp.amount) || 0;
            monthlyExpenses += amt;
            if (exp.payment_method === 'credit_card') {
                monthlyCCSpend += amt;
            } else {
                monthlyBankSpend += amt;
            }
            categoryMonthTotals[exp.category] = (categoryMonthTotals[exp.category] || 0) + amt;

            if (exp.expense_type === 'unwanted') {
                monthlyWants += amt;
            } else {
                monthlyNeeds += amt;
            }
        }
    });

    const income = getTotalMonthlyIncome(currentMonth, currentYear);
    const savings = income - monthlyExpenses;
    const savingsRate = income > 0 ? (savings / income) * 100 : 0;

    // 4 Key Stat Cards
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();
    document.getElementById('dash-income').textContent = `${sym}${income.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    document.getElementById('dash-spent').textContent = `${sym}${monthlyExpenses.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    document.getElementById('dash-savings').textContent = `${sym}${savings.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    document.getElementById('dash-savings-rate').textContent = `${savingsRate.toFixed(1)}%`;

    const bankCashRemaining = income - monthlyBankSpend;
    const incomeSpendEl = document.getElementById('dash-income-spend');
    const ccSpendEl = document.getElementById('dash-cc-spend');
    const bankCashLeftEl = document.getElementById('dash-bank-cash-left');
    if (incomeSpendEl) incomeSpendEl.textContent = `${sym}${monthlyBankSpend.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    if (ccSpendEl) ccSpendEl.textContent = `${sym}${monthlyCCSpend.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    if (bankCashLeftEl) {
        bankCashLeftEl.textContent = `${sym}${bankCashRemaining.toLocaleString(loc, { minimumFractionDigits: 0 })}`;
        bankCashLeftEl.className = bankCashRemaining >= 0 ? 'text-success' : 'text-danger';
    }

    // 50/30/20 & Emergency Runway
    render503020Rule(income, monthlyNeeds, monthlyWants, savings);
    renderEmergencyRunway(monthlyNeeds);

    // Spending Pace, Safe-to-Spend Velocity & Forecast
    const totalDaysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const daysElapsed = isCurrentCalendarMonth ? Math.max(now.getDate(), 1) : totalDaysInMonth;
    const daysRemaining = isCurrentCalendarMonth ? Math.max(1, totalDaysInMonth - daysElapsed + 1) : 1;
    const dailyPace = monthlyExpenses / daysElapsed;
    const projectedSpend = dailyPace * totalDaysInMonth;
    const projectedSavings = income - projectedSpend;

    // Remaining safe spend calculation
    const totalMonthlyBudget = Number(state.profile.monthly_budget) || (income > 0 ? income : 0);
    const remainingBudget = Math.max(0, totalMonthlyBudget - monthlyExpenses);
    const safeDailySpend = (totalMonthlyBudget > 0 && daysRemaining > 0) ? (remainingBudget / daysRemaining) : 0;

    document.getElementById('dash-daily-pace').textContent = dailyPace.toFixed(2);
    document.getElementById('dash-projected-spend').textContent = `₹${projectedSpend.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

    const safeDailyEl = document.getElementById('dash-safe-daily');
    const daysLeftEl = document.getElementById('dash-days-left');
    if (daysLeftEl) daysLeftEl.textContent = `${daysRemaining} days left`;

    const projSavingsEl = document.getElementById('dash-projected-savings');
    const projStatusEl = document.getElementById('dash-projection-status');

    if (projSavingsEl) {
        projSavingsEl.textContent = `₹${projectedSavings.toLocaleString('en-IN', { maximumFractionDigits: 0 })} left`;
    }

    if (projStatusEl) {
        if (totalMonthlyBudget <= 0) {
            projStatusEl.className = 'badge bg-light text-muted py-0 px-1 border';
            projStatusEl.textContent = 'Set Income';
            if (safeDailyEl) {
                safeDailyEl.className = 'bento-kpi-value text-truncate text-muted';
                safeDailyEl.textContent = '₹0.00';
            }
        } else if (monthlyExpenses > totalMonthlyBudget) {
            projStatusEl.className = 'badge bg-danger py-0 px-1';
            projStatusEl.textContent = 'Exhausted';
            if (safeDailyEl) {
                safeDailyEl.className = 'bento-kpi-value text-truncate text-danger';
                safeDailyEl.textContent = '₹0.00';
            }
        } else if (dailyPace > (totalMonthlyBudget / totalDaysInMonth) * 1.15) {
            projStatusEl.className = 'badge bg-warning text-dark py-0 px-1';
            projStatusEl.textContent = 'Throttle';
            if (safeDailyEl) {
                safeDailyEl.className = 'bento-kpi-value text-truncate text-warning';
                safeDailyEl.textContent = `₹${safeDailySpend.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
            }
        } else {
            projStatusEl.className = 'badge bg-success py-0 px-1';
            projStatusEl.textContent = 'Safe';
            if (safeDailyEl) {
                safeDailyEl.className = 'bento-kpi-value text-truncate text-success';
                safeDailyEl.textContent = `₹${safeDailySpend.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
            }
        }
    }

    // Savings Goal
    const targetAmount = Number(state.goal.target_amount) || 0;
    const targetMonths = Number(state.goal.target_months) || 1;

    document.getElementById('dash-goal-target').textContent = targetAmount > 0 ? `₹${targetAmount.toLocaleString('en-IN')}` : '₹0';
    document.getElementById('dash-goal-months').textContent = targetAmount > 0 ? targetMonths : '0';

    const progressBar = document.getElementById('dash-goal-bar');
    const percentEl = document.getElementById('dash-goal-percent');
    const adviceEl = document.getElementById('dash-goal-advice');

    if (targetAmount > 0) {
        const monthlyNeeded = targetAmount / targetMonths;
        const projectedTotalSavings = savings * targetMonths;
        const progress = Math.min(Math.max((projectedTotalSavings / targetAmount) * 100, 0), 100);

        if (progressBar) progressBar.style.width = `${progress.toFixed(1)}%`;
        if (percentEl) percentEl.textContent = `${progress.toFixed(1)}%`;

        if (savings >= monthlyNeeded) {
            if (adviceEl) adviceEl.innerHTML = `<span class="text-success"><i class="bi bi-check-circle me-1"></i>Saving ₹${monthlyNeeded.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo needed.</span>`;
        } else {
            const gap = monthlyNeeded - savings;
            if (adviceEl) adviceEl.innerHTML = `<span class="text-danger"><i class="bi bi-exclamation-triangle me-1"></i>Short by ₹${gap.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo.</span>`;
        }
    } else {
        if (progressBar) progressBar.style.width = `0%`;
        if (percentEl) percentEl.textContent = `0%`;
        if (adviceEl) adviceEl.innerHTML = `<span class="text-muted"><a href="#" onclick="navigate('settings'); return false;">Set a goal</a> in Settings.</span>`;
    }

    // Sub-components
    renderOnboardingChecklist();
    renderCategoryBudgets(categoryMonthTotals);
    renderSubscriptions();
    renderCreditCardsSummary();
    renderFamilySplitSummary();
    refreshNotificationsBadge();
    renderNotifPromptBanner();
    renderWishlist();
    calculateLatteFactor();
    updateGreeting();
    renderDashboardCharts(categoryMonthTotals);
    renderHealthScoreAndAudit(income, monthlyExpenses, monthlyNeeds, monthlyWants, savings, savingsRate, categoryMonthTotals, safeDailySpend);
    switchAdvisorTab(state.activeAdvisorTab || '503020');
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

function renderOnboardingChecklist() {
    const card = document.getElementById('dash-onboarding-card');
    if (!card) return;
    if (localStorage.getItem('myexpenses_onboarding_dismissed') === '1') {
        card.classList.add('d-none');
        return;
    }

    const hasIncome = (Number(state.profile.monthly_income) || 0) > 0;
    const hasExpense = (state.expenses || []).length > 0;
    const hasBudget = Object.keys(state.budgets || {}).length > 0;
    const doneCount = [hasIncome, hasExpense, hasBudget].filter(Boolean).length;

    if (doneCount === 3) {
        card.classList.add('d-none');
        return;
    }

    card.classList.remove('d-none');
    const countEl = document.getElementById('onboard-progress-count');
    if (countEl) countEl.textContent = doneCount;

    const updateStep = (iconId, boxId, done) => {
        const icon = document.getElementById(iconId);
        const box = document.getElementById(boxId);
        if (icon) {
            icon.className = done ? 'bi bi-check-circle-fill text-success me-1' : 'bi bi-circle text-muted me-1';
        }
        if (box) {
            box.classList.toggle('border-success', done);
            box.classList.toggle('opacity-75', done);
        }
    };

    updateStep('onboard-icon-income', 'onboard-step-income', hasIncome);
    updateStep('onboard-icon-expense', 'onboard-step-expense', hasExpense);
    updateStep('onboard-icon-budget', 'onboard-step-budget', hasBudget);
}

function dismissOnboardingCard() {
    try { localStorage.setItem('myexpenses_onboarding_dismissed', '1'); } catch (e) {}
    const card = document.getElementById('dash-onboarding-card');
    if (card) card.classList.add('d-none');
}

function renderMobileGestureTip() {
    const tip = document.getElementById('mobile-gesture-tip');
    if (!tip) return;
    const dismissed = localStorage.getItem('myexpenses_gesture_tip_dismissed') === '1';
    const hasExpenses = (state.expenses || []).length > 0;
    tip.classList.toggle('d-none', dismissed || !hasExpenses);
}

function dismissMobileGestureTip() {
    try { localStorage.setItem('myexpenses_gesture_tip_dismissed', '1'); } catch (e) {}
    const tip = document.getElementById('mobile-gesture-tip');
    if (tip) tip.classList.add('d-none');
}

let dashTrendChart = null;
let dashCatChart = null;

function updateGreeting() {
    const el = document.getElementById('dash-greeting-title');
    if (!el) return;
    const hr = new Date().getHours();
    if (hr < 12) el.textContent = 'Good Morning';
    else if (hr < 17) el.textContent = 'Good Afternoon';
    else el.textContent = 'Good Evening';
}

function searchFromTopBar(query) {
    state.filter.search = (query || '').trim().toLowerCase();
    const filterSearchEl = document.getElementById('filter-search');
    if (filterSearchEl) filterSearchEl.value = query || '';
    navigate('expenses');
}

function renderDashboardCharts(categoryMonthTotals) {
    if (typeof Chart === 'undefined') return;

    // 1. Spending Trend Line Chart
    const trendCanvas = document.getElementById('dash-trend-canvas');
    if (trendCanvas) {
        if (dashTrendChart) dashTrendChart.destroy();
        const sel = state.selectedMonth || { month: new Date().getMonth(), year: new Date().getFullYear() };
        const targetYear = sel.year;
        const targetMonth = sel.month;
        const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
        const dailyTotals = new Array(daysInMonth).fill(0);

        (state.expenses || []).forEach(exp => {
            const d = parseLocalDate(exp.date);
            if (d.getFullYear() === targetYear && d.getMonth() === targetMonth) {
                const dayIdx = d.getDate() - 1;
                if (dayIdx >= 0 && dayIdx < daysInMonth) {
                    dailyTotals[dayIdx] += Number(exp.amount) || 0;
                }
            }
        });

        const labels = dailyTotals.map((_, i) => `${i + 1}`);
        dashTrendChart = new Chart(trendCanvas, {
            type: 'line',
            data: {
                labels,
                datasets: [{
                    label: 'Daily Spend (₹)',
                    data: dailyTotals,
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16, 185, 129, 0.14)',
                    fill: true,
                    tension: 0.35,
                    pointRadius: 2,
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { grid: { display: false }, ticks: { maxTicksLimit: 6, font: { size: 10 } } },
                    y: { beginAtZero: true, ticks: { maxTicksLimit: 4, font: { size: 10 } } }
                }
            }
        });
    }

    // 2. Category Breakdown Doughnut Chart
    const catCanvas = document.getElementById('dash-cat-canvas');
    if (catCanvas) {
        if (dashCatChart) dashCatChart.destroy();
        const entries = Object.entries(categoryMonthTotals || {}).filter(([, v]) => v > 0);
        const labels = entries.length > 0 ? entries.map(([k]) => k) : ['No Spend'];
        const data = entries.length > 0 ? entries.map(([, v]) => v) : [1];
        const palette = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ef4444', '#14b8a6', '#ec4899'];
        const colors = entries.length > 0 ? entries.map((_, i) => palette[i % palette.length]) : ['#e2e8f0'];

        dashCatChart = new Chart(catCanvas, {
            type: 'doughnut',
            data: {
                labels,
                datasets: [{
                    data,
                    backgroundColor: colors,
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '68%',
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: { boxWidth: 10, padding: 8, font: { size: 10 } }
                    }
                }
            }
        });
    }
}

// 50/30/20 Rule UI
function render503020Rule(income, needs, wants, savings) {
    const badge = document.getElementById('dash-503020-badge');
    const advice = document.getElementById('dash-503020-advice');

    if (income <= 0 && needs === 0 && wants === 0) {
        if (badge) {
            badge.className = 'badge bg-light text-muted border small';
            badge.textContent = 'Awaiting Income Setup';
        }
        if (advice) {
            advice.className = 'alert alert-info py-2 mb-3 small';
            advice.innerHTML = `<i class="bi bi-info-circle me-1"></i>Configure your monthly income in Settings to track your 50/30/20 cashflow split.`;
        }
        const bNeeds = document.getElementById('bar-503020-needs');
        const bWants = document.getElementById('bar-503020-wants');
        const bSavings = document.getElementById('bar-503020-savings');
        if (bNeeds) { bNeeds.style.width = '0%'; bNeeds.textContent = 'Needs 0%'; }
        if (bWants) { bWants.style.width = '0%'; bWants.textContent = 'Wants 0%'; }
        if (bSavings) { bSavings.style.width = '0%'; bSavings.textContent = 'Savings 0%'; }
        document.getElementById('stat-503020-needs').textContent = `₹0 (0.0%)`;
        document.getElementById('stat-503020-wants').textContent = `₹0 (0.0%)`;
        document.getElementById('stat-503020-savings').textContent = `₹0 (0.0%)`;
        return;
    }

    const base = income > 0 ? income : (needs + wants + Math.max(savings, 0)) || 1;

    const needsPct = Math.min((needs / base) * 100, 100);
    const wantsPct = Math.min((wants / base) * 100, 100);
    const savingsPct = Math.max(((savings) / base) * 100, 0);

    const barNeeds = document.getElementById('bar-503020-needs');
    const barWants = document.getElementById('bar-503020-wants');
    const barSavings = document.getElementById('bar-503020-savings');

    if (barNeeds) {
        barNeeds.style.width = `${needsPct.toFixed(1)}%`;
        barNeeds.textContent = `Needs ${needsPct.toFixed(0)}%`;
    }
    if (barWants) {
        barWants.style.width = `${wantsPct.toFixed(1)}%`;
        barWants.textContent = `Wants ${wantsPct.toFixed(0)}%`;
    }
    if (barSavings) {
        barSavings.style.width = `${savingsPct.toFixed(1)}%`;
        barSavings.textContent = `Savings ${savingsPct.toFixed(0)}%`;
    }

    document.getElementById('stat-503020-needs').textContent = `₹${needs.toLocaleString('en-IN')} (${needsPct.toFixed(1)}%)`;
    document.getElementById('stat-503020-wants').textContent = `₹${wants.toLocaleString('en-IN')} (${wantsPct.toFixed(1)}%)`;
    document.getElementById('stat-503020-savings').textContent = `₹${Math.max(savings, 0).toLocaleString('en-IN')} (${savingsPct.toFixed(1)}%)`;

    if (wantsPct > 35) {
        if (badge) {
            badge.className = 'badge bg-warning text-dark border small';
            badge.textContent = 'Wants Elevated (>30%)';
        }
        const excess = (wants - (base * 0.3));
        if (advice) {
            advice.className = 'alert alert-warning py-2 mb-3 small';
            advice.innerHTML = `<i class="bi bi-exclamation-triangle me-1"></i>Wants at ${wantsPct.toFixed(1)}% (exceeding 30% by ₹${Math.max(excess, 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}). Try trimming impulse buys.`;
        }
    } else if (savingsPct >= 20 && wantsPct <= 30) {
        if (badge) {
            badge.className = 'badge bg-success border small';
            badge.textContent = 'Ideal Balance 🏆';
        }
        if (advice) {
            advice.className = 'alert alert-success py-2 mb-3 small';
            advice.innerHTML = `<i class="bi bi-shield-check me-1"></i>Great cashflow! You are saving ${savingsPct.toFixed(1)}% and keeping wants under control.`;
        }
    } else {
        if (badge) {
            badge.className = 'badge bg-light text-dark border small';
            badge.textContent = 'Active Monitoring';
        }
        if (advice) {
            advice.className = 'alert alert-info py-2 mb-3 small';
            advice.innerHTML = `<i class="bi bi-info-circle me-1"></i>Needs: ${needsPct.toFixed(1)}% (≤ 50%) • Wants: ${wantsPct.toFixed(1)}% (≤ 30%) • Savings: ${savingsPct.toFixed(1)}% (≥ 20%).`;
        }
    }
}

// Emergency Runway Shield
function renderEmergencyRunway(monthlyNeeds) {
    const emergencyFund = Number(state.profile.emergency_fund_balance) || 0;
    const baselineCost = monthlyNeeds > 0 ? monthlyNeeds : (Number(state.profile.monthly_income) * 0.5) || 0;
    const runwayMonths = baselineCost > 0 ? (emergencyFund / baselineCost) : 0;

    const monthsEl = document.getElementById('dash-runway-months');
    const needEl = document.getElementById('dash-runway-monthly-need');
    const statusEl = document.getElementById('dash-runway-status');
    const barEl = document.getElementById('dash-runway-bar');
    const adviceEl = document.getElementById('dash-runway-advice');

    if (monthsEl) monthsEl.textContent = runwayMonths.toFixed(1);
    if (needEl) needEl.textContent = baselineCost > 0 ? `₹${baselineCost.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo` : '₹0/mo';

    const barPct = Math.min((runwayMonths / 6) * 100, 100);
    if (barEl) barEl.style.width = `${barPct}%`;

    if (emergencyFund <= 0 && baselineCost <= 0) {
        if (statusEl) {
            statusEl.className = 'badge bg-light text-muted border py-1 px-2';
            statusEl.textContent = 'Not Configured';
        }
        if (barEl) barEl.className = 'progress-bar bg-secondary';
        if (adviceEl) adviceEl.innerHTML = `<span class="text-muted"><i class="bi bi-info-circle me-1"></i>Record your liquid emergency fund in Settings or tap "Update Fund".</span>`;
    } else if (runwayMonths >= 6) {
        if (statusEl) {
            statusEl.className = 'badge bg-success py-1 px-2';
            statusEl.textContent = 'Fortress Shield 🟢';
        }
        if (barEl) barEl.className = 'progress-bar bg-success';
        if (adviceEl) adviceEl.innerHTML = `<span class="text-success"><i class="bi bi-shield-lock-fill me-1"></i>Optimal cushion: >6 months of living expenses secured.</span>`;
    } else if (runwayMonths >= 3) {
        if (statusEl) {
            statusEl.className = 'badge bg-warning text-dark py-1 px-2';
            statusEl.textContent = 'Good Shield 🟡';
        }
        if (barEl) barEl.className = 'progress-bar bg-warning';
        if (adviceEl) adviceEl.innerHTML = `<span class="text-warning text-dark"><i class="bi bi-shield-check me-1"></i>Solid runway (3-5 mo). Target: 6 mo (₹${(baselineCost * 6).toLocaleString('en-IN', { maximumFractionDigits: 0 })}).</span>`;
    } else {
        if (statusEl) {
            statusEl.className = 'badge bg-danger py-1 px-2';
            statusEl.textContent = 'High Vulnerability 🔴';
        }
        if (barEl) barEl.className = 'progress-bar bg-danger';
        if (adviceEl) adviceEl.innerHTML = `<span class="text-danger"><i class="bi bi-exclamation-octagon me-1"></i>Under 3 months runway. Prioritize liquid emergency savings.</span>`;
    }
}

// Financial Health Score & Spending Advisor Audit
function renderHealthScoreAndAudit(income, monthlyExpenses, monthlyNeeds, monthlyWants, savings, savingsRate, categoryMonthTotals, safeDailySpend) {
    // 1. Savings Rate Score (Max 30 pts)
    let savingsScore = 0;
    if (savingsRate >= 20) savingsScore = 30;
    else if (savingsRate >= 10) savingsScore = Math.round(15 + ((savingsRate - 10) / 10) * 15);
    else if (savingsRate > 0) savingsScore = Math.round((savingsRate / 10) * 15);
    else savingsScore = 0;

    // 2. Budget Discipline Score (Max 25 pts)
    let budgetScore = 25;
    let overBudgetCategories = [];
    const activeBudgets = getActiveBudgets();
    Object.keys(activeBudgets).forEach(cat => {
        const limit = Number(activeBudgets[cat]) || 0;
        const spent = Number(categoryMonthTotals[cat]) || 0;
        if (limit > 0 && spent > limit) {
            budgetScore = Math.max(0, budgetScore - 7);
            overBudgetCategories.push({ category: cat, over: spent - limit, spent, limit });
        }
    });
    const baseIncome = income > 0 ? income : 1;
    const wantsPct = (monthlyWants / baseIncome) * 100;
    if (wantsPct > 35) {
        budgetScore = Math.max(0, budgetScore - 5);
    }

    // 3. Emergency Runway Score (Max 25 pts)
    const baselineBurn = monthlyNeeds > 0 ? monthlyNeeds : (monthlyExpenses * 0.7) || (income * 0.5) || 20000;
    const emergencyFund = Number(state.profile.emergency_fund_balance) || 0;
    const runwayMonths = baselineBurn > 0 ? emergencyFund / baselineBurn : 0;
    let runwayScore = 0;
    if (runwayMonths >= 6) runwayScore = 25;
    else if (runwayMonths >= 3) runwayScore = Math.round(15 + ((runwayMonths - 3) / 3) * 10);
    else if (runwayMonths >= 1) runwayScore = Math.round(5 + ((runwayMonths - 1) / 2) * 10);
    else runwayScore = Math.max(0, Math.round(runwayMonths * 5));

    // 4. Debt Health Score (Max 20 pts)
    const nw = state.netWorth || {};
    const totalAssets = (Number(nw.cash) || 0) + (Number(nw.stocks) || 0) + (Number(nw.epf) || 0) + (Number(nw.other) || 0);
    const totalDebts = (Number(nw.cards) || 0) + (Number(nw.personal) || 0) + (Number(nw.vehicle) || 0) + (Number(nw.home) || 0);
    let debtScore = 20;
    if (totalAssets > 0) {
        const debtRatio = (totalDebts / totalAssets) * 100;
        if (debtRatio === 0) debtScore = 20;
        else if (debtRatio <= 25) debtScore = 18;
        else if (debtRatio <= 50) debtScore = 14;
        else if (debtRatio <= 80) debtScore = 8;
        else debtScore = 3;
    } else if (totalDebts > 0) {
        debtScore = 2;
    }

    const totalHealthScore = Math.min(100, Math.max(0, savingsScore + budgetScore + runwayScore + debtScore));

    // UI Updates: Total Score & Grade
    const scoreNumEl = document.getElementById('health-score-number');
    const scoreGradeEl = document.getElementById('health-score-grade');
    if (scoreNumEl) scoreNumEl.textContent = totalHealthScore;

    if (scoreGradeEl) {
        if (totalHealthScore >= 80) {
            scoreGradeEl.className = 'badge bg-success';
            scoreGradeEl.textContent = 'Fortress (A+)';
        } else if (totalHealthScore >= 65) {
            scoreGradeEl.className = 'badge bg-info text-white';
            scoreGradeEl.textContent = 'Solid (B)';
        } else if (totalHealthScore >= 50) {
            scoreGradeEl.className = 'badge bg-warning text-dark';
            scoreGradeEl.textContent = 'Fair (C)';
        } else {
            scoreGradeEl.className = 'badge bg-danger';
            scoreGradeEl.textContent = 'Vulnerable (D)';
        }
    }

    // UI Updates: Submeter bars
    const setMeter = (scoreId, barId, score, max) => {
        const sEl = document.getElementById(scoreId);
        const bEl = document.getElementById(barId);
        if (sEl) sEl.textContent = `${score}/${max}`;
        if (bEl) bEl.style.width = `${Math.min(100, Math.max(0, (score / max) * 100))}%`;
    };

    setMeter('health-score-savings', 'health-bar-savings', savingsScore, 30);
    setMeter('health-score-budget', 'health-bar-budget', budgetScore, 25);
    setMeter('health-score-runway', 'health-bar-runway', runwayScore, 25);
    setMeter('health-score-debt', 'health-bar-debt', debtScore, 20);

    // 5. Dynamic Personalized Action Plan
    const actionsListEl = document.getElementById('health-actions-list');
    if (actionsListEl) {
        const actions = [];

        if (overBudgetCategories.length > 0) {
            const firstOver = overBudgetCategories[0];
            actions.push(`
                <div class="d-flex align-items-start gap-2 p-2 border border-danger rounded bg-white">
                    <i class="bi bi-exclamation-octagon-fill text-danger fs-5 mt-n1 flex-shrink-0"></i>
                    <div class="min-w-0">
                        <strong class="d-block small text-danger">Budget Breach in ${escapeHtml(firstOver.category)}</strong>
                        <div class="text-muted" style="font-size: 0.75rem;">
                            Exceeded by ₹${firstOver.over.toLocaleString('en-IN')}. Freeze purchases in this category for this month.
                        </div>
                    </div>
                </div>
            `);
        }

        if (safeDailySpend <= 100 && monthlyExpenses > 0) {
            actions.push(`
                <div class="d-flex align-items-start gap-2 p-2 border border-warning rounded bg-white">
                    <i class="bi bi-speedometer text-warning fs-5 mt-n1 flex-shrink-0"></i>
                    <div class="min-w-0">
                        <strong class="d-block small text-dark">Strict Daily Spending Cap: ₹${Math.max(0, safeDailySpend).toFixed(0)}</strong>
                        <div class="text-muted" style="font-size: 0.75rem;">
                            Velocity is tight. Practice a Zero-Spend Day or limit out-of-pocket spends.
                        </div>
                    </div>
                </div>
            `);
        }

        if (wantsPct > 35) {
            const excess = monthlyWants - (baseIncome * 0.3);
            actions.push(`
                <div class="d-flex align-items-start gap-2 p-2 border border-primary rounded bg-white">
                    <i class="bi bi-hourglass-split text-primary fs-5 mt-n1 flex-shrink-0"></i>
                    <div class="min-w-0">
                        <strong class="d-block small text-dark">Cool Down Discretionary Wants</strong>
                        <div class="text-muted" style="font-size: 0.75rem;">
                            Wants are ₹${Math.max(0, excess).toLocaleString('en-IN', { maximumFractionDigits: 0 })} above target. Route non-essentials to 48-Hr Wishlist.
                        </div>
                    </div>
                </div>
            `);
        }

        if (runwayMonths < 3) {
            actions.push(`
                <div class="d-flex align-items-start gap-2 p-2 border rounded bg-white">
                    <i class="bi bi-shield-exclamation text-danger fs-5 mt-n1 flex-shrink-0"></i>
                    <div class="min-w-0">
                        <strong class="d-block small text-dark">Fortify Emergency Fund</strong>
                        <div class="text-muted" style="font-size: 0.75rem;">
                            Liquid runway is ${runwayMonths.toFixed(1)} months. Target at least 3 to 6 months of living expenses.
                        </div>
                    </div>
                </div>
            `);
        }

        if (actions.length < 3) {
            actions.push(`
                <div class="d-flex align-items-start gap-2 p-2 border rounded bg-white">
                    <i class="bi bi-check-circle-fill text-success fs-5 mt-n1 flex-shrink-0"></i>
                    <div class="min-w-0">
                        <strong class="d-block small text-dark">Steady Cashflow Momentum</strong>
                        <div class="text-muted" style="font-size: 0.75rem;">
                            Solid fiscal control! Maintain disciplined investments into index funds or SIPs on salary day.
                        </div>
                    </div>
                </div>
            `);
        }

        actionsListEl.innerHTML = actions.slice(0, 3).join('');
    }

    // 6. Spending Leakage & Anomaly Detector
    const leakageEl = document.getElementById('health-leakage-box');
    if (leakageEl) {
        let weekendSpend = 0;
        let weekdaySpend = 0;
        const now = new Date();
        const currentMonth = now.getMonth();
        const currentYear = now.getFullYear();

        state.expenses.forEach(exp => {
            const d = parseLocalDate(exp.date);
            if (d.getMonth() === currentMonth && d.getFullYear() === currentYear) {
                const day = d.getDay();
                const amt = Number(exp.amount) || 0;
                if (day === 0 || day === 6) weekendSpend += amt;
                else weekdaySpend += amt;
            }
        });

        const totalTracked = weekendSpend + weekdaySpend;
        const weekendPct = totalTracked > 0 ? Math.round((weekendSpend / totalTracked) * 100) : 0;

        let anomalyMsg = '';
        if (weekendPct >= 45) {
            anomalyMsg = `<i class="bi bi-exclamation-triangle text-warning me-1"></i><strong>Weekend Leakage:</strong> ${weekendPct}% of monthly expenses occurred on weekends (Sat-Sun). Watch out for impulse dining and leisure leakage.`;
        } else if (monthlyWants > 0 && (monthlyWants / (monthlyExpenses || 1)) > 0.4) {
            anomalyMsg = `<i class="bi bi-exclamation-octagon text-danger me-1"></i><strong>Avoidable Spend Alert:</strong> Non-essential items make up ${Math.round((monthlyWants / (monthlyExpenses || 1)) * 100)}% of your expenses this month.`;
        } else {
            anomalyMsg = `<i class="bi bi-shield-check text-success me-1"></i><strong>Balanced Spending Pattern:</strong> Weekend vs weekday expenditure is well-proportioned (${weekendPct}% weekend). No anomalous spikes detected.`;
        }

        leakageEl.innerHTML = anomalyMsg;
    }
}

function showQuickEmergencyModal() {
    const input = document.getElementById('quick-emergency-input');
    if (input) input.value = state.profile.emergency_fund_balance ? state.profile.emergency_fund_balance : '';
    const modalEl = document.getElementById('emergencyModal');
    if (modalEl) new bootstrap.Modal(modalEl).show();
}

async function handleQuickEmergencySave(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();
    const val = parseFloat(document.getElementById('quick-emergency-input').value) || 0;

    state.profile.emergency_fund_balance = val;
    persistLocalData(STORAGE_KEYS.PROFILE, state.profile);

    const modalEl = document.getElementById('emergencyModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    renderDashboard();
    showToast("Emergency fund updated!", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/profile/emergency_fund_balance`).set(val);
        } catch (err) {
            console.warn("Cloud emergency fund save failed:", err);
        }
    }
}

// 48-Hour Wishlist
function renderWishlist() {
    const container = document.getElementById('dash-wishlist-container');
    const savedEl = document.getElementById('dash-wishlist-saved');
    if (!container) return;

    if (savedEl) {
        savedEl.textContent = `₹${Number(state.profile.saved_by_control || 0).toLocaleString('en-IN')}`;
    }

    const activeItems = (state.wishlist || []).filter(item => item.status === 'cooling');

    if (activeItems.length === 0) {
        container.innerHTML = `
            <div class="col-12 text-center text-muted py-3 small">
                No impulse purchases paused right now. When tempted by a non-essential item, tap "Pause Buy"!
            </div>
        `;
        return;
    }

    const now = Date.now();

    container.innerHTML = activeItems.map(item => {
        const addedTime = new Date(item.addedAt).getTime();
        const diffMs = (addedTime + (48 * 60 * 60 * 1000)) - now;
        const hoursLeft = Math.max(Math.floor(diffMs / (1000 * 60 * 60)), 0);
        const minsLeft = Math.max(Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60)), 0);
        const isTimerDone = diffMs <= 0;

        return `
            <div class="col-md-6">
                <div class="p-2 border rounded shadow-sm bg-white">
                    <div class="d-flex justify-content-between align-items-start mb-1">
                        <div>
                            <span class="badge bg-light text-dark border" style="font-size: 0.65rem;">${escapeHtml(item.category || 'Shopping')}</span>
                            <div class="fw-bold small mt-1">${escapeHtml(item.name)}</div>
                            <div class="text-primary fw-bold small">₹${Number(item.price).toLocaleString('en-IN')}</div>
                        </div>
                        <div class="text-end">
                            ${isTimerDone ?
                '<span class="badge bg-success" style="font-size: 0.65rem;">Ready</span>' :
                `<span class="badge bg-warning text-dark" style="font-size: 0.65rem;"><i class="bi bi-hourglass-split me-1"></i>${hoursLeft}h ${minsLeft}m</span>`
            }
                        </div>
                    </div>
                    <div class="d-flex gap-1 mt-2">
                        <button class="btn btn-outline-success btn-sm w-50 py-0" style="font-size: 0.75rem;" onclick="skipWishlistItem('${item.id}', ${item.price})">
                            <i class="bi bi-shield-check me-1"></i>Skip (Save)
                        </button>
                        <button class="btn btn-outline-primary btn-sm w-50 py-0" style="font-size: 0.75rem;" onclick="buyWishlistItem('${item.id}', ${item.price}, '${escapeHtml(item.name)}', '${item.category || 'Shopping'}')">
                            <i class="bi bi-cart me-1"></i>Buy
                        </button>
                        <button class="btn btn-link text-muted btn-sm p-0 ms-1" onclick="deleteWishlistItem('${item.id}')">
                            <i class="bi bi-trash"></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function showAddWishlistModal() {
    const modalEl = document.getElementById('wishlistModal');
    if (modalEl) new bootstrap.Modal(modalEl).show();
}

async function handleSaveWishlist(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();

    const name = document.getElementById('wishlist-name').value.trim();
    const price = parseFloat(document.getElementById('wishlist-price').value);
    const category = document.getElementById('wishlist-category').value;

    if (!name || isNaN(price) || price <= 0) {
        showToast("Please enter valid details.", "warning");
        return;
    }

    const id = 'wish_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    const wishItem = {
        id,
        name,
        price,
        category,
        addedAt: new Date().toISOString(),
        status: 'cooling'
    };

    state.wishlist.unshift(wishItem);
    persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);

    const modalEl = document.getElementById('wishlistModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    document.getElementById('wishlist-name').value = '';
    document.getElementById('wishlist-price').value = '';
    renderWishlist();
    showToast("Added to 48-Hour Cooling Wishlist!", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/wishlist/${id}`).set(wishItem);
        } catch (err) {
            console.warn("Cloud wishlist save failed:", err);
        }
    }
}

async function skipWishlistItem(id, price) {
    if (!state.user) state.user = getOrCreateGuestUser();

    const idx = state.wishlist.findIndex(item => item.id === id);
    if (idx !== -1) {
        state.wishlist.splice(idx, 1);
        persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
    }

    const newTotal = (Number(state.profile.saved_by_control) || 0) + Number(price);
    state.profile.saved_by_control = newTotal;
    persistLocalData(STORAGE_KEYS.PROFILE, state.profile);

    renderWishlist();
    showToast(`🎉 You saved ₹${Number(price).toLocaleString('en-IN')} by skipping an impulse buy!`, "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/wishlist/${id}`).remove();
            await db.ref(`users/${state.user.uid}/profile/saved_by_control`).set(newTotal);
        } catch (err) {
            console.warn("Cloud skip wishlist failed:", err);
        }
    }
}

async function buyWishlistItem(id, price, name, category) {
    if (!state.user) state.user = getOrCreateGuestUser();

    const idx = state.wishlist.findIndex(item => item.id === id);
    if (idx !== -1) {
        state.wishlist.splice(idx, 1);
        persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
    }

    renderWishlist();
    quickAddExpense(price, category, 'unwanted', name);
    showToast("Item logged as an expense.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/wishlist/${id}`).remove();
        } catch (err) {
            console.warn("Cloud remove wishlist item failed:", err);
        }
    }
}

function deleteWishlistItem(id) {
    if (!confirm("Remove this item from wishlist?")) return;
    if (!state.user) state.user = getOrCreateGuestUser();

    const idx = state.wishlist.findIndex(item => item.id === id);
    if (idx !== -1) {
        state.wishlist.splice(idx, 1);
        persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
    }

    renderWishlist();
    showToast("Removed from wishlist.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        db.ref(`users/${state.user.uid}/wishlist/${id}`).remove()
            .catch(err => console.warn("Cloud wishlist delete failed:", err));
    }
}

// ==========================================
// Multi-Card Credit Card & Bill Engine
// ==========================================
function adjustCreditCardBalance(cardId, delta) {
    if (!delta || isNaN(delta)) return;
    if (!state.netWorth) state.netWorth = {};

    if (Array.isArray(state.creditCards) && state.creditCards.length > 0) {
        const card = state.creditCards.find(c => c.id === cardId) || state.creditCards[0];
        if (card) {
            card.balance = Math.max(0, Math.round(((Number(card.balance) || 0) + delta) * 100) / 100);
            persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);
        }
        state.netWorth.cards = state.creditCards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
    } else {
        state.netWorth.cards = Math.max(0, Math.round(((Number(state.netWorth.cards) || 0) + delta) * 100) / 100);
    }

    persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);
    updateNetWorthDisplay();
    renderCreditCardsDropdown();
    renderCreditCardsSummary();

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            db.ref(`users/${state.user.uid}/creditCards`).set(state.creditCards || []);
            db.ref(`users/${state.user.uid}/net_worth`).update({ cards: state.netWorth.cards });
        } catch (e) {}
    }
}

function toggleExpenseCardSelector() {
    const isCC = document.getElementById('pay-credit-card')?.checked;
    const group = document.getElementById('expense-card-select-group');
    if (group) {
        group.classList.toggle('d-none', !isCC);
    }
}

function renderCreditCardsDropdown() {
    const select = document.getElementById('expense-card-id');
    if (!select) return;

    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();
    const cards = state.creditCards || [];

    if (cards.length === 0) {
        select.innerHTML = `<option value="generic_cc">💳 Default Credit Card (Add named card via + Add Card)</option>`;
        return;
    }

    const prevVal = select.value;
    select.innerHTML = cards.map(c => {
        const due = Number(c.balance) || 0;
        return `<option value="${escapeHtml(c.id)}">💳 ${escapeHtml(c.name)} (Due: ${sym}${due.toLocaleString(loc)})</option>`;
    }).join('');
    if (prevVal && cards.some(c => c.id === prevVal)) {
        select.value = prevVal;
    }
}

function renderCreditCardsSummary() {
    const container = document.getElementById('dash-credit-cards-list');
    const totalEl = document.getElementById('dash-cc-total-due');
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();

    const cards = state.creditCards || [];
    const totalDue = cards.length > 0
        ? cards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0)
        : (Number(state.netWorth?.cards) || 0);

    if (totalEl) totalEl.textContent = `${sym}${totalDue.toLocaleString(loc, { maximumFractionDigits: 2 })}`;
    if (state.activeView === 'cards') renderCardsView();
    if (typeof refreshNotificationsBadge === 'function') refreshNotificationsBadge();
    if (!container) return;

    if (cards.length === 0) {
        container.innerHTML = `
            <div class="col-12 text-center text-muted py-2 small">
                No credit cards added yet. Tap <strong>+ Add Card</strong> to track multiple card bills automatically.
            </div>
        `;
        return;
    }

    container.innerHTML = cards.map(c => {
        const due = Number(c.balance) || 0;
        const limit = Number(c.limit) || 0;
        const utilPct = limit > 0 ? Math.min(999, Math.round((due / limit) * 100)) : null;
        const dueInfo = getDueDaysInfo(c.due_day);
        const utilColor = utilPct === null ? '' : (utilPct >= 70 ? 'text-danger' : (utilPct >= 30 ? 'text-warning' : 'text-success'));

        return `
            <div class="col-12 col-md-6">
                <div class="p-2 px-3 border rounded-3 bg-body-tertiary d-flex justify-content-between align-items-center gap-2">
                    <div class="min-w-0">
                        <div class="fw-bold small text-truncate d-flex align-items-center gap-1 flex-wrap">
                            <span>💳 ${escapeHtml(c.name)}</span>
                            ${dueInfo && due > 0 ? `<span class="badge ${dueInfo.badgeClass}" style="font-size: 0.62rem;">${dueInfo.label}</span>` : ''}
                        </div>
                        <div class="text-muted" style="font-size: 0.72rem;">
                            Bill Due: <strong class="${due > 0 ? 'text-danger' : 'text-success'}">${sym}${due.toLocaleString(loc, { maximumFractionDigits: 2 })}</strong>
                            ${utilPct !== null ? `<span class="ms-1 ${utilColor} fw-semibold">(${utilPct}% util)</span>` : ''}
                        </div>
                    </div>
                    <div class="d-flex align-items-center gap-1 flex-shrink-0">
                        <button type="button" class="btn btn-sm btn-outline-success py-0 px-2 rounded-pill" style="font-size: 0.72rem;"
                            data-card-action="pay" data-id="${escapeHtml(c.id)}" ${due <= 0 ? 'disabled' : ''}>
                            Pay Bill
                        </button>
                        <button type="button" class="btn btn-sm btn-link text-danger p-0 px-1" data-card-action="delete" data-id="${escapeHtml(c.id)}" title="Remove card">
                            <i class="bi bi-trash" style="font-size: 0.8rem;"></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderCardsView() {
    const cards = state.creditCards || [];
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();

    const totalDue = cards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
    const totalLimit = cards.reduce((sum, c) => sum + (Number(c.limit) || 0), 0);
    const availCredit = Math.max(0, totalLimit - totalDue);
    const utilPct = totalLimit > 0 ? Math.min(999, (totalDue / totalLimit) * 100) : 0;

    const heroDue = document.getElementById('cards-hero-due');
    const heroLimit = document.getElementById('cards-hero-limit');
    const heroAvail = document.getElementById('cards-hero-avail');
    const heroUtilBadge = document.getElementById('cards-hero-util-badge');
    const heroUtilBar = document.getElementById('cards-hero-util-bar');
    const alertsBox = document.getElementById('cards-due-alerts');
    const listBox = document.getElementById('cards-page-list');

    if (heroDue) heroDue.textContent = `${sym}${totalDue.toLocaleString(loc, { maximumFractionDigits: 2 })}`;
    if (heroLimit) heroLimit.textContent = totalLimit > 0 ? `${sym}${totalLimit.toLocaleString(loc, { maximumFractionDigits: 0 })}` : 'Not set';
    if (heroAvail) heroAvail.textContent = totalLimit > 0 ? `${sym}${availCredit.toLocaleString(loc, { maximumFractionDigits: 0 })}` : '—';

    if (heroUtilBadge) {
        if (totalLimit <= 0) {
            heroUtilBadge.className = 'badge bg-secondary-subtle text-secondary rounded-pill px-3 py-2';
            heroUtilBadge.textContent = 'Set card limits for Utilization %';
        } else {
            const rounded = utilPct.toFixed(1);
            heroUtilBadge.className = `badge rounded-pill px-3 py-2 ${utilPct >= 70 ? 'bg-danger text-white' : (utilPct >= 30 ? 'bg-warning text-dark' : 'bg-success text-white')}`;
            heroUtilBadge.textContent = `${rounded}% Utilization`;
        }
    }
    if (heroUtilBar) {
        const barPct = totalLimit > 0 ? Math.min(100, utilPct) : 0;
        heroUtilBar.style.width = `${barPct}%`;
        heroUtilBar.className = `progress-bar ${utilPct >= 70 ? 'bg-danger' : (utilPct >= 30 ? 'bg-warning' : 'bg-success')}`;
    }

    if (alertsBox) {
        const urgentCards = cards
            .map(c => ({ card: c, dueInfo: getDueDaysInfo(c.due_day), balance: Number(c.balance) || 0 }))
            .filter(item => item.dueInfo && item.dueInfo.isUrgent && item.balance > 0)
            .sort((a, b) => a.dueInfo.daysUntil - b.dueInfo.daysUntil);

        if (urgentCards.length > 0) {
            alertsBox.innerHTML = urgentCards.map(({ card, dueInfo, balance }) => `
                <div class="alert alert-${dueInfo.daysUntil <= 1 ? 'danger' : 'warning'} d-flex justify-content-between align-items-center gap-2 py-2 px-3 rounded-4 shadow-sm mb-2">
                    <div class="small">
                        <i class="bi bi-bell-fill me-1"></i>
                        <strong>${escapeHtml(card.name)}</strong> bill of <strong>${sym}${balance.toLocaleString(loc, { maximumFractionDigits: 2 })}</strong> is <strong>${dueInfo.label}</strong> (${dueInfo.dueDay}th of month).
                    </div>
                    <button type="button" class="btn btn-sm btn-dark rounded-pill px-3 flex-shrink-0" data-card-action="pay" data-id="${escapeHtml(card.id)}">
                        Pay Now
                    </button>
                </div>
            `).join('');
        } else {
            alertsBox.innerHTML = '';
        }
    }

    if (!listBox) return;

    if (cards.length === 0) {
        listBox.innerHTML = `
            <div class="col-12">
                <div class="bento-card p-4 text-center text-muted">
                    <i class="bi bi-credit-card-2-front fs-1 d-block mb-2 text-primary opacity-75"></i>
                    <div class="fw-bold mb-1">No Credit Cards Tracked Yet</div>
                    <p class="small mb-3">Add your credit cards with their credit limit and monthly due date to track utilization (&lt;30% is ideal for credit score) and never miss a payment.</p>
                    <button type="button" class="btn btn-primary btn-sm rounded-pill px-4" onclick="openAddCreditCardModal()">
                        <i class="bi bi-plus-lg me-1"></i>Add Your First Card
                    </button>
                </div>
            </div>
        `;
        return;
    }

    listBox.innerHTML = cards.map(c => {
        const due = Number(c.balance) || 0;
        const limit = Number(c.limit) || 0;
        const avail = Math.max(0, limit - due);
        const cardUtil = limit > 0 ? Math.min(999, (due / limit) * 100) : 0;
        const barWidth = limit > 0 ? Math.min(100, cardUtil) : 0;
        const barColor = cardUtil >= 70 ? 'bg-danger' : (cardUtil >= 30 ? 'bg-warning' : 'bg-success');
        const textUtilColor = cardUtil >= 70 ? 'text-danger' : (cardUtil >= 30 ? 'text-warning' : 'text-success');
        const dueInfo = getDueDaysInfo(c.due_day);

        return `
            <div class="col-12 col-md-6">
                <div class="bento-card p-3 p-md-4 h-100 d-flex flex-column justify-content-between">
                    <div>
                        <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
                            <div class="min-w-0">
                                <h6 class="fw-bold mb-0 text-truncate">💳 ${escapeHtml(c.name)}</h6>
                                <div class="d-flex align-items-center flex-wrap gap-1 mt-1">
                                    ${dueInfo ? `<span class="badge ${dueInfo.badgeClass}" style="font-size: 0.68rem;">${dueInfo.label} (Day ${dueInfo.dueDay})</span>` : `<span class="badge bg-light text-muted border" style="font-size: 0.68rem;">No due date set</span>`}
                                </div>
                            </div>
                            <div class="d-flex align-items-center gap-1 flex-shrink-0">
                                <button type="button" class="btn btn-sm btn-outline-secondary rounded-circle p-1 px-2" data-card-action="edit" data-id="${escapeHtml(c.id)}" title="Edit card">
                                    <i class="bi bi-pencil" style="font-size: 0.75rem;"></i>
                                </button>
                                <button type="button" class="btn btn-sm btn-outline-danger rounded-circle p-1 px-2" data-card-action="delete" data-id="${escapeHtml(c.id)}" title="Remove card">
                                    <i class="bi bi-trash" style="font-size: 0.75rem;"></i>
                                </button>
                            </div>
                        </div>

                        <div class="d-flex justify-content-between align-items-baseline mt-3 mb-1">
                            <span class="small text-muted">Current Bill Due</span>
                            <span class="fw-bold fs-5 cc-due-amt ${due > 0 ? 'text-danger' : 'text-success'}">${sym}${due.toLocaleString(loc, { maximumFractionDigits: 2 })}</span>
                        </div>

                        ${limit > 0 ? `
                            <div class="progress rounded-pill my-2" style="height: 8px;">
                                <div class="progress-bar ${barColor}" role="progressbar" style="width: ${barWidth}%;"></div>
                            </div>
                            <div class="d-flex justify-content-between small text-muted" style="font-size: 0.75rem;">
                                <span>Util: <strong class="${textUtilColor}">${cardUtil.toFixed(1)}%</strong></span>
                                <span>Avail: <strong class="cc-util-amt">${sym}${avail.toLocaleString(loc, { maximumFractionDigits: 0 })}</strong> / ${sym}${limit.toLocaleString(loc, { maximumFractionDigits: 0 })}</span>
                            </div>
                        ` : `
                            <div class="small text-muted mt-2" style="font-size: 0.75rem;">
                                <i class="bi bi-info-circle me-1"></i>Edit card to set Credit Limit &amp; Due Day for Utilization tracking.
                            </div>
                        `}
                    </div>

                    <div class="mt-3 pt-2 border-top d-grid">
                        <button type="button" class="btn btn-sm btn-success rounded-pill fw-semibold"
                            data-card-action="pay" data-id="${escapeHtml(c.id)}" ${due <= 0 ? 'disabled' : ''}>
                            <i class="bi bi-check2-circle me-1"></i>Pay Card Bill
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

function openAddCreditCardModal() {
    const modalEl = document.getElementById('addCreditCardModal');
    if (!modalEl) return;
    const editIdEl = document.getElementById('cc-edit-id');
    const nameInput = document.getElementById('cc-card-name');
    const balInput = document.getElementById('cc-card-balance');
    const limitInput = document.getElementById('cc-card-limit');
    const dueInput = document.getElementById('cc-card-due-day');
    const titleEl = modalEl.querySelector('.modal-title');
    if (editIdEl) editIdEl.value = '';
    if (nameInput) nameInput.value = '';
    if (balInput) balInput.value = '';
    if (limitInput) limitInput.value = '';
    if (dueInput) dueInput.value = '';
    if (titleEl) titleEl.innerHTML = '<i class="bi bi-credit-card-fill text-primary me-2"></i>Add Credit Card';

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
        setTimeout(() => { if (nameInput) nameInput.focus(); }, 250);
    }
}

function openEditCreditCardModal(id) {
    const card = (state.creditCards || []).find(c => c.id === id);
    if (!card) return;
    const modalEl = document.getElementById('addCreditCardModal');
    if (!modalEl) return;

    const editIdEl = document.getElementById('cc-edit-id');
    const nameInput = document.getElementById('cc-card-name');
    const balInput = document.getElementById('cc-card-balance');
    const limitInput = document.getElementById('cc-card-limit');
    const dueInput = document.getElementById('cc-card-due-day');
    const titleEl = modalEl.querySelector('.modal-title');

    if (editIdEl) editIdEl.value = card.id;
    if (nameInput) nameInput.value = card.name || '';
    if (balInput) balInput.value = Number(card.balance) || 0;
    if (limitInput) limitInput.value = card.limit ? Number(card.limit) : '';
    if (dueInput) dueInput.value = card.due_day ? Number(card.due_day) : '';
    if (titleEl) titleEl.innerHTML = '<i class="bi bi-pencil-square text-primary me-2"></i>Edit Credit Card';

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
        setTimeout(() => { if (nameInput) nameInput.focus(); }, 250);
    }
}

async function handleSaveCreditCard(e) {
    e.preventDefault();
    const editId = document.getElementById('cc-edit-id')?.value || '';
    const nameEl = document.getElementById('cc-card-name');
    const balEl = document.getElementById('cc-card-balance');
    const limitEl = document.getElementById('cc-card-limit');
    const dueEl = document.getElementById('cc-card-due-day');

    const name = nameEl ? nameEl.value.trim() : '';
    const balance = Math.max(0, parseFloat(balEl ? balEl.value : '0') || 0);
    const limit = Math.max(0, parseFloat(limitEl ? limitEl.value : '0') || 0);
    const rawDue = parseInt(dueEl ? dueEl.value : '', 10);
    const due_day = (!isNaN(rawDue) && rawDue >= 1 && rawDue <= 31) ? rawDue : null;
    if (!name) return;

    if (!Array.isArray(state.creditCards)) state.creditCards = [];
    let savedId = editId;

    if (editId) {
        const existing = state.creditCards.find(c => c.id === editId);
        if (existing) {
            existing.name = name;
            existing.balance = balance;
            existing.limit = limit;
            existing.due_day = due_day;
        }
    } else {
        const newCard = {
            id: 'cc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
            name,
            balance,
            limit,
            due_day
        };
        savedId = newCard.id;
        state.creditCards.push(newCard);
    }

    persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);

    if (!state.netWorth) state.netWorth = {};
    state.netWorth.cards = state.creditCards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
    persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);

    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateNetWorthDisplay();

    const cardSel = document.getElementById('expense-card-id');
    if (cardSel && !editId) cardSel.value = savedId;

    const modalEl = document.getElementById('addCreditCardModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    showToast(editId ? `Updated card: ${name}` : `Added card: ${name}`, "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/creditCards`).set(state.creditCards);
            await db.ref(`users/${state.user.uid}/net_worth`).update({ cards: state.netWorth.cards });
        } catch (err) {}
    }
}

async function deleteCreditCard(id) {
    if (!confirm("Remove this credit card? Existing expense history will remain.")) return;
    state.creditCards = (state.creditCards || []).filter(c => c.id !== id);
    persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);

    if (state.netWorth) {
        state.netWorth.cards = state.creditCards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
        persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);
    }

    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateNetWorthDisplay();
    showToast("Credit card removed.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/creditCards`).set(state.creditCards);
            await db.ref(`users/${state.user.uid}/net_worth`).update({ cards: state.netWorth.cards });
        } catch (err) {}
    }
}

function openPayCardBillModal(cardId) {
    const card = (state.creditCards || []).find(c => c.id === cardId);
    if (!card) return;
    const modalEl = document.getElementById('payCardBillModal');
    if (!modalEl) return;

    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();
    document.getElementById('pay-cc-card-id').value = card.id;
    document.getElementById('pay-cc-card-title').textContent = `💳 ${card.name}`;
    document.getElementById('pay-cc-current-due').textContent = `${sym}${(Number(card.balance) || 0).toLocaleString(loc, { maximumFractionDigits: 2 })}`;
    document.getElementById('pay-cc-amount').value = Number(card.balance) || 0;

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }
}

async function handlePayCardBill(e) {
    e.preventDefault();
    const cardId = document.getElementById('pay-cc-card-id').value;
    const paidAmount = parseFloat(document.getElementById('pay-cc-amount').value) || 0;
    const deductCash = document.getElementById('pay-cc-deduct-cash')?.checked;

    const card = (state.creditCards || []).find(c => c.id === cardId);
    if (!card || paidAmount <= 0) return;

    card.balance = Math.max(0, Math.round(((Number(card.balance) || 0) - paidAmount) * 100) / 100);
    persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);

    if (!state.netWorth) state.netWorth = {};
    state.netWorth.cards = state.creditCards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
    if (deductCash && (Number(state.netWorth.cash) || 0) > 0) {
        state.netWorth.cash = Math.max(0, Math.round(((Number(state.netWorth.cash) || 0) - paidAmount) * 100) / 100);
    }
    persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);

    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateNetWorthDisplay();
    if (state.activeView === 'dashboard') renderDashboard();

    const modalEl = document.getElementById('payCardBillModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    const sym = getCurrencySymbol();
    showToast(`Paid ${sym}${paidAmount.toLocaleString(getCurrencyLocale())} toward ${card.name}!`, "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/creditCards`).set(state.creditCards);
            await db.ref(`users/${state.user.uid}/net_worth`).update({
                cards: state.netWorth.cards,
                cash: state.netWorth.cash
            });
        } catch (err) {}
    }
}

// "Latte Factor" Calculator
function calculateLatteFactor() {
    const amountInput = document.getElementById('calc-amount');
    const freqInput = document.getElementById('calc-frequency');
    if (!amountInput || !freqInput) return;

    const amt = parseFloat(amountInput.value) || 0;
    const freq = freqInput.value;

    let monthly = 0;
    if (freq === 'daily') {
        monthly = amt * 30.416;
    } else if (freq === 'weekly') {
        monthly = amt * 4.333;
    } else {
        monthly = amt;
    }

    const yearly = monthly * 12;
    const r = 0.01; // 12% annual = 1% monthly
    const fv5 = monthly * (((Math.pow(1 + r, 60) - 1) / r) * (1 + r));
    const fv10 = monthly * (((Math.pow(1 + r, 120) - 1) / r) * (1 + r));

    document.getElementById('calc-res-monthly').textContent = `₹${monthly.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
    document.getElementById('calc-res-yearly').textContent = `₹${yearly.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
    document.getElementById('calc-res-5yr').textContent = `₹${fv5.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
    document.getElementById('calc-res-10yr').textContent = `₹${fv10.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function setLattePreset(amount, freq) {
    const amountInput = document.getElementById('calc-amount');
    const freqInput = document.getElementById('calc-frequency');
    if (amountInput) amountInput.value = amount;
    if (freqInput) freqInput.value = freq;
    calculateLatteFactor();
}

// Net Worth Tracker
function updateNetWorthDisplay() {
    const nw = state.netWorth || {};
    const totalAssets = (Number(nw.cash) || 0) + (Number(nw.stocks) || 0) + (Number(nw.epf) || 0) + (Number(nw.other) || 0);
    const totalDebts = (Number(nw.cards) || 0) + (Number(nw.personal) || 0) + (Number(nw.vehicle) || 0) + (Number(nw.home) || 0);
    const netWorth = totalAssets - totalDebts;

    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();

    const navPill = document.getElementById('nav-networth-val');
    if (navPill) navPill.textContent = `${sym}${netWorth.toLocaleString(loc, { maximumFractionDigits: 0 })}`;
    const drawerNW = document.getElementById('drawer-networth-val');
    if (drawerNW) drawerNW.textContent = `${sym}${netWorth.toLocaleString(loc, { maximumFractionDigits: 0 })}`;

    const repNW = document.getElementById('rep-networth-display');
    const repAssets = document.getElementById('rep-assets-display');
    const repDebts = document.getElementById('rep-liabilities-display');

    if (repNW) repNW.textContent = `${sym}${netWorth.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    if (repAssets) repAssets.textContent = `${sym}${totalAssets.toLocaleString(loc)}`;
    if (repDebts) repDebts.textContent = `${sym}${totalDebts.toLocaleString(loc)}`;
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

function showNetWorthModal() {
    const nw = state.netWorth || {};
    document.getElementById('nw-asset-cash').value = nw.cash || '';
    document.getElementById('nw-asset-stocks').value = nw.stocks || '';
    document.getElementById('nw-asset-epf').value = nw.epf || '';
    document.getElementById('nw-asset-other').value = nw.other || '';
    document.getElementById('nw-debt-cards').value = nw.cards || '';
    document.getElementById('nw-debt-personal').value = nw.personal || '';
    document.getElementById('nw-debt-vehicle').value = nw.vehicle || '';
    document.getElementById('nw-debt-home').value = nw.home || '';

    const modalEl = document.getElementById('netWorthModal');
    if (modalEl) new bootstrap.Modal(modalEl).show();
}

async function handleSaveNetWorth(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();

    const updatedNW = {
        cash: parseFloat(document.getElementById('nw-asset-cash').value) || 0,
        stocks: parseFloat(document.getElementById('nw-asset-stocks').value) || 0,
        epf: parseFloat(document.getElementById('nw-asset-epf').value) || 0,
        other: parseFloat(document.getElementById('nw-asset-other').value) || 0,
        cards: parseFloat(document.getElementById('nw-debt-cards').value) || 0,
        personal: parseFloat(document.getElementById('nw-debt-personal').value) || 0,
        vehicle: parseFloat(document.getElementById('nw-debt-vehicle').value) || 0,
        home: parseFloat(document.getElementById('nw-debt-home').value) || 0,
        updatedAt: new Date().toISOString()
    };

    state.netWorth = updatedNW;
    persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);

    const modalEl = document.getElementById('netWorthModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    updateNetWorthDisplay();
    showToast("Net Worth saved!", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/net_worth`).set(updatedNW);
        } catch (err) {
            console.warn("Cloud net worth save failed:", err);
        }
    }
}

// Category Budgets on Dashboard
function renderCategoryBudgets(currentMonthTotals = null) {
    const container = document.getElementById('dash-category-budgets');
    if (!container) return;

    // Compute current month totals & credit card split
    let totals = currentMonthTotals;
    const ccCategoryTotals = {};
    const nowBud = new Date();
    const selBud = state.selectedMonth || { month: nowBud.getMonth(), year: nowBud.getFullYear() };
    getActiveExpenses().forEach(exp => {
        const d = parseLocalDate(exp.date);
        if (d.getMonth() === selBud.month && d.getFullYear() === selBud.year) {
            if (!currentMonthTotals) {
                if (!totals) totals = {};
                totals[exp.category] = (totals[exp.category] || 0) + (Number(exp.amount) || 0);
            }
            if (exp.payment_method === 'credit_card') {
                ccCategoryTotals[exp.category] = (ccCategoryTotals[exp.category] || 0) + (Number(exp.amount) || 0);
            }
        }
    });
    if (!totals) totals = {};

    // Collect every category (all default + custom + any extra keys from budgets/expenses)
    const allCats = getAllCategories();
    const seen = new Set();
    const items = [];

    allCats.forEach(c => {
        if (!seen.has(c.name)) {
            seen.add(c.name);
            items.push({ name: c.name, emoji: c.emoji || '' });
        }
    });
    const activeBudgets = getActiveBudgets();
    Object.keys(activeBudgets).forEach(name => {
        if (!seen.has(name)) {
            seen.add(name);
            items.push({ name, emoji: getCategoryMeta(name).emoji || '' });
        }
    });
    Object.keys(totals).forEach(name => {
        if (!seen.has(name)) {
            seen.add(name);
            items.push({ name, emoji: getCategoryMeta(name).emoji || '' });
        }
    });

    if (items.length === 0) {
        container.innerHTML = `<div class="col-12 text-center text-muted py-2 small">No categories found.</div>`;
        return;
    }

    // Sort: categories with limits or spending first, then remaining categories
    items.sort((a, b) => {
        const limA = Number(activeBudgets[a.name]) || 0;
        const limB = Number(activeBudgets[b.name]) || 0;
        const spA = Number(totals[a.name]) || 0;
        const spB = Number(totals[b.name]) || 0;
        const activeA = (limA > 0 || spA > 0) ? 1 : 0;
        const activeB = (limB > 0 || spB > 0) ? 1 : 0;
        if (activeA !== activeB) return activeB - activeA;
        if (limA > 0 && limB === 0) return -1;
        if (limB > 0 && limA === 0) return 1;
        return spB - spA;
    });

    container.innerHTML = items.map(item => {
        const cat = item.name;
        const limit = Number(activeBudgets[cat]) || 0;
        const spent = Number(totals[cat]) || 0;
        const pct = limit > 0 ? Math.min((spent / limit) * 100, 100) : 0;
        const isExceeded = spent > limit && limit > 0;

        let barClass = 'bg-success';
        if (pct > 75) barClass = 'bg-warning';
        if (pct >= 90 || isExceeded) barClass = 'bg-danger';

        const metaEmoji = item.emoji || getCategoryMeta(cat).emoji || '🏷️';
        const sym = getCurrencySymbol();
        const loc = getCurrencyLocale();
        const ccSpent = Number(ccCategoryTotals[cat]) || 0;
        const rawPct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
        const statusPill = limit > 0
            ? (isExceeded
                ? `<span class="badge bg-danger-subtle text-danger rounded-pill" style="font-size: 0.62rem;">${rawPct}%</span>`
                : (pct > 75
                    ? `<span class="badge bg-warning-subtle text-warning-emphasis rounded-pill" style="font-size: 0.62rem;">${rawPct}%</span>`
                    : `<span class="badge bg-success-subtle text-success rounded-pill" style="font-size: 0.62rem;">${rawPct}%</span>`))
            : `<span class="badge bg-body-secondary text-primary rounded-pill" style="font-size: 0.6rem;">+ Limit</span>`;

        return `
            <div class="cat-spend-card p-2 px-3 d-flex flex-column justify-content-between" onclick="navigate('settings'); switchSettingsTab('budgets');" title="Tap to edit limit for ${escapeHtml(cat)}">
                <div class="d-flex align-items-center justify-content-between gap-2 mb-1">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                        <span class="cat-spend-icon">${metaEmoji}</span>
                        <span class="fw-bold text-truncate" style="font-size: 0.78rem;">${escapeHtml(cat)}</span>
                    </div>
                    ${statusPill}
                </div>

                <div class="d-flex align-items-baseline justify-content-between gap-1 mb-1">
                    <div class="text-truncate">
                        <span class="fw-bold small cat-budget-amt">${sym}${spent.toLocaleString(loc)}</span>
                        ${limit > 0 ? `<span class="text-muted" style="font-size: 0.68rem;">/ ${sym}${limit.toLocaleString(loc)}</span>` : ''}
                    </div>
                    ${ccSpent > 0 ? `<span class="text-danger fw-semibold flex-shrink-0" style="font-size: 0.62rem;">💳 ${sym}${ccSpent.toLocaleString(loc)}</span>` : ''}
                </div>

                ${limit > 0 ? `
                    <div class="progress rounded-pill" style="height: 4px;">
                        <div class="progress-bar rounded-pill ${barClass}" style="width: ${pct}%"></div>
                    </div>
                ` : `
                    <div class="text-muted" style="font-size: 0.62rem;">Tap to set limit</div>
                `}
            </div>
        `;
    }).join('');
}

// Subscriptions List on Dashboard
function renderSubscriptions() {
    const container = document.getElementById('dash-subscriptions-list');
    const totalEl = document.getElementById('dash-sub-total');
    if (!container) return;

    const subs = state.subscriptions || [];
    const totalCommitment = subs.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
    if (totalEl) totalEl.textContent = `₹${totalCommitment.toLocaleString('en-IN')}`;

    if (subs.length === 0) {
        container.innerHTML = `
            <div class="col-12 text-center text-muted py-2 small">
                No recurring subscriptions saved yet. Track Netflix, WiFi, Rent, and Gym with 1-click expense logging.
            </div>
        `;
        return;
    }

    const now = new Date();
    const todayDate = now.getDate();
    const curMonth = now.getMonth();
    const curYear = now.getFullYear();

    container.innerHTML = subs.map(sub => {
        const dueDay = Number(sub.due_day) || 1;
        const daysLeft = dueDay >= todayDate ? dueDay - todayDate : (30 - todayDate + dueDay);
        const isPaidThisMonth = (state.expenses || []).some(exp => {
            const d = parseLocalDate(exp.date);
            return d.getMonth() === curMonth &&
                d.getFullYear() === curYear &&
                (exp.description || '').toLowerCase().includes((sub.name || '').toLowerCase());
        });

        return `
            <div class="col-md-6">
                <div class="p-2 border rounded d-flex justify-content-between align-items-center bg-white">
                    <div class="min-w-0">
                        <div class="fw-bold small text-truncate">
                            ${escapeHtml(sub.name)}
                            ${isPaidThisMonth ? '<span class="badge bg-success-subtle text-success border border-success-subtle ms-1" style="font-size: 0.62rem;">Paid ✓</span>' : ''}
                        </div>
                        <div class="text-muted" style="font-size: 0.75rem;">₹${Number(sub.amount).toLocaleString('en-IN')} • Day ${dueDay} (${daysLeft}d left)</div>
                    </div>
                    <div class="d-flex gap-1 flex-shrink-0 ms-2">
                        <button class="btn ${isPaidThisMonth ? 'btn-outline-secondary' : 'btn-outline-success'} btn-sm py-0 px-2" style="font-size: 0.75rem;" onclick="logSubscriptionExpense('${sub.id}')">
                            <i class="bi bi-check2"></i> ${isPaidThisMonth ? 'Log Again' : 'Log'}
                        </button>
                        <button class="btn btn-link text-danger btn-sm p-0 ms-1" onclick="deleteSubscription('${sub.id}')">
                            <i class="bi bi-x-lg"></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function showAddSubscriptionModal() {
    const modalEl = document.getElementById('subscriptionModal');
    if (modalEl) new bootstrap.Modal(modalEl).show();
}

async function handleSaveSubscription(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();

    const name = document.getElementById('sub-name').value.trim();
    const amount = parseFloat(document.getElementById('sub-amount').value);
    const dueDay = parseInt(document.getElementById('sub-due-day').value);
    const category = document.getElementById('sub-category').value;

    if (!name || isNaN(amount) || amount <= 0) {
        showToast("Please enter valid subscription details.", "warning");
        return;
    }

    const id = 'sub_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    const subItem = {
        id,
        name,
        amount,
        due_day: dueDay,
        category,
        createdAt: new Date().toISOString()
    };

    state.subscriptions.push(subItem);
    persistLocalData(STORAGE_KEYS.SUBSCRIPTIONS, state.subscriptions);

    const modalEl = document.getElementById('subscriptionModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    document.getElementById('sub-name').value = '';
    document.getElementById('sub-amount').value = '';
    renderSubscriptions();
    showToast("Subscription added successfully!", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/subscriptions/${id}`).set(subItem);
        } catch (err) {
            console.warn("Cloud subscription save failed:", err);
        }
    }
}

function logSubscriptionExpense(id) {
    const sub = state.subscriptions.find(s => s.id === id);
    if (!sub) return;

    quickAddExpense(sub.amount, sub.category || 'Bills', 'wanted', `${sub.name} (Recurring Subscription)`);
}

function deleteSubscription(id) {
    if (!confirm("Remove this recurring subscription?")) return;
    if (!state.user) state.user = getOrCreateGuestUser();

    const idx = state.subscriptions.findIndex(s => s.id === id);
    if (idx !== -1) {
        state.subscriptions.splice(idx, 1);
        persistLocalData(STORAGE_KEYS.SUBSCRIPTIONS, state.subscriptions);
    }

    renderSubscriptions();
    showToast("Subscription removed.", "info");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        db.ref(`users/${state.user.uid}/subscriptions/${id}`).remove()
            .catch(err => console.warn("Cloud subscription remove failed:", err));
    }
}

// ==========================================
// AI Financial Advisor & Spending Analyst Engine
// ==========================================

let sharedFirebaseGeminiKey = '';
let sharedGeminiListenerBound = false;

function initSharedGeminiKeyListener() {
    if (!isFirebaseReady || !db || sharedGeminiListenerBound) return;
    sharedGeminiListenerBound = true;
    try {
        db.ref('app_config/gemini_key').on('value', snapshot => {
            const val = snapshot.val();
            if (typeof val === 'string' && val.trim()) {
                sharedFirebaseGeminiKey = val.trim();
                initGeminiSettingsUI();
                renderAiStatusBanner();
            } else {
                sharedFirebaseGeminiKey = '';
                initGeminiSettingsUI();
                renderAiStatusBanner();
            }
        }, err => {
            // Re-allow binding after user authenticates if public read is restricted by RTDB rules
            sharedGeminiListenerBound = false;
        });
    } catch (e) {
        sharedGeminiListenerBound = false;
    }
}

function getPersonalGeminiApiKey() {
    return (localStorage.getItem(STORAGE_KEYS.GEMINI_KEY) || '').trim();
}

function getGeminiApiKey() {
    const isLoggedIn = Boolean(state.user && !state.user.isGuest);
    if (isLoggedIn) {
        return sharedFirebaseGeminiKey || getPersonalGeminiApiKey() || '';
    }
    return getPersonalGeminiApiKey();
}

function hasLiveAiAccess() {
    const isLoggedIn = Boolean(state.user && !state.user.isGuest);
    return isLoggedIn || Boolean(getPersonalGeminiApiKey());
}

function setGeminiApiKey(key) {
    if (key) {
        localStorage.setItem(STORAGE_KEYS.GEMINI_KEY, key.trim());
    } else {
        localStorage.removeItem(STORAGE_KEYS.GEMINI_KEY);
    }
    initGeminiSettingsUI();
    renderAiStatusBanner();
}

function toggleKeyVisibility(inputId) {
    const input = document.getElementById(inputId);
    const icon = document.getElementById('toggle-key-icon');
    if (!input) return;
    if (input.type === 'password') {
        input.type = 'text';
        if (icon) icon.className = 'bi bi-eye-slash';
    } else {
        input.type = 'password';
        if (icon) icon.className = 'bi bi-eye';
    }
}

async function handleSaveGeminiKey(e) {
    e.preventDefault();
    const keyInput = document.getElementById('settings-gemini-key');
    const key = keyInput ? keyInput.value.trim() : '';
    discoveredGeminiModel = null;
    lastUsedGeminiModel = null;
    try { localStorage.removeItem(STORAGE_KEYS.GEMINI_MODEL); } catch (e) {}
    setGeminiApiKey(key);
    if (!key) {
        showToast("Key cleared. Using built-in local AI.", "info");
        return;
    }
    showToast("Connecting to Google Gemini...", "info");
    try {
        const model = await discoverAvailableGeminiModel(key);
        if (model) {
            discoveredGeminiModel = model;
            lastUsedGeminiModel = model;
            try { localStorage.setItem(STORAGE_KEYS.GEMINI_MODEL, model); } catch (e) {}
            initGeminiSettingsUI();
            renderAiStatusBanner();
            showToast(`Gemini Live connected (${model})!`, "success");
        } else {
            showToast("Key saved, but no active Gemini model responded. Check key permissions.", "warning");
        }
    } catch (err) {
        showToast(`Key saved, notice: ${err.message}`, "warning");
    }
}

function handleRemoveGeminiKey() {
    setGeminiApiKey('');
    discoveredGeminiModel = null;
    lastUsedGeminiModel = null;
    try { localStorage.removeItem(STORAGE_KEYS.GEMINI_MODEL); } catch (e) {}
    const keyInput = document.getElementById('settings-gemini-key');
    if (keyInput) keyInput.value = '';
    initGeminiSettingsUI();
    renderAiStatusBanner();
    showToast("Gemini key removed. Reverted to built-in AI.", "info");
}

function initGeminiSettingsUI() {
    const isLoggedIn = Boolean(state.user && !state.user.isGuest);
    const personalKey = getPersonalGeminiApiKey();
    const hasAi = hasLiveAiAccess();
    const keyInput = document.getElementById('settings-gemini-key');
    const statusBadge = document.getElementById('settings-gemini-status');
    const removeBtn = document.getElementById('btn-remove-gemini-key');
    const formWrap = document.getElementById('settings-gemini-form-wrap');
    const descEl = document.getElementById('settings-gemini-desc');
    const activeModel = discoveredGeminiModel || localStorage.getItem(STORAGE_KEYS.GEMINI_MODEL) || '';

    if (formWrap) {
        formWrap.classList.toggle('d-none', isLoggedIn);
    }
    if (descEl) {
        if (isLoggedIn) {
            descEl.innerHTML = '<strong>Gemini Live AI &amp; Camera Receipt Vision</strong> are enabled for your signed-in account via secure server proxy.';
        } else {
            descEl.innerHTML = '<strong>Built-in AI</strong> works automatically offline &amp; online with zero setup. Sign in or add your own Google Gemini API key below to unlock <strong>Live AI &amp; Camera Receipt Vision</strong>.';
        }
    }

    if (keyInput) keyInput.value = personalKey || '';
    if (statusBadge) {
        if (hasAi) {
            const modeLabel = isLoggedIn ? ' • Account Enabled' : '';
            statusBadge.className = 'badge bg-success-subtle text-success border border-success-subtle small';
            statusBadge.innerHTML = `<i class="bi bi-stars me-1"></i>Gemini Live Active${activeModel ? ` (${activeModel})` : ''}${modeLabel}`;
        } else {
            statusBadge.className = 'badge bg-primary-subtle text-primary border border-primary-subtle small';
            statusBadge.innerHTML = '<i class="bi bi-cpu me-1"></i>Built-in AI Active';
        }
    }
    if (removeBtn) {
        removeBtn.classList.toggle('d-none', !personalKey);
    }
}

function renderAiStatusBanner() {
    const hasAi = hasLiveAiAccess();
    const activeModel = discoveredGeminiModel || localStorage.getItem(STORAGE_KEYS.GEMINI_MODEL) || 'gemini-2.5-flash-lite';
    const diagBadge = document.getElementById('ai-diag-engine-badge');
    const chatBadge = document.getElementById('ai-chat-engine-badge');

    if (diagBadge) {
        if (hasAi) {
            diagBadge.className = 'badge bg-white bg-opacity-20 text-white border border-white-50 small';
            diagBadge.innerHTML = `<i class="bi bi-stars me-1"></i>Gemini Live (${activeModel})`;
        } else {
            diagBadge.className = 'badge bg-white bg-opacity-20 text-white border border-white-50 small';
            diagBadge.innerHTML = '<i class="bi bi-cpu me-1"></i>Built-in AI';
        }
    }
    if (chatBadge) {
        if (hasAi) {
            chatBadge.className = 'badge bg-success-subtle text-success border border-success-subtle small';
            chatBadge.innerHTML = `<i class="bi bi-stars me-1"></i>Gemini Live (${activeModel})`;
        } else {
            chatBadge.className = 'badge bg-body-tertiary text-muted border small';
            chatBadge.innerHTML = '<i class="bi bi-cpu me-1"></i>Built-in AI';
        }
    }
}

function buildFinancialContextPayload() {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    let monthlyExpenses = 0;
    let monthlyNeeds = 0;
    let monthlyWants = 0;
    let monthlyInvestments = 0;
    let weekendSpend = 0;
    let weekdaySpend = 0;
    const catTotals = {};
    const catWantsTotals = {};
    const merchantMap = {};

    (state.expenses || []).forEach(exp => {
        const d = parseLocalDate(exp.date);
        if (d.getMonth() === currentMonth && d.getFullYear() === currentYear) {
            const amt = Number(exp.amount) || 0;
            monthlyExpenses += amt;
            catTotals[exp.category] = (catTotals[exp.category] || 0) + amt;

            const rawLabel = (exp.description || exp.category || 'Expense').trim();
            const key = rawLabel.toLowerCase();
            if (!merchantMap[key]) {
                merchantMap[key] = { name: rawLabel, category: exp.category, count: 0, total: 0, unwantedTotal: 0 };
            }
            merchantMap[key].count += 1;
            merchantMap[key].total += amt;

            if (exp.category === 'Investments') {
                monthlyInvestments += amt;
            } else if (exp.expense_type === 'unwanted') {
                monthlyWants += amt;
                catWantsTotals[exp.category] = (catWantsTotals[exp.category] || 0) + amt;
                merchantMap[key].unwantedTotal += amt;
            } else {
                monthlyNeeds += amt;
            }

            const day = d.getDay();
            if (day === 0 || day === 6) weekendSpend += amt;
            else weekdaySpend += amt;
        }
    });

    const topCategories = Object.entries(catTotals)
        .filter(([cat]) => cat !== 'Investments')
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([category, total]) => ({ category, total, unwanted: catWantsTotals[category] || 0 }));

    const topUnwantedCategories = Object.entries(catWantsTotals)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([category, total]) => ({ category, total }));

    const topMerchants = Object.values(merchantMap)
        .filter(m => m.category !== 'Investments')
        .sort((a, b) => (b.unwantedTotal - a.unwantedTotal) || (b.total - a.total))
        .slice(0, 5);

    const income = getTotalMonthlyIncome(currentMonth, currentYear);
    const savings = income - monthlyExpenses;
    const emergencyFund = Number(state.profile.emergency_fund_balance) || 0;
    const nw = state.netWorth || {};
    const totalAssets = (Number(nw.cash) || 0) + (Number(nw.stocks) || 0) + (Number(nw.epf) || 0) + (Number(nw.other) || 0);
    const totalDebts = (Number(nw.cards) || 0) + (Number(nw.personal) || 0) + (Number(nw.vehicle) || 0) + (Number(nw.home) || 0);
    const creditCardDebt = Number(nw.cards) || 0;

    return {
        income,
        monthlyExpenses,
        monthlyNeeds,
        monthlyWants,
        monthlyInvestments,
        savings,
        savingsRate: income > 0 ? (((savings + monthlyInvestments) / income) * 100) : 0,
        weekendSpend,
        weekdaySpend,
        weekendPct: (weekendSpend + weekdaySpend) > 0 ? Math.round((weekendSpend / (weekendSpend + weekdaySpend)) * 100) : 0,
        catTotals,
        topCategories,
        topUnwantedCategories,
        topMerchants,
        budgets: state.budgets || {},
        goal: state.goal || {},
        emergencyFund,
        totalAssets,
        totalDebts,
        creditCardDebt,
        savedByWishlistControl: Number(state.profile.saved_by_control) || 0,
        wishlistCoolingCount: (state.wishlist || []).filter(w => w.status === 'cooling').length,
        subscriptionCount: (state.subscriptions || []).length,
        totalSubscriptions: (state.subscriptions || []).reduce((sum, s) => sum + (Number(s.amount) || 0), 0)
    };
}

const DISCONTINUED_GEMINI_MODELS = ['gemini-1.0', 'gemini-1.5'];

let rawStoredModel = null;
try {
    rawStoredModel = localStorage.getItem(STORAGE_KEYS.GEMINI_MODEL) || null;
    if (rawStoredModel && DISCONTINUED_GEMINI_MODELS.some(d => rawStoredModel.includes(d))) {
        localStorage.removeItem(STORAGE_KEYS.GEMINI_MODEL);
        rawStoredModel = null;
    }
} catch (e) {}

let discoveredGeminiModel = rawStoredModel;
let lastUsedGeminiModel = discoveredGeminiModel;

async function discoverAvailableGeminiModels(apiKey) {
    if (!apiKey) return [];
    try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
        if (!res.ok) return [];
        const data = await res.json().catch(() => ({}));
        const valid = (data.models || [])
            .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
            .map(m => m.name.replace(/^models\//, ''));

        // Exclude discontinued / blocked models
        const active = valid.filter(m => !DISCONTINUED_GEMINI_MODELS.some(d => m.includes(d)));

        const priorityOrder = [
            'gemini-3.5-flash-lite',
            'gemini-flash-lite-latest',
            'gemini-3.1-flash-lite',
            'gemini-3-flash-preview',
            'gemini-4-hydrogen',
            'gemini-3.8-flash',
            'gemini-flash-latest'
        ];

        const sorted = [];
        for (const p of priorityOrder) {
            if (active.includes(p) && !sorted.includes(p)) sorted.push(p);
        }
        for (const m of active) {
            if (m.includes('flash') && !sorted.includes(m)) sorted.push(m);
        }
        for (const m of active) {
            if (!sorted.includes(m)) sorted.push(m);
        }
        return sorted;
    } catch (e) {
        console.warn("Model discovery error:", e);
        return [];
    }
}

async function discoverAvailableGeminiModel(apiKey) {
    const list = await discoverAvailableGeminiModels(apiKey);
    return list.length > 0 ? list[0] : null;
}

function getApiBaseUrl() {
    const raw = window.SPENDWISE_API_BASE || localStorage.getItem('spendwise_api_base') || '';
    return String(raw).replace(/\/+$/, '');
}

async function callGeminiAPI(systemPrompt, userQuery, extraParts = []) {
    const parts = [
        { text: `${systemPrompt}\n\nUser Question:\n${userQuery}` },
        ...extraParts
    ];

    // 1. Secure Serverless Proxy for Signed-In Users (/api/gemini using server Environment Variables)
    const isLoggedIn = Boolean(typeof auth !== 'undefined' && auth && auth.currentUser && state.user && !state.user.isGuest);
    let proxyFailureMessage = '';
    if (isLoggedIn) {
        try {
            const idToken = await auth.currentUser.getIdToken();
            const proxyRes = await fetch(`${getApiBaseUrl()}/api/gemini`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${idToken}`
                },
                body: JSON.stringify({ parts })
            });
            if (proxyRes.ok) {
                const data = await proxyRes.json();
                if (data.text) {
                    if (data.model) {
                        discoveredGeminiModel = data.model;
                        lastUsedGeminiModel = data.model;
                        try { localStorage.setItem(STORAGE_KEYS.GEMINI_MODEL, data.model); } catch (e) {}
                        renderAiStatusBanner();
                    }
                    return data.text;
                }
            } else {
                const errJson = await proxyRes.json().catch(() => ({}));
                if (proxyRes.status === 401 || proxyRes.status === 403) {
                    throw new Error(errJson.error?.message || 'Sign in or Pro plan required for Live AI.');
                }
                if (proxyRes.status === 404 || proxyRes.status === 405) {
                    proxyFailureMessage = 'Live AI endpoint (/api/gemini) not available on this host.';
                } else {
                    proxyFailureMessage = errJson.error?.message || `Live AI proxy error (${proxyRes.status}).`;
                }
            }
        } catch (proxyErr) {
            const msg = (proxyErr.message || '').toLowerCase();
            if (msg.includes('pro plan') || msg.includes('sign in')) throw proxyErr;
            if (!proxyFailureMessage) proxyFailureMessage = proxyErr.message || 'Live AI proxy unreachable.';
        }
    }

    // 2. Direct Client Call (Guest user's own key, or local dev fallback if Firebase shared key exists)
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
        throw new Error(proxyFailureMessage || "No Gemini API key configured.");
    }

    const defaultFastModels = [
        'gemini-3.5-flash-lite',
        'gemini-flash-lite-latest',
        'gemini-3.1-flash-lite',
        'gemini-3-flash-preview',
        'gemini-4-hydrogen',
        'gemini-3.8-flash',
        'gemini-flash-latest'
    ];

    let candidateModels = [];
    if (discoveredGeminiModel && !DISCONTINUED_GEMINI_MODELS.some(d => discoveredGeminiModel.includes(d))) {
        candidateModels.push(discoveredGeminiModel);
    }
    for (const m of defaultFastModels) {
        if (!candidateModels.includes(m) && !DISCONTINUED_GEMINI_MODELS.some(d => m.includes(d))) {
            candidateModels.push(m);
        }
    }

    const payload = {
        contents: [
            {
                role: "user",
                parts
            }
        ],
        generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 2048
        }
    };

    const tryModel = async (model) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            const errJson = await res.json().catch(() => ({}));
            const err = new Error(errJson.error?.message || `API error ${res.status}`);
            err.status = res.status;
            throw err;
        }
        const data = await res.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const textPart = parts.map(p => p.text || '').join('').trim();
        if (!textPart) throw new Error(`Empty response from ${model}.`);
        return textPart;
    };

    let lastError = null;
    const attempted = new Set();

    for (const model of candidateModels) {
        attempted.add(model);
        try {
            const out = await tryModel(model);
            discoveredGeminiModel = model;
            lastUsedGeminiModel = model;
            try { localStorage.setItem(STORAGE_KEYS.GEMINI_MODEL, model); } catch (e) {}
            renderAiStatusBanner();
            return out;
        } catch (err) {
            lastError = err;
            const msgLower = (err.message || '').toLowerCase();
            // Fail fast only on invalid key / auth errors (401/403 or explicit API key error)
            if (err.status === 401 || err.status === 403 || msgLower.includes('api key not valid')) {
                throw err;
            }
        }
    }

    // Dynamic discovery fallback: query /v1beta/models to find any active model not yet attempted
    const discoveredList = await discoverAvailableGeminiModels(apiKey);
    for (const model of discoveredList) {
        if (attempted.has(model)) continue;
        attempted.add(model);
        try {
            const out = await tryModel(model);
            discoveredGeminiModel = model;
            lastUsedGeminiModel = model;
            try { localStorage.setItem(STORAGE_KEYS.GEMINI_MODEL, model); } catch (e) {}
            renderAiStatusBanner();
            return out;
        } catch (err) {
            lastError = err;
            const msgLower = (err.message || '').toLowerCase();
            if (err.status === 401 || err.status === 403 || msgLower.includes('api key not valid')) {
                throw err;
            }
        }
    }

    throw lastError || new Error("No supported Gemini model responded.");
}

function formatAiResponseHtml(text) {
    if (!text) return '';
    let html = escapeHtml(text)
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        .replace(/^[\*\-]\s+(.*)$/gm, '<li class="mb-1">$1</li>')
        .replace(/(<li.*<\/li>)/s, '<ul class="ps-3 mb-2">$1</ul>')
        .replace(/\n\n/g, '<br><br>')
        .replace(/\n/g, '<br>');
    return html;
}

function compressImageForGemini(file, maxWidth = 1024, quality = 0.82) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Failed to read image file."));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error("Unsupported image format."));
            img.onload = () => {
                let width = img.width;
                let height = img.height;
                if (width > maxWidth) {
                    height = Math.round((height * maxWidth) / width);
                    width = maxWidth;
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                const dataUrl = canvas.toDataURL('image/jpeg', quality);
                const base64 = dataUrl.split(',')[1];
                resolve({ base64, mimeType: 'image/jpeg' });
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

let receiptCameraStream = null;

function stopReceiptCameraStream() {
    if (receiptCameraStream) {
        receiptCameraStream.getTracks().forEach(track => {
            try { track.stop(); } catch (e) {}
        });
        receiptCameraStream = null;
    }
    const videoEl = document.getElementById('receipt-camera-video');
    if (videoEl) videoEl.srcObject = null;
}

async function openReceiptCameraModal() {
    if (!hasLiveAiAccess()) {
        showToast("Sign in or add your Gemini API key in Settings -> AI & Guardrails to scan receipts.", "warning");
        return;
    }
    if (!navigator.onLine) {
        showToast("Receipt scanning requires an internet connection.", "warning");
        return;
    }

    const modalEl = document.getElementById('receiptCameraModal');
    if (!modalEl) return;

    if (!modalEl.dataset.boundClose) {
        modalEl.addEventListener('hidden.bs.modal', stopReceiptCameraStream);
        modalEl.dataset.boundClose = '1';
    }

    const promptWrap = document.getElementById('camera-permission-prompt');
    const viewWrap = document.getElementById('camera-viewfinder-wrap');
    const msgEl = document.getElementById('camera-permission-msg');
    if (promptWrap) promptWrap.classList.remove('d-none');
    if (viewWrap) viewWrap.classList.add('d-none');
    if (msgEl) msgEl.textContent = 'Please allow camera access when prompted so we can scan your receipt or bill.';

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }

    await requestCameraAccess();
}

async function requestCameraAccess() {
    const promptWrap = document.getElementById('camera-permission-prompt');
    const viewWrap = document.getElementById('camera-viewfinder-wrap');
    const msgEl = document.getElementById('camera-permission-msg');
    const videoEl = document.getElementById('receipt-camera-video');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (msgEl) msgEl.innerHTML = '<span class="text-danger">Camera API requires HTTPS or localhost. Please use Gallery instead.</span>';
        return;
    }

    stopReceiptCameraStream();
    try {
        receiptCameraStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false
        });
        if (videoEl) {
            videoEl.srcObject = receiptCameraStream;
        }
        if (promptWrap) promptWrap.classList.add('d-none');
        if (viewWrap) viewWrap.classList.remove('d-none');
    } catch (err) {
        console.warn("Camera permission error:", err);
        if (promptWrap) promptWrap.classList.remove('d-none');
        if (viewWrap) viewWrap.classList.add('d-none');
        if (msgEl) {
            if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                msgEl.innerHTML = '<span class="text-danger fw-semibold">Camera permission was denied.</span><br>Allow camera access in your browser site settings and tap <strong>Allow Camera Access</strong>, or use <strong>Gallery</strong>.';
            } else {
                msgEl.innerHTML = `<span class="text-danger">Unable to open camera (${escapeHtml(err.message)}).</span> Please try <strong>Gallery</strong>.`;
            }
        }
    }
}

async function captureReceiptFromCamera() {
    const videoEl = document.getElementById('receipt-camera-video');
    if (!videoEl || !videoEl.videoWidth) {
        showToast("Camera is still initializing...", "info");
        return;
    }

    const maxWidth = 1024;
    let width = videoEl.videoWidth;
    let height = videoEl.videoHeight;
    if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(videoEl, 0, 0, width, height);
    const base64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];

    stopReceiptCameraStream();
    const modalEl = document.getElementById('receiptCameraModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    await scanReceiptImageBase64(base64, 'image/jpeg');
}

async function scanReceiptImageBase64(base64, mimeType) {
    const statusEl = document.getElementById('receipt-scan-status');
    const scanBtns = document.querySelectorAll('.scan-receipt-btn');
    const origStatus = statusEl ? statusEl.textContent : '';
    if (statusEl) statusEl.innerHTML = '<span class="text-primary fw-semibold">Reading receipt with Gemini Vision...</span>';
    scanBtns.forEach(b => b.classList.add('disabled'));

    try {
        const availableCats = getAllCategories().map(c => c.name).join(', ');
        const todayIso = new Date().toISOString().split('T')[0];

        const systemPrompt = `You are a receipt and UPI payment screenshot parser. Extract transaction details from the image and reply ONLY with valid JSON (no markdown fences, no commentary) using this exact schema:
{"amount": <number or null>, "date": "<YYYY-MM-DD or ${todayIso}>", "description": "<short merchant or item name>", "category": "<one of: ${availableCats}>", "expense_type": "<wanted or unwanted>"}`;

        const aiText = await callGeminiAPI(
            systemPrompt,
            "Extract the receipt details into JSON.",
            [{ inlineData: { mimeType, data: base64 } }]
        );

        const jsonMatch = aiText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error("Could not parse receipt fields.");
        const parsed = JSON.parse(jsonMatch[0]);

        if (parsed.amount && !isNaN(parseFloat(parsed.amount))) {
            document.getElementById('expense-amount').value = parseFloat(parsed.amount);
        }
        if (parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
            document.getElementById('expense-date').value = parsed.date;
        }
        if (parsed.description) {
            document.getElementById('expense-desc').value = String(parsed.description).slice(0, 80);
        }
        if (parsed.category) {
            const catSelect = document.getElementById('expense-category');
            const matchOpt = Array.from(catSelect.options).find(o => o.value.toLowerCase() === String(parsed.category).toLowerCase());
            if (matchOpt) {
                catSelect.value = matchOpt.value;
                handleCategorySelectChange(catSelect);
            }
        }
        if (parsed.expense_type === 'unwanted') {
            document.getElementById('type-unwanted').checked = true;
        } else {
            document.getElementById('type-wanted').checked = true;
        }

        triggerHaptic(15);
        if (statusEl) statusEl.innerHTML = `<span class="text-success fw-semibold"><i class="bi bi-check-circle me-1"></i>Scanned! Review &amp; tap Save.</span>`;
        showToast("Receipt scanned! Fields auto-filled.", "success");
    } catch (err) {
        console.warn("Receipt scan failed:", err);
        if (statusEl) statusEl.textContent = origStatus || 'Auto-fill amount, date & category with AI';
        showToast(`Receipt scan notice: ${err.message}`, "warning");
    } finally {
        scanBtns.forEach(b => b.classList.remove('disabled'));
    }
}

async function handleReceiptScan(event) {
    const input = event.target;
    const file = input && input.files && input.files[0];
    if (!file) return;

    if (!hasLiveAiAccess()) {
        showToast("Sign in or add your Gemini API key in Settings -> AI & Guardrails to scan receipts.", "warning");
        input.value = '';
        return;
    }
    if (!navigator.onLine) {
        showToast("Receipt scanning requires an internet connection.", "warning");
        input.value = '';
        return;
    }

    try {
        const { base64, mimeType } = await compressImageForGemini(file);
        await scanReceiptImageBase64(base64, mimeType);
    } catch (err) {
        showToast(`Receipt scan notice: ${err.message}`, "warning");
    } finally {
        input.value = '';
    }
}

async function runAiSpendingAudit() {
    const btn = document.getElementById('btn-run-ai-audit');
    const titleEl = document.getElementById('ai-diag-title');
    const summaryEl = document.getElementById('ai-diag-summary');

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Analyzing...';
    }

    const ctx = buildFinancialContextPayload();

    try {
        if (hasLiveAiAccess() && navigator.onLine) {
            const systemPrompt = `You are a certified personal financial doctor. Below is the user's monthly financial snapshot:
- Income: ₹${ctx.income}
- Monthly Expenses: ₹${ctx.monthlyExpenses} (Needs: ₹${ctx.monthlyNeeds}, Wants: ₹${ctx.monthlyWants}, Investments/Savings: ₹${ctx.monthlyInvestments})
- Net Savings: ₹${ctx.savings} (${ctx.savingsRate.toFixed(1)}% savings rate)
- Weekend Spending: ${ctx.weekendPct}% of total monthly expense
- Emergency Fund: ₹${ctx.emergencyFund}
- Net Worth: Assets ₹${ctx.totalAssets}, Debts ₹${ctx.totalDebts} (Credit Card: ₹${ctx.creditCardDebt})
- Category breakdown: ${JSON.stringify(ctx.catTotals)}
- Top Avoidable (Unwanted) Categories: ${JSON.stringify(ctx.topUnwantedCategories || [])}
- Top Frequent/High-Spend Items: ${JSON.stringify(ctx.topMerchants || [])}
- Active Subscriptions: ₹${ctx.totalSubscriptions}/mo
Provide:
1. One concise executive verdict sentence (Health status).
2. Specific "Where to Stop" items/categories with exact rupee numbers and "Where to Save" targets (3 priority bullets). Keep tone encouraging, practical, and sharp.`;

            const geminiResponse = await callGeminiAPI(systemPrompt, "Provide my comprehensive spending audit and optimization advice.");
            if (titleEl) {
                titleEl.className = "small fw-bold text-primary";
                titleEl.textContent = `AI Financial Health Audit (Gemini Live · ${lastUsedGeminiModel || 'Active'})`;
            }
            if (summaryEl) summaryEl.innerHTML = formatAiResponseHtml(geminiResponse);
            generateLocalAiSpendingAudit(ctx, true);
            updateAiHeroMetrics(ctx);
            renderAiActionPlan(ctx);
        } else {
            generateLocalAiSpendingAudit(ctx);
            updateAiHeroMetrics(ctx);
            renderAiActionPlan(ctx);
        }
    } catch (err) {
        console.warn("Gemini Live audit failed, using built-in AI:", err);
        generateLocalAiSpendingAudit(ctx);
        updateAiHeroMetrics(ctx);
        renderAiActionPlan(ctx);
        showToast("Using built-in AI advisor (Gemini API offline or invalid key).", "info");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="bi bi-magic me-1"></i>Scan &amp; Audit';
        }
    }
}

function generateLocalAiSpendingAudit(ctx, cardsOnly = false) {
    const titleEl = document.getElementById('ai-diag-title');
    const summaryEl = document.getElementById('ai-diag-summary');
    const container = document.getElementById('ai-insights-container');

    if (!cardsOnly) {
        let verdict = "Financial Health: Stable Baseline";
        let verdictClass = "text-success";
        let summaryText = "";

        if (ctx.income <= 0 && ctx.monthlyExpenses <= 0) {
            verdict = "Awaiting Financial Data";
            verdictClass = "text-muted";
            summaryText = "Add your monthly income in Settings and log a few daily transactions to unlock real-time AI spending audits.";
        } else if (ctx.monthlyExpenses > (ctx.income > 0 ? ctx.income : 0) && ctx.income > 0) {
            verdict = "Caution: Deficit Spending Detected ⚠️";
            verdictClass = "text-danger";
            summaryText = `Your monthly spending (₹${ctx.monthlyExpenses.toLocaleString('en-IN')}) exceeds your income by ₹${(ctx.monthlyExpenses - ctx.income).toLocaleString('en-IN')}. Immediate spending freeze on non-essentials recommended.`;
        } else if (ctx.savingsRate >= 25 && ctx.creditCardDebt === 0) {
            verdict = "Fortress Cashflow: Exceptional Discipline 🏆";
            verdictClass = "text-success";
            summaryText = `Outstanding performance! You are saving ${ctx.savingsRate.toFixed(1)}% of your income with zero high-interest credit card debt. Maintain disciplined SIP allocations.`;
        } else if (ctx.weekendPct >= 45) {
            verdict = "Weekend Leakage Alert ⚠️";
            verdictClass = "text-warning";
            summaryText = `${ctx.weekendPct}% of your monthly expenses occur on Saturdays & Sundays. Discretionary outings and food delivery are eroding your savings velocity.`;
        } else {
            verdict = `Balanced Momentum: Saving ${ctx.savingsRate.toFixed(1)}%`;
            verdictClass = "text-primary";
            summaryText = `Your essential needs are controlled. Focus on capping avoidable impulse buys and building 6 months of emergency runway.`;
        }

        if (titleEl) {
            titleEl.className = `small fw-bold ${verdictClass}`;
            titleEl.textContent = verdict;
        }
        if (summaryEl) {
            summaryEl.textContent = summaryText;
        }
    }

    // Render Dynamic Insight Cards
    if (container) {
        const cards = [];

        // Card A: 50/30/20 Balance Advice
        const wantsRatio = ctx.income > 0 ? (ctx.monthlyWants / ctx.income) * 100 : 0;
        if (wantsRatio > 30) {
            const excessWants = Math.max(0, ctx.monthlyWants - (ctx.income * 0.3));
            cards.push(`
                <div class="col-md-6">
                    <div class="p-2 border border-warning rounded-3 bg-white h-100">
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <span class="badge bg-warning text-dark"><i class="bi bi-pie-chart me-1"></i>50/30/20 Alert</span>
                            <strong class="small text-dark">Wants Exceed 30%</strong>
                        </div>
                        <div class="small text-muted" style="font-size: 0.75rem;">
                            Non-essential discretionary items account for ${wantsRatio.toFixed(1)}% of income (₹${excessWants.toLocaleString('en-IN', { maximumFractionDigits: 0 })} above target). Redirect these to SIP or Emergency funds.
                        </div>
                    </div>
                </div>
            `);
        } else {
            cards.push(`
                <div class="col-md-6">
                    <div class="p-2 border border-success rounded-3 bg-white h-100">
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <span class="badge bg-success"><i class="bi bi-shield-check me-1"></i>Healthy Needs Split</span>
                            <strong class="small text-dark">50/30/20 in Good Standing</strong>
                        </div>
                        <div class="small text-muted" style="font-size: 0.75rem;">
                            Wants are within healthy limits (${wantsRatio.toFixed(1)}% vs 30% cap). Great disciplined impulse control!
                        </div>
                    </div>
                </div>
            `);
        }

        // Card B: Credit Card Debt vs Gold / Investments Strategy
        if (ctx.creditCardDebt > 0) {
            cards.push(`
                <div class="col-md-6">
                    <div class="p-2 border border-danger rounded-3 bg-white h-100">
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <span class="badge bg-danger"><i class="bi bi-credit-card me-1"></i>Debt Priority</span>
                            <strong class="small text-dark">Clear Credit Card Dues First</strong>
                        </div>
                        <div class="small text-muted" style="font-size: 0.75rem;">
                            Credit card interest charges ~36% to 42% APR. Clearing your ₹${ctx.creditCardDebt.toLocaleString('en-IN')} CC balance gives an instant guaranteed ~40% return, superior to gold or stock yields right now.
                        </div>
                    </div>
                </div>
            `);
        } else {
            cards.push(`
                <div class="col-md-6">
                    <div class="p-2 border rounded-3 bg-white h-100">
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <span class="badge bg-primary"><i class="bi bi-coin me-1"></i>Wealth Building</span>
                            <strong class="small text-dark">Zero High-Cost Debt</strong>
                        </div>
                        <div class="small text-muted" style="font-size: 0.75rem;">
                            No revolving credit card liabilities. You can safely allocate monthly surplus into gold, sovereign bonds, or index SIPs.
                        </div>
                    </div>
                </div>
            `);
        }

        // Card C: Impulse Wishlist Avoidance Win
        if (ctx.savedByWishlistControl > 0) {
            cards.push(`
                <div class="col-md-6">
                    <div class="p-2 border border-success rounded-3 bg-white h-100">
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <span class="badge bg-success"><i class="bi bi-hourglass-split me-1"></i>Impulse Win</span>
                            <strong class="small text-dark">₹${ctx.savedByWishlistControl.toLocaleString('en-IN')} Saved via Pause</strong>
                        </div>
                        <div class="small text-muted" style="font-size: 0.75rem;">
                            The 48-hour cool-off rule successfully prevented impulse purchases. That saved capital is compoundable wealth.
                        </div>
                    </div>
                </div>
            `);
        }

        // Card D: Recurring Subscriptions Audit
        if (ctx.totalSubscriptions > 0) {
            cards.push(`
                <div class="col-md-6">
                    <div class="p-2 border rounded-3 bg-white h-100">
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <span class="badge bg-info text-white"><i class="bi bi-arrow-repeat me-1"></i>Subscriptions</span>
                            <strong class="small text-dark">₹${ctx.totalSubscriptions.toLocaleString('en-IN')}/mo Fixed Subscriptions</strong>
                        </div>
                        <div class="small text-muted" style="font-size: 0.75rem;">
                            ${ctx.subscriptionCount} active recurring services tracked. Audit OTT and gym plans every quarter to eliminate inactive renewals.
                        </div>
                    </div>
                </div>
            `);
        }

        container.innerHTML = cards.join('');
    }
}

function askAiQuestion(promptText) {
    switchAiTab('chat');
    const input = document.getElementById('ai-query-input');
    if (input) {
        input.value = promptText;
        submitAiQuery();
    }
}

async function submitAiQuery() {
    const input = document.getElementById('ai-query-input');
    const btn = document.getElementById('btn-ai-submit');
    const thread = document.getElementById('ai-chat-thread');

    if (!input) return;
    const query = input.value.trim();
    if (!query) {
        showToast("Please enter a question for the advisor.", "warning");
        return;
    }

    // Switch to chat tab so the user sees the conversation immediately
    switchAiTab('chat');

    // Clear input
    input.value = '';

    // Append User Bubble to Chat Feed
    if (thread) {
        const userDiv = document.createElement('div');
        userDiv.className = 'ai-msg ai-msg-user d-flex justify-content-end mb-3';
        userDiv.innerHTML = `
            <div class="ai-bubble-user p-2 px-3 shadow-xs small">
                ${escapeHtml(query)}
            </div>
        `;
        thread.appendChild(userDiv);

        // Append Typing Indicator Bubble
        const typingDiv = document.createElement('div');
        typingDiv.id = 'ai-chat-typing';
        typingDiv.className = 'ai-msg ai-msg-typing d-flex gap-2 mb-3';
        typingDiv.innerHTML = `
            <div class="cat-avatar cat-avatar-custom flex-shrink-0" style="width: 32px; height: 32px; font-size: 0.95rem;">
                🤖
            </div>
            <div class="ai-bubble-bot p-2 px-3 border shadow-xs small d-flex align-items-center">
                <span class="text-muted me-2" style="font-size: 0.75rem;">Analyzing your finances</span>
                <div class="ai-typing-dots"><span></span><span></span><span></span></div>
            </div>
        `;
        thread.appendChild(typingDiv);
        thread.scrollTop = thread.scrollHeight;
    }

    if (btn) btn.disabled = true;

    const ctx = buildFinancialContextPayload();
    let aiResponseHtml = '';
    let usedGeminiLive = false;

    try {
        if (hasLiveAiAccess() && navigator.onLine) {
            const systemPrompt = `You are an expert personal financial advisor. Below is the user's live financial data:
- Monthly Income: ₹${ctx.income}
- Total Spent This Month: ₹${ctx.monthlyExpenses} (Needs: ₹${ctx.monthlyNeeds}, Wants: ₹${ctx.monthlyWants}, Investments/Savings: ₹${ctx.monthlyInvestments})
- Net Monthly Savings: ₹${ctx.savings} (${ctx.savingsRate.toFixed(1)}% savings rate)
- Weekend Spending: ${ctx.weekendPct}% of total monthly expense
- Emergency Fund: ₹${ctx.emergencyFund}
- Net Worth: Assets ₹${ctx.totalAssets}, Debts ₹${ctx.totalDebts} (Credit Card: ₹${ctx.creditCardDebt})
- Category breakdown: ${JSON.stringify(ctx.catTotals)}
- Top Avoidable (Unwanted) Categories: ${JSON.stringify(ctx.topUnwantedCategories || [])}
- Top Frequent/High-Spend Items: ${JSON.stringify(ctx.topMerchants || [])}
- Active Subscriptions: ₹${ctx.totalSubscriptions}/mo
Answer the user's question directly, practically, and with exact numbers from their finances. Clearly highlight where to stop spending and where to save when relevant. Use bullet points. Keep length under 180 words.`;

            const aiText = await callGeminiAPI(systemPrompt, query);
            aiResponseHtml = formatAiResponseHtml(aiText);
            usedGeminiLive = true;
        } else {
            aiResponseHtml = generateLocalAiAnswer(query, ctx);
        }
    } catch (err) {
        console.warn("Live Gemini query error, falling back to local reasoning:", err);
        const localAnswer = generateLocalAiAnswer(query, ctx);
        const errHint = err && err.message ? ` (${escapeHtml(err.message)})` : '';
        aiResponseHtml = `${localAnswer}<div class="mt-2 text-muted" style="font-size: 0.72rem;"><em>Note: Fallback to Built-in AI${errHint}.</em></div>`;
    } finally {
        if (btn) btn.disabled = false;

        // Remove typing indicator
        const typingEl = document.getElementById('ai-chat-typing');
        if (typingEl) typingEl.remove();

        // Append Bot Response Bubble to Chat Feed
        if (thread) {
            const botDiv = document.createElement('div');
            botDiv.className = 'ai-msg ai-msg-bot d-flex gap-2 mb-3';
            const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const activeModel = lastUsedGeminiModel || discoveredGeminiModel || '';
            const engineBadge = usedGeminiLive
                ? `<span class="badge bg-success-subtle text-success border border-success-subtle" style="font-size: 0.62rem;"><i class="bi bi-stars me-1"></i>Gemini Live${activeModel ? ` (${activeModel})` : ''}</span>`
                : `<span class="badge bg-body-tertiary text-muted border" style="font-size: 0.62rem;"><i class="bi bi-cpu me-1"></i>Built-in AI</span>`;
            botDiv.innerHTML = `
                <div class="cat-avatar cat-avatar-custom flex-shrink-0" style="width: 32px; height: 32px; font-size: 0.95rem;">
                    🤖
                </div>
                <div class="ai-bubble-bot p-3 border shadow-xs small" style="max-width: 85%;">
                    <div class="d-flex justify-content-between align-items-center gap-2 flex-wrap mb-1">
                        <span class="fw-bold text-primary" style="font-size: 0.78rem;">AI Financial Advisor</span>
                        <div class="d-flex align-items-center gap-1">
                            ${engineBadge}
                            <span class="text-muted" style="font-size: 0.65rem;">${nowTime}</span>
                        </div>
                    </div>
                    <div class="ai-bubble-content">${aiResponseHtml}</div>
                </div>
            `;
            thread.appendChild(botDiv);
            thread.scrollTop = thread.scrollHeight;
        }
    }
}

function generateLocalAiAnswer(query, ctx) {
    const q = query.toLowerCase();

    // 1. Can I afford X / purchase decision
    if (q.includes("afford") || q.includes("buy") || q.includes("purchase")) {
        const matches = query.match(/(\d+[\d,]*)/);
        const amount = matches ? parseFloat(matches[1].replace(/,/g, '')) : 10000;
        const remainingCash = Math.max(0, ctx.savings);

        if (amount <= 0) {
            return `<strong>Purchase Evaluation:</strong> Please specify an amount (e.g. <em>"Can I afford ₹10,000?"</em>).`;
        }

        if (ctx.creditCardDebt > 0) {
            return `
                <div class="alert alert-warning py-2 mb-2">
                    <strong>Verdict: Not Recommended Right Now ⚠️</strong>
                </div>
                You currently have <strong>₹${ctx.creditCardDebt.toLocaleString('en-IN')}</strong> in high-interest credit card debt.
                <ul class="mb-1 ps-3">
                    <li>Credit card interest runs at <strong>36%–42% APR</strong>, which will outpace any perceived utility.</li>
                    <li>Pay off your credit card dues in full before taking on discretionary purchases of ₹${amount.toLocaleString('en-IN')}.</li>
                </ul>
            `;
        } else if (amount > remainingCash) {
            return `
                <div class="alert alert-warning py-2 mb-2">
                    <strong>Verdict: Caution - Exceeds Uncommitted Savings ⚠️</strong>
                </div>
                This purchase of <strong>₹${amount.toLocaleString('en-IN')}</strong> exceeds your remaining monthly cash surplus of <strong>₹${remainingCash.toLocaleString('en-IN')}</strong>.
                <ul class="mb-1 ps-3">
                    <li>Buying this now will dip into your emergency fund or trigger overspending.</li>
                    <li><strong>Smart Move:</strong> Route this to your <strong>48-Hour Wishlist</strong>. If you still need it after 2 days, plan it into next month's budget.</li>
                </ul>
            `;
        } else {
            return `
                <div class="alert alert-success py-2 mb-2">
                    <strong>Verdict: Affordable within Cashflow ✅</strong>
                </div>
                You have <strong>₹${remainingCash.toLocaleString('en-IN')}</strong> in uncommitted savings this month, which comfortably covers <strong>₹${amount.toLocaleString('en-IN')}</strong>.
                <ul class="mb-1 ps-3">
                    <li>Post-purchase surplus will remain at ₹${(remainingCash - amount).toLocaleString('en-IN')}.</li>
                    <li>Ensure you classify it as <em>Wanted</em> or <em>Needed</em> to keep your 50/30/20 balance accurate.</li>
                </ul>
            `;
        }
    }

    // 2. How to save / cut / stop expenses
    if (q.includes("save") || q.includes("cut") || q.includes("reduce") || q.includes("stop") || q.includes("where") || q.includes("audit")) {
        const matches = query.match(/(\d+[\d,]*)/);
        const targetCut = matches ? parseFloat(matches[1].replace(/,/g, '')) : 5000;

        let stopPoints = [];
        const topUnwanted = (ctx.topUnwantedCategories || [])[0];
        if (topUnwanted) {
            stopPoints.push(`<strong>Stop / Cap ${escapeHtml(topUnwanted.category)}:</strong> ₹${topUnwanted.total.toLocaleString('en-IN')} spent on avoidable wants here. Trimming 50% saves <strong>₹${Math.round(topUnwanted.total * 0.5).toLocaleString('en-IN')}/mo</strong>.`);
        }

        const repeatedMerchant = (ctx.topMerchants || []).find(m => m.unwantedTotal > 0 || m.count >= 2);
        if (repeatedMerchant) {
            stopPoints.push(`<strong>Cut Repeated Item (${escapeHtml(repeatedMerchant.name)}):</strong> ${repeatedMerchant.count}× logged totaling <strong>₹${repeatedMerchant.total.toLocaleString('en-IN')}</strong>. Skipping half frees ₹${Math.round(repeatedMerchant.total * 0.5).toLocaleString('en-IN')}.`);
        }

        if (ctx.weekendPct >= 40) {
            stopPoints.push(`<strong>Weekend Leakage (${ctx.weekendPct}%):</strong> ₹${ctx.weekendSpend.toLocaleString('en-IN')} spent on Sat–Sun. Set a strict weekend cap.`);
        }
        if (ctx.totalSubscriptions > 500) {
            stopPoints.push(`<strong>Pause Unused Subscriptions:</strong> ₹${ctx.totalSubscriptions.toLocaleString('en-IN')}/mo across ${ctx.subscriptionCount} recurring bills.`);
        }
        if (stopPoints.length === 0) {
            const topCat = (ctx.topCategories || [])[0];
            if (topCat) {
                stopPoints.push(`<strong>Top Spend Area (${escapeHtml(topCat.category)}):</strong> Currently ₹${topCat.total.toLocaleString('en-IN')} this month. Look for 10–15% efficiency cuts here.`);
            } else {
                stopPoints.push(`<strong>Log More Transactions:</strong> Add a few expenses with descriptions so I can pinpoint exact items to stop.`);
            }
        }

        const baselineBurn = ctx.monthlyNeeds > 0 ? ctx.monthlyNeeds : (ctx.monthlyExpenses * 0.7) || (ctx.income * 0.5) || 20000;
        const target6Mo = Math.round(baselineBurn * 6);
        let saveTarget = `<strong>Emergency Runway Shield:</strong> Build toward ₹${target6Mo.toLocaleString('en-IN')} (6-month buffer; current: ₹${ctx.emergencyFund.toLocaleString('en-IN')}).`;
        if (ctx.creditCardDebt > 0) {
            saveTarget = `<strong>Zero Out Credit Card Debt First:</strong> Route saved ₹${targetCut.toLocaleString('en-IN')} to your ₹${ctx.creditCardDebt.toLocaleString('en-IN')} CC balance (saves ~40% APR).`;
        } else if (ctx.emergencyFund >= target6Mo) {
            saveTarget = `<strong>Index SIP / Gold Allocation:</strong> Your 6-month runway is funded! Redirect ₹${targetCut.toLocaleString('en-IN')}/mo into Index SIPs (12% p.a. ≈ ₹4.1L in 5 yrs for ₹5k/mo).`;
        }

        return `
            <div class="mb-2"><strong>🛑 Where to Stop / Cut:</strong></div>
            <ul class="mt-1 mb-2 ps-3">
                ${stopPoints.map(s => `<li class="mb-1">${s}</li>`).join('')}
            </ul>
            <div class="mb-1"><strong>💰 Where to Save:</strong></div>
            <div class="small text-success fw-semibold">
                <i class="bi bi-graph-up-arrow me-1"></i>${saveTarget}
            </div>
        `;
    }

    // 3. Gold vs Credit card debt
    if (q.includes("gold") || q.includes("debt") || q.includes("credit card") || q.includes("silver") || q.includes("sip")) {
        if (ctx.creditCardDebt > 0) {
            return `
                <div class="alert alert-info py-2 mb-2">
                    <strong>Financial Doctor Recommendation: Prioritize Credit Card Payoff First 💳</strong>
                </div>
                You have active credit card debt of <strong>₹${ctx.creditCardDebt.toLocaleString('en-IN')}</strong>.
                <ul class="mb-1 ps-3">
                    <li>Credit cards in India charge <strong>36% to 42% APR (3%–3.5% per month)</strong> plus GST and late fees.</li>
                    <li>Gold and mutual fund investments historically yield <strong>11% to 14% p.a.</strong></li>
                    <li>Paying off a 40% debt yields a guaranteed <strong>40% risk-free return</strong> on your money!</li>
                    <li><strong>Action Plan:</strong> Direct 100% of extra capital to eliminate CC debt first. Once debt-free, start recurring SIPs and Gold accumulation.</li>
                </ul>
            `;
        } else {
            return `
                <div class="alert alert-success py-2 mb-2">
                    <strong>Financial Doctor Recommendation: Healthy for Gold & Investments 🪙</strong>
                </div>
                You have zero revolving credit card dues.
                <ul class="mb-1 ps-3">
                    <li><strong>Asset Allocation:</strong> Keep 70% of long-term investments in Equity SIPs (Index / Large & Midcap) and 10%–15% in Gold/Silver as an inflation hedge.</li>
                    <li>Ensure your <strong>Emergency Fund</strong> has at least 3 months of baseline expenses before locking funds into illiquid assets.</li>
                </ul>
            `;
        }
    }

    // 4. Weekend / Discretionary Leakage
    if (q.includes("weekend") || q.includes("leak") || q.includes("impulse")) {
        return `
            <strong>Spending Pattern & Leakage Diagnosis:</strong>
            <ul class="mt-2 ps-3">
                <li><strong>Weekend Share:</strong> ${ctx.weekendPct}% of this month's spending occurred on weekends (₹${ctx.weekendSpend.toLocaleString('en-IN')}).</li>
                <li><strong>Weekday Share:</strong> ${100 - ctx.weekendPct}% occurred on weekdays (₹${ctx.weekdaySpend.toLocaleString('en-IN')}).</li>
                <li><strong>Discretionary Non-Essentials:</strong> ₹${ctx.monthlyWants.toLocaleString('en-IN')} logged as avoidable / wanted items.</li>
                <li><strong>Anti-Leakage Prescription:</strong> Use the <strong>Overspend Guardrail</strong> to intercept unplanned weekend shopping before payments breach limits.</li>
            </ul>
        `;
    }

    // 5. Default General Diagnostic
    return `
        <strong>Holistic Financial Summary:</strong>
        <ul class="mt-2 ps-3">
            <li><strong>Monthly Cashflow:</strong> Income ₹${ctx.income.toLocaleString('en-IN')} • Spent ₹${ctx.monthlyExpenses.toLocaleString('en-IN')} • Savings ₹${ctx.savings.toLocaleString('en-IN')} (${ctx.savingsRate.toFixed(1)}%).</li>
            <li><strong>Emergency Cushion:</strong> ₹${ctx.emergencyFund.toLocaleString('en-IN')} in liquid savings.</li>
            <li><strong>Liabilities:</strong> Total debts ₹${ctx.totalDebts.toLocaleString('en-IN')} (Credit Cards: ₹${ctx.creditCardDebt.toLocaleString('en-IN')}).</li>
        </ul>
        <div class="small text-muted">
            Ask specific questions like <em>"Can I afford ₹5,000?"</em>, <em>"How to cut expenses?"</em>, or <em>"Analyze my weekend leakage"</em> for targeted guidance!
        </div>
    `;
}

// ==========================================
// Redesigned AI Advisor Studio Functions
// ==========================================
function switchAiStudioMode(mode) {
    const isRadar = mode === 'radar';
    const radarBtn = document.getElementById('ai-mode-btn-radar');
    const copilotBtn = document.getElementById('ai-mode-btn-copilot');
    const radarPanel = document.getElementById('ai-studio-mode-radar');
    const copilotPanel = document.getElementById('ai-studio-mode-copilot');

    if (radarBtn) radarBtn.classList.toggle('active', isRadar);
    if (copilotBtn) copilotBtn.classList.toggle('active', !isRadar);
    if (radarPanel) radarPanel.classList.toggle('d-none', !isRadar);
    if (copilotPanel) copilotPanel.classList.toggle('d-none', isRadar);
}

function switchAiTab(tabKey) {
    if (tabKey === 'chat' || tabKey === 'copilot') {
        switchAiStudioMode('copilot');
    } else {
        switchAiStudioMode('radar');
    }
}

function clearAiChat() {
    const thread = document.getElementById('ai-chat-thread');
    if (thread) {
        thread.innerHTML = `
            <div class="ai-msg ai-msg-bot d-flex gap-2 mb-3">
                <div class="cat-avatar cat-avatar-custom flex-shrink-0" style="width: 32px; height: 32px; font-size: 0.95rem;">
                    🤖
                </div>
                <div class="ai-bubble-bot p-3 rounded-3 shadow-xs small" style="max-width: 85%;">
                    <div class="fw-bold text-primary mb-1">AI Financial Advisor</div>
                    <div>Hello! I have loaded your live financial records. Ask me anything about budgeting, saving, debt payoff strategies, or check if you can afford an upcoming expense.</div>
                </div>
            </div>
        `;
    }
}

function setSimPrice(val) {
    const priceInput = document.getElementById('sim-item-price');
    const rangeInput = document.getElementById('sim-price-range');
    if (priceInput) priceInput.value = val;
    if (rangeInput) rangeInput.value = Math.min(val, 50000);
    runAffordabilitySimulation();
}

function handleSimRangeChange(val) {
    const priceInput = document.getElementById('sim-item-price');
    if (priceInput) priceInput.value = val;
    runAffordabilitySimulation();
}

function handleSimPriceInput() {
    const priceInput = document.getElementById('sim-item-price');
    const rangeInput = document.getElementById('sim-price-range');
    const val = parseFloat(priceInput ? priceInput.value : 0) || 0;
    if (rangeInput) rangeInput.value = Math.min(val, 50000);
    runAffordabilitySimulation();
}

function handleSimLiveChange() {
    runAffordabilitySimulation();
}

function updateAiHeroMetrics(ctx) {
    if (!ctx) ctx = buildFinancialContextPayload();

    // 1. Savings Rate
    const savingsEl = document.getElementById('ai-hero-savings-rate');
    if (savingsEl) {
        savingsEl.textContent = `${ctx.savingsRate.toFixed(1)}%`;
    }

    // 2. Runway
    const baselineBurn = ctx.monthlyNeeds > 0 ? ctx.monthlyNeeds : (ctx.monthlyExpenses * 0.7) || (ctx.income * 0.5) || 20000;
    const runwayMonths = baselineBurn > 0 ? (ctx.emergencyFund / baselineBurn) : 0;
    const runwayEl = document.getElementById('ai-hero-runway');
    if (runwayEl) {
        runwayEl.textContent = `${runwayMonths.toFixed(1)} Mo`;
    }

    // 3. Weekend Outings %
    const weekendEl = document.getElementById('ai-hero-weekend-pct');
    if (weekendEl) {
        weekendEl.textContent = `${ctx.weekendPct}%`;
    }

    // 4. Health Score Calculation
    let savingsScore = 0;
    if (ctx.savingsRate >= 20) savingsScore = 30;
    else if (ctx.savingsRate >= 10) savingsScore = Math.round(15 + ((ctx.savingsRate - 10) / 10) * 15);
    else if (ctx.savingsRate > 0) savingsScore = Math.round((ctx.savingsRate / 10) * 15);

    let budgetScore = 25;
    const activeBudgets = getActiveBudgets();
    Object.keys(activeBudgets).forEach(cat => {
        const limit = Number(activeBudgets[cat]) || 0;
        const spent = Number(ctx.catTotals[cat]) || 0;
        if (limit > 0 && spent > limit) {
            budgetScore = Math.max(0, budgetScore - 7);
        }
    });
    const wantsPctCalc = ctx.income > 0 ? (ctx.monthlyWants / ctx.income) * 100 : 0;
    if (wantsPctCalc > 35) budgetScore = Math.max(0, budgetScore - 5);

    let runwayScore = 0;
    if (runwayMonths >= 6) runwayScore = 25;
    else if (runwayMonths >= 3) runwayScore = Math.round(15 + ((runwayMonths - 3) / 3) * 10);
    else if (runwayMonths >= 1) runwayScore = Math.round(5 + ((runwayMonths - 1) / 2) * 10);
    else runwayScore = Math.max(0, Math.round(runwayMonths * 5));

    let debtScore = 20;
    if (ctx.totalAssets > 0) {
        const debtRatio = (ctx.totalDebts / ctx.totalAssets) * 100;
        if (debtRatio === 0) debtScore = 20;
        else if (debtRatio <= 25) debtScore = 18;
        else if (debtRatio <= 50) debtScore = 14;
        else if (debtRatio <= 80) debtScore = 8;
        else debtScore = 3;
    } else if (ctx.totalDebts > 0) {
        debtScore = 2;
    }

    const totalScore = Math.min(100, Math.max(0, savingsScore + budgetScore + runwayScore + debtScore));
    const scoreEl = document.getElementById('ai-hero-score');
    const gradeEl = document.getElementById('ai-hero-grade');

    if (scoreEl) scoreEl.textContent = totalScore;
    if (gradeEl) {
        if (totalScore >= 80) {
            gradeEl.className = 'badge bg-success';
            gradeEl.textContent = 'Fortress (A+)';
        } else if (totalScore >= 65) {
            gradeEl.className = 'badge bg-primary';
            gradeEl.textContent = 'Stable (B+)';
        } else if (totalScore >= 50) {
            gradeEl.className = 'badge bg-warning text-dark';
            gradeEl.textContent = 'Fair (C)';
        } else {
            gradeEl.className = 'badge bg-danger';
            gradeEl.textContent = 'Needs Care (D)';
        }
    }

    // SVG Radial Dial Animation
    const circle = document.getElementById('ai-radial-circle');
    if (circle) {
        const circumference = 283;
        const offset = circumference - (circumference * totalScore / 100);
        circle.style.strokeDashoffset = offset;
        if (totalScore >= 80) circle.style.stroke = '#10b981';
        else if (totalScore >= 65) circle.style.stroke = '#4f46e5';
        else if (totalScore >= 50) circle.style.stroke = '#f59e0b';
        else circle.style.stroke = '#ef4444';
    }

    // Telemetry Mini-Bars
    const barSavings = document.getElementById('ai-bar-savings');
    const scoreSavings = document.getElementById('ai-radar-score-savings');
    if (barSavings) barSavings.style.width = `${(savingsScore / 30) * 100}%`;
    if (scoreSavings) scoreSavings.textContent = `${savingsScore}/30`;

    const barBudget = document.getElementById('ai-bar-budget');
    const scoreBudget = document.getElementById('ai-radar-score-budget');
    const budgetTextEl = document.getElementById('ai-radar-budget-text');
    if (barBudget) barBudget.style.width = `${(budgetScore / 25) * 100}%`;
    if (scoreBudget) scoreBudget.textContent = `${budgetScore}/25`;
    if (budgetTextEl) {
        budgetTextEl.textContent = budgetScore >= 20 ? 'Controlled' : (budgetScore >= 12 ? 'Tight' : 'Over Budget');
    }

    const barRunway = document.getElementById('ai-bar-runway');
    const scoreRunway = document.getElementById('ai-radar-score-runway');
    if (barRunway) barRunway.style.width = `${(runwayScore / 25) * 100}%`;
    if (scoreRunway) scoreRunway.textContent = `${runwayScore}/25`;

    const weekendScore = Math.max(0, 20 - Math.round((ctx.weekendPct / 100) * 20));
    const barWeekend = document.getElementById('ai-bar-weekend');
    const scoreWeekend = document.getElementById('ai-radar-score-weekend');
    if (barWeekend) barWeekend.style.width = `${(weekendScore / 20) * 100}%`;
    if (scoreWeekend) scoreWeekend.textContent = `${weekendScore}/20`;

    // 50/30/20 Cashflow Spectrum Bar
    const totalBase = Math.max(ctx.income, ctx.monthlyExpenses, 1);
    const needsPct = Math.round((ctx.monthlyNeeds / totalBase) * 100);
    const wantsPct = Math.round((ctx.monthlyWants / totalBase) * 100);
    const savingsPct = Math.max(0, 100 - needsPct - wantsPct);

    const specNeeds = document.getElementById('ai-spectrum-bar-needs');
    const specWants = document.getElementById('ai-spectrum-bar-wants');
    const specSavings = document.getElementById('ai-spectrum-bar-savings');
    if (specNeeds) specNeeds.style.width = `${needsPct}%`;
    if (specWants) specWants.style.width = `${wantsPct}%`;
    if (specSavings) specSavings.style.width = `${savingsPct}%`;

    const valNeeds = document.getElementById('ai-spec-needs-val');
    const valWants = document.getElementById('ai-spec-wants-val');
    const valSavings = document.getElementById('ai-spec-savings-val');
    if (valNeeds) valNeeds.textContent = `${needsPct}%`;
    if (valWants) valWants.textContent = `${wantsPct}%`;
    if (valSavings) valSavings.textContent = `${savingsPct}%`;
}

function renderAiActionPlan(ctx) {
    const container = document.getElementById('ai-action-plan-container');
    if (!container) return;
    if (!ctx) ctx = buildFinancialContextPayload();

    const actions = [];

    // Action 1: High Interest Debt or Cash Surplus
    if (ctx.creditCardDebt > 0) {
        actions.push({
            icon: 'bi-credit-card-2-front-fill',
            color: 'danger',
            title: `Pay Off ₹${ctx.creditCardDebt.toLocaleString('en-IN')} Credit Card Debt`,
            desc: `Credit card interest runs at ~36–42% APR. Clearing this balance saves ~₹${Math.round(ctx.creditCardDebt * 0.035).toLocaleString('en-IN')}/mo in compound interest charges.`,
            btnText: 'Review Net Worth & Debt',
            btnAction: "navigate('reports')"
        });
    } else if (ctx.savings > 5000) {
        actions.push({
            icon: 'bi-piggy-bank-fill',
            color: 'success',
            title: `Deploy ₹${Math.round(ctx.savings * 0.7).toLocaleString('en-IN')} Monthly Surplus`,
            desc: `You have positive uncommitted cashflow. Allocate 70% towards your liquid Emergency Cushion or Index SIP to maximize compound growth.`,
            btnText: 'View 50/30/20 Plan',
            btnAction: "navigate('dashboard'); switchAdvisorTab('503020')"
        });
    }

    // Action 2: Specific Where-to-Stop Category/Merchant or Weekend Spending
    const topUnwantedCat = (ctx.topUnwantedCategories || [])[0];
    const topRepeatedItem = (ctx.topMerchants || []).find(m => m.unwantedTotal > 0 || m.count >= 2);

    if (topUnwantedCat) {
        const cutAmt = Math.round(topUnwantedCat.total * 0.5);
        const itemNote = topRepeatedItem ? ` (e.g. ${topRepeatedItem.count}× ${topRepeatedItem.name})` : '';
        actions.push({
            icon: 'bi-slash-circle-fill',
            color: 'warning',
            title: `Where to Stop: Cut ${topUnwantedCat.category} by ₹${cutAmt.toLocaleString('en-IN')}`,
            desc: `You logged ₹${topUnwantedCat.total.toLocaleString('en-IN')} in avoidable ${topUnwantedCat.category} wants${itemNote}. Halving this immediately boosts monthly savings.`,
            btnText: 'Review Expenses',
            btnAction: "navigate('expenses')"
        });
    } else if (ctx.weekendPct >= 40) {
        const excessWeekend = Math.round(ctx.weekendSpend * 0.3);
        actions.push({
            icon: 'bi-calendar2-week-fill',
            color: 'warning',
            title: `Cap Weekend Dining & Outing Leaks`,
            desc: `${ctx.weekendPct}% of your money is spent on weekends. Setting a weekly weekend cap of ₹${Math.round((ctx.income * 0.1) / 4).toLocaleString('en-IN')} will rescue ~₹${excessWeekend.toLocaleString('en-IN')} every month.`,
            btnText: 'Filter Weekend Expenses',
            btnAction: "navigate('expenses')"
        });
    } else if (ctx.income > 0 && (ctx.monthlyWants / ctx.income) > 0.3) {
        const excess = Math.round(ctx.monthlyWants - (ctx.income * 0.3));
        actions.push({
            icon: 'bi-cart-x-fill',
            color: 'warning',
            title: `Trim Discretionary Wants by ₹${excess.toLocaleString('en-IN')}`,
            desc: `Your non-essential spending is currently ${(ctx.monthlyWants / ctx.income * 100).toFixed(1)}% (exceeding the 30% golden rule). Use the 48-Hour Wishlist Cool-off to filter impulses.`,
            btnText: 'Open 48-Hour Wishlist',
            btnAction: "navigate('dashboard'); switchAdvisorTab('controls')"
        });
    } else {
        actions.push({
            icon: 'bi-shield-check',
            color: 'primary',
            title: `Maintain 50/30/20 Cashflow Split`,
            desc: `Your discretionary spending is well controlled. Keep needs at ≤50% and direct the remainder into debt payoff and wealth creation.`,
            btnText: 'Check Budget Limits',
            btnAction: "navigate('settings'); switchSettingsTab('categories')"
        });
    }

    // Action 3: Emergency Runway or Subscriptions
    const baselineBurn = ctx.monthlyNeeds > 0 ? ctx.monthlyNeeds : (ctx.monthlyExpenses * 0.7) || (ctx.income * 0.5) || 20000;
    const runwayMonths = baselineBurn > 0 ? (ctx.emergencyFund / baselineBurn) : 0;

    if (runwayMonths < 6) {
        const targetFund = Math.round(baselineBurn * 6);
        const gap = Math.max(0, targetFund - ctx.emergencyFund);
        actions.push({
            icon: 'bi-shield-lock-fill',
            color: 'info',
            title: `Build 6-Month Emergency Shield`,
            desc: `Current runway is ${runwayMonths.toFixed(1)} months. Building an emergency cushion of ₹${targetFund.toLocaleString('en-IN')} (gap: ₹${gap.toLocaleString('en-IN')}) protects you from life uncertainties.`,
            btnText: 'Update Emergency Fund',
            btnAction: "navigate('settings'); switchSettingsTab('profile')"
        });
    } else if (ctx.totalSubscriptions > 0) {
        actions.push({
            icon: 'bi-arrow-repeat',
            color: 'secondary',
            title: `Audit ${ctx.subscriptionCount} Active Subscriptions (₹${ctx.totalSubscriptions.toLocaleString('en-IN')}/mo)`,
            desc: `Recurring digital charges quietly accumulate. Cancelling just 1 underused subscription adds ₹6,000–₹12,000 back to your yearly wealth pool.`,
            btnText: 'Manage Subscriptions',
            btnAction: "navigate('dashboard'); switchAdvisorTab('controls')"
        });
    }

    container.innerHTML = actions.slice(0, 3).map((act, idx) => `
        <div class="p-3 mb-2 rounded-3 border bg-light d-flex align-items-start gap-3">
            <div class="rounded-circle bg-${act.color} bg-opacity-10 text-${act.color} p-2 d-flex align-items-center justify-content-center flex-shrink-0" style="width: 40px; height: 40px;">
                <i class="bi ${act.icon} fs-5"></i>
            </div>
            <div class="flex-grow-1 min-w-0">
                <div class="d-flex justify-content-between align-items-center flex-wrap gap-1 mb-1">
                    <strong class="small text-dark">${idx + 1}. ${escapeHtml(act.title)}</strong>
                    <button class="btn btn-sm btn-link text-primary p-0 text-decoration-none" style="font-size: 0.72rem;" onclick="${act.btnAction}; return false;">
                        ${act.btnText} <i class="bi bi-arrow-right"></i>
                    </button>
                </div>
                <div class="text-muted small" style="font-size: 0.78rem; line-height: 1.45;">
                    ${escapeHtml(act.desc)}
                </div>
            </div>
        </div>
    `).join('');
}

function runAffordabilitySimulation() {
    const nameInput = document.getElementById('sim-item-name');
    const priceInput = document.getElementById('sim-item-price');
    const typeInput = document.getElementById('sim-item-type');
    const resultBox = document.getElementById('sim-result-box');
    const liveBadge = document.getElementById('sim-live-badge');

    const name = (nameInput ? nameInput.value : '').trim() || 'Planned Purchase';
    const price = parseFloat(priceInput ? priceInput.value : 0) || 0;
    const type = typeInput ? typeInput.value : 'unwanted';

    if (price <= 0) {
        if (resultBox) {
            resultBox.innerHTML = `<div class="text-center text-muted py-2 small">Enter an amount or drag the slider above to test purchase feasibility.</div>`;
        }
        return;
    }

    const ctx = buildFinancialContextPayload();
    const monthlyIncome = ctx.income > 0 ? ctx.income : 1;
    const currentSurplus = ctx.savings; // income - monthlyExpenses
    const dailyIncome = monthlyIncome / 30;
    const hoursOfWork = Math.round((price / (monthlyIncome / (22 * 8))) * 10) / 10;
    const daysOfIncome = Math.round((price / dailyIncome) * 10) / 10;

    const projectedWants = type === 'unwanted' ? ctx.monthlyWants + price : ctx.monthlyWants;
    const projectedWantsPct = (projectedWants / monthlyIncome) * 100;
    const remainingAfter = currentSurplus - price;

    let verdict = "";
    let badgeClass = "";
    let alertClass = "";
    let explanation = "";

    if (ctx.creditCardDebt > 0) {
        verdict = "Not Recommended: Clear Credit Card Debt First 🛑";
        badgeClass = "bg-danger";
        alertClass = "border-danger";
        if (liveBadge) liveBadge.innerHTML = '🔴 Debt Risk';
        explanation = `You have <strong>₹${ctx.creditCardDebt.toLocaleString('en-IN')}</strong> in active credit card debt charging ~40% APR. Spending ₹${price.toLocaleString('en-IN')} on discretionary items compounds interest penalties. Paying off your card gives an instant guaranteed 40% return.`;
    } else if (remainingAfter < 0) {
        verdict = "Deficit Warning: Exceeds Monthly Surplus ⚠️";
        badgeClass = "bg-danger";
        alertClass = "border-danger";
        if (liveBadge) liveBadge.innerHTML = '🔴 Deficit Warning';
        explanation = `Buying this causes your monthly spending to exceed your income by <strong>₹${Math.abs(remainingAfter).toLocaleString('en-IN')}</strong>. This forces you to dip into savings or borrow.`;
    } else if (type === 'unwanted' && projectedWantsPct > 35) {
        verdict = "Caution: Breaches 50/30/20 Discretionary Cap 🟡";
        badgeClass = "bg-warning text-dark";
        alertClass = "border-warning";
        if (liveBadge) liveBadge.innerHTML = '🟡 Caution';
        explanation = `This purchase will push your non-essential wants to <strong>${projectedWantsPct.toFixed(1)}%</strong> of your income (above the 30% safe threshold). If this is not urgent, waiting 48 hours is recommended.`;
    } else {
        verdict = "Safe to Buy: Fits Comfortably Within Budget 🟢";
        badgeClass = "bg-success";
        alertClass = "border-success";
        if (liveBadge) liveBadge.innerHTML = '🟢 Safe to Buy';
        explanation = `You will still have <strong>₹${remainingAfter.toLocaleString('en-IN')}</strong> in uncommitted savings this month, and your 50/30/20 balance remains healthy (${projectedWantsPct.toFixed(1)}% wants).`;
    }

    if (resultBox) {
        resultBox.className = `p-3 rounded-3 border bg-white shadow-xs ${alertClass} d-block`;
        resultBox.innerHTML = `
            <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
                <span class="badge ${badgeClass} px-2 py-1 text-wrap text-start lh-sm" style="font-size: 0.78rem;">${verdict}</span>
                <span class="text-muted small text-truncate" style="max-width: 100%;">Impact: <strong>${escapeHtml(name)}</strong> (₹${price.toLocaleString('en-IN')})</span>
            </div>
            <p class="small text-dark mb-3" style="line-height: 1.55;">${explanation}</p>
            <div class="row g-2 mb-3 text-center">
                <div class="col-4">
                    <div class="p-2 border rounded-3 bg-light">
                        <div class="text-muted small" style="font-size: 0.7rem;">Labor Time Cost</div>
                        <strong class="small text-dark">${hoursOfWork} Hours</strong>
                    </div>
                </div>
                <div class="col-4">
                    <div class="p-2 border rounded-3 bg-light">
                        <div class="text-muted small" style="font-size: 0.7rem;">Income Cost</div>
                        <strong class="small text-dark">${daysOfIncome} Days</strong>
                    </div>
                </div>
                <div class="col-4">
                    <div class="p-2 border rounded-3 bg-light">
                        <div class="text-muted small" style="font-size: 0.7rem;">Remaining Buffer</div>
                        <strong class="small ${remainingAfter >= 0 ? 'text-success' : 'text-danger'}">₹${remainingAfter.toLocaleString('en-IN')}</strong>
                    </div>
                </div>
            </div>
            <div class="d-flex justify-content-end gap-2 flex-wrap">
                <button class="btn btn-outline-secondary btn-sm" onclick="askAiQuestion('Evaluate purchase feasibility of ${escapeHtml(name)} for ₹${price}')">
                    <i class="bi bi-robot me-1"></i>Ask Copilot Deep Dive
                </button>
                <button class="btn btn-outline-primary btn-sm" onclick="addSimulatorItemToWishlist('${escapeHtml(name)}', ${price})">
                    <i class="bi bi-hourglass-split me-1"></i>Park in 48-Hr Wishlist
                </button>
            </div>
        `;
    }
}

function addSimulatorItemToWishlist(name, price) {
    if (!state.wishlist) state.wishlist = [];
    const wishItem = {
        id: 'wish_' + Date.now(),
        name: name,
        price: Number(price),
        category: 'Shopping',
        reason: 'Paused via Affordability Simulator',
        created_at: new Date().toISOString(),
        cool_off_hours: 48,
        status: 'cooling'
    };
    state.wishlist.unshift(wishItem);
    persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
    if (state.user && state.user.uid && !state.user.is_anonymous && typeof db !== 'undefined') {
        db.ref(`users/${state.user.uid}/wishlist/${wishItem.id}`).set(wishItem);
    }
    showToast(`"${name}" placed in 48-Hour Wishlist cool-off!`, 'success');
}

// ==========================================
// Mobile-Friendly Transaction Renderers
// ==========================================
function renderRecentExpensesTable() {
    const recentListContainer = document.getElementById('dash-recent-list');
    const recentList = state.expenses.slice(0, 5);

    if (recentList.length === 0) {
        if (recentListContainer) {
            recentListContainer.innerHTML = `<div class="text-center text-muted py-4 small">No expenses logged yet. Tap "Add Expense" to get started!</div>`;
        }
        return;
    }

    // Render Touch-friendly modern cards for mobile and desktop
    if (recentListContainer) {
        recentListContainer.innerHTML = recentList.map(exp => {
            const meta = getCategoryMeta(exp.category);
            return `
                <div class="tx-item d-flex align-items-center justify-content-between p-2 p-md-3 border-bottom">
                    <div class="d-flex align-items-center min-w-0 flex-grow-1 me-2">
                        <div class="cat-avatar ${meta.class} me-2 me-md-3 flex-shrink-0" style="font-size: 1.15rem;">
                            ${meta.emoji ? `<span>${meta.emoji}</span>` : `<i class="bi ${meta.icon}"></i>`}
                        </div>
                        <div class="min-w-0 flex-grow-1">
                            <div class="fw-bold text-truncate small">${escapeHtml(exp.description || exp.category)}</div>
                            <div class="text-muted d-flex align-items-center flex-wrap gap-1 mt-1" style="font-size: 0.72rem;">
                                <span>${formatDateDisplay(exp.date)}</span>
                                <span>•</span>
                                <span class="badge ${exp.expense_type === 'unwanted' ? 'bg-warning text-dark' : 'bg-success'}" style="font-size: 0.63rem;">${exp.expense_type}</span>
                                <span>•</span>
                                <span>${escapeHtml(exp.category)}</span>
                                <span>•</span>
                                ${exp.payment_method === 'credit_card'
                                    ? `<span class="badge bg-danger-subtle text-danger border border-danger-subtle" style="font-size: 0.63rem;">💳 ${escapeHtml(exp.card_name || 'Credit Card')}</span>`
                                    : `<span class="badge bg-info-subtle text-info border border-info-subtle" style="font-size: 0.63rem;">🏦 Savings/UPI</span>`
                                }
                                ${exp.paidByName ? (() => {
                                    const splitUids = Array.isArray(exp.splitWithUids) && exp.splitWithUids.length ? exp.splitWithUids : Object.keys(state.family?.members || {});
                                    const splitCount = Math.max(1, splitUids.length);
                                    const eachAmt = (Number(exp.amount) || 0) / splitCount;
                                    const myUid = state.user?.uid;
                                    const payerUid = exp.paidByUid || exp.addedByUid || '';
                                    const payerLabel = getMemberDisplayName(payerUid, state.family?.members?.[payerUid] || { name: exp.paidByName });
                                    let myBadge = '';
                                    if (myUid && exp.paidByUid) {
                                        const iPaid = exp.paidByUid === myUid;
                                        const iAmInSplit = splitUids.includes(myUid);
                                        if (iPaid && splitCount > (iAmInSplit ? 1 : 0)) {
                                            const back = iAmInSplit ? (Number(exp.amount) - eachAmt) : Number(exp.amount);
                                            if (back > 0.5) myBadge = ` • Get back ${sym}${back.toLocaleString(loc, { maximumFractionDigits: 0 })}`;
                                        } else if (!iPaid && iAmInSplit) {
                                            myBadge = ` • You owe ${sym}${eachAmt.toLocaleString(loc, { maximumFractionDigits: 0 })}`;
                                        }
                                    }
                                    return `<span class="badge bg-success-subtle text-success border border-success-subtle" style="font-size: 0.63rem;">👤 Paid: ${escapeHtml(payerLabel)} • ${sym}${eachAmt.toLocaleString(loc, { maximumFractionDigits: 0 })}/ea${myBadge}</span>`;
                                })() : (exp.addedByName ? (() => {
                                    const adderUid = exp.addedByUid || '';
                                    const adderLabel = getMemberDisplayName(adderUid, state.family?.members?.[adderUid] || { name: exp.addedByName });
                                    return `<span class="badge bg-success-subtle text-success border border-success-subtle" style="font-size: 0.63rem;">👤 ${escapeHtml(adderLabel)}</span>`;
                                })() : '')}
                            </div>
                        </div>
                    </div>
                    <div class="text-end flex-shrink-0">
                        <div class="tx-amount fw-bold small text-${exp.expense_type === 'unwanted' ? 'warning' : 'primary'}">
                            ₹${Number(exp.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                        <div class="d-flex justify-content-end gap-2 mt-1">
                            <button class="btn btn-sm btn-link text-primary p-0" onclick="editExpense('${exp.id}')" title="Edit">
                                <i class="bi bi-pencil"></i>
                            </button>
                            <button class="btn btn-sm btn-link text-danger p-0" onclick="deleteExpense('${exp.id}')" title="Delete">
                                <i class="bi bi-trash"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }
}

// ==========================================
// All Expenses Table & Filters
// ==========================================
function toggleExpenseFilters() {
    const toolbar = document.getElementById('expenses-filter-toolbar');
    const btn = document.getElementById('btn-toggle-expense-filters');
    if (!toolbar) return;
    const isHidden = toolbar.classList.toggle('d-none');
    if (btn) {
        btn.classList.toggle('active', !isHidden);
    }
    triggerHaptic(8);
}

function updateActiveFilterBadge() {
    const dot = document.getElementById('active-filter-dot');
    if (!dot) return;
    const { category, type, search, dateFrom, dateTo } = state.filter;
    const hasActive = Boolean(category || type || search || dateFrom || dateTo);
    dot.classList.toggle('d-none', !hasActive);
}

function setDateRangeFilter(range, btnEl) {
    state.filter.dateRange = range;
    state.filter.dateFrom = '';
    state.filter.dateTo = '';
    const fromEl = document.getElementById('filter-date-from');
    const toEl = document.getElementById('filter-date-to');
    if (fromEl) fromEl.value = '';
    if (toEl) toEl.value = '';
    document.querySelectorAll('.date-filter-btn').forEach(btn => btn.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
    renderExpensesTable();
}

function applyCustomDateRange() {
    const fromEl = document.getElementById('filter-date-from');
    const toEl = document.getElementById('filter-date-to');
    const dateFrom = fromEl ? fromEl.value : '';
    const dateTo = toEl ? toEl.value : '';

    state.filter.dateFrom = dateFrom;
    state.filter.dateTo = dateTo;

    if (dateFrom || dateTo) {
        state.filter.dateRange = 'custom';
        document.querySelectorAll('.date-filter-btn').forEach(btn => btn.classList.remove('active'));
    } else {
        state.filter.dateRange = 'all';
        document.querySelectorAll('.date-filter-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-range') === 'all');
        });
    }
    renderExpensesTable();
}

function applyFilters() {
    state.filter.category = document.getElementById('filter-category').value;
    state.filter.type = document.getElementById('filter-type').value;
    state.filter.search = (document.getElementById('filter-search').value || '').toLowerCase().trim();
    const sortEl = document.getElementById('filter-sort');
    state.filter.sort = sortEl ? sortEl.value : 'date_desc';
    renderExpensesTable();
}

function resetFilters() {
    document.getElementById('filter-category').value = '';
    document.getElementById('filter-type').value = '';
    document.getElementById('filter-search').value = '';
    const sortEl = document.getElementById('filter-sort');
    if (sortEl) sortEl.value = 'date_desc';
    const fromEl = document.getElementById('filter-date-from');
    const toEl = document.getElementById('filter-date-to');
    if (fromEl) fromEl.value = '';
    if (toEl) toEl.value = '';
    state.filter = { category: '', type: '', search: '', dateRange: 'all', dateFrom: '', dateTo: '', sort: 'date_desc' };
    document.querySelectorAll('.date-filter-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-range') === 'all');
    });
    renderExpensesTable();
}

const selectedExpenseIds = new Set();
let currentFilteredExpenses = [];

function updateBulkSelectionUI() {
    const selectAllEl = document.getElementById('select-all-expenses');
    const deleteBtn = document.getElementById('btn-bulk-delete-expenses');
    const countEl = document.getElementById('selected-expenses-count');

    const totalVisible = currentFilteredExpenses.length;
    const selectedVisibleCount = currentFilteredExpenses.filter(e => selectedExpenseIds.has(e.id)).length;
    const totalSelected = selectedExpenseIds.size;

    if (countEl) countEl.textContent = totalSelected;
    if (deleteBtn) deleteBtn.classList.toggle('d-none', totalSelected === 0);

    if (selectAllEl) {
        if (totalVisible === 0) {
            selectAllEl.checked = false;
            selectAllEl.indeterminate = false;
            selectAllEl.disabled = true;
        } else {
            selectAllEl.disabled = false;
            selectAllEl.checked = (selectedVisibleCount === totalVisible);
            selectAllEl.indeterminate = (selectedVisibleCount > 0 && selectedVisibleCount < totalVisible);
        }
    }
}

function toggleExpenseSelection(id, checkbox) {
    if (checkbox && checkbox.checked) {
        selectedExpenseIds.add(id);
    } else {
        selectedExpenseIds.delete(id);
    }
    updateBulkSelectionUI();
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

function toggleSelectAllExpenses(masterCheckbox) {
    const shouldSelect = Boolean(masterCheckbox && masterCheckbox.checked);
    currentFilteredExpenses.forEach(exp => {
        if (shouldSelect) {
            selectedExpenseIds.add(exp.id);
        } else {
            selectedExpenseIds.delete(exp.id);
        }
    });
    document.querySelectorAll('.expense-select-cb').forEach(cb => {
        cb.checked = shouldSelect;
    });
    updateBulkSelectionUI();
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

async function deleteSelectedExpenses() {
    if (selectedExpenseIds.size === 0) return;
    const count = selectedExpenseIds.size;
    if (!confirm(`Are you sure you want to permanently delete ${count} selected expense(s)? This cannot be undone.`)) {
        return;
    }

    const familyMode = isFamilyMode();
    const idsToDelete = new Set(Array.from(selectedExpenseIds).map(String));
    const currentList = familyMode ? (state.family.expenses || []) : (state.expenses || []);

    if (!familyMode) {
        currentList.filter(e => idsToDelete.has(String(e.id))).forEach(exp => {
            if (exp.payment_method === 'credit_card') {
                adjustCreditCardBalance(exp.card_id, -(Number(exp.amount) || 0));
            }
        });
        state.expenses = currentList.filter(e => !idsToDelete.has(String(e.id)));
        persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);
    } else {
        state.family.expenses = currentList.filter(e => !idsToDelete.has(String(e.id)));
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
    }

    // Clean any matching items from offline queue
    try {
        const queue = JSON.parse(localStorage.getItem('myexpenses_offline_queue') || '[]');
        if (queue.length > 0) {
            const remainingQueue = queue.filter(item => !idsToDelete.has(String(item.id)));
            localStorage.setItem('myexpenses_offline_queue', JSON.stringify(remainingQueue));
        }
    } catch (e) {}

    // Cloud multi-path delete if logged in
    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        const cloudPath = familyMode
            ? `families/${state.family.id}/expenses`
            : `users/${state.user.uid}/expenses`;
        try {
            const updates = {};
            idsToDelete.forEach(id => { updates[id] = null; });
            await db.ref(cloudPath).update(updates);
        } catch (err) {
            console.warn("Cloud bulk delete notice:", err);
        }
    }

    selectedExpenseIds.clear();
    renderExpensesTable();
    renderDashboard();
    renderReportsChart();
    calculateLatteFactor();
    showToast(`Deleted ${count} selected expense(s).`, "success");
}

function renderExpensesTable() {
    renderMobileGestureTip();
    updateActiveFilterBadge();
    const listContainer = document.getElementById('expenses-full-list');
    const { category, type, search, dateRange, dateFrom, dateTo } = state.filter;

    // Prune any selected IDs that no longer exist
    const activeExpenses = getActiveExpenses();
    const existingIds = new Set(activeExpenses.map(e => e.id));
    for (const id of Array.from(selectedExpenseIds)) {
        if (!existingIds.has(id)) selectedExpenseIds.delete(id);
    }

    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const allEntries = [
        ...activeExpenses.map(e => ({
            ...e,
            _txKind: (e.expense_type === 'income' || String(e.id || '').startsWith('inc_')) ? 'income' : 'expense'
        })),
        ...(isFamilyMode() ? [] : (state.incomes || [])).map(i => ({
            ...i,
            _txKind: 'income',
            category: i.source || 'Income',
            expense_type: 'income'
        }))
    ].sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));

    const filtered = allEntries.filter(exp => {
        if (category && exp.category !== category) return false;
        if (type === 'income') {
            if (exp._txKind !== 'income') return false;
        } else if (type) {
            if (exp._txKind === 'income' || exp.expense_type !== type) return false;
        }
        if (search) {
            const desc = (exp.description || '').toLowerCase();
            const cat = (exp.category || '').toLowerCase();
            if (!desc.includes(search) && !cat.includes(search)) return false;
        }

        if (dateRange === 'today') {
            if (exp.date !== todayStr) return false;
        } else if (dateRange === 'week') {
            const expDate = parseLocalDate(exp.date);
            const diffDays = (now - expDate) / (1000 * 60 * 60 * 24);
            if (diffDays < 0 || diffDays > 7) return false;
        } else if (dateRange === 'month') {
            const expDate = parseLocalDate(exp.date);
            if (expDate.getMonth() !== currentMonth || expDate.getFullYear() !== currentYear) return false;
        } else if (dateRange === 'last_month') {
            const expDate = parseLocalDate(exp.date);
            const targetMonth = currentMonth === 0 ? 11 : currentMonth - 1;
            const targetYear = currentMonth === 0 ? currentYear - 1 : currentYear;
            if (expDate.getMonth() !== targetMonth || expDate.getFullYear() !== targetYear) return false;
        } else if (dateRange === 'custom') {
            const expDateStr = (exp.date || '').slice(0, 10);
            if (dateFrom && expDateStr < dateFrom) return false;
            if (dateTo && expDateStr > dateTo) return false;
        }

        return true;
    });

    const sortMode = state.filter.sort || 'date_desc';
    filtered.sort((a, b) => {
        if (sortMode === 'date_asc') {
            return parseLocalDate(a.date || a.createdAt) - parseLocalDate(b.date || b.createdAt);
        }
        if (sortMode === 'amount_desc') {
            return (Number(b.amount) || 0) - (Number(a.amount) || 0);
        }
        if (sortMode === 'amount_asc') {
            return (Number(a.amount) || 0) - (Number(b.amount) || 0);
        }
        if (sortMode === 'category_asc') {
            return String(a.category || '').localeCompare(String(b.category || ''));
        }
        return parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt);
    });

    const expenseItems = filtered.filter(item => item._txKind !== 'income');
    const incomeItems = filtered.filter(item => item._txKind === 'income');
    currentFilteredExpenses = expenseItems;

    const totalExpenseAmount = expenseItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const totalIncomeAmount = incomeItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();
    const countLabelEl = document.getElementById('filter-count-label');
    const totalLabelEl = document.getElementById('filter-total-label');
    const incomeBadgeEl = document.getElementById('filter-income-badge');

    if (type === 'income') {
        document.getElementById('filter-count').textContent = incomeItems.length;
        if (countLabelEl) countLabelEl.textContent = 'income entries';
        if (totalLabelEl) totalLabelEl.textContent = 'Total Income:';
        if (incomeBadgeEl) incomeBadgeEl.classList.add('d-none');
        document.getElementById('filter-total').textContent = `+${sym}${totalIncomeAmount.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    } else {
        document.getElementById('filter-count').textContent = expenseItems.length;
        if (countLabelEl) countLabelEl.textContent = incomeItems.length > 0 ? `expenses (+${incomeItems.length} income)` : 'expenses';
        if (totalLabelEl) totalLabelEl.textContent = 'Total Spent:';
        if (incomeBadgeEl) {
            if (totalIncomeAmount > 0) {
                incomeBadgeEl.textContent = `+${sym}${totalIncomeAmount.toLocaleString(loc, { minimumFractionDigits: 0 })} Income`;
                incomeBadgeEl.classList.remove('d-none');
            } else {
                incomeBadgeEl.classList.add('d-none');
            }
        }
        document.getElementById('filter-total').textContent = `${sym}${totalExpenseAmount.toLocaleString(loc, { minimumFractionDigits: 2 })}`;
    }

    if (filtered.length === 0) {
        if (listContainer) listContainer.innerHTML = `<div class="text-center text-muted py-4 small">No matching transactions found.</div>`;
        updateBulkSelectionUI();
        return;
    }

    if (listContainer) {
        listContainer.innerHTML = filtered.map(exp => {
            if (exp._txKind === 'income') {
                return `
                    <div class="tx-item d-flex align-items-center justify-content-between p-2 p-md-3 border-bottom bg-success-subtle bg-opacity-10" data-inc-id="${exp.id}">
                        <div class="d-flex align-items-center min-w-0 flex-grow-1 me-2">
                            <div class="cat-avatar bg-success-subtle text-success me-2 me-md-3 flex-shrink-0" style="font-size: 1.15rem;">
                                <i class="bi bi-arrow-down-left-circle-fill"></i>
                            </div>
                            <div class="min-w-0 flex-grow-1">
                                <div class="fw-bold text-truncate small">${escapeHtml(exp.description || exp.category || 'Income')}</div>
                                <div class="text-muted d-flex align-items-center flex-wrap gap-1 mt-1" style="font-size: 0.72rem;">
                                    <span>${formatDateDisplay(exp.date)}</span>
                                    <span>•</span>
                                    <span class="badge bg-success" style="font-size: 0.63rem;">Income</span>
                                    <span>•</span>
                                    <span>${escapeHtml(exp.category || 'Salary')}</span>
                                </div>
                            </div>
                        </div>
                        <div class="text-end flex-shrink-0">
                            <div class="tx-amount fw-bold small text-success">
                                +${sym}${Number(exp.amount).toLocaleString(loc, { minimumFractionDigits: 2 })}
                            </div>
                            <div class="d-flex justify-content-end gap-2 mt-1">
                                <button type="button" class="btn btn-sm btn-link text-primary p-0" data-inc-action="edit" data-id="${escapeHtml(String(exp.id))}">
                                    <i class="bi bi-pencil"></i>
                                </button>
                                <button type="button" class="btn btn-sm btn-link text-danger p-0" data-inc-action="delete" data-id="${escapeHtml(String(exp.id))}">
                                    <i class="bi bi-trash"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            }

            const meta = getCategoryMeta(exp.category);
            const isChecked = selectedExpenseIds.has(exp.id) ? 'checked' : '';
            return `
                <div class="tx-item d-flex align-items-center justify-content-between p-2 p-md-3 border-bottom" data-exp-id="${exp.id}">
                    <div class="d-flex align-items-center min-w-0 flex-grow-1 me-2">
                        <input class="form-check-input expense-select-cb me-2 me-md-3 flex-shrink-0" type="checkbox"
                            value="${exp.id}" ${isChecked} onchange="toggleExpenseSelection('${exp.id}', this)" style="cursor: pointer;">
                        <div class="cat-avatar ${meta.class} me-2 me-md-3 flex-shrink-0" style="font-size: 1.15rem;">
                            ${meta.emoji ? `<span>${meta.emoji}</span>` : `<i class="bi ${meta.icon}"></i>`}
                        </div>
                        <div class="min-w-0 flex-grow-1">
                            <div class="fw-bold text-truncate small">${escapeHtml(exp.description || exp.category)}</div>
                            <div class="text-muted d-flex align-items-center flex-wrap gap-1 mt-1" style="font-size: 0.72rem;">
                                <span>${formatDateDisplay(exp.date)}</span>
                                <span>•</span>
                                <span class="badge ${exp.expense_type === 'unwanted' ? 'bg-warning text-dark' : 'bg-success'}" style="font-size: 0.63rem;">${exp.expense_type}</span>
                                <span>•</span>
                                <span>${escapeHtml(exp.category)}</span>
                                <span>•</span>
                                ${exp.payment_method === 'credit_card'
                                    ? `<span class="badge bg-danger-subtle text-danger border border-danger-subtle" style="font-size: 0.63rem;">💳 ${escapeHtml(exp.card_name || 'Credit Card')}</span>`
                                    : `<span class="badge bg-info-subtle text-info border border-info-subtle" style="font-size: 0.63rem;">🏦 Savings/UPI</span>`
                                }
                                ${exp.paidByName ? (() => {
                                    const splitUids = Array.isArray(exp.splitWithUids) && exp.splitWithUids.length ? exp.splitWithUids : Object.keys(state.family?.members || {});
                                    const splitCount = Math.max(1, splitUids.length);
                                    const eachAmt = (Number(exp.amount) || 0) / splitCount;
                                    const myUid = state.user?.uid;
                                    const payerUid = exp.paidByUid || exp.addedByUid || '';
                                    const payerLabel = getMemberDisplayName(payerUid, state.family?.members?.[payerUid] || { name: exp.paidByName });
                                    let myBadge = '';
                                    if (myUid && exp.paidByUid) {
                                        const iPaid = exp.paidByUid === myUid;
                                        const iAmInSplit = splitUids.includes(myUid);
                                        if (iPaid && splitCount > (iAmInSplit ? 1 : 0)) {
                                            const back = iAmInSplit ? (Number(exp.amount) - eachAmt) : Number(exp.amount);
                                            if (back > 0.5) myBadge = ` • Get back ${sym}${back.toLocaleString(loc, { maximumFractionDigits: 0 })}`;
                                        } else if (!iPaid && iAmInSplit) {
                                            myBadge = ` • You owe ${sym}${eachAmt.toLocaleString(loc, { maximumFractionDigits: 0 })}`;
                                        }
                                    }
                                    return `<span class="badge bg-success-subtle text-success border border-success-subtle" style="font-size: 0.63rem;">👤 Paid: ${escapeHtml(payerLabel)} • ${sym}${eachAmt.toLocaleString(loc, { maximumFractionDigits: 0 })}/ea${myBadge}</span>`;
                                })() : (exp.addedByName ? (() => {
                                    const adderUid = exp.addedByUid || '';
                                    const adderLabel = getMemberDisplayName(adderUid, state.family?.members?.[adderUid] || { name: exp.addedByName });
                                    return `<span class="badge bg-success-subtle text-success border border-success-subtle" style="font-size: 0.63rem;">👤 ${escapeHtml(adderLabel)}</span>`;
                                })() : '')}
                            </div>
                        </div>
                    </div>
                    <div class="text-end flex-shrink-0">
                        <div class="tx-amount fw-bold small text-${exp.expense_type === 'unwanted' ? 'warning' : 'primary'}">
                            ${sym}${Number(exp.amount).toLocaleString(loc, { minimumFractionDigits: 2 })}
                        </div>
                        <div class="d-flex justify-content-end gap-2 mt-1">
                            <button type="button" class="btn btn-sm btn-link text-primary p-0" data-exp-action="edit" data-id="${escapeHtml(String(exp.id))}">
                                <i class="bi bi-pencil"></i>
                            </button>
                            <button type="button" class="btn btn-sm btn-link text-danger p-0" data-exp-action="delete" data-id="${escapeHtml(String(exp.id))}">
                                <i class="bi bi-trash"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }
    updateBulkSelectionUI();
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

// ==========================================
// Expense Entry & Editing
// ==========================================
function toggleTxEntryMode() {
    const isIncome = Boolean(document.getElementById('tx-mode-income')?.checked);
    const editId = document.getElementById('expense-edit-id')?.value || '';

    const scannerBox = document.getElementById('expense-scanner-box');
    const expCatGroup = document.getElementById('expense-category-group');
    const incSourceGroup = document.getElementById('income-source-group');
    const expOnlyOpts = document.getElementById('expense-only-options');
    const catSelect = document.getElementById('expense-category');
    const titleEl = document.getElementById('expense-form-title');
    const submitBtn = document.getElementById('expense-submit-btn');
    const descInput = document.getElementById('expense-desc');

    if (scannerBox) scannerBox.classList.toggle('d-none', isIncome);
    if (expCatGroup) expCatGroup.classList.toggle('d-none', isIncome);
    if (incSourceGroup) incSourceGroup.classList.toggle('d-none', !isIncome);
    if (expOnlyOpts) expOnlyOpts.classList.toggle('d-none', isIncome);
    if (catSelect) catSelect.required = !isIncome;

    if (titleEl) {
        if (isIncome) {
            titleEl.innerHTML = editId
                ? '<i class="bi bi-pencil-square text-success me-2"></i>Edit Income'
                : '<i class="bi bi-arrow-down-left-circle text-success me-2"></i>Log Income';
        } else {
            titleEl.innerHTML = editId
                ? '<i class="bi bi-pencil-square text-primary me-2"></i>Edit Expense'
                : '<i class="bi bi-plus-circle text-primary me-2"></i>Add Expense';
        }
    }
    if (submitBtn) {
        submitBtn.className = `btn btn-${isIncome ? 'success' : 'primary'} btn-lg fw-semibold`;
        submitBtn.textContent = isIncome
            ? (editId ? 'Update Income' : 'Save Income')
            : (editId ? 'Update Expense' : 'Save Expense');
    }
    if (descInput) {
        descInput.placeholder = isIncome ? 'e.g. Monthly salary, Freelance project' : 'e.g. Grocery run at DMart';
    }
}

function resetExpenseForm() {
    document.getElementById('expense-edit-id').value = '';
    document.getElementById('expense-amount').value = '';
    document.getElementById('expense-category').value = '';
    document.getElementById('type-wanted').checked = true;
    document.getElementById('expense-desc').value = '';
    const hintEl = document.getElementById('auto-cat-hint');
    if (hintEl) hintEl.textContent = '';
    document.getElementById('expense-date').value = new Date().toISOString().split('T')[0];
    const paySavings = document.getElementById('pay-savings');
    if (paySavings) paySavings.checked = true;
    const txModeExpense = document.getElementById('tx-mode-expense');
    if (txModeExpense) txModeExpense.checked = true;
    const incSource = document.getElementById('income-source');
    if (incSource) incSource.value = 'Salary';
    renderCreditCardsDropdown();
    toggleExpenseCardSelector();
    toggleTxEntryMode();
    renderFamilySplitFormOptions();
}

const AUTO_CATEGORY_RULES = [
    { category: 'Food', keywords: ['swiggy', 'zomato', 'grocery', 'groceries', 'veggies', 'vegetable', 'milk', 'fruits', 'dmart', 'blinkit', 'zepto', 'instamart', 'tea', 'coffee', 'chai', 'lunch', 'dinner', 'breakfast', 'restaurant', 'cafe', 'food'] },
    { category: 'Bills', keywords: ['recharge', 'jio', 'airtel', 'vi', 'bsnl', 'wifi', 'broadband', 'electricity', 'water', 'gas', 'cylinder', 'dth', 'bill', 'rent', 'maintenance'] },
    { category: 'Debt', keywords: ['credit card', 'cc bill', 'emi', 'loan', 'repayment', 'hdfc card', 'icici card', 'sbi card', 'axis card'] },
    { category: 'Lent', keywords: ['lent', 'lend', 'friend', 'iou', 'udhaar', 'borrow', 'loan given', 'split'] },
    { category: 'Investments', keywords: ['gold', 'silver', 'sip', 'mutual fund', 'nifty', 'stocks', 'ppf', 'fd', 'rd', 'nps', 'savings', 'invest'] },
    { category: 'Transportation', keywords: ['uber', 'ola', 'rapido', 'cab', 'auto', 'metro', 'bus', 'train', 'petrol', 'diesel', 'fuel', 'parking', 'toll'] },
    { category: 'Entertainment', keywords: ['netflix', 'prime', 'hotstar', 'spotify', 'movie', 'cinema', 'pvr', 'inox', 'game', 'concert'] },
    { category: 'Shopping', keywords: ['amazon', 'flipkart', 'myntra', 'ajio', 'clothes', 'shoes', 'mall', 'shopping', 'electronics'] },
    { category: 'Healthcare', keywords: ['pharmacy', 'medicine', 'apollo', 'pharmeasy', '1mg', 'doctor', 'hospital', 'clinic', 'dental', 'health'] },
    { category: 'Gifts', keywords: ['gift', 'birthday', 'anniversary', 'wedding', 'present', 'celebration'] },
    { category: 'Education', keywords: ['course', 'udemy', 'coursera', 'book', 'tuition', 'school', 'college', 'exam', 'fee'] }
];

function autoDetectCategoryFromDesc(desc) {
    const catSelect = document.getElementById('expense-category');
    const hintEl = document.getElementById('auto-cat-hint');
    if (!catSelect || !desc) {
        if (hintEl) hintEl.textContent = '';
        return;
    }

    // Only auto-select if user hasn't picked a category yet
    if (catSelect.value && catSelect.value !== '') return;

    const text = desc.toLowerCase().trim();
    if (text.length < 3) return;

    // 1. Check user's custom categories first
    const customMatch = (state.customCategories || []).find(c => text.includes(c.name.toLowerCase()));
    if (customMatch) {
        catSelect.value = customMatch.name;
        handleCategorySelectChange(catSelect);
        if (hintEl) hintEl.innerHTML = `<i class="bi bi-magic text-primary me-1"></i>Auto-matched custom category: <strong>${escapeHtml(customMatch.name)}</strong>`;
        return;
    }

    // 2. Check standard keyword rules
    for (const rule of AUTO_CATEGORY_RULES) {
        if (rule.keywords.some(kw => text.includes(kw))) {
            catSelect.value = rule.category;
            handleCategorySelectChange(catSelect);
            if (hintEl) hintEl.innerHTML = `<i class="bi bi-magic text-primary me-1"></i>Auto-suggested category: <strong>${rule.category}</strong>`;
            return;
        }
    }
}

function adjustAmount(delta) {
    const input = document.getElementById('expense-amount');
    const current = parseFloat(input.value) || 0;
    input.value = (current + delta).toFixed(2);
}

// ==========================================
// Overspend Guardrail & Spending Interceptor
// ==========================================
function checkOverspendGuardrail(category, newAmount, isQuickAdd = false, quickAddArgs = null) {
    if (!state.guardrail_enabled) return false;

    const budgetLimit = Number(state.budgets[category]) || 0;
    if (budgetLimit <= 0) return false;

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    let currentCategorySpend = 0;

    state.expenses.forEach(exp => {
        const d = parseLocalDate(exp.date);
        if (d.getMonth() === currentMonth && d.getFullYear() === currentYear && exp.category === category) {
            currentCategorySpend += (Number(exp.amount) || 0);
        }
    });

    const projectedSpend = currentCategorySpend + Number(newAmount);
    if (projectedSpend > budgetLimit) {
        state.pendingExpense = {
            category,
            newAmount: Number(newAmount),
            currentSpend: currentCategorySpend,
            budgetLimit,
            projectedSpend,
            isQuickAdd,
            quickAddArgs
        };

        const pct = Math.round((projectedSpend / budgetLimit) * 100);
        const overAmt = projectedSpend - budgetLimit;

        const catNameEl = document.getElementById('guardrail-cat-name');
        const pctBadgeEl = document.getElementById('guardrail-pct-badge');
        const curSpendEl = document.getElementById('guardrail-current-spend');
        const newAmtEl = document.getElementById('guardrail-new-amount');
        const limitEl = document.getElementById('guardrail-budget-limit');
        const headlineEl = document.getElementById('guardrail-modal-headline');

        if (catNameEl) catNameEl.textContent = category;
        if (pctBadgeEl) pctBadgeEl.textContent = `${pct}% of Budget`;
        if (curSpendEl) curSpendEl.textContent = `₹${currentCategorySpend.toLocaleString('en-IN')}`;
        if (newAmtEl) newAmtEl.textContent = `₹${Number(newAmount).toLocaleString('en-IN')}`;
        if (limitEl) limitEl.textContent = `₹${budgetLimit.toLocaleString('en-IN')}`;
        if (headlineEl) {
            headlineEl.innerHTML = `<i class="bi bi-exclamation-octagon me-1"></i>Adding ₹${Number(newAmount).toLocaleString('en-IN')} pushes ${category} over budget by <strong>₹${overAmt.toLocaleString('en-IN')}</strong>!`;
        }

        const modalEl = document.getElementById('overspendGuardrailModal');
        if (modalEl) new bootstrap.Modal(modalEl).show();
        return true;
    }
    return false;
}

async function confirmOverrideAndSaveExpense() {
    const modalEl = document.getElementById('overspendGuardrailModal');
    if (modalEl) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    if (!state.pendingExpense) return;
    const pending = state.pendingExpense;
    state.pendingExpense = null;

    if (pending.isQuickAdd && pending.quickAddArgs) {
        await executeDirectExpenseSave(
            pending.quickAddArgs.amount,
            pending.quickAddArgs.category,
            pending.quickAddArgs.type,
            pending.quickAddArgs.description
        );
    } else {
        await executeExpenseFormSave();
    }
    showToast("Expense logged (Budget limit overridden).", "warning");
}

async function divertPendingExpenseToWishlist() {
    const modalEl = document.getElementById('overspendGuardrailModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }

    if (!state.pendingExpense) return;
    const pending = state.pendingExpense;
    state.pendingExpense = null;

    if (!state.user) state.user = getOrCreateGuestUser();

    const id = 'wish_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    const wishItem = {
        id,
        name: `${pending.category} purchase`,
        price: pending.newAmount,
        category: pending.category,
        note: "Saved by Spending Guardrail",
        addedAt: new Date().toISOString(),
        status: 'cooling'
    };

    state.wishlist.unshift(wishItem);
    persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);

    resetExpenseForm();
    navigate('dashboard');
    switchAdvisorTab('wishlist');
    showToast("Smart self-control! Purchase paused in 48-Hour Wishlist.", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/wishlist/${id}`).set(wishItem);
        } catch (err) {
            console.warn("Error moving to wishlist in cloud:", err);
        }
    }
}

function toggleGuardrailSetting(enabled) {
    state.guardrail_enabled = !!enabled;
    showToast(state.guardrail_enabled ? "Overspend Guardrail enabled." : "Overspend Guardrail disabled.", "info");
}

function quickAddExpense(amount, category, type, description) {
    if (!state.user) {
        state.user = getOrCreateGuestUser();
    }

    if (checkOverspendGuardrail(category, amount, true, { amount, category, type, description })) {
        return; // Guardrail modal triggered
    }

    const newExpense = {
        amount: Number(amount),
        category: category,
        expense_type: type,
        description: description,
        date: new Date().toISOString().split('T')[0]
    };

    saveExpenseRecord(newExpense);
}

async function handleSaveExpense(e) {
    e.preventDefault();
    if (!state.user) {
        state.user = getOrCreateGuestUser();
    }

    const isIncome = Boolean(document.getElementById('tx-mode-income')?.checked);
    const editId = document.getElementById('expense-edit-id').value;
    const amount = parseFloat(document.getElementById('expense-amount').value);

    if (!amount || amount <= 0) {
        showToast(isIncome ? "Please enter a valid income amount." : "Please enter a valid expense amount.", "warning");
        return;
    }

    if (isIncome) {
        await executeIncomeFormSave();
        return;
    }

    const category = document.getElementById('expense-category').value;
    if (!category) {
        showToast("Please select a category.", "warning");
        return;
    }

    // Only apply guardrail to new expenses, not edits
    if (!editId && checkOverspendGuardrail(category, amount, false, null)) {
        return; // Guardrail intercepted
    }

    await executeExpenseFormSave();
}

async function executeIncomeFormSave() {
    const editId = document.getElementById('expense-edit-id').value;
    const amount = parseFloat(document.getElementById('expense-amount').value);
    const source = document.getElementById('income-source')?.value || 'Salary';
    const date = document.getElementById('expense-date').value || new Date().toISOString().split('T')[0];
    const description = document.getElementById('expense-desc').value.trim();

    await saveIncomeRecord({
        amount,
        source,
        date,
        description
    }, editId || null);

    resetExpenseForm();
    navigate('dashboard');
}

async function executeExpenseFormSave() {
    const editId = document.getElementById('expense-edit-id').value;
    const amount = parseFloat(document.getElementById('expense-amount').value);
    const category = document.getElementById('expense-category').value;
    const type = document.querySelector('input[name="expenseType"]:checked')?.value || 'wanted';
    const date = document.getElementById('expense-date').value || new Date().toISOString().split('T')[0];
    const description = document.getElementById('expense-desc').value.trim();
    const paymentMethod = document.querySelector('input[name="paymentMethod"]:checked')?.value || 'savings';
    const cardSelect = document.getElementById('expense-card-id');
    const cardId = paymentMethod === 'credit_card' && cardSelect ? cardSelect.value : '';
    const matchedCard = (state.creditCards || []).find(c => c.id === cardId);
    const cardName = paymentMethod === 'credit_card' ? (matchedCard ? matchedCard.name : 'Credit Card') : '';

    const expenseData = {
        amount: amount,
        category: category,
        expense_type: type,
        date: date,
        description: description,
        payment_method: paymentMethod,
        card_id: cardId,
        card_name: cardName
    };

    if (isFamilyMode()) {
        const paidByUid = document.getElementById('expense-paid-by')?.value || state.user.uid;
        const membersObj = state.family?.members || {};
        const paidMember = membersObj[paidByUid];
        expenseData.paidByUid = paidByUid;
        expenseData.paidByName = paidMember ? (paidMember.name || paidMember.email || 'Member') : (state.profile.username || 'Member');
        const checkedSplit = Array.from(document.querySelectorAll('.split-member-cb:checked')).map(cb => cb.value);
        expenseData.splitWithUids = checkedSplit.length > 0 ? checkedSplit : Object.keys(membersObj);
    }

    await saveExpenseRecord(expenseData, editId || null);
    resetExpenseForm();
    navigate('dashboard');
}

function editExpense(id) {
    const exp = getActiveExpenses().find(e => String(e.id) === String(id));
    if (!exp) return;

    const txModeExpense = document.getElementById('tx-mode-expense');
    if (txModeExpense) txModeExpense.checked = true;
    document.getElementById('expense-edit-id').value = id;
    toggleTxEntryMode();

    document.getElementById('expense-amount').value = exp.amount;
    document.getElementById('expense-category').value = exp.category;
    document.getElementById(exp.expense_type === 'unwanted' ? 'type-unwanted' : 'type-wanted').checked = true;
    document.getElementById('expense-date').value = exp.date;
    document.getElementById('expense-desc').value = exp.description || '';
    const isCC = exp.payment_method === 'credit_card';
    const payEl = document.getElementById(isCC ? 'pay-credit-card' : 'pay-savings');
    if (payEl) payEl.checked = true;
    renderCreditCardsDropdown();
    toggleExpenseCardSelector();
    if (isCC && exp.card_id) {
        const cardSel = document.getElementById('expense-card-id');
        if (cardSel) cardSel.value = exp.card_id;
    }
    renderFamilySplitFormOptions(exp.paidByUid || null, exp.splitWithUids || null);
    document.getElementById('expense-form-title').innerHTML = '<i class="bi bi-pencil-square text-primary me-2"></i>Edit Expense';
    document.getElementById('expense-submit-btn').textContent = 'Update Expense';

    navigate('add-expense', { editMode: true });
}

function editIncome(id) {
    const inc = (state.incomes || []).find(i => i.id === id);
    if (!inc) return;

    const txModeIncome = document.getElementById('tx-mode-income');
    if (txModeIncome) txModeIncome.checked = true;
    document.getElementById('expense-edit-id').value = id;
    toggleTxEntryMode();

    document.getElementById('expense-amount').value = inc.amount;
    const incSource = document.getElementById('income-source');
    if (incSource) incSource.value = inc.source || 'Salary';
    document.getElementById('expense-date').value = inc.date;
    document.getElementById('expense-desc').value = inc.description || '';

    navigate('add-expense', { editMode: true });
}

function deleteIncome(id) {
    if (!confirm("Are you sure you want to delete this income entry?")) return;
    deleteIncomeRecord(id);
}

function deleteExpense(id) {
    if (!confirm("Are you sure you want to delete this expense?")) return;
    deleteExpenseRecord(id);
}

function openClearExpensesModal() {
    if (!state.expenses || state.expenses.length === 0) {
        showToast("No expenses to clear.", "info");
        return;
    }

    const isRegistered = Boolean(typeof auth !== 'undefined' && auth && auth.currentUser && state.user && !state.user.isGuest);
    if (!isRegistered) {
        if (confirm(`Are you sure you want to permanently delete all ${state.expenses.length} expense transaction(s)? This cannot be undone.`)) {
            executeClearAllExpenses();
        }
        return;
    }

    const modalEl = document.getElementById('clearExpensesPasswordModal');
    if (!modalEl) return;

    const countEl = document.getElementById('clear-expenses-count');
    if (countEl) countEl.textContent = state.expenses.length;

    const pwdInput = document.getElementById('clear-expenses-password');
    const pwdLabel = document.getElementById('clear-password-label');
    const pwdHelp = document.getElementById('clear-password-help');
    const errorEl = document.getElementById('clear-expenses-error');

    if (errorEl) {
        errorEl.classList.add('d-none');
        errorEl.textContent = '';
    }
    if (pwdInput) pwdInput.value = '';

    if (pwdLabel) pwdLabel.textContent = `Account Password (${auth.currentUser.email})`;
    if (pwdHelp) pwdHelp.textContent = 'Please enter your account password to authorize permanent deletion of all expenses from your cloud account.';
    if (pwdInput) {
        pwdInput.type = 'password';
        pwdInput.placeholder = 'Enter your account password';
    }

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
        setTimeout(() => {
            if (pwdInput) pwdInput.focus();
        }, 300);
    }
}

function confirmClearAllExpenses() {
    openClearExpensesModal();
}

async function executeClearAllExpenses() {
    state.expenses = [];
    persistLocalData(STORAGE_KEYS.EXPENSES, []);
    localStorage.removeItem('myexpenses_offline_queue');

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/expenses`).remove();
        } catch (err) {
            console.warn("Cloud clear notice:", err);
        }
    }

    renderDashboard();
    renderExpensesTable();
    renderReportsChart();
    calculateLatteFactor();
    showToast("All expense transactions have been permanently cleared.", "success");
}

async function confirmResetAllData() {
    if (!confirm("⚠️ FACTORY RESET ALL DATA:\n\nAre you sure you want to completely reset all data to zero?\n\nThis will clear:\n• All Expense Transactions\n• Monthly Income & Budget\n• Savings Goal & Emergency Fund\n• Category Budgets & Custom Categories\n• Subscriptions & Wishlist\n• Net Worth Assets & Debts\n\nThis cannot be undone!")) {
        return;
    }

    state.expenses = [];
    state.profile = {
        username: state.user && !state.user.isGuest ? (state.profile.username || "User") : "Guest",
        email: state.user ? (state.user.email || "") : "",
        monthly_income: 0,
        monthly_budget: 0,
        emergency_fund_balance: 0,
        saved_by_control: 0
    };
    state.goal = { target_amount: 0, target_months: 1 };
    state.budgets = {};
    state.subscriptions = [];
    state.wishlist = [];
    state.netWorth = { cash: 0, stocks: 0, epf: 0, other: 0, cards: 0, personal: 0, vehicle: 0, home: 0 };
    state.customCategories = [];
    state.creditCards = [];
    state.incomes = [];

    // Clear local storage
    persistLocalData(STORAGE_KEYS.EXPENSES, []);
    persistLocalData(STORAGE_KEYS.PROFILE, state.profile);
    persistLocalData(STORAGE_KEYS.GOAL, state.goal);
    persistLocalData(STORAGE_KEYS.BUDGETS, {});
    persistLocalData(STORAGE_KEYS.SUBSCRIPTIONS, []);
    persistLocalData(STORAGE_KEYS.WISHLIST, []);
    persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);
    persistLocalData(STORAGE_KEYS.CUSTOM_CATEGORIES, []);
    persistLocalData(STORAGE_KEYS.CREDIT_CARDS, []);
    persistLocalData(STORAGE_KEYS.INCOMES, []);
    localStorage.removeItem('myexpenses_offline_queue');

    // Cloud reset if logged in
    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}`).set({
                profile: state.profile,
                goal: state.goal,
                net_worth: state.netWorth,
                expenses: null,
                budgets: null,
                subscriptions: null,
                wishlist: null,
                customCategories: null,
                creditCards: null,
                incomes: null
            });
        } catch (err) {
            console.warn("Cloud reset notice:", err);
        }
    }

    // Refresh all views
    renderDashboard();
    renderExpensesTable();
    renderReportsChart();
    updateUserUI();
    updateBudgetsUI();
    calculateLatteFactor();
    showToast("All application data has been reset to zero.", "success");
}

async function confirmDeleteAccount() {
    if (!confirm("⚠️ DELETE ACCOUNT & ALL DATA:\n\nThis will permanently delete your SpendWise account, cloud database records, and all local data on this device.\n\nThis cannot be undone. Continue?")) {
        return;
    }

    const isRegistered = Boolean(typeof auth !== 'undefined' && auth && auth.currentUser && state.user && !state.user.isGuest);
    if (isRegistered) {
        try {
            if (isFirebaseReady && db && navigator.onLine) {
                await db.ref(`users/${state.user.uid}`).remove();
            }
            await auth.currentUser.delete();
        } catch (err) {
            if (err && err.code === 'auth/requires-recent-login') {
                showToast("Please sign out and sign back in, then tap Delete Account again to confirm.", "warning");
                return;
            }
            console.warn("Account deletion error:", err);
            showToast(err?.message || "Could not delete cloud account right now.", "danger");
            return;
        }
    }

    Object.values(STORAGE_KEYS).forEach(k => localStorage.removeItem(k));
    localStorage.removeItem('myexpenses_offline_queue');
    state.user = getOrCreateGuestUser();
    loadAllLocalData();
    try {
        updateUserUI();
        renderDashboard();
    } catch (uiErr) {
        console.warn("Profile UI refresh notice:", uiErr);
    }
    showToast("Account and all data permanently deleted.", "info");
    navigate('landing');
}

async function handleVerifyPasswordAndClear(e) {
    e.preventDefault();

    const pwdInput = document.getElementById('clear-expenses-password');
    const errorEl = document.getElementById('clear-expenses-error');
    const spinner = document.getElementById('clear-expenses-spinner');
    const submitBtn = document.getElementById('btn-confirm-clear-expenses');

    if (!pwdInput) return;
    const enteredValue = pwdInput.value;
    if (!enteredValue) {
        if (errorEl) {
            errorEl.textContent = "Please enter your password.";
            errorEl.classList.remove('d-none');
        }
        return;
    }

    if (errorEl) errorEl.classList.add('d-none');
    if (spinner) spinner.classList.remove('d-none');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const isRegistered = Boolean(typeof auth !== 'undefined' && auth && auth.currentUser && state.user && !state.user.isGuest);
        if (isRegistered) {
            const email = auth.currentUser.email;
            if (!firebase || !firebase.auth || !firebase.auth.EmailAuthProvider) {
                throw new Error("Authentication service is unavailable.");
            }
            const credential = firebase.auth.EmailAuthProvider.credential(email, enteredValue);
            await auth.currentUser.reauthenticateWithCredential(credential);
        }

        await executeClearAllExpenses();

        const modalEl = document.getElementById('clearExpensesPasswordModal');
        if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
            const modal = bootstrap.Modal.getInstance(modalEl);
            if (modal) modal.hide();
        }
    } catch (err) {
        console.error("Password verification error:", err);
        if (errorEl) {
            let msg = err.message || "Password verification failed.";
            if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
                msg = "Incorrect account password. Deletion blocked.";
            } else if (err.code === 'auth/too-many-requests') {
                msg = "Too many failed attempts. Please try again later.";
            }
            errorEl.textContent = msg;
            errorEl.classList.remove('d-none');
        }
        if (pwdInput) {
            pwdInput.select();
        }
    } finally {
        if (spinner) spinner.classList.add('d-none');
        if (submitBtn) submitBtn.disabled = false;
    }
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
    const paymentTotals = {};
    const monthlyTotals = new Array(12).fill(0);
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const lastMonthDate = new Date(currentYear, currentMonth - 1, 1);
    const monthFilter = document.getElementById('reports-month-filter')?.value || 'all';

    getActiveExpenses().forEach(exp => {
        const amt = Number(exp.amount) || 0;
        const d = parseLocalDate(exp.date);

        if (d.getFullYear() === currentYear) {
            monthlyTotals[d.getMonth()] += amt;
        }

        if (monthFilter === 'current' && (d.getMonth() !== currentMonth || d.getFullYear() !== currentYear)) {
            return;
        }
        if (monthFilter === 'last' && (d.getMonth() !== lastMonthDate.getMonth() || d.getFullYear() !== lastMonthDate.getFullYear())) {
            return;
        }

        allTotal += amt;
        if (exp.expense_type === 'unwanted') {
            unwantedTotal += amt;
        } else {
            wantedTotal += amt;
        }

        categoryTotals[exp.category] = (categoryTotals[exp.category] || 0) + amt;
        const payLabel = exp.payment_method === 'credit_card'
            ? `💳 ${exp.card_name || 'Credit Card'}`
            : '🏦 Savings / UPI';
        paymentTotals[payLabel] = (paymentTotals[payLabel] || 0) + amt;
    });

    const unwantedPct = allTotal > 0 ? (unwantedTotal / allTotal * 100).toFixed(1) : 0;

    document.getElementById('rep-total').textContent = `₹${allTotal.toLocaleString('en-IN')}`;
    document.getElementById('rep-wanted').textContent = `₹${wantedTotal.toLocaleString('en-IN')}`;
    document.getElementById('rep-unwanted').textContent = `₹${unwantedTotal.toLocaleString('en-IN')}`;
    document.getElementById('rep-unwanted-pct').textContent = `${unwantedPct}%`;

    const baseColors = ['#007bff', '#28a745', '#ffc107', '#dc3545', '#17a2b8', '#6610f2', '#fd7e14', '#20c997'];
    const labels = Object.keys(categoryTotals);
    const dynamicColors = labels.map((_, idx) => {
        if (idx < baseColors.length) return baseColors[idx];
        const hue = Math.round(((idx - baseColors.length) * 137.5) % 360);
        return `hsl(${hue}, 68%, 52%)`;
    });
    let chartConfig;

    if (chartType === 'category') {
        const filterSuffix = monthFilter === 'current' ? ' (This Month)' : (monthFilter === 'last' ? ' (Last Month)' : ' (All Time)');
        document.getElementById('reports-chart-title').textContent = `Expenses by Category${filterSuffix}`;
        const data = Object.values(categoryTotals);

        chartConfig = {
            type: 'doughnut',
            data: {
                labels: labels.length ? labels : ['No Expenses'],
                datasets: [{
                    data: data.length ? data : [0],
                    backgroundColor: dynamicColors.length ? dynamicColors : baseColors
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } }
            }
        };
    } else if (chartType === 'monthly') {
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        if (monthFilter === 'all') {
            document.getElementById('reports-chart-title').textContent = `Monthly Spending Trend (${currentYear})`;
            chartConfig = {
                type: 'bar',
                data: {
                    labels: monthNames,
                    datasets: [{
                        label: `Expenses ${currentYear} (₹)`,
                        data: monthlyTotals,
                        backgroundColor: '#10b981',
                        borderRadius: 6
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                        x: { grid: { display: false } },
                        y: { beginAtZero: true }
                    }
                }
            };
        } else {
            const targetMonth = monthFilter === 'last' ? lastMonthDate.getMonth() : currentMonth;
            const targetYear = monthFilter === 'last' ? lastMonthDate.getFullYear() : currentYear;
            const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
            const dailyTotals = new Array(daysInMonth).fill(0);

            state.expenses.forEach(exp => {
                const d = parseLocalDate(exp.date);
                if (d.getMonth() === targetMonth && d.getFullYear() === targetYear) {
                    const idx = d.getDate() - 1;
                    if (idx >= 0 && idx < daysInMonth) {
                        dailyTotals[idx] += Number(exp.amount) || 0;
                    }
                }
            });

            const dateLabels = dailyTotals.map((_, i) => `${i + 1}`);
            document.getElementById('reports-chart-title').textContent = `Datewise Spending (${monthNames[targetMonth]} ${targetYear})`;
            chartConfig = {
                type: 'bar',
                data: {
                    labels: dateLabels,
                    datasets: [{
                        label: `Daily Spend - ${monthNames[targetMonth]} ${targetYear} (₹)`,
                        data: dailyTotals,
                        backgroundColor: '#10b981',
                        borderRadius: 6
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                        x: { grid: { display: false } },
                        y: { beginAtZero: true }
                    }
                }
            };
        }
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
    } else if (chartType === 'payment') {
        const filterSuffix = monthFilter === 'current' ? ' (This Month)' : (monthFilter === 'last' ? ' (Last Month)' : ' (All Time)');
        document.getElementById('reports-chart-title').textContent = `Spending by Payment / Card${filterSuffix}`;
        const payLabels = Object.keys(paymentTotals);
        const payData = Object.values(paymentTotals);
        const payColors = payLabels.map((lbl, idx) =>
            lbl.startsWith('🏦') ? '#0d6efd' : ['#dc3545', '#fd7e14', '#6610f2', '#e83e8c', '#20c997'][idx % 5]
        );
        chartConfig = {
            type: 'doughnut',
            data: {
                labels: payLabels.length ? payLabels : ['No Expenses'],
                datasets: [{
                    data: payData.length ? payData : [0],
                    backgroundColor: payColors.length ? payColors : ['#0d6efd']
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

    const sortedCats = Object.entries(categoryTotals)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);

    const topListEl = document.getElementById('rep-top-categories');
    if (sortedCats.length === 0) {
        topListEl.innerHTML = `<div class="p-3 text-muted text-center small">No expenses recorded yet.</div>`;
    } else {
        topListEl.innerHTML = sortedCats.map(([cat, amt], idx) => `
            <div class="list-group-item d-flex justify-content-between align-items-center py-2 px-3">
                <div>
                    <span class="badge bg-primary rounded-pill me-2">${idx + 1}</span>
                    <span class="fw-semibold small">${cat}</span>
                </div>
                <span class="fw-bold small">₹${amt.toLocaleString('en-IN')}</span>
            </div>
        `).join('');
    }

    const adviceEl = document.getElementById('rep-savings-advice');
    const insights = [];

    if (unwantedTotal > 0) {
        const potentialSave = unwantedTotal * 0.5;
        insights.push(`
            <div class="alert alert-info py-2 mb-2 small">
                <i class="bi bi-lightbulb me-2"></i>
                You could save <strong>₹${potentialSave.toLocaleString('en-IN')}</strong> by reducing your unwanted impulse purchases by 50%.
            </div>
        `);
    }

    if (unwantedPct > 25) {
        insights.push(`
            <div class="alert alert-warning py-2 mb-2 small">
                <i class="bi bi-exclamation-triangle me-2"></i>
                ${unwantedPct}% of spending is on avoidable items. Try creating a 24-hour cooling off rule before buying non-essentials.
            </div>
        `);
    } else {
        insights.push(`
            <div class="alert alert-success py-2 mb-2 small">
                <i class="bi bi-shield-check me-2"></i>
                Disciplined spending! Only ${unwantedPct}% went toward unwanted items.
            </div>
        `);
    }

    adviceEl.innerHTML = insights.join('');
    if (isPrivacyModeEnabled()) applyPrivacyMasking();
}

// ==========================================
// Settings Handlers (Profile, Goal, Budgets)
// ==========================================
async function handleUpdateProfile(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();
    const username = document.getElementById('settings-username').value.trim();
    const currencyEl = document.getElementById('settings-currency');
    const currency = currencyEl ? currencyEl.value : (state.profile.currency || '₹');
    const income = parseFloat(document.getElementById('settings-income').value) || 0;
    const emergency = parseFloat(document.getElementById('settings-emergency-fund').value) || 0;

    state.profile.username = username;
    state.profile.currency = currency;
    state.profile.monthly_income = income;
    state.profile.emergency_fund_balance = emergency;
    persistLocalData(STORAGE_KEYS.PROFILE, state.profile);

    if (state.family && state.family.id && state.user && state.family.members && state.family.members[state.user.uid]) {
        state.family.members[state.user.uid].name = username;
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
    }

    const statusEl = document.getElementById('profile-save-status');
    const saveBtn = document.getElementById('btn-save-profile');
    if (statusEl) {
        statusEl.className = 'small fw-semibold text-muted';
        statusEl.textContent = 'Saving...';
    }
    if (saveBtn) saveBtn.disabled = true;

    try {
        updateUserUI();
        renderDashboard();
    } catch (uiErr) {
        console.warn("Profile UI refresh notice:", uiErr);
    }

    const cloudUid = (state.user && !state.user.isGuest && state.user.uid)
        ? state.user.uid
        : (typeof auth !== 'undefined' && auth && auth.currentUser ? auth.currentUser.uid : null);

    if (isFirebaseReady && db && cloudUid && navigator.onLine) {
        try {
            await db.ref(`users/${cloudUid}/profile`).update({
                username: username,
                currency: currency,
                monthly_income: income,
                emergency_fund_balance: emergency
            });
            if (typeof auth !== 'undefined' && auth && auth.currentUser && username) {
                auth.currentUser.updateProfile({ displayName: username }).catch(() => {});
            }
            if (state.family && state.family.id) {
                db.ref(`families/${state.family.id}/members/${cloudUid}`).update({ name: username }).catch(() => {});
            }
            if (statusEl) {
                statusEl.className = 'small fw-semibold text-success';
                statusEl.innerHTML = '<i class="bi bi-check-circle-fill me-1"></i>Saved to Cloud';
            }
            showToast("Profile & Wealth settings saved to Cloud!", "success");
        } catch (err) {
            console.warn("Cloud profile update failed:", err);
            if (statusEl) {
                statusEl.className = 'small fw-semibold text-danger';
                statusEl.textContent = `Cloud save failed: ${err?.code || err?.message || 'Error'}`;
            }
            showToast("Saved locally, but cloud sync failed. Check connection or RTDB rules.", "warning");
        }
    } else {
        if (statusEl) {
            statusEl.className = 'small fw-semibold text-success';
            statusEl.innerHTML = '<i class="bi bi-check-circle-fill me-1"></i>Saved locally';
        }
        showToast("Profile & Wealth settings updated locally!", "success");
    }
    if (saveBtn) saveBtn.disabled = false;
}

async function handleUpdateGoal(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();
    const target = parseFloat(document.getElementById('settings-goal-target').value) || 0;
    const months = parseInt(document.getElementById('settings-goal-months').value) || 1;

    state.goal.target_amount = target;
    state.goal.target_months = months;
    persistLocalData(STORAGE_KEYS.GOAL, state.goal);

    showToast("Savings goal updated successfully!", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        try {
            await db.ref(`users/${state.user.uid}/goal`).set({
                target_amount: target,
                target_months: months
            });
        } catch (err) {
            console.warn("Cloud goal update failed:", err);
        }
    }
}

async function handleUpdateBudgets(e) {
    e.preventDefault();
    if (!state.user) state.user = getOrCreateGuestUser();

    const updated = {};
    document.querySelectorAll('.budget-category-input').forEach(input => {
        const cat = input.dataset.category;
        if (cat) {
            const val = parseFloat(input.value);
            if (val > 0) {
                updated[cat] = val;
            }
        }
    });

    if (isFamilyMode()) {
        state.family.budgets = updated;
        persistLocalData(STORAGE_KEYS.FAMILY, state.family);
    } else {
        state.budgets = updated;
        persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
    }

    updateBudgetsUI();
    if (state.activeView === 'dashboard') renderDashboard();
    showToast(isFamilyMode() ? "Family category limits saved!" : "Category limits saved!", "success");

    if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
        const cloudPath = isFamilyMode() ? `families/${state.family.id}/budgets` : `users/${state.user.uid}/budgets`;
        try {
            await db.ref(cloudPath).set(updated);
        } catch (err) {
            console.warn("Cloud budgets update failed:", err);
        }
    }
}

// ==========================================
// Data Export (CSV & JSON)
// ==========================================
function exportExpensesCSV() {
    const sym = getCurrencySymbol();
    const lines = [];

    // 1. Transactions Table
    lines.push(["Expense ID", "Date", "Category", "Amount", "Currency", "Priority", "Payment Method", "Card Name", "Description", "Created At"].join(","));
    let totalCsvAmount = 0;
    (state.expenses || []).forEach(e => {
        const amt = Number(e.amount) || 0;
        totalCsvAmount += amt;
        const payLabel = e.payment_method === 'credit_card' ? 'Credit Card' : 'Savings / UPI';
        const cardName = e.payment_method === 'credit_card' ? (e.card_name || 'Credit Card') : '';
        lines.push([
            `"${e.id}"`,
            `"${e.date}"`,
            `"${(e.category || '').replace(/"/g, '""')}"`,
            amt,
            `"${sym}"`,
            `"${e.expense_type || 'wanted'}"`,
            `"${payLabel}"`,
            `"${cardName.replace(/"/g, '""')}"`,
            `"${(e.description || '').replace(/"/g, '""')}"`,
            `"${e.createdAt || ''}"`
        ].join(","));
    });
    lines.push(["", "", `"TOTAL"`, totalCsvAmount, `"${sym}"`, "", "", "", `"${(state.expenses || []).length} transaction(s)"`, ""].join(","));

    // 2. Profile, Goal & Net Worth Snapshot
    const nw = state.netWorth || {};
    const totalAssets = (Number(nw.cash) || 0) + (Number(nw.stocks) || 0) + (Number(nw.epf) || 0) + (Number(nw.other) || 0);
    const totalDebts = (Number(nw.cards) || 0) + (Number(nw.personal) || 0) + (Number(nw.vehicle) || 0) + (Number(nw.home) || 0);
    lines.push("");
    lines.push(`"--- FINANCIAL SNAPSHOT (${sym}) ---"`);
    lines.push(`"Account","${(state.profile.username || 'User').replace(/"/g, '""')}"`);
    lines.push(`"Monthly Income",${Number(state.profile.monthly_income) || 0}`);
    lines.push(`"Emergency Fund",${Number(state.profile.emergency_fund_balance) || 0}`);
    lines.push(`"Savings Goal Target",${Number(state.goal?.target_amount) || 0}`);
    lines.push(`"Savings Goal Months",${Number(state.goal?.target_months) || 1}`);
    lines.push(`"Total Assets",${totalAssets}`);
    lines.push(`"Total Debts",${totalDebts}`);
    lines.push(`"Net Worth",${totalAssets - totalDebts}`);

    // 3. Credit Cards
    if ((state.creditCards || []).length > 0) {
        lines.push("");
        lines.push(`"--- CREDIT CARDS & BILLS DUE ---"`);
        lines.push(["Card Name", "Bill Due"].join(","));
        state.creditCards.forEach(c => {
            lines.push([`"${(c.name || '').replace(/"/g, '""')}"`, Number(c.balance) || 0].join(","));
        });
    }

    // 4. Category Budgets
    const budgetKeys = Object.keys(state.budgets || {});
    if (budgetKeys.length > 0) {
        lines.push("");
        lines.push(`"--- CATEGORY MONTHLY LIMITS ---"`);
        lines.push(["Category", "Monthly Limit"].join(","));
        budgetKeys.forEach(cat => {
            lines.push([`"${cat.replace(/"/g, '""')}"`, Number(state.budgets[cat]) || 0].join(","));
        });
    }

    // 5. Subscriptions
    if ((state.subscriptions || []).length > 0) {
        lines.push("");
        lines.push(`"--- RECURRING SUBSCRIPTIONS ---"`);
        lines.push(["Name", "Category", "Amount", "Due Day"].join(","));
        state.subscriptions.forEach(s => {
            lines.push([`"${(s.name || '').replace(/"/g, '""')}"`, `"${(s.category || '').replace(/"/g, '""')}"`, Number(s.amount) || 0, Number(s.due_day) || 1].join(","));
        });
    }

    const csvContent = lines.join("\n");
    downloadFile(csvContent, `myexpenses_full_report_${new Date().toISOString().split('T')[0]}.csv`, 'text/csv');
    showToast("Full CSV report downloaded!", "success");
}

async function exportMonthlyPDF() {
    const now = new Date();
    const sel = state.selectedMonth || { month: now.getMonth(), year: now.getFullYear() };
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const periodLabel = `${monthNames[sel.month]} ${sel.year}`;
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();
    const fmt = (n) => `${sym}${(Number(n) || 0).toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const monthExpenses = (state.expenses || []).filter(exp => {
        const d = parseLocalDate(exp.date);
        return d.getMonth() === sel.month && d.getFullYear() === sel.year;
    }).sort((a, b) => new Date(a.date) - new Date(b.date));

    let totalSpent = 0;
    let needsTotal = 0;
    let wantsTotal = 0;
    let ccSpentTotal = 0;
    let savingsSpentTotal = 0;
    const catTotals = {};

    monthExpenses.forEach(exp => {
        const amt = Number(exp.amount) || 0;
        totalSpent += amt;
        if (exp.expense_type === 'unwanted') wantsTotal += amt;
        else needsTotal += amt;
        if (exp.payment_method === 'credit_card') ccSpentTotal += amt;
        else savingsSpentTotal += amt;
        catTotals[exp.category] = (catTotals[exp.category] || 0) + amt;
    });

    const income = getTotalMonthlyIncome(sel.month, sel.year);
    const netSavings = income - totalSpent;
    const savingsRate = income > 0 ? ((netSavings / income) * 100).toFixed(1) : '0.0';
    const emergencyFund = Number(state.profile.emergency_fund_balance) || 0;
    const runwayMonths = needsTotal > 0 ? (emergencyFund / needsTotal).toFixed(1) : (emergencyFund > 0 ? '∞' : '0.0');

    // Net Worth & Goal
    const nw = state.netWorth || {};
    const totalAssets = (Number(nw.cash) || 0) + (Number(nw.stocks) || 0) + (Number(nw.epf) || 0) + (Number(nw.other) || 0);
    const totalDebts = (Number(nw.cards) || 0) + (Number(nw.personal) || 0) + (Number(nw.vehicle) || 0) + (Number(nw.home) || 0);
    const netWorth = totalAssets - totalDebts;
    const goalTarget = Number(state.goal?.target_amount) || 0;
    const goalMonths = Number(state.goal?.target_months) || 1;

    // Categories + Budget Limits
    const allCatNames = new Set([...Object.keys(catTotals), ...Object.keys(state.budgets || {})]);
    const catRows = Array.from(allCatNames)
        .map(cat => ({ cat, spent: catTotals[cat] || 0, limit: Number((state.budgets || {})[cat]) || 0 }))
        .sort((a, b) => b.spent - a.spent || b.limit - a.limit)
        .map(({ cat, spent, limit }) => {
            const pct = totalSpent > 0 ? ((spent / totalSpent) * 100).toFixed(1) : '0.0';
            const status = limit > 0
                ? (spent > limit ? `<span class="pill pill-danger">Over +${fmt(spent - limit)}</span>` : `<span class="pill pill-ok">Within Limit</span>`)
                : '<span class="muted">No Limit</span>';
            return `<tr>
                <td>${escapeHtml(cat)}</td>
                <td style="text-align:right;font-weight:600;">${fmt(spent)}</td>
                <td style="text-align:right;">${limit > 0 ? fmt(limit) : '—'}</td>
                <td style="text-align:right;">${pct}%</td>
                <td>${status}</td>
            </tr>`;
        }).join('') || '<tr><td colspan="5" style="text-align:center;color:#64748b;">No category activity for this month.</td></tr>';

    // Credit Cards
    const cards = state.creditCards || [];
    const totalCardDue = cards.length > 0
        ? cards.reduce((s, c) => s + (Number(c.balance) || 0), 0)
        : (Number(nw.cards) || 0);
    const cardRows = cards.length > 0
        ? cards.map(c => `<tr><td>💳 ${escapeHtml(c.name)}</td><td style="text-align:right;font-weight:600;color:${(Number(c.balance) || 0) > 0 ? '#dc2626' : '#059669'};">${fmt(c.balance)}</td></tr>`).join('')
        : `<tr><td>💳 Total Credit Card Liability</td><td style="text-align:right;font-weight:600;">${fmt(totalCardDue)}</td></tr>`;

    // Subscriptions & Wishlist
    const subs = state.subscriptions || [];
    const totalSubs = subs.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const subRows = subs.length > 0
        ? subs.map(s => `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.category)}</td><td>Day ${Number(s.due_day) || 1}</td><td style="text-align:right;font-weight:600;">${fmt(s.amount)}</td></tr>`).join('')
        : '<tr><td colspan="4" style="text-align:center;color:#64748b;">No recurring subscriptions configured.</td></tr>';

    const txRows = monthExpenses.map(exp => {
        const payText = exp.payment_method === 'credit_card'
            ? `💳 ${escapeHtml(exp.card_name || 'Credit Card')}`
            : '🏦 Savings / UPI';
        return `<tr>
            <td>${escapeHtml(formatDateDisplay(exp.date))}</td>
            <td>${escapeHtml(exp.description || exp.category)}</td>
            <td>${escapeHtml(exp.category)}</td>
            <td><span class="pill ${exp.expense_type === 'unwanted' ? 'pill-warn' : 'pill-ok'}">${escapeHtml(exp.expense_type || 'wanted')}</span></td>
            <td>${payText}</td>
            <td style="text-align:right;font-weight:600;">${fmt(exp.amount)}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="6" style="text-align:center;color:#64748b;">No transactions in this period.</td></tr>';

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>SpendWise Complete Statement - ${periodLabel}</title>
<style>
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 12px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #10b981; padding-bottom: 10px; margin-bottom: 16px; }
    .brand { font-size: 19px; font-weight: 800; color: #059669; }
    .meta { text-align: right; color: #475569; font-size: 11px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 16px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 10px; background: #f8fafc; }
    .kpi-label { font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px; }
    .kpi-val { font-size: 15px; font-weight: 700; margin-top: 2px; }
    .kpi-sub { font-size: 10px; color: #64748b; margin-top: 2px; }
    h3 { font-size: 13px; margin: 16px 0 6px; color: #0f172a; border-left: 3px solid #10b981; padding-left: 8px; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 6px 7px; text-align: left; }
    th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #475569; }
    .pill { padding: 2px 6px; border-radius: 999px; font-size: 9.5px; font-weight: 600; }
    .pill-ok { background: #d1fae5; color: #065f46; }
    .pill-warn { background: #fef3c7; color: #92400e; }
    .pill-danger { background: #fee2e2; color: #991b1b; }
    .muted { color: #64748b; font-size: 10.5px; }
    .footer { margin-top: 20px; font-size: 10px; color: #94a3b8; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 8px; }
    @media print { body { margin: 10px; } }
</style>
</head>
<body>
    <div class="header">
        <div>
            <div class="brand">SpendWise Complete Financial Report</div>
            <div style="color:#475569;margin-top:2px;">Account: <strong>${escapeHtml(state.profile.username || 'User')}</strong>${state.profile.email ? ` (${escapeHtml(state.profile.email)})` : ''}</div>
        </div>
        <div class="meta">
            <div>Statement Period: <strong>${periodLabel}</strong></div>
            <div>Generated: ${now.toLocaleDateString()} • Currency: ${escapeHtml(sym)}</div>
        </div>
    </div>

    <div class="kpi-grid">
        <div class="kpi">
            <div class="kpi-label">Monthly Income</div>
            <div class="kpi-val">${fmt(income)}</div>
            <div class="kpi-sub">Goal: ${goalTarget > 0 ? `${fmt(goalTarget)} (${goalMonths} mo)` : 'Not set'}</div>
        </div>
        <div class="kpi">
            <div class="kpi-label">Total Spent</div>
            <div class="kpi-val" style="color:#dc2626;">${fmt(totalSpent)}</div>
            <div class="kpi-sub">Needs: ${fmt(needsTotal)} • Wants: ${fmt(wantsTotal)}</div>
        </div>
        <div class="kpi">
            <div class="kpi-label">Net Savings</div>
            <div class="kpi-val" style="color:#059669;">${fmt(netSavings)}</div>
            <div class="kpi-sub">Savings Rate: ${savingsRate}%</div>
        </div>
        <div class="kpi">
            <div class="kpi-label">Net Worth &amp; Shield</div>
            <div class="kpi-val">${fmt(netWorth)}</div>
            <div class="kpi-sub">Runway: ${runwayMonths} mo (${fmt(emergencyFund)})</div>
        </div>
    </div>

    <div class="two-col">
        <div>
            <h3>Payment Split &amp; Credit Cards</h3>
            <table>
                <thead><tr><th>Account / Card</th><th style="text-align:right;">Amount / Due</th></tr></thead>
                <tbody>
                    <tr><td>🏦 Paid via Savings / UPI (This Month)</td><td style="text-align:right;font-weight:600;">${fmt(savingsSpentTotal)}</td></tr>
                    <tr><td>💳 Paid via Credit Card (This Month)</td><td style="text-align:right;font-weight:600;">${fmt(ccSpentTotal)}</td></tr>
                    ${cardRows}
                </tbody>
            </table>
        </div>
        <div>
            <h3>Net Worth Breakdown</h3>
            <table>
                <thead><tr><th>Assets &amp; Liabilities</th><th style="text-align:right;">Balance</th></tr></thead>
                <tbody>
                    <tr><td>Cash &amp; Bank Balance</td><td style="text-align:right;">${fmt(nw.cash)}</td></tr>
                    <tr><td>Stocks, Mutual Funds &amp; Gold</td><td style="text-align:right;">${fmt(nw.stocks)}</td></tr>
                    <tr><td>EPF / PPF / Retirement + Other</td><td style="text-align:right;">${fmt((Number(nw.epf) || 0) + (Number(nw.other) || 0))}</td></tr>
                    <tr><td>Total Debts (Cards + Loans)</td><td style="text-align:right;color:#dc2626;">-${fmt(totalDebts)}</td></tr>
                </tbody>
            </table>
        </div>
    </div>

    <h3>Category Spending &amp; Budget Limits</h3>
    <table>
        <thead><tr><th>Category</th><th style="text-align:right;">Spent</th><th style="text-align:right;">Monthly Limit</th><th style="text-align:right;">Share</th><th>Status</th></tr></thead>
        <tbody>${catRows}</tbody>
    </table>

    <h3>Recurring Subscriptions (Total: ${fmt(totalSubs)}/mo)</h3>
    <table>
        <thead><tr><th>Subscription</th><th>Category</th><th>Due Day</th><th style="text-align:right;">Amount</th></tr></thead>
        <tbody>${subRows}</tbody>
    </table>

    <h3>Transactions (${monthExpenses.length})</h3>
    <table>
        <thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Type</th><th>Paid From</th><th style="text-align:right;">Amount</th></tr></thead>
        <tbody>${txRows}</tbody>
        <tfoot>
            <tr style="background:#f8fafc;font-weight:700;border-top:2px solid #cbd5e1;">
                <td colspan="5" style="text-align:right;">Total Transactions (${monthExpenses.length}):</td>
                <td style="text-align:right;color:#dc2626;">${fmt(totalSpent)}</td>
            </tr>
        </tfoot>
    </table>

    <div class="footer">Generated by SpendWise Personal Finance Manager • Saved by Impulse Control: ${fmt(state.profile.saved_by_control)}</div>
</body>
</html>`;

    // Try real binary PDF generation via jsPDF (works natively in mobile PWAs without print dialog)
    if (window.jspdf && window.jspdf.jsPDF) {
        try {
            const { jsPDF } = window.jspdf;
            const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
            const pdfCur = sym === '₹' ? 'INR ' : (sym === '€' ? 'EUR ' : (sym === '£' ? 'GBP ' : '$'));
            const pFmt = (n) => `${pdfCur}${(Number(n) || 0).toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

            let y = 14;
            const pageH = 282;
            const checkPage = (needed = 10) => {
                if (y + needed > pageH) {
                    pdf.addPage();
                    y = 14;
                }
            };
            const sectionTitle = (title) => {
                checkPage(14);
                y += 3;
                pdf.setFillColor(16, 185, 129);
                pdf.rect(12, y - 3.5, 2, 5, 'F');
                pdf.setFont('helvetica', 'bold');
                pdf.setFontSize(11);
                pdf.setTextColor(15, 23, 42);
                pdf.text(title, 16, y);
                y += 5;
            };

            // Header
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(16);
            pdf.setTextColor(5, 150, 105);
            pdf.text('SpendWise Financial Statement', 12, y);
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(9);
            pdf.setTextColor(71, 85, 105);
            pdf.text(`Period: ${periodLabel}  |  Generated: ${now.toLocaleDateString()}`, 198, y, { align: 'right' });
            y += 5;
            pdf.text(`Account: ${state.profile.username || 'User'}${state.profile.email ? ' (' + state.profile.email + ')' : ''}`, 12, y);
            y += 3;
            pdf.setDrawColor(16, 185, 129);
            pdf.setLineWidth(0.6);
            pdf.line(12, y, 198, y);
            y += 7;

            // KPI Summary Grid
            pdf.setFontSize(9.5);
            pdf.setFont('helvetica', 'bold');
            pdf.setTextColor(15, 23, 42);
            pdf.text(`Income: ${pFmt(income)}`, 12, y);
            pdf.text(`Total Spent: ${pFmt(totalSpent)}`, 74, y);
            pdf.text(`Net Savings: ${pFmt(netSavings)} (${savingsRate}%)`, 136, y);
            y += 5;
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.5);
            pdf.setTextColor(71, 85, 105);
            pdf.text(`Needs: ${pFmt(needsTotal)} | Wants: ${pFmt(wantsTotal)} | Net Worth: ${pFmt(netWorth)} | Runway: ${runwayMonths} mo`, 12, y);
            y += 6;

            // Payment Split & Credit Cards
            sectionTitle('Payment Split & Credit Cards');
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(9);
            pdf.text(`Paid via Savings / UPI: ${pFmt(savingsSpentTotal)}    |    Paid via Credit Card: ${pFmt(ccSpentTotal)}`, 14, y);
            y += 5;
            if (cards.length > 0) {
                cards.forEach(c => {
                    checkPage(6);
                    pdf.text(`- ${c.name}: Due ${pFmt(c.balance)}`, 16, y);
                    y += 4.5;
                });
            }

            // Category Spending & Limits
            sectionTitle('Category Spending & Budget Limits');
            pdf.setFontSize(8.5);
            Array.from(allCatNames).forEach(cat => {
                const spent = catTotals[cat] || 0;
                const lim = Number((state.budgets || {})[cat]) || 0;
                if (spent === 0 && lim === 0) return;
                checkPage(6);
                pdf.text(`${cat}`, 14, y);
                pdf.text(`Spent: ${pFmt(spent)}${lim > 0 ? ' / Limit: ' + pFmt(lim) : ''}`, 196, y, { align: 'right' });
                y += 4.5;
            });

            // Subscriptions
            if (subs.length > 0) {
                sectionTitle(`Recurring Subscriptions (Total: ${pFmt(totalSubs)}/mo)`);
                pdf.setFontSize(8.5);
                subs.forEach(s => {
                    checkPage(6);
                    pdf.text(`${s.name} (${s.category}) - Day ${Number(s.due_day) || 1}`, 14, y);
                    pdf.text(pFmt(s.amount), 196, y, { align: 'right' });
                    y += 4.5;
                });
            }

            // Transactions Table
            sectionTitle(`Transactions (${monthExpenses.length})`);
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8.5);
            pdf.setFillColor(241, 245, 249);
            pdf.rect(12, y - 3.5, 186, 5.5, 'F');
            pdf.text('Date', 14, y);
            pdf.text('Description', 38, y);
            pdf.text('Category', 98, y);
            pdf.text('Paid From', 134, y);
            pdf.text('Amount', 196, y, { align: 'right' });
            y += 5.5;

            pdf.setFont('helvetica', 'normal');
            if (monthExpenses.length === 0) {
                pdf.text('No transactions recorded for this period.', 14, y);
                y += 5;
            } else {
                monthExpenses.forEach(exp => {
                    checkPage(6);
                    const payTxt = exp.payment_method === 'credit_card' ? (exp.card_name || 'Credit Card') : 'Savings/UPI';
                    pdf.text(String(exp.date || '').slice(0, 10), 14, y);
                    pdf.text(String(exp.description || exp.category || '').slice(0, 30), 38, y);
                    pdf.text(String(exp.category || '').slice(0, 18), 98, y);
                    pdf.text(String(payTxt).slice(0, 18), 134, y);
                    pdf.text(pFmt(exp.amount), 196, y, { align: 'right' });
                    y += 4.8;
                });
            }

            // Total Row at end of transactions
            checkPage(8);
            pdf.setDrawColor(148, 163, 184);
            pdf.line(12, y - 2, 198, y - 2);
            y += 2.5;
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9.5);
            pdf.text(`TOTAL (${monthExpenses.length} transactions):`, 134, y);
            pdf.setTextColor(220, 38, 38);
            pdf.text(pFmt(totalSpent), 196, y, { align: 'right' });

            const pdfBlob = pdf.output('blob');
            const safePeriod = periodLabel.replace(/\s+/g, '_');
            await downloadFile(pdfBlob, `SpendWise_Statement_${safePeriod}.pdf`, 'application/pdf');
            showToast(`${periodLabel} PDF downloaded!`, "success");
            return;
        } catch (pdfErr) {
            console.warn("jsPDF generation notice, falling back to print:", pdfErr);
        }
    }

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();

    iframe.onload = () => {
        setTimeout(() => {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
            setTimeout(() => {
                if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            }, 1500);
        }, 250);
    };
    showToast(`Preparing ${periodLabel} complete PDF statement...`, "info");
}

function exportExpensesJSON() {
    const exportData = {
        exportedAt: new Date().toISOString(),
        user: state.profile,
        savingsGoal: state.goal,
        categoryBudgets: state.budgets,
        customCategories: state.customCategories || [],
        creditCards: state.creditCards || [],
        incomes: state.incomes || [],
        subscriptions: state.subscriptions,
        netWorth: state.netWorth,
        wishlist: state.wishlist,
        expensesCount: state.expenses.length,
        expenses: state.expenses
    };

    const jsonContent = JSON.stringify(exportData, null, 2);
    downloadFile(jsonContent, `expenses_backup_${new Date().toISOString().split('T')[0]}.json`, 'application/json');
    showToast("JSON backup downloaded!", "success");
}

function triggerImportJSON() {
    const input = document.getElementById('import-json-input');
    if (input) {
        input.value = '';
        input.click();
    }
}

function handleImportJSON(event) {
    const file = event && event.target && event.target.files ? event.target.files[0] : null;
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = JSON.parse(e.target.result);
            if (!data || typeof data !== 'object' || (!Array.isArray(data.expenses) && !data.user && !data.categoryBudgets)) {
                showToast("Invalid backup file format.", "danger");
                return;
            }

            const expCount = Array.isArray(data.expenses) ? data.expenses.length : 0;
            if (!confirm(`Restore backup containing ${expCount} expense(s), budgets, and profile settings? This will replace your current local data.`)) {
                return;
            }

            if (data.user) {
                state.profile = { ...state.profile, ...data.user };
                persistLocalData(STORAGE_KEYS.PROFILE, state.profile);
            }
            if (data.savingsGoal) {
                state.goal = { ...state.goal, ...data.savingsGoal };
                persistLocalData(STORAGE_KEYS.GOAL, state.goal);
            }
            if (data.categoryBudgets) {
                state.budgets = { ...data.categoryBudgets };
                persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
            }
            if (Array.isArray(data.customCategories)) {
                state.customCategories = data.customCategories;
                persistLocalData(STORAGE_KEYS.CUSTOM_CATEGORIES, state.customCategories);
            }
            if (Array.isArray(data.creditCards)) {
                state.creditCards = data.creditCards;
                persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);
                renderCreditCardsDropdown();
                renderCreditCardsSummary();
            }
            if (Array.isArray(data.incomes)) {
                state.incomes = data.incomes;
                persistLocalData(STORAGE_KEYS.INCOMES, state.incomes);
            }
            if (Array.isArray(data.subscriptions)) {
                state.subscriptions = data.subscriptions;
                persistLocalData(STORAGE_KEYS.SUBSCRIPTIONS, state.subscriptions);
            }
            if (data.netWorth) {
                state.netWorth = { ...state.netWorth, ...data.netWorth };
                persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);
            }
            if (Array.isArray(data.wishlist)) {
                state.wishlist = data.wishlist;
                persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
            }
            if (Array.isArray(data.expenses)) {
                state.expenses = data.expenses;
                persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);
            }

            updateUserUI();
            renderCategoryDropdowns();
            renderCustomCategoriesManager();
            renderCategoryLimitsInputs();
            updateBudgetsUI();
            if (state.activeView === 'dashboard') renderDashboard();
            if (state.activeView === 'expenses') renderExpensesTable();
            if (state.activeView === 'reports') renderReportsChart();

            if (isFirebaseReady && db && state.user && !state.user.isGuest && navigator.onLine) {
                syncLocalDataToCloud(state.user.uid);
            }

            showToast(`Backup restored (${expCount} expenses)!`, "success");
        } catch (err) {
            console.error("JSON restore error:", err);
            showToast("Could not read JSON backup file.", "danger");
        }
    };
    reader.readAsText(file);
}

async function downloadFile(content, fileName, contentType) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: contentType });

    // On mobile / installed PWAs, prefer native Web Share sheet when file sharing is supported
    if (window.innerWidth < 992 && navigator.share && navigator.canShare) {
        try {
            const file = new File([blob], fileName, { type: contentType });
            if (navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: fileName });
                return;
            }
        } catch (err) {
            if (err && err.name === 'AbortError') return;
        }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Delay revocation so mobile download managers finish reading the blob
    setTimeout(() => URL.revokeObjectURL(url), 15000);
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
    } catch (e) { }
    return dateStr;
}

// ==========================================
// Initialization on Page Load
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initPrivacyMode();
    initAppLock();
    initNetworkListeners();
    initMobilePullToRefresh();
    initSwipeToDeleteRows();

    // Delegated row actions (avoids inline onclick string interpolation)
    document.addEventListener('click', (e) => {
        const expBtn = e.target.closest('[data-exp-action]');
        if (expBtn) {
            e.stopPropagation();
            const id = expBtn.getAttribute('data-id');
            if (expBtn.getAttribute('data-exp-action') === 'edit') editExpense(id);
            else deleteExpense(id);
            return;
        }
        const incBtn = e.target.closest('[data-inc-action]');
        if (incBtn) {
            e.stopPropagation();
            const id = incBtn.getAttribute('data-id');
            if (incBtn.getAttribute('data-inc-action') === 'edit') editIncome(id);
            else deleteIncome(id);
            return;
        }
        const settleBtn = e.target.closest('[data-settle-from]');
        if (settleBtn) {
            recordFamilySettlement(
                settleBtn.getAttribute('data-settle-from'),
                settleBtn.getAttribute('data-settle-to'),
                parseFloat(settleBtn.getAttribute('data-settle-amount')) || 0
            );
            return;
        }
        const acceptBtn = e.target.closest('[data-settle-accept]');
        if (acceptBtn) {
            acceptFamilySettlement(acceptBtn.getAttribute('data-settle-accept'));
            return;
        }
        const declineBtn = e.target.closest('[data-settle-decline]');
        if (declineBtn) {
            declineFamilySettlement(declineBtn.getAttribute('data-settle-decline'));
            return;
        }
        const cardBtn = e.target.closest('[data-card-action]');
        if (cardBtn) {
            const action = cardBtn.getAttribute('data-card-action');
            const id = cardBtn.getAttribute('data-id');
            if (action === 'pay') openPayCardBillModal(id);
            else if (action === 'edit') openEditCreditCardModal(id);
            else if (action === 'delete') deleteCreditCard(id);
            return;
        }
        const notifNavBtn = e.target.closest('[data-notif-nav]');
        if (notifNavBtn) {
            const view = notifNavBtn.getAttribute('data-notif-nav');
            const sub = notifNavBtn.getAttribute('data-notif-sub');
            const modalEl = document.getElementById('notificationsModal');
            if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                bootstrap.Modal.getInstance(modalEl)?.hide();
            }
            navigate(view);
            if (sub && view === 'settings') switchSettingsTab(sub);
        }
    });

    // Prevent Bootstrap modal aria-hidden focus warning
    document.addEventListener('hide.bs.modal', () => {
        if (document.activeElement && typeof document.activeElement.blur === 'function') {
            document.activeElement.blur();
        }
    });

    // Mobile hardware Back button handling via History API
    let lastBackExitPrompt = 0;
    try {
        if (!history.state || !history.state.view) {
            history.replaceState({ view: state.activeView || 'landing' }, '', `#${state.activeView || 'landing'}`);
        }
    } catch (e) {}

    window.addEventListener('popstate', (e) => {
        const lockOverlay = document.getElementById('app-lock-overlay');
        if (lockOverlay && !lockOverlay.classList.contains('d-none')) {
            try { history.pushState({ view: state.activeView }, '', `#${state.activeView}`); } catch (err) {}
            return;
        }

        const openModal = document.querySelector('.modal.show');
        if (openModal && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
            const inst = bootstrap.Modal.getInstance(openModal);
            if (inst) inst.hide();
            try { history.pushState({ view: state.activeView }, '', `#${state.activeView}`); } catch (err) {}
            return;
        }

        const openDrawer = document.getElementById('mobileLeftDrawer');
        if (openDrawer && openDrawer.classList.contains('show')) {
            closeMobileDrawer();
            try { history.pushState({ view: state.activeView }, '', `#${state.activeView}`); } catch (err) {}
            return;
        }

        if (e.state && e.state.view && e.state.view !== state.activeView) {
            navigate(e.state.view, { fromPopState: true });
            return;
        }

        if (!['dashboard', 'landing'].includes(state.activeView)) {
            navigate('dashboard', { fromPopState: true });
            try { history.pushState({ view: 'dashboard' }, '', '#dashboard'); } catch (err) {}
            return;
        }

        const now = Date.now();
        if (now - lastBackExitPrompt > 2000) {
            lastBackExitPrompt = now;
            showToast("Press back again to exit", "info");
            try { history.pushState({ view: state.activeView }, '', `#${state.activeView}`); } catch (err) {}
        }
    });
    initSharedGeminiKeyListener();
    loadAllLocalData();

    if (!state.user) {
        state.user = getOrCreateGuestUser();
    }
    updateUserUI();
    renderCategoryDropdowns();
    renderCustomCategoriesManager();
    renderCategoryLimitsInputs();
    renderCreditCardsDropdown();
    renderCreditCardsSummary();
    updateBudgetsUI();
    initGeminiSettingsUI();
    renderAiStatusBanner();

    const dateInput = document.getElementById('expense-date');
    if (dateInput) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }

    calculateLatteFactor();

let cloudSyncSafetyTimer = null;

function showCloudSyncLoader(show, text = 'Syncing your data...') {
    const overlay = document.getElementById('cloud-sync-overlay');
    const label = document.getElementById('cloud-sync-overlay-text');
    if (label && text) label.textContent = text;
    if (overlay) {
        overlay.classList.toggle('d-none', !show);
        overlay.classList.toggle('d-flex', show);
    }
    if (cloudSyncSafetyTimer) {
        clearTimeout(cloudSyncSafetyTimer);
        cloudSyncSafetyTimer = null;
    }
    if (show) {
        cloudSyncSafetyTimer = setTimeout(() => {
            showCloudSyncLoader(false);
        }, 6000);
    }
}

function withTimeout(promise, ms = 4500) {
    return Promise.race([
        promise,
        new Promise(resolve => setTimeout(resolve, ms))
    ]);
}

async function preloadUserCloudData(uid) {
    if (!isFirebaseReady || !db || !uid || !navigator.onLine) return;
    try {
        // Fetch lightweight nodes + recent 500 expenses in parallel for fast, scalable startup
        const base = `users/${uid}`;
        const [
            profileSnap, goalSnap, cardsSnap, incomesSnap, budgetsSnap,
            nwSnap, subsSnap, wishSnap, catsSnap, expSnap
        ] = await Promise.all([
            db.ref(`${base}/profile`).once('value'),
            db.ref(`${base}/goal`).once('value'),
            db.ref(`${base}/creditCards`).once('value'),
            db.ref(`${base}/incomes`).once('value'),
            db.ref(`${base}/budgets`).once('value'),
            db.ref(`${base}/net_worth`).once('value'),
            db.ref(`${base}/subscriptions`).once('value'),
            db.ref(`${base}/wishlist`).once('value'),
            db.ref(`${base}/customCategories`).once('value'),
            db.ref(`${base}/expenses`).orderByChild('date').limitToLast(500).once('value')
        ]);

        const profileVal = profileSnap.val();
        if (profileVal) {
            const cleanedProfile = { ...profileVal };
            if (cleanedProfile.username === 'Guest') delete cleanedProfile.username;
            state.profile = { ...state.profile, ...cleanedProfile };
            persistLocalData(STORAGE_KEYS.PROFILE, state.profile);
        }

        const goalVal = goalSnap.val();
        if (goalVal) {
            state.goal = { ...state.goal, ...goalVal };
            persistLocalData(STORAGE_KEYS.GOAL, state.goal);
        }

        const cardsVal = cardsSnap.val();
        if (Array.isArray(cardsVal)) {
            state.creditCards = cardsVal;
            persistLocalData(STORAGE_KEYS.CREDIT_CARDS, state.creditCards);
        }

        const incomesVal = incomesSnap.val();
        if (incomesVal) {
            const incList = Object.keys(incomesVal).map(id => ({ id, ...incomesVal[id] }));
            incList.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));
            state.incomes = incList;
            persistLocalData(STORAGE_KEYS.INCOMES, state.incomes);
        }

        const budgetsVal = budgetsSnap.val();
        if (budgetsVal) {
            state.budgets = budgetsVal;
            persistLocalData(STORAGE_KEYS.BUDGETS, state.budgets);
        }

        const nwVal = nwSnap.val();
        if (nwVal) {
            state.netWorth = { ...state.netWorth, ...nwVal };
            persistLocalData(STORAGE_KEYS.NET_WORTH, state.netWorth);
        }

        const subsVal = subsSnap.val();
        if (subsVal) {
            state.subscriptions = Object.keys(subsVal).map(id => ({ id, ...subsVal[id] }));
            persistLocalData(STORAGE_KEYS.SUBSCRIPTIONS, state.subscriptions);
        }

        const wishVal = wishSnap.val();
        if (wishVal) {
            const wishList = Object.keys(wishVal).map(id => ({ id, ...wishVal[id] }));
            wishList.sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt));
            state.wishlist = wishList;
            persistLocalData(STORAGE_KEYS.WISHLIST, state.wishlist);
        }

        const catsVal = catsSnap.val();
        if (catsVal) {
            const catList = Array.isArray(catsVal)
                ? catsVal
                : Object.keys(catsVal).map(k => catsVal[k]);
            state.customCategories = catList.filter(Boolean);
            persistLocalData(STORAGE_KEYS.CUSTOM_CATEGORIES, state.customCategories);
        }

        const expVal = expSnap.val();
        if (expVal) {
            const expList = Object.keys(expVal).map(id => ({ id, ...expVal[id] }));
            expList.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));
            state.expenses = expList;
            persistLocalData(STORAGE_KEYS.EXPENSES, state.expenses);
        }

        if (profileVal && profileVal.familyId) {
            const famSnap = await db.ref(`families/${profileVal.familyId}`).once('value');
            const famVal = famSnap.val();
            if (famVal) {
                const expObj = famVal.expenses || {};
                const famExps = Object.keys(expObj).map(id => ({ id, ...expObj[id] }));
                famExps.sort((a, b) => parseLocalDate(b.date || b.createdAt) - parseLocalDate(a.date || a.createdAt));
                state.family = {
                    id: profileVal.familyId,
                    name: famVal.name || 'Family Household',
                    inviteCode: famVal.inviteCode || '',
                    owner: famVal.owner || '',
                    members: famVal.members || {},
                    expenses: famExps,
                    budgets: famVal.budgets || {},
                    settlementRequests: famVal.settlementRequests || {}
                };
                persistLocalData(STORAGE_KEYS.FAMILY, state.family);
            }
        }
    } catch (err) {
        console.warn("Initial cloud preload notice:", err);
    }
}

    const unauthControls = document.getElementById('nav-unauth-controls');
    const authDropdown = document.getElementById('nav-user-dropdown');
    const bottomNav = document.getElementById('bottom-nav');

    if (isFirebaseReady && auth) {
        showCloudSyncLoader(true, 'Checking your account...');
        auth.onAuthStateChanged(async user => {
            try {
                if (user) {
                    showCloudSyncLoader(true, 'Syncing your data...');
                    state.user = user;
                    state.profile.email = user.email || '';
                    if (!state.profile.username || state.profile.username === 'Guest') {
                        state.profile.username = user.displayName || (user.email ? user.email.split('@')[0] : 'User');
                    }

                    if (unauthControls) unauthControls.classList.add('d-none');
                    if (authDropdown) authDropdown.classList.remove('d-none');
                    if (bottomNav) bottomNav.classList.remove('d-none');
                    const drawerUnauth = document.getElementById('drawer-unauth-actions');
                    const drawerAuth = document.getElementById('drawer-auth-actions');
                    if (drawerUnauth) drawerUnauth.classList.add('d-none');
                    if (drawerAuth) drawerAuth.classList.remove('d-none');

                    await withTimeout(preloadUserCloudData(user.uid), 8000);
                    if (!state.profile.username || state.profile.username === 'Guest') {
                        state.profile.username = user.displayName || (user.email ? user.email.split('@')[0] : 'User');
                    }
                    setupUserDataListeners(user.uid);
                    await withTimeout(syncLocalDataToCloud(user.uid), 4500);
                    initSharedGeminiKeyListener();
                    registerFcmPushToken();

                    updateUserUI();
                    if (['landing', 'auth'].includes(state.activeView)) {
                        navigate('dashboard');
                    }
                    updateBudgetsUI();
                    initGeminiSettingsUI();
                    renderAiStatusBanner();
                    renderCategoryDropdowns();
                    renderCreditCardsDropdown();
                    renderCreditCardsSummary();
                    updateNetWorthDisplay();
                    renderDashboard();
                    renderExpensesTable();
                    renderReportsChart();
                } else {
                    state.user = getOrCreateGuestUser();

                    if (unauthControls) unauthControls.classList.remove('d-none');
                    if (authDropdown) authDropdown.classList.add('d-none');
                    if (bottomNav) bottomNav.classList.remove('d-none');
                    const drawerUnauth = document.getElementById('drawer-unauth-actions');
                    const drawerAuth = document.getElementById('drawer-auth-actions');
                    if (drawerUnauth) drawerUnauth.classList.remove('d-none');
                    if (drawerAuth) drawerAuth.classList.add('d-none');
                    updateUserUI();

                    const isReturningUser = Boolean(
                        localStorage.getItem(STORAGE_KEYS.VISITED) ||
                        (state.expenses && state.expenses.length > 0) ||
                        (state.profile && Number(state.profile.monthly_income) > 0) ||
                        (state.customCategories && state.customCategories.length > 0)
                    );
                    localStorage.setItem(STORAGE_KEYS.VISITED, '1');
                    if (isReturningUser) {
                        navigate('dashboard');
                    } else {
                        navigate(state.activeView || 'landing');
                    }
                }
            } catch (err) {
                console.error("Auth/sync initialization error:", err);
            } finally {
                showCloudSyncLoader(false);
            }
        });
    } else {
        if (unauthControls) unauthControls.classList.remove('d-none');
        if (authDropdown) authDropdown.classList.add('d-none');
        if (bottomNav) bottomNav.classList.remove('d-none');

        const isReturningUser = Boolean(
            localStorage.getItem(STORAGE_KEYS.VISITED) ||
            (state.expenses && state.expenses.length > 0) ||
            (state.profile && Number(state.profile.monthly_income) > 0) ||
            (state.customCategories && state.customCategories.length > 0)
        );
        localStorage.setItem(STORAGE_KEYS.VISITED, '1');
        if (isReturningUser) {
            navigate('dashboard');
        } else {
            navigate('landing');
        }
    }
});

// ==========================================
// Native Mobile Pull-to-Refresh
// ==========================================
function initMobilePullToRefresh() {
    let startY = 0;
    let pulling = false;
    let pulledEnough = false;

    document.addEventListener('touchstart', (e) => {
        if (window.innerWidth >= 992 || window.scrollY > 2 || e.touches.length !== 1) return;
        if (e.target && e.target.closest && e.target.closest('.modal, input, textarea, select')) return;
        startY = e.touches[0].clientY;
        pulling = true;
        pulledEnough = false;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
        if (!pulling || window.innerWidth >= 992) return;
        const dy = e.touches[0].clientY - startY;
        const indicator = document.getElementById('ptr-indicator');
        const textEl = document.getElementById('ptr-text');
        const iconEl = document.getElementById('ptr-icon');

        if (dy > 12 && window.scrollY === 0) {
            const h = Math.min(dy * 0.45, 48);
            if (indicator) indicator.style.height = `${h}px`;
            if (dy >= 75 && !pulledEnough) {
                pulledEnough = true;
                triggerHaptic(10);
                if (textEl) textEl.textContent = 'Release to refresh';
                if (iconEl) iconEl.style.transform = 'rotate(180deg)';
            } else if (dy < 75 && pulledEnough) {
                pulledEnough = false;
                if (textEl) textEl.textContent = 'Pull to refresh';
                if (iconEl) iconEl.style.transform = 'rotate(0deg)';
            }
        }
    }, { passive: true });

    document.addEventListener('touchend', () => {
        if (!pulling) return;
        pulling = false;
        const indicator = document.getElementById('ptr-indicator');
        const textEl = document.getElementById('ptr-text');
        const iconEl = document.getElementById('ptr-icon');

        if (pulledEnough) {
            triggerHaptic(12);
            if (navigator.onLine) syncOfflineQueue();
            renderDashboard();
            renderExpensesTable();
            renderReportsChart();
            updateNetWorthDisplay();
            showToast("Synced & refreshed!", "success");
        }
        if (indicator) indicator.style.height = '0px';
        if (textEl) textEl.textContent = 'Pull to refresh';
        if (iconEl) iconEl.style.transform = 'rotate(0deg)';
        pulledEnough = false;
    }, { passive: true });
}

// ==========================================
// Native Mobile Swipe-to-Delete Expense Rows
// ==========================================
function initSwipeToDeleteRows() {
    let activeRow = null;
    let startX = 0;
    let startY = 0;
    let currentDx = 0;
    let isSwipingRow = false;

    document.addEventListener('touchstart', (e) => {
        if (window.innerWidth >= 992 || e.touches.length !== 1) return;
        const row = e.target && e.target.closest ? e.target.closest('.tx-item[data-exp-id]') : null;
        if (!row) return;
        if (e.target.closest('button, input')) return;
        activeRow = row;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        currentDx = 0;
        isSwipingRow = false;
        activeRow.style.transition = 'none';
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
        if (!activeRow || window.innerWidth >= 992) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;

        if (!isSwipingRow && Math.abs(dx) > 15 && Math.abs(dx) > Math.abs(dy) * 1.5 && dx < 0) {
            isSwipingRow = true;
        }
        if (isSwipingRow) {
            currentDx = Math.max(-140, Math.min(0, dx));
            activeRow.style.transform = `translateX(${currentDx}px)`;
            if (currentDx <= -90) {
                activeRow.style.backgroundColor = 'rgba(220, 38, 38, 0.14)';
            } else {
                activeRow.style.backgroundColor = '';
            }
        }
    }, { passive: true });

    document.addEventListener('touchend', () => {
        if (!activeRow) return;
        const row = activeRow;
        const dx = currentDx;
        activeRow = null;
        row.style.transition = 'transform 0.2s ease, background-color 0.2s ease';
        row.style.transform = 'translateX(0)';
        row.style.backgroundColor = '';

        if (isSwipingRow && dx <= -95) {
            const id = row.getAttribute('data-exp-id');
            if (id) {
                triggerHaptic(18);
                deleteExpense(id);
            }
        }
        isSwipingRow = false;
        currentDx = 0;
    }, { passive: true });
}

// ==========================================
// 1-Tap Privacy Blur ("Hide Balances")
// ==========================================
const PRIVACY_MODE_KEY = 'spendwise_privacy_mode';

function isPrivacyModeEnabled() {
    return localStorage.getItem(PRIVACY_MODE_KEY) === '1';
}

function initPrivacyMode() {
    applyPrivacyMode(isPrivacyModeEnabled());
}

function maskCurrencyTextNodes(rootEl) {
    if (!rootEl) return;
    const sym = getCurrencySymbol();
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
        if (!node.nodeValue) continue;
        if (/[₹$€£]\s?[\d,]+(?:\.\d+)?/.test(node.nodeValue)) {
            node.nodeValue = node.nodeValue.replace(/[₹$€£]\s?[\d,]+(?:\.\d+)?/g, `${sym}••••`);
        }
    }
}

function applyPrivacyMasking() {
    const hidden = isPrivacyModeEnabled();
    const sym = getCurrencySymbol();

    // 1. Direct monetary text elements
    const directSelectors = [
        '.bento-kpi-value', '#nav-networth-val', '#drawer-networth-val',
        '#rep-networth-display', '#rep-assets-display', '#rep-liabilities-display',
        '#rep-total', '#rep-wanted', '#rep-unwanted', '#filter-total', '#filter-income-badge',
        '#dash-cc-total-due', '#dash-income-spend', '#dash-cc-spend', '#dash-bank-cash-left', '#dash-sub-total', '#dash-goal-target',
        '#dash-daily-pace', '#dash-projected-spend', '#dash-projected-savings',
        '#dash-wishlist-saved', '#dash-runway-monthly-need',
        '#cards-hero-due', '#cards-hero-limit', '#cards-hero-avail',
        '#calc-res-monthly', '#calc-res-yearly', '#calc-res-5yr', '#calc-res-10yr',
        '.tx-amount', '.cc-due-amt', '.cc-util-amt', '.cat-budget-amt'
    ];

    document.querySelectorAll(directSelectors.join(',')).forEach(el => {
        if (hidden) {
            if (!el.dataset.realText || el.textContent !== `${sym}••••`) {
                el.dataset.realText = el.textContent;
            }
            el.textContent = `${sym}••••`;
            el.classList.add('privacy-masked');
        } else if (el.dataset.realText !== undefined) {
            el.textContent = el.dataset.realText;
            delete el.dataset.realText;
            el.classList.remove('privacy-masked');
        }
    });

    // 2. Mixed text/card containers (mask only currency numbers, keep labels readable)
    const mixedSelectors = [
        '#stat-503020-needs', '#stat-503020-wants', '#stat-503020-savings',
        '#dash-503020-advice', '#dash-goal-advice', '#dash-category-budgets',
        '#dash-wishlist-container', '#dash-subscriptions-list', '#dash-credit-cards-list',
        '#family-split-summary', '#family-member-breakdown', '#cards-page-list', '#cards-due-alerts',
        '#rep-top-categories', '#rep-savings-advice'
    ];
    if (hidden) {
        document.querySelectorAll(mixedSelectors.join(',')).forEach(el => {
            maskCurrencyTextNodes(el);
        });
    }

    // 3. Profile, Income, Emergency Fund, Goal & Budget numeric inputs
    const inputSelectors = [
        '#settings-income', '#settings-emergency-fund', '#settings-goal-target',
        '.budget-category-input'
    ];
    document.querySelectorAll(inputSelectors.join(',')).forEach(inp => {
        if (hidden) {
            if (!inp.dataset.origType) inp.dataset.origType = inp.type || 'number';
            if (inp.value) {
                inp.type = 'password';
                inp.readOnly = true;
            }
        } else {
            if (inp.dataset.origType) {
                inp.type = inp.dataset.origType;
                delete inp.dataset.origType;
            }
            inp.readOnly = false;
        }
    });
}

function applyPrivacyMode(enabled) {
    const body = document.getElementById('app-body');
    if (body) body.classList.toggle('privacy-mode', enabled);

    document.querySelectorAll('.privacy-eye-icon').forEach(icon => {
        icon.className = enabled ? 'bi bi-eye-slash-fill text-primary privacy-eye-icon' : 'bi bi-eye privacy-eye-icon';
    });

    const drawerBadge = document.getElementById('drawer-privacy-badge');
    const drawerLabel = document.getElementById('drawer-privacy-label');
    if (drawerBadge) drawerBadge.textContent = enabled ? 'Hidden' : 'Off';
    if (drawerLabel) drawerLabel.textContent = enabled ? 'Show Balances' : 'Hide Balances';

    if (enabled) {
        applyPrivacyMasking();
    } else {
        // Restore cleanly by clearing cached masked text & re-rendering active views
        document.querySelectorAll('[data-real-text]').forEach(el => {
            el.textContent = el.dataset.realText;
            delete el.dataset.realText;
            el.classList.remove('privacy-masked');
        });
        applyPrivacyMasking();
        renderDashboard();
        renderExpensesTable();
        renderReportsChart();
        updateNetWorthDisplay();
        updateUserUI();
        updateBudgetsUI();
    }
}

function togglePrivacyMode() {
    const isNowHidden = !isPrivacyModeEnabled();
    try { localStorage.setItem(PRIVACY_MODE_KEY, isNowHidden ? '1' : '0'); } catch (e) {}
    applyPrivacyMode(isNowHidden);
    triggerHaptic(10);
}

// ==========================================
// Banking App Lock (4-Digit PIN & WebAuthn Biometrics)
// ==========================================
const APP_PIN_HASH_KEY = 'spendwise_pin_hash';
const APP_BIO_CRED_KEY = 'spendwise_biometric_cred_id';
let currentPinEntry = '';

async function hashPinString(pin) {
    const raw = `spendwise_salt_${pin}`;
    if (window.crypto && window.crypto.subtle) {
        const buf = new TextEncoder().encode(raw);
        const digest = await window.crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Lightweight fallback if running over non-HTTPS LAN IP
    let h = 0;
    for (let i = 0; i < raw.length; i++) {
        h = ((h << 5) - h) + raw.charCodeAt(i);
        h |= 0;
    }
    return 'fb_' + h.toString(16);
}

function initAppLock() {
    updateAppLockSettingsUI();
    const hasPin = Boolean(localStorage.getItem(APP_PIN_HASH_KEY));
    if (hasPin) {
        lockAppNow(true);
    }
}

function updateAppLockSettingsUI() {
    const hasPin = Boolean(localStorage.getItem(APP_PIN_HASH_KEY));
    const hasBio = Boolean(localStorage.getItem(APP_BIO_CRED_KEY));
    const supportsBio = Boolean(window.PublicKeyCredential && navigator.credentials);

    const statusBadge = document.getElementById('settings-pin-status');
    const setupBtn = document.getElementById('btn-setup-pin');
    const bioBtn = document.getElementById('btn-enable-biometric');
    const lockNowBtn = document.getElementById('btn-lock-now');
    const disableBtn = document.getElementById('btn-disable-pin');
    const drawerLockBtn = document.getElementById('drawer-lock-app-btn');

    if (statusBadge) {
        if (hasPin) {
            statusBadge.className = 'badge bg-success-subtle text-success border border-success-subtle small';
            statusBadge.textContent = hasBio ? 'PIN + Biometrics Active' : '4-Digit PIN Active';
        } else {
            statusBadge.className = 'badge bg-body-tertiary text-muted border small';
            statusBadge.textContent = 'Off';
        }
    }
    if (setupBtn) setupBtn.innerHTML = hasPin ? '<i class="bi bi-key me-1"></i>Change PIN' : '<i class="bi bi-key me-1"></i>Set 4-Digit PIN';
    if (bioBtn) {
        bioBtn.classList.toggle('d-none', !hasPin || !supportsBio);
        bioBtn.innerHTML = hasBio ? '<i class="bi bi-fingerprint me-1"></i>Biometrics Enabled' : '<i class="bi bi-fingerprint me-1"></i>Enable Biometrics';
    }
    if (lockNowBtn) lockNowBtn.classList.toggle('d-none', !hasPin);
    if (disableBtn) disableBtn.classList.toggle('d-none', !hasPin);
    if (drawerLockBtn) drawerLockBtn.classList.toggle('d-none', !hasPin);
}

function lockAppNow(isInitialLaunch = false) {
    if (!localStorage.getItem(APP_PIN_HASH_KEY)) return;
    currentPinEntry = '';
    updatePinDots();
    const errEl = document.getElementById('lock-error-msg');
    if (errEl) errEl.classList.add('d-none');

    const bioBtn = document.getElementById('btn-lock-biometric');
    const hasBio = Boolean(localStorage.getItem(APP_BIO_CRED_KEY));
    if (bioBtn) bioBtn.style.visibility = hasBio ? 'visible' : 'hidden';

    const overlay = document.getElementById('appLockOverlay');
    if (overlay) overlay.classList.remove('d-none');

    if (hasBio && !isInitialLaunch) {
        setTimeout(() => unlockWithBiometrics(true), 200);
    }
}

function unlockAppSuccess() {
    currentPinEntry = '';
    updatePinDots();
    const overlay = document.getElementById('appLockOverlay');
    if (overlay) overlay.classList.add('d-none');
    triggerHaptic(15);
}

function updatePinDots() {
    for (let i = 0; i < 4; i++) {
        const dot = document.getElementById(`lock-dot-${i}`);
        if (dot) dot.classList.toggle('filled', i < currentPinEntry.length);
    }
}

async function pressPinDigit(digit) {
    if (currentPinEntry.length >= 4) return;
    triggerHaptic(8);
    currentPinEntry += digit;
    updatePinDots();

    const errEl = document.getElementById('lock-error-msg');
    if (errEl) errEl.classList.add('d-none');

    if (currentPinEntry.length === 4) {
        const storedHash = localStorage.getItem(APP_PIN_HASH_KEY);
        const enteredHash = await hashPinString(currentPinEntry);
        if (enteredHash === storedHash) {
            unlockAppSuccess();
        } else {
            triggerHaptic(30);
            if (errEl) errEl.classList.remove('d-none');
            currentPinEntry = '';
            setTimeout(updatePinDots, 180);
        }
    }
}

function backspacePinDigit() {
    if (currentPinEntry.length === 0) return;
    triggerHaptic(6);
    currentPinEntry = currentPinEntry.slice(0, -1);
    updatePinDots();
}

function openSetPinModal() {
    const modalEl = document.getElementById('setPinModal');
    if (!modalEl) return;
    const p1 = document.getElementById('new-app-pin');
    const p2 = document.getElementById('confirm-app-pin');
    if (p1) p1.value = '';
    if (p2) p2.value = '';
    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
        setTimeout(() => { if (p1) p1.focus(); }, 250);
    }
}

async function handleSaveAppPin(e) {
    e.preventDefault();
    const p1 = (document.getElementById('new-app-pin')?.value || '').trim();
    const p2 = (document.getElementById('confirm-app-pin')?.value || '').trim();
    if (!/^\d{4}$/.test(p1)) {
        showToast("PIN must be exactly 4 digits.", "warning");
        return;
    }
    if (p1 !== p2) {
        showToast("PINs do not match.", "danger");
        return;
    }
    const hash = await hashPinString(p1);
    localStorage.setItem(APP_PIN_HASH_KEY, hash);
    updateAppLockSettingsUI();

    const modalEl = document.getElementById('setPinModal');
    if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const modal = bootstrap.Modal.getInstance(modalEl);
        if (modal) modal.hide();
    }
    showToast("4-Digit App PIN enabled!", "success");
}

function disableAppPin() {
    if (!confirm("Disable 4-Digit App PIN and Biometric Lock?")) return;
    localStorage.removeItem(APP_PIN_HASH_KEY);
    localStorage.removeItem(APP_BIO_CRED_KEY);
    updateAppLockSettingsUI();
    showToast("App lock disabled.", "info");
}

function bufferToBase64(buf) {
    return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function base64ToBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
}

async function toggleBiometricLock() {
    if (localStorage.getItem(APP_BIO_CRED_KEY)) {
        localStorage.removeItem(APP_BIO_CRED_KEY);
        updateAppLockSettingsUI();
        showToast("Biometric unlock disabled.", "info");
        return;
    }

    if (!window.PublicKeyCredential || !navigator.credentials) {
        showToast("Biometrics require HTTPS or a supported mobile browser.", "warning");
        return;
    }

    try {
        const challenge = new Uint8Array(32);
        window.crypto.getRandomValues(challenge);
        const userId = new Uint8Array(16);
        window.crypto.getRandomValues(userId);

        const cred = await navigator.credentials.create({
            publicKey: {
                challenge,
                rp: { name: "SpendWise Finance" },
                user: {
                    id: userId,
                    name: state.profile.email || state.profile.username || "spendwise-user",
                    displayName: state.profile.username || "SpendWise User"
                },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
                authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
                timeout: 60000
            }
        });

        if (cred && cred.rawId) {
            localStorage.setItem(APP_BIO_CRED_KEY, bufferToBase64(cred.rawId));
            updateAppLockSettingsUI();
            showToast("Biometric unlock enabled!", "success");
        }
    } catch (err) {
        console.warn("Biometric setup error:", err);
        showToast(`Biometric setup notice: ${err.message}`, "warning");
    }
}

async function unlockWithBiometrics(silent = false) {
    const credB64 = localStorage.getItem(APP_BIO_CRED_KEY);
    if (!credB64 || !navigator.credentials) return;

    try {
        const challenge = new Uint8Array(32);
        window.crypto.getRandomValues(challenge);
        const assertion = await navigator.credentials.get({
            publicKey: {
                challenge,
                allowCredentials: [{ id: base64ToBuffer(credB64), type: "public-key" }],
                userVerification: "required",
                timeout: 60000
            }
        });
        if (assertion) {
            unlockAppSuccess();
        }
    } catch (err) {
        if (!silent) {
            showToast("Biometric verification cancelled. Use your 4-digit PIN.", "info");
        }
    }
}

function collectAppNotifications() {
    const items = [];
    const sym = getCurrencySymbol();
    const loc = getCurrencyLocale();

    // 1. Incoming Family Settlement Requests & Accepted/Declined Updates
    if (state.family && state.family.id && state.user) {
        const allReqs = Object.entries(state.family.settlementRequests || {})
            .map(([id, r]) => ({ id, ...r }));

        allReqs.filter(r => r.status === 'pending' && r.toUid === state.user.uid).forEach(req => {
            const fromLabel = getMemberDisplayName(req.fromUid, state.family?.members?.[req.fromUid] || { name: req.fromName });
            items.push({
                key: `stl_${req.id}`,
                icon: 'bi-arrow-left-right',
                color: 'success',
                title: 'Settlement Request',
                body: `${fromLabel} sent ${sym}${(Number(req.amount) || 0).toLocaleString(loc, { maximumFractionDigits: 2 })} for your approval.`,
                nav: 'family-splits',
                btnText: 'Review'
            });
        });

        const sevenDaysAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
        allReqs.filter(r =>
            (r.status === 'accepted' || r.status === 'declined') &&
            (r.fromUid === state.user.uid || r.requestedByUid === state.user.uid) &&
            new Date(r.acceptedAt || r.declinedAt || r.createdAt || 0).getTime() >= sevenDaysAgo
        ).forEach(req => {
            const toLabel = getMemberDisplayName(req.toUid, state.family?.members?.[req.toUid] || { name: req.toName });
            const isAccepted = req.status === 'accepted';
            items.push({
                key: `stl_${req.status}_${req.id}`,
                icon: isAccepted ? 'bi-check-circle-fill' : 'bi-x-circle-fill',
                color: isAccepted ? 'success' : 'danger',
                title: isAccepted ? 'Settlement Accepted' : 'Settlement Declined',
                body: `${toLabel} ${req.status} your ${sym}${(Number(req.amount) || 0).toLocaleString(loc, { maximumFractionDigits: 2 })} settlement.`,
                nav: 'family-splits',
                btnText: 'View'
            });
        });

        // Family Bill Split With You (added by another member in last 7 days)
        const memberUids = Object.keys(state.family.members || {});
        (state.family.expenses || []).forEach(exp => {
            if (exp.isSettlement) return;
            const d = parseLocalDate(exp.date || exp.createdAt);
            if (isNaN(d.getTime()) || d.getTime() < sevenDaysAgo) return;
            const payer = exp.paidByUid || exp.addedByUid;
            if (!payer || payer === state.user.uid) return;
            const splitList = Array.isArray(exp.splitWithUids) && exp.splitWithUids.length > 0
                ? exp.splitWithUids
                : memberUids;
            if (!splitList.includes(state.user.uid)) return;

            const each = (Number(exp.amount) || 0) / Math.max(1, splitList.length);
            const payerLabel = getMemberDisplayName(payer, state.family?.members?.[payer] || { name: exp.paidByName || exp.addedByName });
            items.push({
                key: `famsplit_${exp.id}`,
                icon: 'bi-people-fill',
                color: 'primary',
                title: 'New Family Split',
                body: `${payerLabel} added ${sym}${(Number(exp.amount) || 0).toLocaleString(loc, { maximumFractionDigits: 0 })} (${exp.description || exp.category}) — your share ${sym}${each.toLocaleString(loc, { maximumFractionDigits: 0 })}.`,
                nav: 'family-splits',
                btnText: 'View'
            });
        });
    }

    // 2. Credit Card Due Date & High Utilization Alerts (>= 30%)
    (state.creditCards || []).forEach(c => {
        const due = Number(c.balance) || 0;
        const limit = Number(c.limit) || 0;
        const info = getDueDaysInfo(c.due_day);
        if (due > 0 && info && info.isUrgent) {
            items.push({
                key: `cc_${c.id}_${new Date().toISOString().slice(0, 10)}`,
                icon: 'bi-credit-card-2-front-fill',
                color: info.daysUntil <= 1 ? 'danger' : 'warning',
                title: `${c.name} ${info.label}`,
                body: `Bill due: ${sym}${due.toLocaleString(loc, { maximumFractionDigits: 2 })} (Day ${info.dueDay}).`,
                nav: 'cards',
                btnText: 'View Card'
            });
        }
        if (limit > 0 && due > 0) {
            const utilPct = Math.round((due / limit) * 100);
            if (utilPct >= 30) {
                const tier = utilPct >= 70 ? 'high' : 'warn';
                items.push({
                    key: `ccutil_${c.id}_${tier}_${new Date().toISOString().slice(0, 7)}`,
                    icon: 'bi-speedometer2',
                    color: utilPct >= 70 ? 'danger' : 'warning',
                    title: `${c.name} Utilization (${utilPct}%)`,
                    body: `Used ${sym}${due.toLocaleString(loc)} of ${sym}${limit.toLocaleString(loc)} limit. Keep <30% for credit health.`,
                    nav: 'cards',
                    btnText: 'Manage'
                });
            }
        }
    });

    // 3. Monthly Category Budget Alerts (>= 90%)
    const now = new Date();
    const sel = state.selectedMonth || { month: now.getMonth(), year: now.getFullYear() };
    const catTotals = {};
    getActiveExpenses().forEach(exp => {
        const d = parseLocalDate(exp.date);
        if (d.getMonth() === sel.month && d.getFullYear() === sel.year) {
            catTotals[exp.category] = (catTotals[exp.category] || 0) + (Number(exp.amount) || 0);
        }
    });
    const activeBudgets = getActiveBudgets();
    Object.keys(activeBudgets).forEach(cat => {
        const limit = Number(activeBudgets[cat]) || 0;
        const spent = Number(catTotals[cat]) || 0;
        if (limit > 0 && spent >= limit * 0.9) {
            const pct = Math.round((spent / limit) * 100);
            items.push({
                key: `bud_${cat}_${sel.year}_${sel.month}_${pct >= 100 ? 'over' : 'near'}`,
                icon: 'bi-exclamation-triangle-fill',
                color: pct >= 100 ? 'danger' : 'warning',
                title: `${cat} Budget (${pct}%)`,
                body: `Spent ${sym}${spent.toLocaleString(loc)} of ${sym}${limit.toLocaleString(loc)} cap.`,
                nav: 'settings',
                sub: 'categories',
                btnText: 'Adjust'
            });
        }
    });

    return items;
}

function sendOsNotificationOnce(key, title, body) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
        const seen = JSON.parse(localStorage.getItem('spendwise_notif_seen') || '{}');
        if (seen[key]) return;
        seen[key] = Date.now();
        localStorage.setItem('spendwise_notif_seen', JSON.stringify(seen));

        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            navigator.serviceWorker.ready.then(reg => {
                reg.showNotification(title, {
                    body,
                    icon: 'static/icons/icon-192x192.png',
                    badge: 'static/icons/icon-96x96.png',
                    tag: key
                });
            }).catch(() => {
                new Notification(title, { body, icon: 'static/icons/icon-192x192.png' });
            });
        } else {
            new Notification(title, { body, icon: 'static/icons/icon-192x192.png' });
        }
    } catch (e) {}
}

function refreshNotificationsBadge() {
    const items = collectAppNotifications();
    document.querySelectorAll('.notif-count-badge').forEach(badge => {
        badge.textContent = items.length;
        badge.classList.toggle('d-none', items.length === 0);
    });
    items.forEach(item => sendOsNotificationOnce(item.key, `SpendWise: ${item.title}`, item.body));
}

function updatePushNotifButtonUI() {
    const btn = document.getElementById('btn-enable-push-notif');
    if (!btn) return;
    if (typeof Notification === 'undefined') {
        btn.classList.add('d-none');
        return;
    }
    if (Notification.permission === 'granted') {
        btn.className = 'btn btn-sm btn-success rounded-pill py-0 px-2';
        btn.innerHTML = '<i class="bi bi-check-circle-fill me-1"></i>Alerts On';
    } else if (Notification.permission === 'denied') {
        btn.className = 'btn btn-sm btn-outline-secondary rounded-pill py-0 px-2';
        btn.innerHTML = '<i class="bi bi-bell-slash me-1"></i>Blocked';
    } else {
        btn.className = 'btn btn-sm btn-outline-primary rounded-pill py-0 px-2';
        btn.innerHTML = '<i class="bi bi-broadcast me-1"></i>Enable Alerts';
    }
}

function openNotificationsModal() {
    const modalEl = document.getElementById('notificationsModal');
    const listEl = document.getElementById('notifications-list');
    if (!modalEl || !listEl) return;

    updatePushNotifButtonUI();
    refreshNotificationsBadge();
    const items = collectAppNotifications();

    if (items.length === 0) {
        listEl.innerHTML = `
            <div class="text-center text-muted py-4">
                <i class="bi bi-bell-check fs-1 d-block mb-2 text-success opacity-75"></i>
                <div class="fw-semibold">You're all caught up!</div>
                <div class="small">Bill due alerts, budget warnings, and family settlement requests appear here.</div>
            </div>
        `;
    } else {
        listEl.innerHTML = items.map(item => `
            <div class="d-flex justify-content-between align-items-center gap-2 p-2 px-3 rounded-3 border bg-body-tertiary mb-2">
                <div class="d-flex align-items-start gap-2 min-w-0">
                    <i class="bi ${item.icon} text-${item.color} mt-1 flex-shrink-0"></i>
                    <div class="min-w-0">
                        <div class="fw-bold small text-truncate">${escapeHtml(item.title)}</div>
                        <div class="text-muted" style="font-size: 0.75rem;">${escapeHtml(item.body)}</div>
                    </div>
                </div>
                <button type="button" class="btn btn-sm btn-outline-primary rounded-pill px-3 flex-shrink-0"
                    data-notif-nav="${escapeHtml(item.nav)}" ${item.sub ? `data-notif-sub="${escapeHtml(item.sub)}"` : ''}>
                    ${escapeHtml(item.btnText)}
                </button>
            </div>
        `).join('');
    }

    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }
}

async function registerFcmPushToken() {
    if (!isFirebaseReady || !db || !state.user || state.user.isGuest) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (typeof firebase === 'undefined' || typeof firebase.messaging !== 'function') return;

    try {
        const reg = ('serviceWorker' in navigator) ? await navigator.serviceWorker.ready : null;
        let vapidKey = window.SPENDWISE_VAPID_KEY || localStorage.getItem('spendwise_fcm_vapid_key') || '';
        if (!vapidKey && navigator.onLine) {
            const snap = await db.ref('app_config/fcm_vapid_key').once('value').catch(() => null);
            vapidKey = snap?.val() || '';
            if (vapidKey) localStorage.setItem('spendwise_fcm_vapid_key', vapidKey);
        }
        if (!vapidKey) return;

        const messaging = firebase.messaging();
        const token = await messaging.getToken({
            vapidKey,
            serviceWorkerRegistration: reg || undefined
        });
        if (token) {
            const tokenKey = token.slice(-24).replace(/[^a-zA-Z0-9_-]/g, '');
            await db.ref(`users/${state.user.uid}/fcmTokens/${tokenKey}`).set({
                token,
                updatedAt: new Date().toISOString()
            });
        }
    } catch (err) {
        console.warn("FCM token registration notice:", err);
    }
}

async function sendBackgroundPush(targetUids, title, body, url = '/', tag = 'spendwise-push') {
    if (!targetUids || targetUids.length === 0) return;
    if (typeof auth === 'undefined' || !auth || !auth.currentUser || !navigator.onLine) return;
    try {
        const idToken = await auth.currentUser.getIdToken();
        await fetch(`${getApiBaseUrl()}/api/notify`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`
            },
            body: JSON.stringify({ targetUids, title, body, url, tag })
        });
    } catch (e) {}
}

function renderNotifPromptBanner() {
    const banner = document.getElementById('notif-permission-banner');
    if (!banner) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'default' || localStorage.getItem('spendwise_notif_prompt_dismissed') === '1') {
        banner.classList.add('d-none');
        return;
    }
    banner.classList.remove('d-none');
}

function dismissNotifPromptBanner() {
    localStorage.setItem('spendwise_notif_prompt_dismissed', '1');
    const banner = document.getElementById('notif-permission-banner');
    if (banner) banner.classList.add('d-none');
}

async function allowNotificationsFromBanner() {
    await requestBrowserNotifications();
    renderNotifPromptBanner();
}

async function requestBrowserNotifications() {
    if (typeof Notification === 'undefined') {
        showToast("Browser notifications are not supported on this device.", "info");
        return;
    }
    if (Notification.permission === 'granted') {
        await registerFcmPushToken();
        showToast("Browser alerts are already enabled.", "success");
        return;
    }
    const perm = await Notification.requestPermission();
    updatePushNotifButtonUI();
    if (perm === 'granted') {
        await registerFcmPushToken();
        showToast("Browser alerts enabled!", "success");
        sendOsNotificationOnce('welcome_' + new Date().toISOString().slice(0, 10), 'SpendWise Alerts Enabled', 'You will receive alerts for card due dates, budgets, and family settlements.');
    } else {
        showToast("Notifications permission was not granted.", "warning");
    }
}

async function sendTestPushNotification() {
    if (typeof Notification === 'undefined') {
        showToast("Notifications are not supported in this browser.", "warning");
        return;
    }
    if (Notification.permission !== 'granted') {
        await requestBrowserNotifications();
        if (Notification.permission !== 'granted') return;
    }

    if (state.user && !state.user.isGuest && typeof auth !== 'undefined' && auth && auth.currentUser && navigator.onLine) {
        try {
            await registerFcmPushToken();
            const idToken = await auth.currentUser.getIdToken();
            const res = await fetch(`${getApiBaseUrl()}/api/notify`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${idToken}`
                },
                body: JSON.stringify({
                    targetUids: [state.user.uid],
                    selfTest: true,
                    title: 'SpendWise Test Alert',
                    body: 'Background push notifications are working on this device!',
                    url: '/',
                    tag: 'spendwise-test-' + Date.now()
                })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.sent > 0) {
                showToast(`Test push sent to ${data.sent} device(s)!`, "success");
                return;
            }
            if (res.ok && data.sent === 0) {
                showToast("No FCM token found yet. Check app_config/fcm_vapid_key in Firebase RTDB.", "warning");
            } else {
                showToast(data?.error?.message || `Push server returned ${res.status}.`, "warning");
            }
        } catch (err) {
            showToast(`Push test error: ${err.message}`, "warning");
        }
    }

    sendOsNotificationOnce('manual_test_' + Date.now(), 'SpendWise Local Test Alert', 'Device notification banner is working!');
    showToast("Local test notification triggered.", "info");
}

// Expose inline HTML event handlers globally for ES module compatibility
Object.assign(window, {
    adjustAmount, applyCustomDateRange, applyFilters, askAiQuestion,
    autoDetectCategoryFromDesc, backspacePinDigit, calculateLatteFactor,
    captureReceiptFromCamera, clearAiChat, closeMobileDrawer,
    confirmDeleteAccount, confirmOverrideAndSaveExpense, confirmResetAllData,
    copyFamilyInviteCode, deleteSelectedExpenses, disableAppPin,
    dismissMobileGestureTip, dismissOnboardingCard, divertPendingExpenseToWishlist,
    exportExpensesCSV, exportExpensesJSON, exportMonthlyPDF, forgotPassword,
    handleAuthSubmit, handleCategorySelectChange, handleCreateCustomCategory,
    handleCreateFamily, handleCurrencyChange, handleCustomEmojiInput,
    handleDashboardMonthPicker, handleFamilyWorkspaceClick, handleImportJSON,
    handleJoinFamily, handlePayCardBill, handleQuickEmergencySave,
    handleReceiptScan, handleRemoveGeminiKey, handleSaveAppPin,
    handleSaveCreditCard, handleSaveExpense, handleSaveGeminiKey,
    handleSaveNetWorth, handleSaveSubscription, handleSaveWishlist,
    handleSimLiveChange, handleSimPriceInput, handleSimRangeChange,
    handleUpdateBudgets, handleUpdateGoal, handleUpdateProfile,
    handleVerifyPasswordAndClear, leaveFamilyGroup, lockAppNow, logoutUser,
    navigate, openAddCategoryModal, openAddCreditCardModal,
    openAiPageWithQuestion, openClearExpensesModal, openNotificationsModal,
    allowNotificationsFromBanner, dismissNotifPromptBanner,
    openReceiptCameraModal, openSetPinModal, pressPinDigit, promptInstallApp,
    quickAddExpense, renderReportsChart, requestBrowserNotifications, sendTestPushNotification,
    requestCameraAccess, resetDashboardMonth, resetFilters,
    runAiSpendingAudit, searchFromTopBar, selectAllSplitMembers,
    selectCategoryEmoji, setDateRangeFilter, setLattePreset, setSimPrice,
    setWorkspaceMode, showAddSubscriptionModal, showAddWishlistModal,
    showNetWorthModal, showQuickEmergencyModal, stopReceiptCameraStream,
    submitAiQuery, switchAdvisorTab, switchAiStudioMode, switchAuthMode,
    switchSettingsTab, toggleBiometricLock, toggleExpenseCardSelector,
    toggleExpenseFilters, toggleGuardrailSetting, toggleKeyVisibility,
    togglePrivacyMode, toggleSelectAllExpenses, toggleTheme, toggleTxEntryMode,
    toggleWorkspaceMode, triggerImportJSON, unlockWithBiometrics,
    updateFamilySplitPreview
});
