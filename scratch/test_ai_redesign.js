const fs = require('fs');

const indexHtml = fs.readFileSync('index.html', 'utf8');

// Check view-ai section
const viewAiMatch = indexHtml.match(/<section id="view-ai"[\s\S]*?<\/section>/);
if (!viewAiMatch) {
    console.error('view-ai section not found in index.html');
    process.exit(1);
}

const sectionContent = viewAiMatch[0];

// Expected critical IDs in the new UI design
const expectedIds = [
    'ai-diag-engine-badge',
    'btn-run-ai-audit',
    'ai-mode-btn-radar',
    'ai-mode-btn-copilot',
    'ai-studio-mode-radar',
    'ai-studio-mode-copilot',
    'ai-radial-circle',
    'ai-hero-score',
    'ai-hero-grade',
    'ai-hero-savings-rate',
    'ai-hero-runway',
    'ai-hero-weekend-pct',
    'ai-radar-score-savings',
    'ai-bar-savings',
    'ai-radar-score-budget',
    'ai-bar-budget',
    'ai-radar-score-runway',
    'ai-bar-runway',
    'ai-radar-score-weekend',
    'ai-bar-weekend',
    'ai-diagnostic-card',
    'ai-diag-title',
    'ai-diag-summary',
    'ai-spectrum-bar-needs',
    'ai-spectrum-bar-wants',
    'ai-spectrum-bar-savings',
    'sim-item-name',
    'sim-item-price',
    'sim-item-type',
    'sim-price-range',
    'sim-result-box',
    'ai-insights-container',
    'ai-action-plan-container',
    'ai-chat-thread',
    'ai-query-input',
    'btn-ai-submit',
    'ai-response-box',
    'ai-response-content'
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
