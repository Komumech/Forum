export type SyntaxLanguage =
  | 'javascript'
  | 'typescript'
  | 'html'
  | 'css'
  | 'java'
  | 'c'
  | 'cpp'
  | 'csharp'
  | 'kotlin'
  | 'python'
  | 'json'
  | 'sql'
  | 'bash'
  | 'yaml'
  | 'go'
  | 'rust'
  | 'php'
  | 'ruby'
  | 'swift'
  | 'dart'
  | 'markdown'
  | 'text';

export type TokenKind =
  | 'plain'
  | 'keyword'
  | 'type'
  | 'string'
  | 'number'
  | 'comment'
  | 'operator'
  | 'function'
  | 'tag'
  | 'attr'
  | 'property'
  | 'annotation'
  | 'heading'
  | 'punctuation';

export interface SyntaxToken {
  kind: TokenKind;
  text: string;
}

export interface LanguageOption {
  id: SyntaxLanguage;
  label: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { id: 'text', label: 'Plain Text' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'html', label: 'HTML / XML' },
  { id: 'css', label: 'CSS / SCSS' },
  { id: 'java', label: 'Java' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'csharp', label: 'C#' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'python', label: 'Python' },
  { id: 'json', label: 'JSON' },
  { id: 'sql', label: 'SQL' },
  { id: 'bash', label: 'Shell / Bash' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
  { id: 'php', label: 'PHP' },
  { id: 'ruby', label: 'Ruby' },
  { id: 'swift', label: 'Swift' },
  { id: 'dart', label: 'Dart' },
  { id: 'yaml', label: 'YAML / TOML' },
];

export const TOKEN_COLOR_MAP: Record<TokenKind, string> = {
  plain: '#1E293B',
  keyword: '#7E22CE',
  type: '#0F766E',
  string: '#047857',
  number: '#B45309',
  comment: '#94A3B8',
  operator: '#475569',
  function: '#1D4ED8',
  tag: '#BE123C',
  attr: '#B45309',
  property: '#0369A1',
  annotation: '#A16207',
  heading: '#0F172A',
  punctuation: '#64748B',
};

const EXT_MAP: Record<string, SyntaxLanguage> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  xml: 'html',
  xsl: 'html',
  xsd: 'html',
  plist: 'html',
  svg: 'html',
  vue: 'html',
  svelte: 'html',
  astro: 'html',
  css: 'css',
  scss: 'css',
  sass: 'css',
  less: 'css',
  styl: 'css',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  cs: 'csharp',
  csx: 'csharp',
  kt: 'kotlin',
  kts: 'kotlin',
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  jsonl: 'json',
  ndjson: 'json',
  geojson: 'json',
  sql: 'sql',
  psql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  fish: 'bash',
  env: 'bash',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'yaml',
  ini: 'yaml',
  conf: 'yaml',
  cfg: 'yaml',
  properties: 'yaml',
  tf: 'yaml',
  tfvars: 'yaml',
  hcl: 'yaml',
  go: 'go',
  rs: 'rust',
  php: 'php',
  phtml: 'php',
  rb: 'ruby',
  erb: 'ruby',
  swift: 'swift',
  dart: 'dart',
  md: 'markdown',
  mdx: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  log: 'text',
  csv: 'text',
  tsv: 'text',
  proto: 'typescript',
  graphql: 'typescript',
  gql: 'typescript',
  prisma: 'typescript',
};

const SPECIAL_FILENAME_MAP: Record<string, SyntaxLanguage> = {
  dockerfile: 'bash',
  makefile: 'bash',
  procfile: 'yaml',
  gemfile: 'ruby',
  rakefile: 'ruby',
  podfile: 'ruby',
  vagrantfile: 'ruby',
  '.env': 'bash',
  '.env.local': 'bash',
  '.env.example': 'bash',
  '.gitignore': 'bash',
  '.gitattributes': 'bash',
  '.dockerignore': 'bash',
  '.editorconfig': 'yaml',
  '.prettierrc': 'json',
  '.eslintrc': 'json',
  '.babelrc': 'json',
  'tsconfig.json': 'json',
  'package.json': 'json',
};

export function detectLanguageFromFilename(name: string, content = ''): SyntaxLanguage {
  const lowerName = name.trim().toLowerCase();
  const baseName = lowerName.split('/').pop() || lowerName;
  if (SPECIAL_FILENAME_MAP[baseName]) {
    return SPECIAL_FILENAME_MAP[baseName];
  }
  if (baseName.startsWith('.env.')) {
    return 'bash';
  }
  if (baseName.startsWith('dockerfile.')) {
    return 'bash';
  }
  const ext = (baseName.split('.').pop() || '').toLowerCase();
  if (baseName.includes('.') && EXT_MAP[ext]) {
    return EXT_MAP[ext];
  }

  // Heuristic detection for extensionless files or pasted snippets
  const sample = content.trimStart().slice(0, 600);
  if (!sample) return 'text';
  if (/^<!doctype\s+html|^<html[\s>]|^<[a-z]+(\s+[a-z-]+=("[^"]*"|'[^']*'))*\s*>/i.test(sample)) {
    return 'html';
  }
  if (/^[\[{][\s\S]*"[^"]+"\s*:/.test(sample)) {
    return 'json';
  }
  if (/^(import\s+.*from\s+|export\s+(default\s+)?|const\s+\w+\s*=|function\s+\w+\s*\()/.test(sample)) {
    return /:\s*(string|number|boolean|void|any|unknown)\b|interface\s+\w+/.test(sample)
      ? 'typescript'
      : 'javascript';
  }
  if (/^#include\s*[<"]/.test(sample)) {
    return /\b(std::|cout|cin|namespace|template|class\s+\w+|nullptr)\b/.test(sample) ? 'cpp' : 'c';
  }
  if (/^(package\s+[\w.]+;|public\s+class\s+\w+)/.test(sample)) {
    return 'java';
  }
  if (/^(using\s+System|namespace\s+[\w.]+\s*[{;])/.test(sample)) {
    return 'csharp';
  }
  if (/^(fun\s+\w+|val\s+\w+|data\s+class\s+\w+)/m.test(sample)) {
    return 'kotlin';
  }
  if (/^(def\s+\w+\(|from\s+\w+\s+import\s+|import\s+\w+$)/m.test(sample)) {
    return 'python';
  }
  if (/^(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE)\b/i.test(sample)) {
    return 'sql';
  }
  if (/^#{1,3}\s+\S|^\*\s+\S|^-\s+\S/m.test(sample)) {
    return 'markdown';
  }
  return 'text';
}

export function getLanguageLabel(lang: SyntaxLanguage): string {
  return LANGUAGE_OPTIONS.find((opt) => opt.id === lang)?.label || 'Plain Text';
}

const KEYWORDS: Record<string, Set<string>> = {
  javascript: new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
    'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'from',
    'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'of', 'return', 'static',
    'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with',
    'yield', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  ]),
  typescript: new Set([
    'abstract', 'any', 'as', 'asserts', 'async', 'await', 'boolean', 'break', 'case', 'catch',
    'class', 'const', 'continue', 'debugger', 'declare', 'default', 'delete', 'do', 'else',
    'enum', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if',
    'implements', 'import', 'in', 'infer', 'instanceof', 'interface', 'is', 'keyof', 'let',
    'module', 'namespace', 'never', 'new', 'null', 'number', 'object', 'of', 'override',
    'package', 'private', 'protected', 'public', 'readonly', 'return', 'satisfies', 'set',
    'static', 'string', 'super', 'switch', 'symbol', 'this', 'throw', 'true', 'try', 'type',
    'typeof', 'undefined', 'unique', 'unknown', 'var', 'void', 'while', 'with', 'yield',
  ]),
  java: new Set([
    'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class',
    'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final',
    'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int',
    'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public',
    'record', 'return', 'sealed', 'short', 'static', 'strictfp', 'super', 'switch',
    'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'var', 'void', 'volatile',
    'while', 'yield', 'true', 'false', 'null',
  ]),
  c: new Set([
    'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else',
    'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register',
    'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch',
    'typedef', 'union', 'unsigned', 'void', 'volatile', 'while', '_Bool', '_Complex',
    'NULL', 'true', 'false',
  ]),
  cpp: new Set([
    'alignas', 'alignof', 'and', 'asm', 'auto', 'bool', 'break', 'case', 'catch', 'char',
    'char16_t', 'char32_t', 'class', 'concept', 'const', 'consteval', 'constexpr', 'constinit',
    'continue', 'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete', 'do',
    'double', 'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float',
    'for', 'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new',
    'noexcept', 'not', 'nullptr', 'operator', 'or', 'override', 'private', 'protected',
    'public', 'register', 'reinterpret_cast', 'requires', 'return', 'short', 'signed',
    'sizeof', 'static', 'static_assert', 'static_cast', 'struct', 'switch', 'template',
    'this', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename', 'union', 'unsigned',
    'using', 'virtual', 'void', 'volatile', 'wchar_t', 'while', 'std',
  ]),
  csharp: new Set([
    'abstract', 'as', 'async', 'await', 'base', 'bool', 'break', 'byte', 'case', 'catch',
    'char', 'checked', 'class', 'const', 'continue', 'decimal', 'default', 'delegate', 'do',
    'double', 'dynamic', 'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally',
    'fixed', 'float', 'for', 'foreach', 'get', 'goto', 'if', 'implicit', 'in', 'init', 'int',
    'interface', 'internal', 'is', 'lock', 'long', 'namespace', 'new', 'null', 'object',
    'operator', 'out', 'override', 'params', 'partial', 'private', 'protected', 'public',
    'readonly', 'record', 'ref', 'required', 'return', 'sbyte', 'sealed', 'set', 'short',
    'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw', 'true',
    'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'var',
    'virtual', 'void', 'volatile', 'when', 'where', 'while', 'yield',
  ]),
  kotlin: new Set([
    'abstract', 'actual', 'annotation', 'as', 'break', 'by', 'catch', 'class', 'companion',
    'const', 'constructor', 'continue', 'crossinline', 'data', 'do', 'else', 'enum',
    'expect', 'external', 'false', 'final', 'finally', 'for', 'fun', 'get', 'if', 'import',
    'in', 'infix', 'init', 'inline', 'inner', 'interface', 'internal', 'is', 'lateinit',
    'noinline', 'null', 'object', 'open', 'operator', 'out', 'override', 'package', 'private',
    'protected', 'public', 'reified', 'return', 'sealed', 'set', 'super', 'suspend',
    'tailrec', 'this', 'throw', 'true', 'try', 'typealias', 'val', 'var', 'vararg', 'when',
    'where', 'while',
  ]),
  python: new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class',
    'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global',
    'if', 'import', 'in', 'is', 'lambda', 'match', 'case', 'nonlocal', 'not', 'or', 'pass',
    'raise', 'return', 'try', 'while', 'with', 'yield', 'self', 'cls',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
    'CREATE', 'TABLE', 'ALTER', 'DROP', 'INDEX', 'VIEW', 'JOIN', 'INNER', 'LEFT', 'RIGHT',
    'FULL', 'OUTER', 'ON', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'IS', 'IN', 'EXISTS',
    'BETWEEN', 'LIKE', 'ORDER', 'BY', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'DISTINCT',
    'UNION', 'ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'PRIMARY', 'KEY', 'FOREIGN',
    'REFERENCES', 'DEFAULT', 'TRUE', 'FALSE', 'ASC', 'DESC', 'COUNT', 'SUM', 'AVG', 'MAX', 'MIN',
  ]),
  bash: new Set([
    'if', 'then', 'else', 'elif', 'fi', 'case', 'esac', 'for', 'select', 'while', 'until',
    'do', 'done', 'in', 'function', 'time', 'coproc', 'local', 'export', 'readonly', 'unset',
    'return', 'exit', 'echo', 'printf', 'cd', 'pwd', 'source', 'true', 'false',
  ]),
  go: new Set([
    'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough',
    'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range',
    'return', 'select', 'struct', 'switch', 'type', 'var', 'true', 'false', 'nil', 'iota',
  ]),
  rust: new Set([
    'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum',
    'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod',
    'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super',
    'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'Some', 'None', 'Ok', 'Err',
  ]),
  php: new Set([
    'abstract', 'and', 'array', 'as', 'break', 'callable', 'case', 'catch', 'class', 'clone',
    'const', 'continue', 'declare', 'default', 'do', 'echo', 'else', 'elseif', 'empty',
    'enum', 'extends', 'false', 'final', 'finally', 'fn', 'for', 'foreach', 'function',
    'global', 'if', 'implements', 'include', 'instanceof', 'interface', 'isset', 'match',
    'namespace', 'new', 'null', 'or', 'private', 'protected', 'public', 'readonly', 'require',
    'return', 'static', 'switch', 'throw', 'trait', 'true', 'try', 'use', 'var', 'while',
  ]),
  ruby: new Set([
    'BEGIN', 'END', 'alias', 'and', 'begin', 'break', 'case', 'class', 'def', 'defined?',
    'do', 'else', 'elsif', 'end', 'ensure', 'false', 'for', 'if', 'in', 'module', 'next',
    'nil', 'not', 'or', 'redo', 'rescue', 'retry', 'return', 'self', 'super', 'then',
    'true', 'undef', 'unless', 'until', 'when', 'while', 'yield', 'require', 'attr_reader',
  ]),
  swift: new Set([
    'actor', 'as', 'associatedtype', 'async', 'await', 'break', 'case', 'catch', 'class',
    'continue', 'default', 'defer', 'deinit', 'do', 'else', 'enum', 'extension', 'fallthrough',
    'false', 'fileprivate', 'for', 'func', 'guard', 'if', 'import', 'in', 'init', 'inout',
    'internal', 'is', 'let', 'nil', 'open', 'operator', 'override', 'private', 'protocol',
    'public', 'repeat', 'return', 'self', 'Self', 'static', 'struct', 'subscript', 'super',
    'switch', 'throw', 'throws', 'true', 'try', 'typealias', 'var', 'where', 'while',
  ]),
  dart: new Set([
    'abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch', 'class', 'const',
    'continue', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export', 'extends',
    'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'get', 'hide',
    'if', 'implements', 'import', 'in', 'interface', 'is', 'late', 'library', 'mixin', 'new',
    'null', 'on', 'operator', 'part', 'required', 'rethrow', 'return', 'sealed', 'set',
    'show', 'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef',
    'var', 'void', 'while', 'with', 'yield',
  ]),
};

function pushMultilineText(lines: SyntaxToken[][], kind: TokenKind, text: string) {
  const parts = text.split('\n');
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) lines.push([]);
    if (parts[i].length > 0) {
      lines[lines.length - 1].push({ kind, text: parts[i] });
    }
  }
}

function tokenizeMarkdownLines(code: string): SyntaxToken[][] {
  const rawLines = code.split('\n');
  let inFence = false;
  return rawLines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return [{ kind: 'punctuation', text: line }];
    }
    if (inFence) {
      return [{ kind: 'property', text: line }];
    }
    if (/^\s{0,3}#{1,6}\s/.test(line)) {
      return [{ kind: 'keyword', text: line }];
    }
    if (/^\s*>\s?/.test(line)) {
      return [{ kind: 'comment', text: line }];
    }
    const tokens: SyntaxToken[] = [];
    const bulletMatch = line.match(/^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/);
    let rest = line;
    if (bulletMatch) {
      tokens.push({ kind: 'type', text: bulletMatch[1] });
      rest = bulletMatch[2];
    }
    // Highlight inline `code`, **bold**, and URLs
    const inlineRe = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    while ((m = inlineRe.exec(rest)) !== null) {
      if (m.index > lastIdx) {
        tokens.push({ kind: 'plain', text: rest.slice(lastIdx, m.index) });
      }
      const chunk = m[0];
      if (chunk.startsWith('`')) {
        tokens.push({ kind: 'string', text: chunk });
      } else if (chunk.startsWith('**')) {
        tokens.push({ kind: 'heading', text: chunk });
      } else {
        tokens.push({ kind: 'function', text: chunk });
      }
      lastIdx = m.index + chunk.length;
    }
    if (lastIdx < rest.length) {
      tokens.push({ kind: 'plain', text: rest.slice(lastIdx) });
    }
    return tokens;
  });
}

function tokenizeHtmlLines(code: string): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  let i = 0;
  const n = code.length;

  while (i < n) {
    if (code.startsWith('<!--', i)) {
      const end = code.indexOf('-->', i + 4);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 3);
      pushMultilineText(lines, 'comment', slice);
      i += slice.length;
      continue;
    }

    if (code[i] === '<') {
      const closeBracket = code.indexOf('>', i + 1);
      if (closeBracket === -1) {
        pushMultilineText(lines, 'tag', code.slice(i));
        break;
      }
      const tagRaw = code.slice(i, closeBracket + 1);
      // Parse inside <...>
      let j = 0;
      const mOpen = tagRaw.match(/^(<\/?[!a-zA-Z0-9_:-]+)/);
      if (mOpen) {
        pushMultilineText(lines, 'tag', mOpen[1]);
        j = mOpen[1].length;
      } else {
        pushMultilineText(lines, 'punctuation', '<');
        j = 1;
      }

      while (j < tagRaw.length) {
        const ch = tagRaw[j];
        if (ch === '"' || ch === "'") {
          let k = j + 1;
          while (k < tagRaw.length && tagRaw[k] !== ch) {
            if (tagRaw[k] === '\\') k++;
            k++;
          }
          const str = tagRaw.slice(j, Math.min(tagRaw.length, k + 1));
          pushMultilineText(lines, 'string', str);
          j += str.length;
        } else if (tagRaw.slice(j) === '/>' || tagRaw.slice(j) === '>') {
          pushMultilineText(lines, 'tag', tagRaw.slice(j));
          break;
        } else if (/[a-zA-Z_:@-]/.test(ch)) {
          let k = j + 1;
          while (k < tagRaw.length && /[a-zA-Z0-9_:@.-]/.test(tagRaw[k])) k++;
          pushMultilineText(lines, 'attr', tagRaw.slice(j, k));
          j = k;
        } else {
          let k = j + 1;
          while (
            k < tagRaw.length &&
            tagRaw[k] !== '"' &&
            tagRaw[k] !== "'" &&
            !/[a-zA-Z_:@>-]/.test(tagRaw[k]) &&
            tagRaw.slice(k) !== '/>'
          ) {
            k++;
          }
          pushMultilineText(lines, 'punctuation', tagRaw.slice(j, k));
          j = k;
        }
      }
      i = closeBracket + 1;
      continue;
    }

    const nextTag = code.indexOf('<', i);
    const plain = nextTag === -1 ? code.slice(i) : code.slice(i, nextTag);
    pushMultilineText(lines, 'plain', plain);
    i += plain.length;
  }

  return lines;
}

function tokenizeCssLines(code: string): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  let i = 0;
  const n = code.length;
  let inBlock = false;

  while (i < n) {
    if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 2);
      pushMultilineText(lines, 'comment', slice);
      i += slice.length;
      continue;
    }
    if (code.startsWith('//', i)) {
      const end = code.indexOf('\n', i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      pushMultilineText(lines, 'comment', slice);
      i += slice.length;
      continue;
    }

    const ch = code[i];
    if (ch === '\n') {
      lines.push([]);
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let k = i + 1;
      while (k < n && code[k] !== ch && code[k] !== '\n') {
        if (code[k] === '\\') k++;
        k++;
      }
      if (k < n && code[k] === ch) k++;
      pushMultilineText(lines, 'string', code.slice(i, k));
      i = k;
      continue;
    }
    if (ch === '{') {
      inBlock = true;
      lines[lines.length - 1].push({ kind: 'punctuation', text: '{' });
      i++;
      continue;
    }
    if (ch === '}') {
      inBlock = false;
      lines[lines.length - 1].push({ kind: 'punctuation', text: '}' });
      i++;
      continue;
    }
    if (ch === '@') {
      const m = code.slice(i).match(/^@[a-zA-Z-]+/);
      if (m) {
        lines[lines.length - 1].push({ kind: 'keyword', text: m[0] });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '#' && inBlock) {
      const hex = code.slice(i).match(/^#[0-9a-fA-F]{3,8}\b/);
      if (hex) {
        lines[lines.length - 1].push({ kind: 'number', text: hex[0] });
        i += hex[0].length;
        continue;
      }
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(code[i + 1] || ''))) {
      const num = code.slice(i).match(/^(?:\d*\.\d+|\d+)(?:%|px|rem|em|vh|vw|vmin|vmax|deg|rad|ms|s|fr|ch)?\b/i);
      if (num) {
        lines[lines.length - 1].push({ kind: 'number', text: num[0] });
        i += num[0].length;
        continue;
      }
    }
    if (/[a-zA-Z_.-]/.test(ch) || ch === '#') {
      const ident = code.slice(i).match(/^[#.]?[a-zA-Z_-][a-zA-Z0-9_-]*/);
      if (ident) {
        const word = ident[0];
        const after = code.slice(i + word.length);
        let kind: TokenKind = 'plain';
        if (!inBlock) {
          kind = word.startsWith('.') || word.startsWith('#') ? 'tag' : 'function';
        } else if (/^\s*:/.test(after)) {
          kind = 'property';
        } else if (word === '!important') {
          kind = 'keyword';
        } else {
          kind = 'attr';
        }
        lines[lines.length - 1].push({ kind, text: word });
        i += word.length;
        continue;
      }
    }

    lines[lines.length - 1].push({ kind: /[;:(),]/.test(ch) ? 'punctuation' : 'plain', text: ch });
    i++;
  }

  return lines;
}

function tokenizeJsonLines(code: string): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  let i = 0;
  const n = code.length;

  while (i < n) {
    const ch = code[i];
    if (ch === '\n') {
      lines.push([]);
      i++;
      continue;
    }
    if (ch === '"') {
      let k = i + 1;
      while (k < n && code[k] !== '"' && code[k] !== '\n') {
        if (code[k] === '\\') k++;
        k++;
      }
      if (k < n && code[k] === '"') k++;
      const str = code.slice(i, k);
      const isKey = /^\s*:/.test(code.slice(k, k + 24));
      lines[lines.length - 1].push({ kind: isKey ? 'property' : 'string', text: str });
      i = k;
      continue;
    }
    if (ch === '-' ? /[0-9]/.test(code[i + 1] || '') : /[0-9]/.test(ch)) {
      const m = code.slice(i).match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (m) {
        lines[lines.length - 1].push({ kind: 'number', text: m[0] });
        i += m[0].length;
        continue;
      }
    }
    const kw = code.slice(i).match(/^(?:true|false|null)\b/);
    if (kw) {
      lines[lines.length - 1].push({ kind: 'keyword', text: kw[0] });
      i += kw[0].length;
      continue;
    }
    lines[lines.length - 1].push({
      kind: /[{}[\]:,]/.test(ch) ? 'punctuation' : 'plain',
      text: ch,
    });
    i++;
  }
  return lines;
}

export function tokenizeCode(code: string, lang: SyntaxLanguage): SyntaxToken[][] {
  if (!code) return [[]];
  if (code.length > 140_000 || lang === 'text') {
    return code.split('\n').map((line) => (line ? [{ kind: 'plain', text: line }] : []));
  }
  if (lang === 'markdown') return tokenizeMarkdownLines(code);
  if (lang === 'html') return tokenizeHtmlLines(code);
  if (lang === 'css') return tokenizeCssLines(code);
  if (lang === 'json') return tokenizeJsonLines(code);

  const kwSet = KEYWORDS[lang] || KEYWORDS.javascript;
  const isHashComment = lang === 'python' || lang === 'bash' || lang === 'yaml' || lang === 'ruby' || lang === 'php';
  const isDashComment = lang === 'sql';
  const isPreprocessorHash = lang === 'c' || lang === 'cpp' || lang === 'csharp';
  const supportsBacktick = lang === 'javascript' || lang === 'typescript' || lang === 'go' || lang === 'kotlin' || lang === 'sql';
  const supportsSlashComment =
    lang !== 'python' && lang !== 'bash' && lang !== 'yaml' && lang !== 'ruby' && lang !== 'sql';
  const isCaseInsensitiveKw = lang === 'sql';

  const lines: SyntaxToken[][] = [[]];
  let i = 0;
  const n = code.length;

  while (i < n) {
    const ch = code[i];
    if (ch === '\n') {
      lines.push([]);
      i++;
      continue;
    }

    // Comments
    if (supportsSlashComment && code.startsWith('//', i)) {
      const end = code.indexOf('\n', i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      lines[lines.length - 1].push({ kind: 'comment', text: slice });
      i += slice.length;
      continue;
    }
    if (supportsSlashComment && code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 2);
      pushMultilineText(lines, 'comment', slice);
      i += slice.length;
      continue;
    }
    if (isDashComment && code.startsWith('--', i)) {
      const end = code.indexOf('\n', i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      lines[lines.length - 1].push({ kind: 'comment', text: slice });
      i += slice.length;
      continue;
    }
    if (isHashComment && ch === '#') {
      const end = code.indexOf('\n', i + 1);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end);
      lines[lines.length - 1].push({ kind: 'comment', text: slice });
      i += slice.length;
      continue;
    }

    // C / C++ / C# Preprocessor directives (#include, #define, #region)
    if (isPreprocessorHash && ch === '#') {
      const m = code.slice(i).match(/^#\s*[a-zA-Z_]+/);
      if (m) {
        lines[lines.length - 1].push({ kind: 'keyword', text: m[0] });
        i += m[0].length;
        continue;
      }
    }

    // Python triple-quoted strings
    if (lang === 'python' && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      const quote = code.slice(i, i + 3);
      const end = code.indexOf(quote, i + 3);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 3);
      pushMultilineText(lines, 'string', slice);
      i += slice.length;
      continue;
    }

    // Strings & template literals
    if (ch === '"' || ch === "'" || (supportsBacktick && ch === '`')) {
      const isBacktick = ch === '`';
      let k = i + 1;
      while (k < n) {
        if (code[k] === '\\') {
          k += 2;
          continue;
        }
        if (code[k] === ch) {
          k++;
          break;
        }
        if (!isBacktick && code[k] === '\n') {
          break;
        }
        k++;
      }
      pushMultilineText(lines, 'string', code.slice(i, k));
      i = k;
      continue;
    }

    // Annotations / Decorators (@Override, @Composable, @dataclass)
    if (ch === '@') {
      const m = code.slice(i).match(/^@[a-zA-Z_][a-zA-Z0-9_]*/);
      if (m) {
        lines[lines.length - 1].push({ kind: 'annotation', text: m[0] });
        i += m[0].length;
        continue;
      }
    }

    // JSX / TSX opening/closing tags (<Component, </div)
    if ((lang === 'javascript' || lang === 'typescript') && ch === '<') {
      const jsxMatch = code.slice(i).match(/^(<\/?)([A-Za-z][A-Za-z0-9_.]*)(?=[\s/>])/);
      if (jsxMatch) {
        lines[lines.length - 1].push({ kind: 'punctuation', text: jsxMatch[1] });
        lines[lines.length - 1].push({ kind: 'tag', text: jsxMatch[2] });
        i += jsxMatch[0].length;
        continue;
      }
    }

    // YAML keys (foo:)
    if (lang === 'yaml' && /[a-zA-Z0-9_-]/.test(ch)) {
      const ym = code.slice(i).match(/^([a-zA-Z0-9_.-]+)(\s*:)/);
      if (ym) {
        lines[lines.length - 1].push({ kind: 'property', text: ym[1] });
        lines[lines.length - 1].push({ kind: 'punctuation', text: ym[2] });
        i += ym[0].length;
        continue;
      }
    }

    // Numbers (hex, binary, float, int)
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(code[i + 1] || ''))) {
      const numMatch = code.slice(i).match(/^(?:0x[0-9a-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[uUlLfFdD]*)/);
      if (numMatch) {
        lines[lines.length - 1].push({ kind: 'number', text: numMatch[0] });
        i += numMatch[0].length;
        continue;
      }
    }

    // Identifiers, keywords, types, functions
    if (/[a-zA-Z_$]/.test(ch)) {
      const idMatch = code.slice(i).match(/^[a-zA-Z_$][a-zA-Z0-9_$]*/);
      if (idMatch) {
        const word = idMatch[0];
        const lookup = isCaseInsensitiveKw ? word.toUpperCase() : word;
        let kind: TokenKind = 'plain';
        if (kwSet.has(lookup)) {
          kind = 'keyword';
        } else if (code[i + word.length] === '(') {
          kind = 'function';
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
          kind = 'type';
        }
        lines[lines.length - 1].push({ kind, text: word });
        i += word.length;
        continue;
      }
    }

    // Whitespace run
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      let k = i + 1;
      while (k < n && (code[k] === ' ' || code[k] === '\t' || code[k] === '\r')) k++;
      lines[lines.length - 1].push({ kind: 'plain', text: code.slice(i, k) });
      i = k;
      continue;
    }

    // Punctuation & operators
    if (/[{}()[\].,;:]/.test(ch)) {
      lines[lines.length - 1].push({ kind: 'punctuation', text: ch });
      i++;
      continue;
    }
    if (/[+\-*/%=<>!&|^~?]/.test(ch)) {
      const opMatch = code.slice(i).match(/^[+\-*/%=<>!&|^~?]+/);
      const op = opMatch ? opMatch[0] : ch;
      lines[lines.length - 1].push({ kind: 'operator', text: op });
      i += op.length;
      continue;
    }

    lines[lines.length - 1].push({ kind: 'plain', text: ch });
    i++;
  }

  return lines;
}
