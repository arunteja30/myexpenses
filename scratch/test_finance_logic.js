const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
    const utils = await import(pathToFileURL(path.resolve('static/js/core/utils.js')).href);

    // 1. Test parseLocalDate avoids UTC midnight shift
    const d = utils.parseLocalDate('2026-12-01');
    assert.strictEqual(d.getFullYear(), 2026);
    assert.strictEqual(d.getMonth(), 11);
    assert.strictEqual(d.getDate(), 1);

    // 2. Test getDueDaysInfo returns valid countdown & urgency
    const today = new Date();
    const dueInfo = utils.getDueDaysInfo(today.getDate());
    assert(dueInfo, 'getDueDaysInfo should return info for valid day');
    assert.strictEqual(dueInfo.daysUntil, 0);
    assert.strictEqual(dueInfo.isUrgent, true);
    assert.strictEqual(dueInfo.label, 'Due Today!');
    assert.strictEqual(utils.getDueDaysInfo(null), null);
    assert.strictEqual(utils.getDueDaysInfo(40), null);

    // 3. Test computeFamilySettlements (2-member split + settlement)
    const members = ['u1', 'u2'];
    const exps = [
        { amount: 1000, paidByUid: 'u1', splitWithUids: ['u1', 'u2'] },
        { amount: 400, paidByUid: 'u2', splitWithUids: ['u1', 'u2'] }
    ];
    const res = utils.computeFamilySettlements(exps, members);
    assert.strictEqual(res.net.u1, 300);
    assert.strictEqual(res.net.u2, -300);
    assert.strictEqual(res.settlements.length, 1);
    assert.strictEqual(res.settlements[0].from, 'u2');
    assert.strictEqual(res.settlements[0].to, 'u1');
    assert.strictEqual(res.settlements[0].amount, 300);

    // Settled after u2 pays u1 300
    const settled = utils.computeFamilySettlements([
        ...exps,
        { amount: 300, paidByUid: 'u2', splitWithUids: ['u1'] }
    ], members);
    assert.strictEqual(settled.settlements.length, 0);

    // 4. Test escapeHtml escapes both text and attribute quotes
    assert.strictEqual(utils.escapeHtml('<script>"\'&'), '&lt;script&gt;&quot;&#39;&amp;');
    assert.strictEqual(utils.escapeHtml(null), '');

    console.log('FINANCE_UNIT_TESTS_OK');
})();
