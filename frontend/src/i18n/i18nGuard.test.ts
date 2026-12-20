import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC_ROOT = resolve(__dirname, '..');

/** Directories that contain user-facing UI code. */
const SCAN_DIRS = ['components', 'pages', 'context', 'hooks', 'utils'];

/** File extensions to scan. */
const SCAN_EXTENSIONS = ['.tsx', '.ts'];

/** Files that are allowed to contain inline literals (tests, stories, etc.). */
const ALLOWLIST_FILES = [
  'i18n/en.ts',
  'i18n/i18nGuard.test.ts',
];

/** Path fragments that mark a file as test-only / non-UI. */
const ALLOWLIST_PATH_FRAGMENTS = [
  '.test.',
  '.spec.',
  '.stories.',
  '__tests__',
  '__mocks__',
];

/**
 * Literal values that are considered safe (symbols, numbers, punctuation,
 * single characters, URLs, CSS-ish values, etc.).
 */
const SAFE_LITERAL_PATTERNS: RegExp[] = [
  /^[\s]*$/, // whitespace only
  /^[^\p{L}]+$/u, // no letters at all (symbols, numbers, punctuation)
  /^[\d\s.,:%$€£¥+\-*/()]+$/, // numbers / currency / math
  /^[A-Za-z0-9_-]+$/, // single identifier-like token (e.g. "div", "primary")
  /^[a-z]+$/, // single lowercase word (e.g. "sm", "md", "lg")
  /^https?:\/\//, // URLs
  /^#[0-9a-fA-F]{3,8}$/, // hex colors
  /^[a-z]+(-[a-z0-9]+)*$/, // kebab-case tokens (class names, ids)
  /^\d+(\.\d+)?(px|rem|em|%|vh|vw|s|ms)?$/, // CSS units
];

/** Props whose string values are user-facing and must come from the catalog. */
const USER_FACING_PROPS = [
  'label',
  'title',
  'placeholder',
  'alt',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'helperText',
  'error',
  'errorMessage',
  'description',
  'subtitle',
  'caption',
  'tooltip',
  'message',
  'confirmText',
  'cancelText',
  'okText',
  'emptyText',
  'heading',
  'text',
];

/** Props that are explicitly NOT user-facing (skip them). */
const NON_USER_FACING_PROPS = new Set([
  'className',
  'class',
  'id',
  'name',
  'type',
  'role',
  'variant',
  'size',
  'color',
  'href',
  'src',
  'to',
  'path',
  'key',
  'data-testid',
  'data-test',
  'testId',
  'htmlFor',
  'for',
  'target',
  'rel',
  'method',
  'action',
  'as',
  'component',
  'icon',
  'iconName',
  'value',
  'defaultValue',
  'autoComplete',
  'inputMode',
  'pattern',
  'accept',
  'format',
  'locale',
  'lang',
  'dir',
  'align',
  'justify',
  'position',
  'orientation',
  'side',
  'status',
  'severity',
  'tone',
  'theme',
  'mode',
  'kind',
  'category',
  'currency',
  'unit',
  'code',
  'slug',
  'route',
  'url',
  'endpoint',
  'event',
  'eventName',
  'storageKey',
  'queryKey',
]);

interface Violation {
  file: string;
  line: number;
  column: number;
  kind: 'jsx-text' | 'jsx-prop' | 'string-attr';
  snippet: string;
}

function isAllowlistedFile(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  if (ALLOWLIST_FILES.some((f) => normalized === f || normalized.endsWith(`/${f}`))) {
    return true;
  }
  return ALLOWLIST_PATH_FRAGMENTS.some((frag) => normalized.includes(frag));
}

function isSafeLiteral(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  if (trimmed.length === 1) return true;
  return SAFE_LITERAL_PATTERNS.some((re) => re.test(trimmed));
}

function looksLikeUserFacingText(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 2) return false;
  if (isSafeLiteral(trimmed)) return false;
  // Must contain at least one letter and either a space or multiple letters,
  // which is a strong signal of human-readable copy.
  const hasLetter = /\p{L}/u.test(trimmed);
  if (!hasLetter) return false;
  const hasSpace = /\s/.test(trimmed);
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  return hasSpace || wordCount > 1 || trimmed.length >= 4;
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'build') continue;
      walk(full, out);
    } else if (SCAN_EXTENSIONS.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function lineColFromIndex(source: string, index: number): { line: number; column: number } {
  const upTo = source.slice(0, index);
  const lines = upTo.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function stripComments(source: string): string {
  // Replace comments with spaces of equal length to preserve indices.
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length));
}

function scanSource(relPath: string, rawSource: string): Violation[] {
  const source = stripComments(rawSource);
  const violations: Violation[] = [];

  // 1. JSX text literals: text between > and < that is not inside an expression.
  const jsxTextRe = />([^<>{}]+)</g;
  let match: RegExpExecArray | null;
  while ((match = jsxTextRe.exec(source)) !== null) {
    const text = match[1];
    if (!looksLikeUserFacingText(text)) continue;
    const idx = match.index + 1;
    const { line, column } = lineColFromIndex(source, idx);
    violations.push({
      file: relPath,
      line,
      column,
      kind: 'jsx-text',
      snippet: text.trim().slice(0, 80),
    });
  }

  // 2. User-facing string props: prop="Some text" or prop={'Some text'} / prop={"Some text"}
  const propNames = USER_FACING_PROPS.filter((p) => !NON_USER_FACING_PROPS.has(p))
    .map((p) => p.replace(/[-]/g, '\\-'))
    .join('|');

  const attrRe = new RegExp(
    `\\b(${propNames})\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*(?:"([^"]*)"|'([^']*)')\\s*\\})`,
    'g',
  );
  while ((match = attrRe.exec(source)) !== null) {
    const value = match[2] ?? match[3] ?? match[4] ?? match[5] ?? '';
    if (!looksLikeUserFacingText(value)) continue;
    const { line, column } = lineColFromIndex(source, match.index);
    violations.push({
      file: relPath,
      line,
      column,
      kind: 'jsx-prop',
      snippet: `${match[1]}="${value.trim().slice(0, 80)}"`,
    });
  }

  return violations;
}

function collectViolations(): Violation[] {
  const files: string[] = [];
  for (const dir of SCAN_DIRS) {
    walk(join(SRC_ROOT, dir), files);
  }

  const violations: Violation[] = [];
  for (const file of files) {
    const relPath = relative(SRC_ROOT, file).replace(/\\/g, '/');
    if (isAllowlistedFile(relPath)) continue;
    const source = readFileSync(file, 'utf8');
    violations.push(...scanSource(relPath, source));
  }
  return violations;
}

describe('i18n guard', () => {
  it('has no hard-coded user-facing strings in UI source files', () => {
    const violations = collectViolations();

    if (violations.length > 0) {
      const formatted = violations
        .map(
          (v) =>
            `  ${v.file}:${v.line}:${v.column} [${v.kind}] ${JSON.stringify(v.snippet)}`,
        )
        .join('\n');

      const message = [
        `Found ${violations.length} hard-coded user-facing string(s).`,
        'Move these strings into src/i18n/en.ts and reference them via the i18n provider',
        '(e.g. t("some.key")). If a literal is intentionally not user-facing, add it to',
        'SAFE_LITERAL_PATTERNS or NON_USER_FACING_PROPS in i18nGuard.test.ts.',
        '',
        formatted,
      ].join('\n');

      expect.fail(message);
    }

    expect(violations).toHaveLength(0);
  });
});