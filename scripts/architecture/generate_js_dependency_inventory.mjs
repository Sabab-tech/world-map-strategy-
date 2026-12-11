#!/usr/bin/env node
/**
 * OMEGA static JavaScript dependency inventory.
 * Run: node scripts/architecture/generate_js_dependency_inventory.mjs
 * This scanner is read-only apart from its declared output file.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_OUTPUT = path.join(ROOT, 'docs', 'architecture', 'JS_DEPENDENCY_INVENTORY_V1.json');
const SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.html', '.htm', '.css', '.yml', '.yaml', '.xml']);
const IGNORE_DIRS = new Set(['.git', 'node_modules', '.cache', '.next', 'coverage']);
const FILE_REFERENCE_RE = /(?:\.{1,2}\/|\/)?[A-Za-z0-9_@./-]+\.(?:geojson|json|mjs|cjs|html?|css|svg|csv|xml|txt|ya?ml|sh|py|js)(?:\?[A-Za-z0-9_=&.-]+)?/g;
const DOMAIN_RULES = [
  { id: 'resources-industry-logistics', pattern: /resource|mine|mining|industrial|industry|factory|warehouse|logistics|shipment|extraction/i },
  { id: 'finance-treasury-banking', pattern: /finance|treasury|forex|monetary|bank|fiscal|tax|national.accounts|economic.transmission|macro.stability|currency/i },
  { id: 'markets-trade-commerce', pattern: /market|trade|commerce|export|import|settlement|commercial|investment|enterprise|sanction|bilateral/i },
  { id: 'food-agriculture', pattern: /food|agriculture|crop|farm/i },
  { id: 'national-economy-demand', pattern: /economy|economic|macro|demand|supply|gdp|population|price|consumption|production/i }
];
const ECONOMY_DOMAINS = DOMAIN_RULES.map(rule => rule.id);

function parseArgs(argv) {
  const out = { output: DEFAULT_OUTPUT, check: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--output' && argv[i + 1]) out.output = path.resolve(argv[++i]);
    else if (argv[i] === '--check') out.check = true;
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
  }
  return out;
}

async function walk(dir, relative = '') {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const result = [];
  for (const entry of entries) {
    if (entry.isDirectory() && IGNORE_DIRS.has(entry.name)) continue;
    const absolute = path.join(dir, entry.name);
    const rel = relative ? path.posix.join(relative, entry.name) : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) result.push(...await walk(absolute, rel));
    else if (entry.isFile()) result.push({ absolute, path: rel.split(path.sep).join('/') });
  }
  return result;
}

function normalizeSpecifier(value) {
  return String(value || '').trim().replace(/^[<"']+|[>"']+$/g, '').replace(/[?#].*$/, '');
}

function classifyExternal(specifier, kind) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(specifier)) return 'external-url';
  if (kind.includes('import') || kind.includes('require')) {
    if (!specifier.startsWith('.') && !specifier.startsWith('/')) return 'external-package-or-builtin';
  }
  return null;
}

function resolveLocal(sourcePath, specifier, kind, fileSet, directorySet) {
  const clean = normalizeSpecifier(specifier);
  const external = classifyExternal(clean, kind);
  if (external) return { target: null, resolution: external };
  if (kind === 'runtime-path-api' && clean.startsWith('/api/')) return { target: null, resolution: 'server-api-route' };
  if (kind === 'runtime-path-api' && clean.startsWith('/tmp/')) return { target: null, resolution: 'external-temp-path' };
  if (!clean || clean.includes('<') || clean.includes('>') || clean.includes('$' + '{') || clean.includes('*')) {
    return { target: null, resolution: clean.includes('*') ? 'glob-pattern' : 'dynamic-or-nonliteral' };
  }
  const sourceDir = path.posix.dirname(sourcePath);
  const candidates = [];
  if (clean.startsWith('/')) candidates.push(path.posix.normalize(clean.slice(1)));
  else if (clean.startsWith('./') || clean.startsWith('../')) {
    candidates.push(path.posix.normalize(path.posix.join(sourceDir, clean)));
    if (kind.startsWith('html-') || kind.startsWith('css-') || kind.includes('fetch') || kind.includes('asset')) {
      candidates.push(path.posix.normalize(clean.replace(/^\.\//, '')));
    }
  } else {
    candidates.push(path.posix.normalize(clean));
    candidates.push(path.posix.normalize(path.posix.join(sourceDir, clean)));
  }
  const expanded = [];
  for (const candidate of candidates) {
    expanded.push(candidate);
    if (!path.posix.extname(candidate)) {
      for (const ext of ['.js', '.mjs', '.cjs', '.json', '.html', '.css', '.svg']) expanded.push(candidate + ext);
      for (const ext of ['.js', '.mjs', '.cjs', '.json']) expanded.push(path.posix.join(candidate, 'index' + ext));
    }
  }
  for (const candidate of expanded) {
    const normalized = path.posix.normalize(candidate).replace(/^\.\//, '');
    if (fileSet.has(normalized)) return { target: normalized, resolution: 'resolved' };
    if (directorySet.has(normalized)) return { target: normalized || '.', resolution: 'resolved-directory' };
  }
  return { target: null, resolution: path.posix.extname(clean) && (clean.startsWith('.') || clean.startsWith('/')) ? 'unresolved-local' : 'unresolved-path-candidate' };
}

function lineNumber(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

function extractReferences(sourcePath, content, fileSet, directorySet) {
  const refs = [];
  const seen = new Set();
  const ext = path.posix.extname(sourcePath).toLowerCase();
  const patterns = [];
  if (['.js', '.mjs', '.cjs', '.html', '.htm'].includes(ext)) {
    patterns.push(
      { kind: 'js-static-import', confidence: 'high', regex: /\b(?:import|export)\s+[^'" ;\n]*?\s+from\s*(['"])([^'"]+)\1/g },
      { kind: 'js-side-effect-import', confidence: 'high', regex: /\bimport\s*(['"])([^'"]+)\1/g },
      { kind: 'js-dynamic-import', confidence: 'high', regex: /\bimport\s*\(\s*(['"])([^'"]+)\1/g },
      { kind: 'node-require', confidence: 'high', regex: /\brequire(?:\.resolve)?\s*\(\s*(['"])([^'"]+)\1/g }
    );
  }
  if (['.html', '.htm'].includes(ext)) {
    patterns.push({ kind: 'html-src-or-href', confidence: 'high', regex: /\b(?:src|href)\s*=\s*(['"])([^'"]+)\1/gi });
  }
  if (ext === '.css') {
    patterns.push(
      { kind: 'css-import', confidence: 'high', regex: /@import\s+(?:url\(\s*)?(['"]?)([^'"')\s;]+)\1/gi },
      { kind: 'css-url', confidence: 'high', regex: /url\(\s*(['"]?)([^'"()]+)\1\s*\)/gi }
    );
  }
  if (['.js', '.mjs', '.cjs', '.html', '.htm'].includes(ext)) {
    patterns.push(
      { kind: 'runtime-path-api', confidence: 'medium', regex: /\b(?:fetch|importScripts|readFileSync|readFile|writeFileSync|existsSync|statSync|accessSync|copyFileSync)\s*\(\s*(['"])([^'"]+)\1/g },
      { kind: 'module-relative-url', confidence: 'medium', regex: /\bnew\s+URL\s*\(\s*(['"])([^'"]+)\1/g }
    );
  }
  for (const pattern of patterns) {
    pattern.regex.lastIndex = 0;
    let match;
    while ((match = pattern.regex.exec(content)) !== null) {
      const specifier = normalizeSpecifier(match[2]);
      if (!specifier) continue;
      const key = [pattern.kind, specifier, match.index].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const resolved = resolveLocal(sourcePath, specifier, pattern.kind, fileSet, directorySet);
      const line = lineNumber(content, match.index);
      const snippet = content.split('\n')[line - 1] || '';
      refs.push({ source: sourcePath, sourceRole: roleOf(sourcePath, path.posix.extname(sourcePath).toLowerCase()), sourceDomains: domainsOf(sourcePath), kind: pattern.kind, specifier, target: resolved.target, targetDomains: resolved.target ? domainsOf(resolved.target) : [], resolution: resolved.resolution, confidence: pattern.confidence, line, evidence: snippet.trim().slice(0, 180) });
    }
  }
  FILE_REFERENCE_RE.lastIndex = 0;
  let match;
  while ((match = FILE_REFERENCE_RE.exec(content)) !== null) {
    const specifier = normalizeSpecifier(match[0]);
    if (!specifier || specifier.startsWith('http')) continue;
    const key = ['literal-asset-path', specifier, match.index].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const resolved = resolveLocal(sourcePath, specifier, 'literal-asset-path', fileSet, directorySet);
    const line = lineNumber(content, match.index);
    const snippet = content.split('\n')[line - 1] || '';
    refs.push({ source: sourcePath, kind: 'literal-asset-path', specifier, target: resolved.target, resolution: resolved.resolution, confidence: 'low', line, evidence: snippet.trim().slice(0, 180) });
  }
  return refs;
}

function extensionOf(filePath) {
  return path.posix.extname(filePath).toLowerCase() || '[none]';
}

function domainsOf(filePath) {
  const matches = DOMAIN_RULES.filter(rule => rule.pattern.test(filePath)).map(rule => rule.id);
  return matches.length ? matches : ['general'];
}

function roleOf(filePath, extension) {
  if (filePath.startsWith('legacy-ui/')) return 'archived-legacy-ui';
  if (filePath.startsWith('.github/workflows/')) return 'github-actions-workflow';
  if (filePath === 'package.json') return 'package-manifest';
  if (filePath.startsWith('test/') || filePath.startsWith('tests/')) return 'test';
  if (filePath.startsWith('scripts/')) return 'tooling-script';
  if (extension === '.json') return 'data-or-config';
  if (['.js', '.mjs', '.cjs'].includes(extension)) return 'javascript-runtime-or-module';
  if (['.html', '.htm', '.css'].includes(extension)) return 'browser-entry-or-presentation';
  return 'other';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/architecture/generate_js_dependency_inventory.mjs [--output PATH] [--check]');
    return;
  }
  const discovered = await walk(ROOT);
  const files = [];
  const fileSet = new Set();
  for (const entry of discovered) {
    if (path.resolve(entry.absolute) === path.resolve(args.output) || path.resolve(entry.absolute) === DEFAULT_OUTPUT) continue;
    const stat = await fs.stat(entry.absolute);
    const extension = extensionOf(entry.path);
    files.push({ path: entry.path, extension, bytes: stat.size, role: roleOf(entry.path, extension), domains: domainsOf(entry.path) });
    fileSet.add(entry.path);
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const directorySet = new Set(['.']);
  for (const filePath of fileSet) {
    const parts = filePath.split('/');
    for (let i = 1; i < parts.length; i += 1) directorySet.add(parts.slice(0, i).join('/'));
  }
  const scanned = discovered.filter(entry => SOURCE_EXTENSIONS.has(extensionOf(entry.path)) || entry.path === 'package.json')
    .filter(entry => path.resolve(entry.absolute) !== path.resolve(args.output) && path.resolve(entry.absolute) !== DEFAULT_OUTPUT)
    .sort((a, b) => a.path.localeCompare(b.path));
  const references = [];
  const packageScripts = [];
  const workflows = [];
  for (const entry of scanned) {
    const content = await fs.readFile(entry.absolute, 'utf8');
    references.push(...extractReferences(entry.path, content, fileSet, directorySet));
    if (entry.path === 'package.json') {
      try {
        const manifest = JSON.parse(content);
        for (const [name, command] of Object.entries(manifest.scripts || {})) packageScripts.push({ name, command: String(command) });
      } catch (error) {
        packageScripts.push({ error: 'package.json parse failed', message: String(error) });
      }
    }
    if (entry.path.startsWith('.github/workflows/') && /\.(?:yml|yaml)$/i.test(entry.path)) {
      workflows.push({
        path: entry.path,
        stepNames: [...content.matchAll(/^\s*-\s*name:\s*(.+?)\s*$/gm)].map(match => match[1].replace(/^['"]|['"]$/g, '')),
        runCommands: [...content.matchAll(/^\s*run:\s*(.+?)\s*$/gm)].map(match => match[1].trim())
      });
    }
  }
  references.sort((a, b) => a.source.localeCompare(b.source) || a.line - b.line || a.kind.localeCompare(b.kind) || a.specifier.localeCompare(b.specifier));
  packageScripts.sort((a, b) => a.name.localeCompare(b.name));
  workflows.sort((a, b) => a.path.localeCompare(b.path));
  const countsByExtension = {};
  const countsByRole = {};
  const countsByDomain = {};
  for (const file of files) {
    countsByExtension[file.extension] = (countsByExtension[file.extension] || 0) + 1;
    countsByRole[file.role] = (countsByRole[file.role] || 0) + 1;
    for (const domain of file.domains) countsByDomain[domain] = (countsByDomain[domain] || 0) + 1;
  }
  const auditableReferences = references.filter(ref => ref.confidence !== 'low');
  const lowConfidenceCandidateCount = references.length - auditableReferences.length;
  const countsByKind = {};
  const countsByResolution = {};
  for (const ref of auditableReferences) {
    countsByKind[ref.kind] = (countsByKind[ref.kind] || 0) + 1;
    countsByResolution[ref.resolution] = (countsByResolution[ref.resolution] || 0) + 1;
  }
  const inventory = {
    schemaVersion: 1,
    title: 'OMEGA JavaScript Runtime Dependency Inventory',
    generation: {
      method: 'deterministic-static-regex-scan',
      generator: 'scripts/architecture/generate_js_dependency_inventory.mjs',
      excludes: [...IGNORE_DIRS].sort(),
      scannedExtensions: [...SOURCE_EXTENSIONS].sort(),
      domainTags: DOMAIN_RULES.map(rule => rule.id),
      notes: [
        'Static reference scan only; it does not execute application code.',
        'High confidence covers literal imports, HTML/CSS references and path API calls.',
        'Low confidence literal asset-path references may include examples, comments or unused compatibility strings.',
        'Unresolved references require manual review; dynamic values, runtime-generated paths and global-symbol dependencies are not fully discoverable statically.',
        'legacy-ui is inventoried if present but is not assigned active-runtime status by this scanner.'
      ]
    },
    summary: {
      trackedFileCount: files.length,
      scannedSourceCount: scanned.length,
      referenceCount: auditableReferences.length,
      resolvedReferenceCount: auditableReferences.filter(ref => ref.resolution === 'resolved').length,
      unresolvedLocalReferenceCount: auditableReferences.filter(ref => ref.resolution === 'unresolved-local').length,
      activeUnresolvedLocalReferenceCount: auditableReferences.filter(ref => ref.resolution === 'unresolved-local' && ['javascript-runtime-or-module', 'browser-entry-or-presentation'].includes(ref.sourceRole)).length,
      archivedUnresolvedLocalReferenceCount: auditableReferences.filter(ref => ref.resolution === 'unresolved-local' && ref.sourceRole === 'archived-legacy-ui').length,
      lowConfidenceCandidateCount,
      countsByExtension,
      countsByRole,
      countsByDomain,
      economyFileCount: files.filter(file => file.domains.some(domain => ECONOMY_DOMAINS.includes(domain))).length,
      economyReferenceCount: auditableReferences.filter(ref => [...ref.sourceDomains, ...ref.targetDomains].some(domain => ECONOMY_DOMAINS.includes(domain))).length,
      resolvedEconomyReferenceCount: auditableReferences.filter(ref => ref.resolution === 'resolved' && [...ref.sourceDomains, ...ref.targetDomains].some(domain => ECONOMY_DOMAINS.includes(domain))).length,
      unresolvedEconomyLocalReferenceCount: auditableReferences.filter(ref => ref.resolution === 'unresolved-local' && [...ref.sourceDomains, ...ref.targetDomains].some(domain => ECONOMY_DOMAINS.includes(domain))).length,
      countsByReferenceKind: countsByKind,
      countsByResolution
    },
    packageScripts,
    workflows,
    files,
    references: auditableReferences
  };
  // Compact serialization keeps the checked-in inventory comfortably below API limits.
  const output = JSON.stringify(inventory) + '\n';
  if (args.check) {
    let existing = '';
    try { existing = await fs.readFile(args.output, 'utf8'); } catch {}
    if (existing !== output) {
      console.error('Dependency inventory is stale. Regenerate it with this script.');
      process.exitCode = 1;
      return;
    }
    console.log('Dependency inventory is up to date.');
    return;
  }
  await fs.mkdir(path.dirname(args.output), { recursive: true });
  await fs.writeFile(args.output, output, 'utf8');
  console.log(JSON.stringify({
    output: path.relative(ROOT, args.output),
    trackedFiles: files.length,
    scannedSources: scanned.length,
    references: references.length,
    resolved: inventory.summary.resolvedReferenceCount,
    unresolvedLocal: inventory.summary.unresolvedLocalReferenceCount
  }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
