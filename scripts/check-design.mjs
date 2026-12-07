#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkDist = process.argv.includes('--dist');

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const failures = [];
const assert = (cond, msg) => {
  if (!cond) failures.push(msg);
};

if (process.argv.includes('--ts')) {
  await checkTypeScript();
  report('TS source');
  process.exit(0);
}

// 1. Upstream Solid Glass stylesheet must stay untouched.
const EXPECTED_SOLID_GLASS_SHA256 = 'c3c9e4e739f2b3f991d2412c07970f53df4a54f9d416ec3e8e1c0d5261e84bc3';
const solidGlassHash = crypto.createHash('sha256').update(read('src/solid-glass.css')).digest('hex');
assert(
  solidGlassHash === EXPECTED_SOLID_GLASS_SHA256,
  `src/solid-glass.css was modified (sha256 ${solidGlassHash}); keep upstream unmodified and put overrides in src/pane.css (or update EXPECTED_SOLID_GLASS_SHA256 when upgrading upstream).`
);

// 2. Solid Glass preset & dark-mode blur cascade guard.
const themeCss = read('src/solid-glass-theme.css');
assert(
  themeCss.includes('preset=03011202011'),
  'src/solid-glass-theme.css should reference the calibrated Solid Glass preset 03011202011.'
);
const darkThemeBlock = themeCss.match(/\.dark\s*\{([\s\S]*?)\}/)?.[1] ?? '';
assert(
  /--glass-blur:\s*blur\([^;)]+\)\s*;/.test(darkThemeBlock) && !darkThemeBlock.includes('saturate('),
  'src/solid-glass-theme.css .dark must explicitly set --glass-blur without saturate() so :root does not leak saturate(180%) into dark mode.'
);

// 3. src/pane.css surface, hue, radius, highlight, and header contracts.
const paneCss = read('src/pane.css');
const lightBlock = paneCss.match(/:root:not\(\.dark\)\s*\{([\s\S]*?)\}/)?.[1] ?? '';
for (const token of ['--light-1', '--light-2', '--light-3']) {
  assert(
    new RegExp(`${token}:\\s*transparent\\s*;`).test(lightBlock),
    `src/pane.css :root:not(.dark) must set ${token}: transparent to prevent uneven ambient color tints across panels.`
  );
}

assert(
  !/oklch\([^)]*\b265\b/.test(paneCss),
  'src/pane.css contains legacy hue 265 OKLCH values; calibrate light neutral tokens to Zinc hue 286.'
);

const ALLOWED_HEX_TOKENS = /--sg-(?:success|warn|danger|series-cpu|tick-fg)\s*:/;
paneCss.split('\n').forEach((line, idx) => {
  if (/:[^;{}]*#[0-9a-fA-F]{3,8}\b/.test(line) && !ALLOWED_HEX_TOKENS.test(line)) {
    failures.push(`src/pane.css:${idx + 1} uses hardcoded hex surface color; derive surfaces from OKLCH Zinc tokens instead.`);
  }
});

assert(
  /\[data-slot="tabs-list"\]\[data-variant="default"\]\s*\{[^}]*--radius:\s*var\(--radius-control\)\s*;/.test(paneCss),
  'src/pane.css must set --radius: var(--radius-control) on [data-slot="tabs-list"][data-variant="default"] so tab trays match control radii.'
);
assert(
  /\.sg-spec-body,\s*\.sg-table-body\s*\{[^}]*background-color:\s*var\(--sg-well-surface\)\s*;[^}]*border-radius:\s*max\(0px,\s*calc\(var\(--radius\)\s*-\s*6px\)\)\s*;/.test(paneCss),
  'src/pane.css must keep .sg-spec-body and .sg-table-body unified on --sg-well-surface and concentric calc(var(--radius) - 6px).'
);
assert(
  /\.sg-view-options-trigger[^\n{]*\[aria-expanded="true"\][^{]*\{[^}]*background-clip:\s*padding-box\s*;/.test(paneCss),
  'src/pane.css must keep background-clip: padding-box on expanded .sg-view-options-trigger to prevent 2px double-bar top highlights.'
);
const detailHeaderBlock = paneCss.match(/\.sg-detail-header\s*\{([\s\S]*?)\}/)?.[1] ?? '';
assert(
  detailHeaderBlock && !/min-height\s*:/.test(detailHeaderBlock),
  'src/pane.css .sg-detail-header must not set min-height (avoids asymmetric vertical header padding inside .sg-spec-shell).'
);

// 4. Canvas vignette, concentric radius, and component shell contracts.
const dashboardHtml = read('src/dashboard.html');
const dashboardJs = read('src/dashboard.js');

for (const [file, content] of [['src/dashboard.html', dashboardHtml], ['src/dashboard.js', dashboardJs]]) {
  const arbitraryRadii = [...content.matchAll(/rounded-\[([^\]]+)\]/g)]
    .map((m) => m[1])
    .filter((v) => v !== '1.5px');
  assert(
    arbitraryRadii.length === 0,
    `${file} contains magic pixel border-radius classes (${arbitraryRadii.join(', ')}); use Solid Glass radius tokens or concentric CSS rules.`
  );
}

for (const name of ['fadeNetworkSlats', 'fadeDetailSlats']) {
  const body = dashboardJs.match(new RegExp(`function ${name}\\([^\\n]+\\) \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
  const maskAt = body.indexOf('ctx.globalCompositeOperation = "destination-out"');
  assert(
    body.indexOf('ctx.save()') >= 0 && body.indexOf('ctx.save()') < maskAt &&
      maskAt < body.indexOf('fillEasedVignette(') && body.indexOf('ctx.restore()') > body.lastIndexOf('fillEasedVignette('),
    `src/dashboard.js ${name} must attenuate chart edges with destination-out without painting over the glass.`
  );
}

assert(
  !/sg-spec-shell[^"']*glass-panel/.test(dashboardJs),
  'src/dashboard.js .sg-spec-shell cards must use bg-card (not glass-panel) so they match the server table shell.'
);

// 5. Komari integration boundaries (index.html + dashboard.html).
const indexHtml = read('index.html');
assert(indexHtml.includes('<title>Komari Monitor</title>'), 'index.html must keep <title>Komari Monitor</title>.');
assert(indexHtml.includes('A simple server monitor tool.'), 'index.html must keep the Komari meta description.');
assert(/<body>/.test(indexHtml), 'index.html must keep a bare <body> tag for Komari injection.');
assert(dashboardHtml.includes('Powered by Komari Monitor.'), 'src/dashboard.html must keep the Powered by Komari Monitor. footer.');
for (const cls of ['km-layout', 'km-navbar', 'km-main', 'km-footer', 'km-node-display']) {
  assert(dashboardHtml.includes(cls), `src/dashboard.html must preserve semantic class ${cls}.`);
}
for (const [id, cls] of [['auth-dialog', 'km-login-dialog'], ['detail-dialog', 'km-page-instance']]) {
  const tag = dashboardHtml.match(new RegExp(`<[^>]+\\sid="${id}"[^>]*>`))?.[0];
  const classes = tag?.match(/\sclass="([^"]*)"/)?.[1].split(/\s+/);
  assert(classes?.includes(cls), `src/dashboard.html #${id} must have semantic class ${cls}.`);
}

// 6. Manifest, package.json, and package-lock.json consistency.
const manifest = JSON.parse(read('komari-theme.json'));
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
assert(
  /^[a-z\d_-]+$/i.test(manifest.short) && /^\d+\.\d+\.\d+$/.test(manifest.version),
  'komari-theme.json must have a valid short name and semver version.'
);
assert(
  manifest.version === pkg.version,
  `Version mismatch: komari-theme.json (${manifest.version}) !== package.json (${pkg.version}).`
);
assert(
  lock.version === pkg.version && lock.packages?.['']?.version === pkg.version,
  `Version mismatch: package-lock.json (${lock.version}) !== package.json (${pkg.version}).`
);
if (manifest.preview !== undefined) {
  assert(
    manifest.preview === 'preview.png' && fs.existsSync(path.join(root, 'preview.png')),
    'komari-theme.json preview must point to root preview.png.'
  );
}
if (checkDist) {
  assert(fs.existsSync(path.join(root, 'dist/index.html')), 'Missing dist/index.html; run npm run build first.');
}

report(checkDist ? 'source + dist' : 'source');

function report(mode) {
  if (failures.length > 0) {
    console.error(`Design contract check failed (${failures.length} issue${failures.length > 1 ? 's' : ''}):`);
    for (const msg of failures) console.error(`  - ${msg}`);
    process.exit(1);
  }
  console.log(`Design contract check passed (${mode}).`);
}

async function checkTypeScript() {
  const { default: ts } = await import('typescript');
  const semanticClasses = {
    'src/App.tsx': ['km-layout', 'km-main', 'km-footer'],
    'src/features/header/Navbar.tsx': ['km-navbar'],
    'src/features/nodes/NodesSection.tsx': ['km-node-display'],
    'src/features/nodes/NodeCardGrid.tsx': ['km-node-card'],
    'src/features/nodes/NodeTableView.tsx': ['km-ui-table', 'km-ui-table-row'],
    'src/ui/primitives.tsx': ['km-node-badge'],
  };
  const dialogs = {
    'src/features/auth/AuthModal.tsx': ['auth-modal', 'auth-dialog', 'form', 'dialog-content', 'km-login-dialog'],
    'src/features/detail/DetailModal.tsx': ['detail-modal', 'detail-dialog', 'div', 'dialog-content', 'km-page-instance'],
    'src/features/drawer/ThemeDrawer.tsx': ['managed-drawer', 'managed-drawer-panel', 'aside', 'drawer-content'],
  };
  const fadeNames = new Set(['fadeNetworkSlats', 'fadeDetailSlats']);
  const sharedFade = 'applyDestinationOutVignettes';
  const slatsFile = 'src/canvas/slats.ts';
  const fades = [];
  let sharedFadeBody;

  function* sources(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) yield* sources(file);
      else if (entry.isFile() && /\.tsx?$/.test(file)) yield file;
    }
  }

  function where(node) {
    const source = node.getSourceFile();
    return `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  }

  function attribute(node, name) {
    const item = node.attributes.properties.find((prop) =>
      ts.isJsxAttribute(prop) && prop.name.getText() === name);
    const value = item?.initializer;
    return value && ts.isJsxExpression(value) ? value.expression : value;
  }

  function literal(node) {
    return node && ts.isStringLiteralLike(node) ? node.text : undefined;
  }

  function addClassTokens(node, tokens) {
    const add = (child) => addClassTokens(child, tokens);
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      for (const token of node.text.split(/\s+/)) if (token) tokens.add(token);
    } else if (ts.isTemplateExpression(node)) {
      add(node.head);
      for (const span of node.templateSpans) {
        add(span.expression);
        add(span.literal);
      }
    } else if (ts.isConditionalExpression(node)) {
      add(node.whenTrue);
      add(node.whenFalse);
    } else if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if ([ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(operator)) add(node.left);
      if ([ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
        ts.SyntaxKind.AmpersandAmpersandToken].includes(operator)) add(node.right);
    } else if (ts.isCallExpression(node)) {
      node.arguments.forEach(add);
    } else if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach(add);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) if (ts.isPropertyAssignment(prop)) add(prop.name);
    } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      add(node.expression);
    }
  }

  function checkDialog(elements, file) {
    const [outerId, innerId, tag, slot, semanticClass] = dialogs[file];
    const tagged = (id) => elements.filter(({ node }) => literal(attribute(node, 'id')) === id);
    const [outer, ...extraOuter] = tagged(outerId);
    const [inner, ...extraInner] = tagged(innerId);
    const validOuter = outer && !extraOuter.length && ts.isJsxOpeningElement(outer.node) &&
      outer.node.tagName.getText() === 'dialog' && outer.classes.has('sg-native-dialog') &&
      !attribute(outer.node, 'data-slot');
    const validInner = inner && !extraInner.length && inner.node.tagName.getText() === tag &&
      literal(attribute(inner.node, 'data-slot')) === slot && !inner.classes.has('sg-native-dialog') &&
      inner.classes.has('bg-popover') && (!semanticClass || inner.classes.has(semanticClass)) &&
      (tag !== 'form' || literal(attribute(inner.node, 'method')) === 'dialog');
    assert(validOuter && validInner && isDialogChild(inner.node, outer.node.parent),
      `${file} must nest a separate <${tag} id="${innerId}" data-slot="${slot}"> in <dialog id="${outerId}" class="sg-native-dialog">.`);
  }

  function isDialogChild(node, dialog) {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent === dialog) return true;
      if (ts.isJsxAttribute(parent) || ts.isFunctionLike(parent) ||
        (ts.isJsxElement(parent) && parent.openingElement.tagName.getText() === 'dialog')) return false;
    }
    return false;
  }

  function importedSharedFade(source) {
    for (const stmt of source.statements) {
      if (!ts.isImportDeclaration(stmt)) continue;
      const spec = literal(stmt.moduleSpecifier);
      const imports = stmt.importClause?.namedBindings;
      if (!spec?.startsWith('.') || !imports || !ts.isNamedImports(imports)) continue;
      const target = path.posix.join(path.posix.dirname(source.fileName), spec).replace(/\.[jt]s$/, '');
      if (target !== slatsFile.slice(0, -3)) continue;
      const binding = imports.elements.find((element) =>
        (element.propertyName ?? element.name).text === sharedFade);
      if (binding) return binding.name.text;
    }
  }

  function fadeOperations(fn, delegate) {
    const ctx = fn.parameters[0]?.name.getText();
    const ops = [];
    function visit(node) {
      if (ts.isFunctionLike(node)) return;
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'globalCompositeOperation' &&
        node.left.expression.getText() === ctx) {
        ops.push(literal(node.right) === 'destination-out' ? 'mask' : 'other');
      }
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (ts.isPropertyAccessExpression(callee) && callee.expression.getText() === ctx &&
          (callee.name.text === 'save' || callee.name.text === 'restore')) {
          ops.push(callee.name.text);
        } else if (ts.isIdentifier(callee) && node.arguments[0]?.getText() === ctx) {
          if (callee.text === 'fillEasedVignette') ops.push('fill');
          else if (callee.text === delegate) ops.push('delegate');
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(fn.body);
    return ops.join(' ');
  }

  const fadeOrder = /^save mask(?: fill)+ restore$/;
  for (const file of sources('src')) {
    const content = read(file);
    if (!file.startsWith('src/data/')) {
      const lines = content.replace(/\r?\n$/, '').split(/\r\n|\n|\r/).length;
      assert(lines <= 400, `${file} has ${lines} lines; split business modules at 400 lines.`);
    }
    const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
    for (const diagnostic of source.parseDiagnostics) {
      const line = source.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
      assert(false, `${file}:${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
    }
    const elements = [];
    const foundClasses = new Set();
    function visit(node) {
      const value = ts.isTemplateExpression(node)
        ? node.head.text + node.templateSpans.map((span) => '${…}' + span.literal.text).join('')
        : literal(node);
      if (value?.includes('rounded-[')) {
        for (const [, radius] of value.matchAll(/rounded-\[([^\]]*)\]/g)) {
          assert(radius === '1.5px', `${where(node)} uses rounded-[${radius}]; use Solid Glass radius tokens.`);
        }
      }

      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const classes = new Set();
        for (const prop of ['class', 'className']) {
          const expr = attribute(node, prop);
          if (expr) addClassTokens(expr, classes);
        }
        if (classes.has('sg-spec-shell')) {
          assert(!classes.has('glass-panel'), `${where(node)} .sg-spec-shell must use bg-card, not glass-panel.`);
        }
        if ([...classes].some((token) => /(?:^|:)rounded-\[1\.5px\]!?$/.test(token))) {
          const dot = ['size-[6px]', 'size-1.5'].some((token) => classes.has(token)) ||
            ['h-[6px]', 'h-1.5'].some((token) => classes.has(token)) &&
            ['w-[6px]', 'w-1.5'].some((token) => classes.has(token));
          assert(dot, `${where(node)} rounded-[1.5px] is reserved for 6px status and legend dots.`);
        }
        for (const cls of classes) foundClasses.add(cls);
        elements.push({ node, classes });
      }

      const isVariableFunction = ts.isVariableDeclaration(node) && node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer));
      const fn = isVariableFunction ? node.initializer
        : ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ? node : undefined;
      if (fn?.body && node.name) {
        const name = node.name.getText();
        if (fadeNames.has(name)) fades.push({ name, fn, source });
        if (file === slatsFile && name === sharedFade) sharedFadeBody = fn;
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    for (const cls of semanticClasses[file] ?? []) {
      assert(foundClasses.has(cls), `${file} must render semantic class ${cls}.`);
    }
    if (dialogs[file]) checkDialog(elements, file);
  }
  for (const { name, fn, source } of fades) {
    const ops = fadeOperations(fn, importedSharedFade(source));
    const delegated = /^(?:delegate )*delegate$/.test(ops) &&
      sharedFadeBody && fadeOrder.test(fadeOperations(sharedFadeBody));
    assert(fadeOrder.test(ops) || delegated,
      `${where(fn)} ${name} must call save(), set destination-out, call fillEasedVignette(), then restore() on the same context.`);
  }
}
