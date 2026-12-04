/**
 * Pure, DOM-free utility and financial calculation helpers.
 */

export function parseLocalDate(dateStr) {
    if (!dateStr) return new Date(NaN);
    if (dateStr instanceof Date) return dateStr;
    const m = String(dateStr).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return new Date(dateStr);
}

export function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));
}

export function getDueDaysInfo(dueDay) {
    const dayNum = parseInt(dueDay, 10);
    if (!dayNum || dayNum < 1 || dayNum > 31) return null;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const daysInThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    let targetDate = new Date(now.getFullYear(), now.getMonth(), Math.min(dayNum, daysInThisMonth));

    if (targetDate < today) {
        const nextMonth = now.getMonth() + 1;
        const nextYear = now.getFullYear() + (nextMonth > 11 ? 1 : 0);
        const normMonth = nextMonth % 12;
        const daysInNextMonth = new Date(nextYear, normMonth + 1, 0).getDate();
        targetDate = new Date(nextYear, normMonth, Math.min(dayNum, daysInNextMonth));
    }

    const daysUntil = Math.round((targetDate - today) / (1000 * 60 * 60 * 24));
    let label = `Due in ${daysUntil}d`;
    let badgeClass = 'bg-secondary-subtle text-secondary';
    if (daysUntil === 0) {
        label = 'Due Today!';
        badgeClass = 'bg-danger text-white';
    } else if (daysUntil === 1) {
        label = 'Due Tomorrow';
        badgeClass = 'bg-danger text-white';
    } else if (daysUntil <= 5) {
        label = `Due in ${daysUntil} days`;
        badgeClass = 'bg-warning text-dark';
    }

    return {
        daysUntil,
        dueDay: dayNum,
        label,
        badgeClass,
        isUrgent: daysUntil <= 5
    };
}

export function computeFamilySettlements(expenses, memberUids) {
    const net = {};
    const paidByMember = {};
    const shareByMember = {};
    (memberUids || []).forEach(uid => {
        net[uid] = 0;
        paidByMember[uid] = 0;
        shareByMember[uid] = 0;
    });

    (expenses || []).forEach(exp => {
        const amt = Number(exp.amount) || 0;
        if (amt <= 0) return;
        const payer = exp.paidByUid || exp.addedByUid || memberUids[0];
        if (!payer) return;
        if (net[payer] === undefined) net[payer] = 0;
        if (paidByMember[payer] === undefined) paidByMember[payer] = 0;

        let splitList = Array.isArray(exp.splitWithUids) && exp.splitWithUids.length > 0
            ? exp.splitWithUids.filter(u => memberUids.includes(u) || net[u] !== undefined)
            : memberUids;
        if (splitList.length === 0) splitList = memberUids;

        net[payer] += amt;
        paidByMember[payer] += amt;
        const share = amt / splitList.length;
        splitList.forEach(u => {
            if (net[u] === undefined) net[u] = 0;
            if (shareByMember[u] === undefined) shareByMember[u] = 0;
            net[u] -= share;
            shareByMember[u] += share;
        });
    });

    const debtors = [];
    const creditors = [];
    Object.entries(net).forEach(([uid, bal]) => {
        if (bal < -0.5) debtors.push({ uid, amt: -bal });
        else if (bal > 0.5) creditors.push({ uid, amt: bal });
    });
    debtors.sort((a, b) => b.amt - a.amt);
    creditors.sort((a, b) => b.amt - a.amt);

    const settlements = [];
    let i = 0, j = 0;
    while (i < debtors.length && j < creditors.length) {
        const pay = Math.min(debtors[i].amt, creditors[j].amt);
        if (pay >= 1) {
            settlements.push({ from: debtors[i].uid, to: creditors[j].uid, amount: Math.round(pay * 100) / 100 });
        }
        debtors[i].amt -= pay;
        creditors[j].amt -= pay;
        if (debtors[i].amt < 0.5) i++;
        if (creditors[j].amt < 0.5) j++;
    }

    return { net, paidByMember, shareByMember, settlements };
}
