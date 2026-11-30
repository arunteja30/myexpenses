const fs = require('fs');

const indexHtml = fs.readFileSync('index.html', 'utf8');

// Check view-ai section
const viewAiMatch = indexHtml.match(/<section id="view-ai"[\s\S]*?<\/section>/);
if (!viewAiMatch) {
    console.error('view-ai section not found in index.html');
    process.exit(1);
}

const sectionContent = viewAiMatch[0];

// Expected critical IDs
const expectedIds = [
    'ai-diag-engine-badge',
    'btn-run-ai-audit',
    'ai-hero-score',
    'ai-hero-grade',
    'ai-hero-savings-rate',
    'ai-hero-runway',
    'ai-hero-weekend-pct',
    'aiNavTabs',
    'ai-tab-btn-audit',
    'ai-tab-btn-chat',
    'ai-tab-btn-simulator',
    'ai-panel-audit',
    'ai-panel-chat',
    'ai-panel-simulator',
    'ai-diagnostic-card',
    'ai-diag-title',
    'ai-diag-summary',
    'ai-insights-container',
    'ai-action-plan-container',
    'ai-chat-thread',
    'ai-query-input',
    'btn-ai-submit',
    'sim-item-name',
    'sim-item-price',
    'sim-item-type',
    'sim-result-box'
];

let missing = [];
expectedIds.forEach(id => {
    if (!sectionContent.includes(`id="${id}"`)) {
        missing.push(id);
    }
});

if (missing.length > 0) {
    console.error('Missing IDs in view-ai:', missing);
    process.exit(1);
}

// Check tag balance in view-ai section
const openDivs = (sectionContent.match(/<div(\s|>)/g) || []).length;
const closeDivs = (sectionContent.match(/<\/div>/g) || []).length;
console.log('view-ai Open divs:', openDivs, 'Close divs:', closeDivs);

if (openDivs !== closeDivs) {
    console.error('Div mismatch in view-ai!');
    process.exit(1);
}

console.log('All expected IDs present & div tags 100% balanced in view-ai!');
