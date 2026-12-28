import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

type Workspace = {
  bin?: Record<string, string>;
  name: string;
  private?: boolean;
  version: string;
};

const manifests = execFileSync('npm', ['pkg', 'get', 'name', 'version', 'private', 'bin', '--workspaces'], {
  encoding: 'utf8',
});
const workspaces = Object.values(JSON.parse(manifests) as Record<string, Workspace>).filter(pkg => !pkg.private);

function consumerSource(name: string) {
  if (name === '@typedtrader/candles') {
    return `
      import {type Candle, getDataset} from '@typedtrader/candles';
      import uptrend from '@typedtrader/candles/json/uptrend.json' with {type: 'json'};
      const candles: Candle[] = getDataset('uptrend')?.candles ?? uptrend;
    `;
  }
  if (name === '@typedtrader/exchange') {
    return `
      export * from '@typedtrader/exchange';
      export * as schemas from '@typedtrader/exchange/schemas';
    `;
  }
  if (name === '@typedtrader/market-data') {
    return `
      export * from '@typedtrader/market-data';
      export * as alpaca from '@typedtrader/market-data/alpaca';
      export * as http from '@typedtrader/market-data/http';
      export * as schemas from '@typedtrader/market-data/schemas';
    `;
  }
  return `export * from '${name}';`;
}

const root = mkdtempSync(join(tmpdir(), 'typedtrader-'));
try {
  // Redirect only declared workspace dependencies to the matching local builds, even before a release.
  const overrides: Record<string, string> = {};
  for (const {name, version} of workspaces) {
    const tarball = execFileSync('npm', ['pack', '--silent', '--workspace', name, '--pack-destination', root], {
      encoding: 'utf8',
    }).trim();
    overrides[`${name}@${version}`] = `file:../${tarball}`;
  }

  for (const {bin, name, version} of workspaces) {
    console.log(`Testing packed ${name}`);
    const cwd = mkdtempSync(join(root, 'consumer-'));
    const dependencies = {[name]: overrides[`${name}@${version}`]};
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({dependencies, overrides, private: true, type: 'module'}));
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--install-strategy=nested'], {
      cwd,
      stdio: 'inherit',
    });

    if (bin) {
      for (const command of Object.keys(bin)) {
        execFileSync(join(cwd, 'node_modules', '.bin', command), ['--help'], {cwd});
      }
      continue;
    }

    writeFileSync(join(cwd, 'index.ts'), consumerSource(name));
    execFileSync(
      'tsc',
      ['--noEmit', '--strict', '--module', 'node20', '--resolveJsonModule', '--skipLibCheck', 'false', 'index.ts'],
      {cwd, stdio: 'inherit'}
    );
    execFileSync(process.execPath, ['index.ts'], {cwd, stdio: 'inherit'});
  }
} finally {
  rmSync(root, {force: true, recursive: true});
}
