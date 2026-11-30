const fs = require('fs');
const appJs = fs.readFileSync('static/js/app.js', 'utf8');

// Extract renderRecentExpensesTable function body
const recentMatch = appJs.match(/function renderRecentExpensesTable\(\) \{([\s\S]*?)\nfunction /);
if (!recentMatch) {
    console.error('Could not find renderRecentExpensesTable');
    process.exit(1);
}

// Find template inside recentListContainer.innerHTML = recentList.map
const templateMatch = recentMatch[1].match(/recentListContainer\.innerHTML = recentList\.map\(exp => \{\s*const meta = getCategoryMeta\(exp\.category\);\s*return `([\s\S]*?)`;/);
if (!templateMatch) {
    console.error('Could not find template in renderRecentExpensesTable');
    process.exit(1);
}

const template = templateMatch[1];
const openDivs = (template.match(/<div(\s|>)/g) || []).length;
const closeDivs = (template.match(/<\/div>/g) || []).length;

console.log('Template Open divs:', openDivs, 'Close divs:', closeDivs);
if (openDivs !== closeDivs) {
    console.error('MISMATCH in renderRecentExpensesTable div tags!');
    process.exit(1);
}

// Check renderExpensesTable as well
const fullTableMatch = appJs.match(/function renderExpensesTable\(\) \{([\s\S]*?)\nfunction /);
const fullTemplateMatch = fullTableMatch[1].match(/listContainer\.innerHTML = filtered\.map\(exp => \{\s*const meta = getCategoryMeta\(exp\.category\);\s*return `([\s\S]*?)`;/);
const fullOpenDivs = (fullTemplateMatch[1].match(/<div(\s|>)/g) || []).length;
const fullCloseDivs = (fullTemplateMatch[1].match(/<\/div>/g) || []).length;

console.log('Expenses Full Template Open divs:', fullOpenDivs, 'Close divs:', fullCloseDivs);
if (fullOpenDivs !== fullCloseDivs) {
    console.error('MISMATCH in renderExpensesTable div tags!');
    process.exit(1);
}

console.log('All tests passed! Div tags are 100% balanced.');
