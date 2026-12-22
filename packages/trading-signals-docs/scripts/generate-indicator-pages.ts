/**
 * Generates one MDX page per indicator (all categories) plus the sidebar module consumed by
 * `vocs.config.ts`. Re-run after adding an indicator to `src/indicator-demos/<category>`:
 *
 *   npx tsx --tsconfig scripts/tsconfig.json scripts/generate-indicator-pages.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {type Candle, sidewaysPgCandles} from '@typedtrader/candles';
import * as tradingSignals from 'trading-signals';
import {categories, categoryMeta} from '../src/indicator-demos/registry.js';
import type {IndicatorConfig} from '../src/utils/types.js';

const indicatorsDir = path.join(import.meta.dirname, '../src/pages/indicators');
const introsDir = path.join(import.meta.dirname, '../src/intros');
const sidebarPath = path.join(import.meta.dirname, '../src/sidebar.generated.ts');

const categoryIntros: Record<(typeof categoryMeta)[number]['id'], string> = {
  momentum:
    'How fast is the price changing? [ROC](/indicators/momentum/roc) expresses the change as a fraction of the earlier price. For example, a 5% rise gives a reading of `0.05`. Use [RSI](/indicators/momentum/rsi) to compare recent gains and losses on a scale from 0 to 100.',
  trend:
    'To see the direction of a price series, start with a moving average. Compare [SMA](/indicators/trend/sma) and [EMA](/indicators/trend/ema) on the same candles to see how giving more weight to recent prices changes the line.',
  volatility:
    'How widely does the price move? Use [ATR](/indicators/volatility/atr) to measure the average range in price units, including gaps between candles. Try [Bollinger Bands](/indicators/volatility/bbands) to see how the spread around a moving average changes over time.',
  volume:
    'Use [VROC](/indicators/volume/vroc) to see how trading volume has changed. To see how that volume affects an average price, compare [VWMA](/indicators/volume/vwma) with an [SMA](/indicators/trend/sma) over the same period.',
};

/** Hand-written prose from `src/intros/<category>/<id>.md`, preferred over the config's details. */
function readIntro(category: string, id: string): string | undefined {
  const introPath = path.join(introsDir, category, `${id}.md`);
  if (!fs.existsSync(introPath)) {
    return undefined;
  }
  return fs.readFileSync(introPath, 'utf8').trim();
}

/** Lowercase the initial word, including acronyms such as RSI or TTM in TTMSqueeze. */
function toVariableName(className: string): string {
  return className.replace(/^[A-Z]+(?=[A-Z][a-z]|\d|$)|^[A-Z]/, prefix => prefix.toLowerCase());
}

/**
 * Extracts the constructor arguments from a demo's `createIndicator` source, e.g.
 * `() => new RSIClass(14)` yields `14`. The demos alias their imports, so the class name comes
 * from the created instance instead.
 */
function extractConstructorArgs(config: IndicatorConfig): string | undefined {
  const source = config.createIndicator.toString();
  const match = /new\s+[A-Za-z_$][\w$]*\s*(\(?)/.exec(source);
  if (!match) {
    return undefined;
  }
  // `new Foo` without parens is how the transpiler prints zero-argument constructors.
  if (match[1] !== '(') {
    return '';
  }
  const start = match.index + match[0].length;
  let depth = 1;
  let position = start;
  while (position < source.length && depth > 0) {
    if (source[position] === '(') {
      depth += 1;
    } else if (source[position] === ')') {
      depth -= 1;
    }
    position += 1;
  }
  if (depth !== 0) {
    return undefined;
  }
  // The transpiled source drops spaces after commas and colons; restore them for readability.
  return source
    .slice(start, position - 1)
    .trim()
    .replace(/,(?=\S)/g, ', ')
    .replace(/:(?=\S)/g, ': ');
}

/** Use the same candle fields to generate the example and calculate its output. */
function exampleInput(shape: tradingSignals.IndicatorInputShapes) {
  const {PRICE, VOLUME} = tradingSignals.IndicatorInputShape;
  if (shape === PRICE || shape === VOLUME) {
    const field = shape === PRICE ? 'close' : 'volume';
    return {
      code: `Number(candle.${field})`,
      read: (candle: Candle) => Number(candle[field]),
    };
  }
  const fields = tradingSignals.INPUT_SHAPE_FIELDS[shape];
  return {
    code: `{\n${fields.map(field => `    ${field}: Number(candle.${field}),`).join('\n')}\n  }`,
    read: (candle: Candle) => Object.fromEntries(fields.map(field => [field, Number(candle[field])])),
  };
}

/** Generate a Twoslash example for each public indicator that accepts candle data. */
function buildUsageSnippet(config: IndicatorConfig): string | undefined {
  const indicator = config.createIndicator();
  const className = indicator.constructor.name;
  if (!(className in tradingSignals) || !(indicator instanceof tradingSignals.TechnicalIndicator)) {
    return undefined;
  }
  const args = extractConstructorArgs(config);
  if (args === undefined) {
    return undefined;
  }
  const variableName = toVariableName(className);
  // Constructor args may reference other public classes (e.g. MACD takes EMA instances).
  const referencedExports = [...new Set(args.match(/\b[A-Z][\w$]*\b/g) ?? [])].filter(
    name => name !== className && name in tradingSignals
  );
  const imports = [className, ...referencedExports].sort((a, b) => a.localeCompare(b));
  const input = exampleInput(indicator.inputShape);
  // Event-based indicators can take longer than getRequiredInputs() to produce a reading.
  let firstReading: number | undefined;
  for (const [index, candle] of sidewaysPgCandles.entries()) {
    indicator.add(input.read(candle));
    if (firstReading === undefined && indicator.getResult() !== null) {
      firstReading = index + 1;
    }
  }
  if (firstReading === undefined) {
    throw new Error(`The sample candles did not produce a reading for ${className}.`);
  }
  const result = JSON.stringify(
    indicator.getResult(),
    (_, value: unknown) => (typeof value === 'number' ? Number(value.toPrecision(6)) : value),
    2
  );
  return `## Usage

Run \`npm install trading-signals @typedtrader/candles\` to try this example with hourly Procter & Gamble (PG) candles.

\`\`\`ts twoslash
import {sidewaysPgCandles as candles} from '@typedtrader/candles';
import {${imports.join(', ')}} from 'trading-signals';

const ${variableName} = new ${className}(${args});
for (const candle of candles) {
  ${variableName}.add(${input.code});
}

console.log(${variableName}.getResult());
\`\`\`

In this sample, \`getResult()\` first returns a value on candle ${firstReading}. Here's the result after all ${sidewaysPgCandles.length} candles, rounded to six significant digits.

\`\`\`json
${result}
\`\`\``;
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
    const title = config.description.includes(config.name)
      ? config.description
      : `${config.description} (${config.name})`;
    const intro = readIntro(category, config.id);
    if (intro) {
      introCount += 1;
    }
    const lead = intro ?? config.details;
    const usage = buildUsageSnippet(config);
    if (usage) {
      usageCount += 1;
    }
    const page = `---
title: ${JSON.stringify(config.name)}
description: ${JSON.stringify(config.description)}
---

import {IndicatorPageDemo} from '../../../components/IndicatorPageDemo';

# ${title}

${[lead, usage].filter(Boolean).join('\n\n')}

## Live Demo

Select **Sideways (PG)**${usage ? ' to follow the example' : ''}, then switch to **Downtrend (MSFT)** to compare ${config.name} across the two datasets.

<IndicatorPageDemo category=${JSON.stringify(category)} id=${JSON.stringify(config.id)} />
`;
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

${categoryIntros[category]}

${items.map(({link, text}) => `- [${text}](${link})${descriptions.get(text) === text ? '' : ` — ${descriptions.get(text)}`}`).join('\n')}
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
