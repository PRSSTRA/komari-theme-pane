#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const checkDist = args.includes('--dist');
const root = path.resolve(argumentValue('--root') ?? process.env.CHECK_DESIGN_ROOT ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const distDir = path.resolve(root, argumentValue('--dist-dir') ?? process.env.CHECK_DESIGN_DIST_DIR ?? 'dist');

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const failures = [];
const assert = (cond, msg) => {
  if (!cond) failures.push(msg);
};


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

// 4. TypeScript/TSX DOM, radius, canvas, tooltip, and dialog contracts.
await checkTypeScript();

// 5. Komari integration boundaries (index.html + App.tsx).
const indexHtml = read('index.html');
const appSource = read('src/App.tsx');
assert(indexHtml.includes('<title>Komari Monitor</title>'), 'index.html must keep <title>Komari Monitor</title>.');
assert(indexHtml.includes('A simple server monitor tool.'), 'index.html must keep the Komari meta description.');
assert(/<body>/.test(indexHtml), 'index.html must keep a bare <body> tag for Komari injection.');
assert(indexHtml.includes('src=\"/src/main.ts\"'), 'index.html must load /src/main.ts.');
assert(appSource.includes('Powered by Komari Monitor.'), 'src/App.tsx must keep the Powered by Komari Monitor. footer.');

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
if (checkDist) checkDistribution();

report(checkDist ? 'source + dist' : 'source');

function argumentValue(name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    console.error(`${name} requires a directory path.`);
    process.exit(2);
  }
  return value;
}

function* filesBelow(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* filesBelow(file);
    else if (entry.isFile()) yield file;
  }
}

function checkDistribution() {
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    assert(false, 'Missing dist/index.html; run npm run build first.');
    return;
  }

  for (const file of filesBelow(distDir)) {
    if (!/\.(?:css|html|js)$/i.test(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    const label = `dist/${path.relative(distDir, file).split(path.sep).join('/')}`;
    for (const forbidden of ['preview-node-1', 'loader-preview']) {
      assert(!content.includes(forbidden), `${label} contains forbidden Dev-only marker "${forbidden}".`);
    }
  }

  const assetsDir = path.join(distDir, 'assets');
  const jsFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
      .map((entry) => {
        const file = path.join(assetsDir, entry.name);
        return { name: entry.name, size: fs.statSync(file).size };
      })
    : [];
  assert(jsFiles.length > 0, 'dist/assets must contain JavaScript bundles.');

  const totalBytes = jsFiles.reduce((total, file) => total + file.size, 0);
  const budgetBytes = 346 * 1024;
  assert(
    totalBytes <= budgetBytes,
    `dist/assets JavaScript totals ${totalBytes} bytes; budget is ${budgetBytes} bytes (346 KB).`,
  );

  const html = fs.readFileSync(indexPath, 'utf8');
  const entryNames = new Set(
    [...html.matchAll(/<script\b[^>]*\bsrc=(["'])([^"']+\.js(?:\?[^"']*)?)\1/gi)]
      .map((match) => path.posix.basename(match[2].split('?')[0])),
  );
  const entryBundles = jsFiles.filter((file) => entryNames.has(file.name));
  assert(entryBundles.length > 0, 'dist/index.html must reference a main JavaScript entry bundle in dist/assets.');
  const lazyChunks = jsFiles.filter((file) => !entryNames.has(file.name));
  assert(
    lazyChunks.length >= 2 && lazyChunks.every((file) => file.size > 0),
    'dist/assets must contain at least 2 non-empty lazy JavaScript chunks outside the main entry bundle.',
  );
}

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
  const fadeNames = new Set(['fadeNetworkSlats', 'fadeDetailSlats', 'fadeNetworkAtlas']);
  const fadeResults = new Map();
  const inertTags = new Set(['template', 'noscript', 'script', 'style', 'title', 'textarea']);

  function* sources(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) yield* sources(file);
      else if (entry.isFile() && /\.tsx?$/.test(file)) yield file;
    }
  }

  // Bind the scanned files without loading library types or running a typecheck.
  const files = new Map();
  const sourceKey = (file) => path.relative(root, path.resolve(root, file));
  for (const file of sources('src')) {
    files.set(file, ts.createSourceFile(path.join(root, file), read(file), ts.ScriptTarget.Latest, true));
  }
  const options = {
    noLib: true, types: [], module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  host.getCurrentDirectory = () => root;
  host.fileExists = (file) => files.has(sourceKey(file));
  host.getSourceFile = (file) => files.get(sourceKey(file));
  const checker = ts.createProgram([...files.values()].map(({ fileName }) => fileName), options, host).getTypeChecker();

  function where(node) {
    const source = node.getSourceFile();
    return `${sourceKey(source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  }

  function literal(node) {
    return node && ts.isStringLiteralLike(node) ? node.text : undefined;
  }

  const canonicalAttribute = (name) => name === 'className' ? 'class' : name;
  const resolvedJsxAttributes = new WeakMap();

  function unwrap(node) {
    while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
    return node;
  }

  function declaration(node, followImport = false) {
    let symbol = checker.getSymbolAtLocation(node);
    if (followImport && symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return symbol?.valueDeclaration;
  }

  function constInitializer(node) {
    if (!ts.isIdentifier(node)) return;
    const decl = declaration(node);
    if (decl && ts.isVariableDeclaration(decl) && decl.parent.flags & ts.NodeFlags.Const) {
      return decl.initializer;
    }
  }

  function staticValue(node, seen = new Set()) {
    if (node === null || typeof node !== 'object') return node;
    node = unwrap(node);
    if (!node || seen.has(node)) return;
    const text = literal(node);
    if (text !== undefined) return text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isIdentifier(node) && node.text === 'undefined') return undefined;
    if (ts.isVoidExpression(node)) return undefined;
    seen.add(node);
    const init = constInitializer(node);
    if (init) return staticValue(init, seen);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const value = staticValue(node.operand, seen);
      if (value !== undefined) return !value;
    }
  }

  function propertyName(node) {
    if (ts.isComputedPropertyName(node)) {
      const value = staticValue(node.expression);
      return typeof value === 'string' || typeof value === 'number'
        ? canonicalAttribute(String(value)) : undefined;
    }
    const name = literal(node) ?? (ts.isIdentifier(node) ? node.text : undefined);
    return name === undefined ? undefined : canonicalAttribute(name);
  }

  function resolveObjectAttributes(expression, attributes, active) {
    const node = unwrap(expression);
    if (!node) return false;
    if (ts.isIdentifier(node)) {
      const decl = declaration(node);
      if (!decl || !ts.isVariableDeclaration(decl) || !(decl.parent.flags & ts.NodeFlags.Const) ||
        !decl.initializer || active.has(decl)) return false;
      active.add(decl);
      try {
        return resolveObjectAttributes(decl.initializer, attributes, active);
      } finally {
        active.delete(decl);
      }
    }
    if (!ts.isObjectLiteralExpression(node) || active.has(node)) return false;
    active.add(node);
    try {
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) {
          resolveObjectAttributes(prop.expression, attributes, active);
          continue;
        }
        if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
          const name = propertyName(prop.name);
          if (name !== undefined) {
            attributes.set(name, ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer);
          }
        }
      }
    } finally {
      active.delete(node);
    }
    return true;
  }

  function resolveJsxAttributes(node) {
    const cached = resolvedJsxAttributes.get(node);
    if (cached) return cached;
    const attributes = new Map();
    for (const prop of node.attributes.properties) {
      if (ts.isJsxSpreadAttribute(prop)) {
        resolveObjectAttributes(prop.expression, attributes, new Set());
      } else {
        const name = canonicalAttribute(prop.name.getText());
        const value = prop.initializer;
        attributes.set(name, value && ts.isJsxExpression(value) ? value.expression : value ?? true);
      }
    }
    resolvedJsxAttributes.set(node, attributes);
    return attributes;
  }

  function attribute(node, name) {
    return resolveJsxAttributes(node).get(canonicalAttribute(name));
  }

  function functionValue(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (ts.isFunctionLike(node) && node.body) return node;
    if (ts.isVariableDeclaration(node)) return functionValue(node.initializer, seen);
    if (ts.isIdentifier(node)) return functionValue(declaration(node, true), seen);
    if (ts.isExportSpecifier(node)) return functionValue(node.propertyName ?? node.name, seen);
  }

  // Keep alternatives separate: a class in one branch cannot satisfy another.
  // The sentinel prevents partial tokens next to unknown runtime text from counting.
  const unknownClass = '\0';
  const classCombiners = new Set(['cn', 'clsx', 'classnames', 'classNames', 'twMerge']);
  function classValues(node, bindings = new Map(), active = new Set(), separator) {
    node = unwrap(node);
    if (!node || active.has(node)) return [unknownClass];
    const text = literal(node);
    if (text !== undefined) return [text];
    const child = (expr, join) => classValues(expr, bindings, active, join);
    const concat = (left, right, between = '') => [...new Set(
      left.flatMap((prefix) => right.map((suffix) => prefix + between + suffix)))];
    const join = (args, between) => args.reduce((values, arg, index) =>
      concat(values, child(ts.isSpreadElement(arg) ? arg.expression : arg, between), index ? between : ''), ['']);
    active.add(node);
    try {
      if (ts.isIdentifier(node)) {
        const binding = bindings.get(declaration(node));
        if (binding) return binding(separator);
        const init = constInitializer(node);
        return init ? child(init, separator) : [unknownClass];
      }
      if (ts.isTemplateExpression(node)) {
        let values = [node.head.text];
        for (const span of node.templateSpans) {
          values = concat(values, child(span.expression)).map((value) => value + span.literal.text);
        }
        return values;
      }
      if (ts.isConditionalExpression(node)) {
        const condition = staticValue(node.condition);
        return condition === undefined
          ? [...new Set([...child(node.whenTrue, separator), ...child(node.whenFalse, separator)])]
          : child(condition ? node.whenTrue : node.whenFalse, separator);
      }
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.PlusToken) return concat(child(node.left), child(node.right));
        const left = staticValue(node.left);
        if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
          if (left !== undefined) return left ? child(node.right, separator) : [''];
          return ['', ...child(node.right, separator)];
        }
        if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
          if (left !== undefined) {
            const keepLeft = op === ts.SyntaxKind.BarBarToken ? left : left !== null;
            return child(keepLeft ? node.left : node.right, separator);
          }
          return [...new Set([...child(node.left, separator), ...child(node.right, separator)])];
        }
      }
      if (separator !== undefined && ts.isArrayLiteralExpression(node)) return join(node.elements, separator);
      if (separator === ' ' && ts.isObjectLiteralExpression(node)) {
        let values = [''];
        for (const prop of node.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const key = literal(prop.name) ?? (ts.isIdentifier(prop.name) ? prop.name.text : unknownClass);
          const condition = staticValue(prop.initializer);
          if (condition !== undefined && !condition) continue;
          values = concat(values, condition === undefined ? ['', key] : [key], ' ');
        }
        return values;
      }
      if (ts.isCallExpression(node)) {
        const callee = unwrap(node.expression);
        if (ts.isPropertyAccessExpression(callee)) {
          const { name, expression } = callee;
          if (name.text === 'join' && literal(node.arguments[0]) === ' ') return child(expression, ' ');
          if (separator === ' ' && name.text === 'filter' && node.arguments[0]?.getText() === 'Boolean') {
            return child(expression, separator);
          }
        } else if (ts.isIdentifier(callee)) {
          const fn = functionValue(declaration(callee));
          if (fn?.getSourceFile() === node.getSourceFile() && !active.has(fn)) {
            const params = new Map(bindings);
            fn.parameters.forEach((param, index) => {
              params.set(param, (joinWith) => param.dotDotDotToken
                ? join(node.arguments.slice(index), joinWith ?? ' ')
                : node.arguments[index] ? child(node.arguments[index], joinWith)
                : classValues(param.initializer, params, active, joinWith));
            });
            active.add(fn);
            const returns = [];
            const fallsThrough = ts.isBlock(fn.body)
              ? collectReturns(fn.body, returns)
              : (returns.push(fn.body), false);
            const values = returns.flatMap((expr) => classValues(expr, params, active, separator));
            active.delete(fn);
            return fallsThrough || !values.length ? [unknownClass, ...values] : values;
          }
          if (classCombiners.has(callee.text)) return join(node.arguments, ' ');
        }
      }
      return node.kind === ts.SyntaxKind.FalseKeyword || node.kind === ts.SyntaxKind.NullKeyword ||
        ts.isOmittedExpression(node) ? [''] : [unknownClass];
    } finally {
      active.delete(node);
    }
  }

  function collectReturns(node, returns) {
    if (ts.isBlock(node)) return node.statements.every((stmt) => collectReturns(stmt, returns));
    if (ts.isReturnStatement(node)) {
      returns.push(node.expression);
      return false;
    }
    if (ts.isThrowStatement(node)) return false;
    if (ts.isIfStatement(node)) {
      const condition = staticValue(node.expression);
      const thenFallsThrough = condition !== undefined && !condition || collectReturns(node.thenStatement, returns);
      const elseFallsThrough = condition !== undefined && condition ||
        !node.elseStatement || collectReturns(node.elseStatement, returns);
      return condition === undefined ? thenFallsThrough || elseFallsThrough :
        condition ? thenFallsThrough : elseFallsThrough;
    }
    return true;
  }

  function classesOf(node) {
    const expr = attribute(node, 'class');
    return expr ? classValues(expr).map((value) => new Set(
      value.split(/\s+/).filter((token) => token && !token.includes(unknownClass)))) : [new Set()];
  }

  function hasLegendSize(classes) {
    return [['[6px]', '1.5'], ['[7px]']].some((sizes) =>
      sizes.some((size) => classes.has(`size-${size}`)) ||
      sizes.some((size) => classes.has(`h-${size}`)) && sizes.some((size) => classes.has(`w-${size}`)));
  }

  function isHidden(node) {
    const attributes = resolveJsxAttributes(node);
    if (!attributes.has('hidden')) return false;
    const value = staticValue(attributes.get('hidden'));
    return typeof value === 'string' || !!value;
  }

  function* renderedChildren(node) {
    node = unwrap(node);
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isJsxElement(node) ? node.openingElement : node;
      const name = tag.tagName.getText();
      // A component can discard its children; only traverse intrinsic DOM wrappers.
      if (!/^[a-z][\w-]*$/.test(name) || inertTags.has(name) || name === 'dialog' || isHidden(tag)) return;
      yield tag;
      if (ts.isJsxElement(node)) for (const child of node.children) yield* renderedChildren(child);
    } else if (ts.isJsxFragment(node)) {
      for (const child of node.children) yield* renderedChildren(child);
    } else if (ts.isJsxExpression(node) && node.expression) {
      yield* renderedChildren(node.expression);
    } else if (ts.isConditionalExpression(node)) {
      const condition = staticValue(node.condition);
      if (condition === undefined || condition) yield* renderedChildren(node.whenTrue);
      if (condition === undefined || !condition) yield* renderedChildren(node.whenFalse);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const condition = staticValue(node.left);
      if (condition === undefined || condition) yield* renderedChildren(node.right);
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const child of node.elements) yield* renderedChildren(child);
    }
  }

  function hasInertAncestor(node) {
    for (let parent = node.parent; parent; node = parent, parent = parent.parent) {
      if (ts.isJsxAttribute(parent)) return true;
      if (ts.isJsxElement(parent) && (inertTags.has(parent.openingElement.tagName.getText()) ||
        isHidden(parent.openingElement))) return true;
      if (ts.isConditionalExpression(parent)) {
        const condition = staticValue(parent.condition);
        if (condition !== undefined && node !== (condition ? parent.whenTrue : parent.whenFalse)) return true;
      }
      if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        node === parent.right && !staticValue(parent.left) && staticValue(parent.left) !== undefined) return true;
    }
    return false;
  }

  function checkDialog(elements, file) {
    const [outerId, innerId, tag, slot, semanticClass] = dialogs[file];
    const id = (node) => staticValue(attribute(node, 'id'));
    const [outer, ...extraOuter] = elements.filter((node) => id(node) === outerId && !hasInertAncestor(node));
    const closedby = tag === 'aside' ? '' : ' closedby="any"';
    const validOuter = outer && !extraOuter.length && ts.isJsxOpeningElement(outer) &&
      outer.tagName.getText() === 'dialog' && classesOf(outer).every((classes) => classes.has('sg-native-dialog')) &&
      !isHidden(outer) && staticValue(attribute(outer, 'data-slot')) == null &&
      (!closedby || staticValue(attribute(outer, 'closedby')) === 'any');
    const [inner, ...extraInner] = validOuter
      ? outer.parent.children.flatMap((child) => [...renderedChildren(child)].filter((node) => id(node) === innerId))
      : [];
    const validInner = inner && !extraInner.length && inner.tagName.getText() === tag &&
      staticValue(attribute(inner, 'data-slot')) === slot &&
      classesOf(inner).every((classes) => !classes.has('sg-native-dialog') && classes.has('bg-popover') &&
        (!semanticClass || classes.has(semanticClass))) &&
      (tag !== 'form' || staticValue(attribute(inner, 'method')) === 'dialog');
    assert(validOuter && validInner,
      `${file} must render <${tag} id="${innerId}" data-slot="${slot}"> inside <dialog id="${outerId}" class="sg-native-dialog"${closedby}>.`);
  }

  // Interpret only canvas effects, preserving separate states at control-flow joins.
  // A callee that takes the same context must leave its own save stack balanced.
  function fadeFlow(fn) {
    if (fadeResults.has(fn)) return fadeResults.get(fn);
    const result = { valid: false, fills: false, exits: [] };
    fadeResults.set(fn, result);
    const ctx = fn.parameters[0];
    if (!ctx || !ts.isIdentifier(ctx.name)) return result;
    function isContext(expr, seen = new Set()) {
      const node = unwrap(expr);
      if (!node || !ts.isIdentifier(node) || seen.has(node)) return false;
      if (declaration(node) === ctx) return true;
      seen.add(node);
      return isContext(constInitializer(node), seen);
    }
    const property = (node) => ts.isPropertyAccessExpression(node) ? node.name.text :
      ts.isElementAccessExpression(node) ? staticValue(node.argumentExpression) : undefined;
    let valid = true;
    const key = (state) => `${state.exit}/${state.mask}/${state.stack.map(({ site, mask }) => `${site}:${mask}`)}`;
    const merge = (states) => [...new Map(states.map((state) => [key(state), state])).values()];
    const next = (state) => state.exit === 'next';
    const withExit = (state, exit) => ({ ...state, exit });
    const run = (node, states) => {
      if (!node) return states;
      const live = states.filter(next);
      return live.length ? merge([...states.filter((state) => !next(state)), ...flow(node, live)]) : states;
    };
    const branch = (expression, states, yes, no) => {
      const visited = run(expression, states);
      const value = staticValue(expression);
      const live = visited.filter(next);
      return [...visited.filter((state) => !next(state)),
        ...(value === undefined || value ? yes(live) : []),
        ...(value === undefined || !value ? no(live) : [])];
    };

    function loop(node, states) {
      const iterator = ts.isForInStatement(node) || ts.isForOfStatement(node);
      const condition = iterator ? undefined : ts.isForStatement(node) ? node.condition : node.expression;
      const unbounded = !iterator && (!condition || staticValue(condition) === true);
      const exits = [];
      const seen = new Set();
      let head = run(iterator ? node.expression : node.initializer, states);
      let first = true;
      while (head.length) {
        const enter = (live) => run(node.statement, live);
        const body = ts.isDoStatement(node) && first || !iterator && !condition
          ? enter(head)
          : branch(condition, head, enter, (live) => { exits.push(...live); return []; });
        first = false;
        const again = [];
        for (const state of body) {
          if (state.exit === 'break') exits.push(withExit(state, 'next'));
          else if (next(state) || state.exit === 'continue') again.push(withExit(state, 'next'));
          else exits.push(state);
        }
        head = run(ts.isForStatement(node) ? node.incrementor : undefined, again).filter((state) => {
          const id = key(state);
          if (seen.has(id)) {
            if (unbounded && state.stack.length) valid = false;
            return false;
          }
          seen.add(id);
          return true;
        });
      }
      return exits;
    }

    function flow(node, states) {
      if (ts.isFunctionLike(node)) {
        // A callback can run outside the visible control flow; don't assume its canvas effects are guarded.
        const capturesContext = (child) => isContext(child) || !!ts.forEachChild(child, capturesContext);
        if (node.body && capturesContext(node.body)) valid = false;
        return states;
      }
      if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
        const statement = ts.isIfStatement(node);
        return branch(statement ? node.expression : node.condition, states,
          (live) => run(statement ? node.thenStatement : node.whenTrue, live),
          (live) => run(statement ? node.elseStatement : node.whenFalse, live));
      }
      if (ts.isIterationStatement(node, false)) return loop(node, states);
      if (ts.isTryStatement(node)) {
        let exits = run(node.tryBlock, states);
        if (node.catchClause) {
          exits = [...exits.filter((state) => state.exit !== 'throw'), ...run(node.catchClause.block,
            exits.filter((state) => state.exit === 'throw').map((state) => withExit(state, 'next')))];
        }
        return node.finallyBlock ? exits.flatMap((state) =>
          run(node.finallyBlock, [withExit(state, 'next')]).map((after) =>
            next(after) ? withExit(after, state.exit) : after)) : exits;
      }
      if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) {
        return run(node.expression, states).map((state) => next(state)
          ? withExit(state, ts.isReturnStatement(node) ? 'return' : 'throw') : state);
      }
      if (ts.isBreakStatement(node) || ts.isContinueStatement(node)) {
        if (node.label) valid = false;
        return states.map((state) => withExit(state, ts.isBreakStatement(node) ? 'break' : 'continue'));
      }
      if (ts.isSwitchStatement(node) || ts.isLabeledStatement(node)) valid = false;
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
          const right = (live) => run(node.right, live);
          const skip = (live) => live;
          return op === ts.SyntaxKind.AmpersandAmpersandToken
            ? branch(node.left, states, right, skip) : branch(node.left, states, skip, right);
        }
        if (op === ts.SyntaxKind.QuestionQuestionToken) {
          const value = staticValue(node.left);
          const after = run(node.left, states);
          if (value === null) return run(node.right, after);
          return value === undefined ? [...after, ...run(node.right, after)] : after;
        }
      }
      // Evaluate nested arguments and RHS expressions before the enclosing effect.
      ts.forEachChild(node, (child) => { states = run(child, states); });
      const effect = (apply) => states.flatMap((state) => next(state) ? apply(state) : state);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        const target = unwrap(node.left);
        if (isContext(target)) valid = false;
        if (property(target) === 'globalCompositeOperation' && isContext(target.expression)) {
          const mask = node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            staticValue(node.right) === 'destination-out';
          return effect((state) => ({ ...state, mask: mask && state.stack.length > 0 }));
        }
      }
      if (!ts.isCallExpression(node) || !states.some(next)) return states;
      const callee = unwrap(node.expression);
      const method = property(callee);
      if (method && isContext(callee.expression)) {
        if (method === 'save') return effect((state) => {
          // Revisiting an active save site would grow the stack on a loop backedge.
          if (state.stack.some(({ site }) => site === node.pos)) { valid = false; return state; }
          return { ...state, stack: [...state.stack, { site: node.pos, mask: state.mask }] };
        });
        if (method === 'restore') return effect((state) => {
          const saved = state.stack.at(-1);
          if (!saved) { valid = false; return state; }
          return { ...state, mask: saved.mask, stack: state.stack.slice(0, -1) };
        });
        if (method === 'reset') valid = false;
      }
      const called = declaration(callee, true);
      if (callee.getText() === 'fillEasedVignette' || called?.name?.getText() === 'fillEasedVignette') {
        result.fills = true;
        if (!isContext(node.arguments[0]) || states.some((state) => next(state) && state.mask !== true)) valid = false;
      } else if (isContext(node.arguments[0])) {
        const delegate = functionValue(called);
        if (delegate && files.get(sourceKey(delegate.getSourceFile().fileName)) === delegate.getSourceFile()) {
          const summary = fadeFlow(delegate);
          if (!summary.valid) valid = false;
          result.fills ||= summary.fills;
          return effect((state) => summary.exits.map(({ exit, mask }) => ({
            ...state, exit, mask: mask === 'incoming' ? state.mask : false,
          })));
        }
        valid = false;
      } else if (node.arguments.some((arg) => isContext(arg))) {
        valid = false;
      }
      return states;
    }

    const ends = run(fn.body, [{ exit: 'next', stack: [], mask: 'incoming' }]);
    result.valid = valid && ends.every((state) => !state.stack.length &&
      ['next', 'return', 'throw'].includes(state.exit));
    result.exits = merge(ends).map(({ exit, mask }) => ({ exit: exit === 'return' ? 'next' : exit, mask }));
    return result;
  }

  for (const [file, source] of files) {
    const content = source.text;
    if (!file.startsWith('src/data/')) {
      const lines = content.replace(/\r?\n$/, '').split(/\r\n|\n|\r/).length;
      assert(lines <= 400, `${file} has ${lines} lines; split business modules at 400 lines.`);
    }
    for (const diagnostic of source.parseDiagnostics) {
      const line = source.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
      assert(false, `${file}:${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
    }
    const elements = [];
    const fadeEntries = [];
    const foundClasses = new Set();
    function visit(node) {
      if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
        node.name && fadeNames.has(node.name.getText())) {
        fadeEntries.push({ name: node.name.getText(), target: node, location: node });
      } else if (ts.isExportSpecifier(node) && fadeNames.has(node.name.text)) {
        fadeEntries.push({ name: node.name.text, target: node, location: node });
      }

      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const variants = classesOf(node);
        const message = (detail) => `${where(node)} ${detail}`;
        const violations = new Set();
        for (const classes of variants) {
          if (classes.has('sg-spec-shell') && (!classes.has('bg-card') || classes.has('glass-panel'))) {
            violations.add('.sg-spec-shell must use bg-card, not glass-panel.');
          }
          for (const cls of classes) {
            foundClasses.add(cls);
            const radius = cls.match(/(?:^|:)!?rounded-\[([^\]]*)\]!?$/)?.[1];
            if (radius === undefined) continue;
            if (radius !== '1.5px') violations.add(`uses rounded-[${radius}]; use Solid Glass radius tokens.`);
            else if (!hasLegendSize(classes)) {
              violations.add('rounded-[1.5px] is reserved for 6px and 7px status and legend dots.');
            }
          }
        }
        for (const detail of violations) assert(false, message(detail));
        elements.push(node);
      }

      ts.forEachChild(node, visit);
    }
    visit(source);
    for (const { name, target, location } of fadeEntries) {
      const fn = functionValue(target);
      const local = fn && files.get(sourceKey(fn.getSourceFile().fileName)) === fn.getSourceFile();
      const summary = local && fadeFlow(fn);
      assert(summary?.valid && summary.fills,
        `${where(location)} ${name} must resolve to a local function body that save(), sets destination-out, calls fillEasedVignette(), then restore() on every fill path on the same context.`);
    }
    for (const cls of semanticClasses[file] ?? []) {
      assert(foundClasses.has(cls), `${file} must render semantic class ${cls}.`);
    }
    if (dialogs[file]) checkDialog(elements, file);
  }
}
