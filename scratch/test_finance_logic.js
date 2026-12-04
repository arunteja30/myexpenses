const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// Extract pure functions for fast unit verification without DOM
const src = fs.readFileSync('static/js/app.js', 'utf8');
const parseMatch = src.match(/function parseLocalDate[\s\S]*?\n\}/);
const dueMatch = src.match(/function getDueDaysInfo[\s\S]*?\n\}/);
const settleMatch = src.match(/function computeFamilySettlements[\s\S]*?\n\}/);
const escapeMatch = src.match(/function escapeHtml[\s\S]*?\n\}/);
assert(parseMatch, 'parseLocalDate should exist');
assert(dueMatch, 'getDueDaysInfo should exist');
assert(settleMatch, 'computeFamilySettlements should exist');
assert(escapeMatch, 'escapeHtml should exist');

const ctx = { Date, Number, Math, parseInt, String, Array, Object };
vm.createContext(ctx);
vm.runInContext(parseMatch[0] + '\n' + dueMatch[0] + '\n' + settleMatch[0] + '\n' + escapeMatch[0], ctx);

// 1. Test parseLocalDate avoids UTC midnight shift
const d = ctx.parseLocalDate('2026-12-01');
assert.strictEqual(d.getFullYear(), 2026);
assert.strictEqual(d.getMonth(), 11);
assert.strictEqual(d.getDate(), 1);

// 2. Test getDueDaysInfo returns valid countdown & urgency
const today = new Date();
const dueInfo = ctx.getDueDaysInfo(today.getDate());
assert(dueInfo, 'getDueDaysInfo should return info for valid day');
assert.strictEqual(dueInfo.daysUntil, 0);
assert.strictEqual(dueInfo.isUrgent, true);
assert.strictEqual(dueInfo.label, 'Due Today!');
assert.strictEqual(ctx.getDueDaysInfo(null), null);
assert.strictEqual(ctx.getDueDaysInfo(40), null);

// 3. Test computeFamilySettlements (2-member split + settlement)
const members = ['u1', 'u2'];
const exps = [
    { amount: 1000, paidByUid: 'u1', splitWithUids: ['u1', 'u2'] },
    { amount: 400, paidByUid: 'u2', splitWithUids: ['u1', 'u2'] }
];
const res = ctx.computeFamilySettlements(exps, members);
assert.strictEqual(res.net.u1, 300);
assert.strictEqual(res.net.u2, -300);
assert.strictEqual(res.settlements.length, 1);
assert.strictEqual(res.settlements[0].from, 'u2');
assert.strictEqual(res.settlements[0].to, 'u1');
assert.strictEqual(res.settlements[0].amount, 300);

// Settled after u2 pays u1 300
const settled = ctx.computeFamilySettlements([
    ...exps,
    { amount: 300, paidByUid: 'u2', splitWithUids: ['u1'] }
], members);
assert.strictEqual(settled.settlements.length, 0);

// 4. Test escapeHtml escapes both text and attribute quotes
assert.strictEqual(ctx.escapeHtml('<script>"\'&'), '&lt;script&gt;&quot;&#39;&amp;');
assert.strictEqual(ctx.escapeHtml(null), '');

console.log('FINANCE_UNIT_TESTS_OK');
