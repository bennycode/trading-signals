/**
 * Generates one MDX page per indicator (all categories) plus the sidebar module consumed by
 * `vocs.config.ts`. Re-run after adding an indicator to `src/indicator-demos/<category>`:
 *
 *   npx tsx --tsconfig scripts/tsconfig.json scripts/generate-indicator-pages.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as tradingSignals from 'trading-signals';
import {categories, categoryMeta} from '../src/indicator-demos/registry.js';
import {isIndicatorExample, type IndicatorExample} from '../src/utils/indicatorExample.js';
import type {IndicatorConfig} from '../src/utils/types.js';

const indicatorsDir = path.join(import.meta.dirname, '../src/pages/indicators');
const introsDir = path.join(import.meta.dirname, '../src/intros');
const sidebarPath = path.join(import.meta.dirname, '../src/sidebar.generated.ts');

/** Hand-written prose from `src/intros/<category>/<id>.md`, preferred over the config's details. */
function readIntro(category: string, id: string): string | undefined {
  const introPath = path.join(introsDir, category, `${id}.md`);
  if (!fs.existsSync(introPath)) {
    return undefined;
  }
  return fs.readFileSync(introPath, 'utf8').trim();
}

/** Turns a class name into a variable name: all-caps stays lowercase (RSI → rsi), otherwise lower-camel. */
function toVariableName(className: string): string {
  if (className === className.toUpperCase()) {
    return className.toLowerCase();
  }
  return className.charAt(0).toLowerCase() + className.slice(1);
}

const parameters = tradingSignals.INDICATOR_PARAMETERS;
const names = Object.keys(parameters) as tradingSignals.IndicatorName[];
const exportsByClass = new Map<unknown, tradingSignals.IndicatorName>(names.map(name => [tradingSignals[name], name]));

function exportedName(ctor: unknown, imports: Set<string>) {
  const name = exportsByClass.get(ctor);
  if (!name) {
    throw new Error('An indicator demo uses a class missing from the public catalogue.');
  }
  imports.add(name);
  return name;
}

function renderExample(example: IndicatorExample<unknown>, imports: Set<string>): string {
  const name = exportedName(example.ctor, imports);
  const args = example.args.map((arg, index) => {
    const parameter = parameters[name][index];
    if (parameter?.kind === 'averageClass') {
      return exportedName(arg, imports);
    }
    if (isIndicatorExample(arg)) {
      return renderExample(arg, imports);
    }
    return JSON.stringify(arg);
  });
  return `new ${name}(${args.join(', ')})`;
}

function buildUsageSnippet(config: IndicatorConfig, requiredInputs: number): string {
  const imports = new Set<string>();
  const example = config.createIndicator;
  const className = exportedName(example.ctor, imports);
  const variableName = toVariableName(className);
  const usage = renderExample(example, imports);
  return `import {${[...imports].sort().join(', ')}} from 'trading-signals';

// ${className} yields results once ${requiredInputs} ${requiredInputs === 1 ? 'input has' : 'inputs have'} been added
const ${variableName} = ${usage};`;
}

// Only category directories are wiped; hand-written pages under `indicators/` survive.
for (const {id: category} of categoryMeta) {
  fs.rmSync(path.join(indicatorsDir, category), {force: true, recursive: true});
}

let pageCount = 0;
let introCount = 0;
let usageCount = 0;
const sidebarSections: {items: {link: string; text: string}[]; text: string}[] = [];

for (const {id: category, title: categoryTitle} of categoryMeta) {
  const pagesDir = path.join(indicatorsDir, category);
  fs.mkdirSync(pagesDir, {recursive: true});

  for (const config of categories[category]) {
    const title = config.name === config.description ? config.name : `${config.description} (${config.name})`;
    const intro = readIntro(category, config.id);
    if (intro) {
      introCount += 1;
    }
    const lead = intro ?? config.details ?? config.description;
    const indicator = config.createIndicator();
    const requiredInputs = indicator.getRequiredInputs();
    const interval = indicator.interval ?? requiredInputs;
    const usage = buildUsageSnippet(config, requiredInputs);
    if (usage) {
      usageCount += 1;
    }
    const page = `---
title: ${JSON.stringify(config.name)}
description: ${JSON.stringify(config.description)}
---

import {IndicatorPageDemo} from '../../../components/IndicatorPageDemo';

# ${title}

${lead}

## Live Demo

Pick a market regime to see how ${config.name}(${interval}) reacts:

<IndicatorPageDemo category=${JSON.stringify(category)} id=${JSON.stringify(config.id)} />
${
  usage
    ? `
## Usage

\`\`\`ts twoslash
${usage}
\`\`\`
`
    : ''
}`;
    fs.writeFileSync(path.join(pagesDir, `${config.id}.mdx`), page);
    pageCount += 1;
  }

  const items = categories[category]
    .map(config => ({link: `/indicators/${category}/${config.id}`, text: config.name}))
    .sort((a, b) => a.text.localeCompare(b.text));
  sidebarSections.push({items, text: categoryTitle});

  // Category overview; it also forwards the previous site's `/indicators/<category>/#<id>` links.
  const descriptions = new Map(categories[category].map(config => [config.name, config.description]));
  const overview = `---
title: ${JSON.stringify(categoryTitle)}
---

import {LegacyHashRedirect} from '../../../components/LegacyHashRedirect';

<LegacyHashRedirect category=${JSON.stringify(category)} ids={${JSON.stringify(categories[category].map(config => config.id))}} />

# ${categoryTitle}

${items.map(({link, text}) => `- [${text}](${link})${descriptions.get(text) === text ? '' : `: ${descriptions.get(text)}`}`).join('\n')}
`;
  fs.writeFileSync(path.join(pagesDir, 'index.mdx'), overview);
}

const sidebarModule = `// Generated by scripts/generate-indicator-pages.ts — do not edit by hand.
export const indicatorSidebar = ${JSON.stringify(sidebarSections, null, 2)};
`;
fs.writeFileSync(sidebarPath, sidebarModule);

console.log(
  `Generated ${pageCount} pages (${introCount} with intros, ${usageCount} with usage snippets) across ${categoryMeta.length} categories.`
);
