import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const REPOSITORY_ROOT = process.cwd();
const CHECK_SCRIPT = path.join(REPOSITORY_ROOT, 'scripts/check-design.mjs');
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'komari-design-contract-'));
const FIXTURE_INPUTS = [
  'src',
  'index.html',
  'komari-theme.json',
  'package.json',
  'package-lock.json',
  'preview.png',
] as const;
let fixtureId = 0;

interface GateResult {
  readonly status: number | null;
  readonly output: string;
}

afterAll(() => {
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

function createFixture(withDist = false): string {
  const fixture = path.join(TEMP_ROOT, `fixture-${fixtureId++}`);
  fs.mkdirSync(fixture, { recursive: true });
  for (const input of FIXTURE_INPUTS) {
    fs.cpSync(path.join(REPOSITORY_ROOT, input), path.join(fixture, input), { recursive: true });
  }
  if (withDist) writeValidDist(fixture);
  return fixture;
}

function writeValidDist(root: string): void {
  const assets = path.join(root, 'dist', 'assets');
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'dist', 'index.html'),
    '<!doctype html><script type="module" src="/themes/pane/dist/assets/index-main.js"></script>',
  );
  fs.writeFileSync(path.join(assets, 'index-main.js'), 'console.log("production");');
  fs.writeFileSync(path.join(assets, 'DetailModal-lazy.js'), 'export const detail = true;');
  fs.writeFileSync(path.join(assets, 'ThemeDrawer-lazy.js'), 'export const drawer = true;');
  fs.writeFileSync(path.join(assets, 'index-main.css'), '.root{display:block}');
}

function runGate(root: string, dist = false): GateResult {
  const result = spawnSync(
    process.execPath,
    [CHECK_SCRIPT, '--root', root, ...(dist ? ['--dist'] : [])],
    { cwd: REPOSITORY_ROOT, encoding: 'utf8' },
  );
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
  };
}

function expectPass(result: GateResult): void {
  expect(result.status, result.output).toBe(0);
  expect(result.output).toContain('Design contract check passed');
}

function expectGateFailure(result: GateResult, message: RegExp): void {
  expect(result.status, result.output).toBe(1);
  expect(result.output).toMatch(message);
}

function replaceInFixture(root: string, relativePath: string, from: string, to: string): void {
  const file = path.join(root, relativePath);
  const source = fs.readFileSync(file, 'utf8');
  const replaced = source.replace(from, to);
  expect(replaced).not.toBe(source);
  fs.writeFileSync(file, replaced);
}

describe('source design-contract gate', () => {
  it('accepts the compliant source tree through an isolated root override', () => {
    expectPass(runGate(createFixture()));
  });

  it('rejects arbitrary pixel radii', () => {
    const root = createFixture();
    fs.writeFileSync(
      path.join(root, 'src', 'contract-probe.tsx'),
      'export const ContractProbe = () => <div class="rounded-[12px]" />;\n',
    );
    expectGateFailure(runGate(root), /uses rounded-\[12px\]/);
  });

  it('rejects sg-spec-shell mixed with glass-panel', () => {
    const root = createFixture();
    fs.writeFileSync(
      path.join(root, 'src', 'contract-probe.tsx'),
      'export const ContractProbe = () => <div class="sg-spec-shell bg-card glass-panel" />;\n',
    );
    expectGateFailure(runGate(root), /sg-spec-shell must use bg-card, not glass-panel/);
  });

  it('rejects Canvas fades without destination-out and fillEasedVignette', () => {
    const root = createFixture();
    fs.writeFileSync(
      path.join(root, 'src', 'contract-probe.ts'),
      'export function fadeNetworkSlats(ctx: CanvasRenderingContext2D): void { ctx.save(); ctx.restore(); }\n',
    );
    expectGateFailure(runGate(root), /fadeNetworkSlats must resolve to a local function body/);
  });

  it('rejects a native dialog without closedby="any"', () => {
    const root = createFixture();
    replaceInFixture(root, 'src/features/auth/AuthModal.tsx', '      closedby="any"\n', '');
    expectGateFailure(runGate(root), /AuthModal\.tsx must render <form id="auth-dialog".*closedby="any">/);
  });

  it('rejects a flattened single-layer dialog', () => {
    const root = createFixture();
    fs.writeFileSync(
      path.join(root, 'src/features/auth/AuthModal.tsx'),
      'export function AuthModal() { return <dialog id="auth-modal" class="sg-native-dialog" closedby="any" data-slot="dialog-content" />; }\n',
    );
    expectGateFailure(runGate(root), /AuthModal\.tsx must render <form id="auth-dialog"/);
  });

  it('rejects business modules over 400 lines', () => {
    const root = createFixture();
    fs.writeFileSync(
      path.join(root, 'src', 'contract-probe.ts'),
      Array.from({ length: 401 }, (_, index) => `// contract line ${index + 1}`).join('\n'),
    );
    expectGateFailure(runGate(root), /contract-probe\.ts has 401 lines/);
  });
  it('keeps the iOS touch input scale-slot anti-zoom CSS contract and unrestricted viewport', () => {
    const paneCss = fs.readFileSync(path.join(REPOSITORY_ROOT, 'src/pane.css'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(REPOSITORY_ROOT, 'index.html'), 'utf8');
    expect(indexHtml).toContain('content="width=device-width, initial-scale=1, viewport-fit=cover"');
    expect(indexHtml).not.toMatch(/maximum-scale|user-scalable\s*=\s*no/i);
    expect(paneCss).toContain('@media (any-pointer: coarse)');
    expect(paneCss).toContain('@supports (-webkit-touch-callout: none)');
    expect(paneCss).toContain('--sg-input-scale: 0.75;');
    expect(paneCss).toContain('--sg-input-scale: 0.6875;');
    expect(paneCss).toContain('width: calc(100% / var(--sg-input-scale));');
    expect(paneCss).toContain('height: calc(100% / var(--sg-input-scale));');
    expect(paneCss).toContain('font-size: 16px;');
    expect(paneCss).toContain('transform: scale(var(--sg-input-scale));');
    expect(paneCss).toContain('transform-origin: 0 0;');
    expect(paneCss).toContain('#sg-stage[data-mobile-app="true"] #auth-dialog [data-slot="input-group"]');
    expect(paneCss).not.toMatch(/#sg-stage\[data-mobile-app="true"\]\s+#auth-dialog\s+input\s*\{/);
  });
});

describe('--dist design-contract gate', () => {
  it('accepts a compliant production fixture', () => {
    expectPass(runGate(createFixture(true), true));
  });

  it.each(['preview-node-1', 'loader-preview'])('rejects the Dev-only marker %s', (marker) => {
    const root = createFixture(true);
    fs.appendFileSync(path.join(root, 'dist', 'assets', 'DetailModal-lazy.js'), `\n// ${marker}`);
    expectGateFailure(runGate(root, true), new RegExp(`forbidden Dev-only marker "${marker}"`));
  });

  it('rejects JavaScript above the 346 KB budget', () => {
    const root = createFixture(true);
    fs.writeFileSync(path.join(root, 'dist', 'assets', 'index-main.js'), 'x'.repeat(346 * 1024));
    expectGateFailure(runGate(root, true), /budget is 354304 bytes \(346 KB\)/);
  });

  it('rejects a build without independent lazy chunks', () => {
    const root = createFixture(true);
    fs.rmSync(path.join(root, 'dist', 'assets', 'DetailModal-lazy.js'));
    fs.rmSync(path.join(root, 'dist', 'assets', 'ThemeDrawer-lazy.js'));
    expectGateFailure(runGate(root, true), /at least 2 non-empty lazy JavaScript chunks/);
  });
});
