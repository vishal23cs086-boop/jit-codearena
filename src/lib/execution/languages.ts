// ==============================================================================
// Code Arena - Verified Language Mapping & Memory Normalization Utilities
// ==============================================================================
// Language IDs are NEVER invented or hardcoded for Judge0. They are always
// populated dynamically from Judge0's GET /languages endpoint.

import type { SupportedLanguage } from './types';

export interface RawJudge0Language {
  id: number;
  name: string;
  is_archived?: boolean;
}

interface LanguageSpec {
  key: string;
  monacoLanguage: string;
  isCompiled: boolean;
  priority: number;
  starterCode: string;
  matcher: (lowerName: string) => boolean;
}

const LANGUAGE_SPECS: LanguageSpec[] = [
  {
    key: 'python',
    monacoLanguage: 'python',
    isCompiled: false,
    priority: 1,
    matcher: (n) => n.startsWith('python') && !n.includes('pypy'),
    starterCode: `import sys\n\ndef solve():\n    data = sys.stdin.read()\n    # Write your solution here\n    pass\n\nif __name__ == "__main__":\n    solve()\n`,
  },
  {
    key: 'pypy',
    monacoLanguage: 'python',
    isCompiled: false,
    priority: 13,
    matcher: (n) => n.includes('pypy'),
    starterCode: `import sys\n\ndef solve():\n    data = sys.stdin.read()\n    # Write your solution here\n    pass\n\nif __name__ == "__main__":\n    solve()\n`,
  },
  {
    key: 'cpp',
    monacoLanguage: 'cpp',
    isCompiled: true,
    priority: 3,
    matcher: (n) => n.startsWith('c++') || n.includes('g++') || n.includes('clang++'),
    starterCode: `#include <iostream>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    // Write your solution here\n    return 0;\n}\n`,
  },
  {
    key: 'csharp',
    monacoLanguage: 'csharp',
    isCompiled: true,
    priority: 6,
    matcher: (n) => n.startsWith('c#') || n.includes('csharp'),
    starterCode: `using System;\n\npublic class Program {\n    public static void Main(string[] args) {\n        // Write your solution here\n    }\n}\n`,
  },
  {
    key: 'c',
    monacoLanguage: 'c',
    isCompiled: true,
    priority: 2,
    matcher: (n) => /^c\b/.test(n) && !n.startsWith('c++') && !n.startsWith('c#'),
    starterCode: `#include <stdio.h>\n\nint main(void) {\n    // Write your solution here\n    return 0;\n}\n`,
  },
  {
    key: 'java',
    monacoLanguage: 'java',
    isCompiled: true,
    priority: 4,
    matcher: (n) => /^java\b/.test(n) && !n.includes('javascript'),
    starterCode: `import java.io.*;\nimport java.util.*;\n\npublic class Main {\n    public static void main(String[] args) throws Exception {\n        // Write your solution here\n    }\n}\n`,
  },
  {
    key: 'javascript',
    monacoLanguage: 'javascript',
    isCompiled: false,
    priority: 5,
    matcher: (n) => n.includes('javascript') || n.includes('node.js'),
    starterCode: `'use strict';\nconst fs = require('fs');\n\nfunction solve(input) {\n    // Write your solution here\n}\n\nsolve(fs.readFileSync(0, 'utf8'));\n`,
  },
  {
    key: 'typescript',
    monacoLanguage: 'typescript',
    isCompiled: true,
    priority: 14,
    matcher: (n) => n.includes('typescript'),
    starterCode: `import * as fs from 'fs';\n\nfunction solve(input: string): void {\n    // Write your solution here\n}\n\nsolve(fs.readFileSync(0, 'utf8'));\n`,
  },
  {
    key: 'php',
    monacoLanguage: 'php',
    isCompiled: false,
    priority: 7,
    matcher: (n) => /^php\b/.test(n),
    starterCode: `<?php\n$input = stream_get_contents(STDIN);\n// Write your solution here\n`,
  },
  {
    key: 'go',
    monacoLanguage: 'go',
    isCompiled: true,
    priority: 8,
    matcher: (n) => /^go\b/.test(n) || n.startsWith('golang'),
    starterCode: `package main\n\nimport (\n\t"fmt"\n)\n\nfunc main() {\n\t// Write your solution here\n\t_ = fmt.Sprint\n}\n`,
  },
  {
    key: 'ruby',
    monacoLanguage: 'ruby',
    isCompiled: false,
    priority: 9,
    matcher: (n) => /^ruby\b/.test(n),
    starterCode: `input = STDIN.read\n# Write your solution here\n`,
  },
  {
    key: 'rust',
    monacoLanguage: 'rust',
    isCompiled: true,
    priority: 10,
    matcher: (n) => /^rust\b/.test(n),
    starterCode: `use std::io::{self, Read};\n\nfn main() {\n    let mut input = String::new();\n    let _ = io::stdin().read_to_string(&mut input);\n    // Write your solution here\n}\n`,
  },
  {
    key: 'kotlin',
    monacoLanguage: 'kotlin',
    isCompiled: true,
    priority: 11,
    matcher: (n) => /^kotlin\b/.test(n),
    starterCode: `import java.util.Scanner\n\nfun main() {\n    // Write your solution here\n}\n`,
  },
  {
    key: 'swift',
    monacoLanguage: 'swift',
    isCompiled: true,
    priority: 12,
    matcher: (n) => /^swift\b/.test(n),
    starterCode: `import Foundation\n\n// Write your solution here\n`,
  },
  {
    key: 'bash',
    monacoLanguage: 'shell',
    isCompiled: false,
    priority: 20,
    matcher: (n) => n.includes('bash'),
    starterCode: `#!/usr/bin/env bash\n# Write your solution here\n`,
  },
  {
    key: 'sql',
    monacoLanguage: 'sql',
    isCompiled: false,
    priority: 21,
    matcher: (n) => n.includes('sql'),
    starterCode: `-- Write your SQL query here\n`,
  },
  {
    key: 'r',
    monacoLanguage: 'r',
    isCompiled: false,
    priority: 22,
    matcher: (n) => /^r\b/.test(n),
    starterCode: `# Write your R solution here\n`,
  },
  {
    key: 'scala',
    monacoLanguage: 'scala',
    isCompiled: true,
    priority: 23,
    matcher: (n) => /^scala\b/.test(n),
    starterCode: `object Main {\n  def main(args: Array[String]): Unit = {\n    // Write your solution here\n  }\n}\n`,
  },
  {
    key: 'perl',
    monacoLanguage: 'perl',
    isCompiled: false,
    priority: 24,
    matcher: (n) => /^perl\b/.test(n),
    starterCode: `use strict;\nuse warnings;\n# Write your solution here\n`,
  },
  {
    key: 'lua',
    monacoLanguage: 'lua',
    isCompiled: false,
    priority: 25,
    matcher: (n) => /^lua\b/.test(n),
    starterCode: `-- Write your solution here\n`,
  },
  {
    key: 'haskell',
    monacoLanguage: 'plaintext',
    isCompiled: true,
    priority: 26,
    matcher: (n) => n.includes('haskell'),
    starterCode: `main :: IO ()\nmain = do\n    -- Write your solution here\n    return ()\n`,
  },
  {
    key: 'dart',
    monacoLanguage: 'dart',
    isCompiled: true,
    priority: 27,
    matcher: (n) => /^dart\b/.test(n),
    starterCode: `import 'dart:io';\n\nvoid main() {\n  // Write your solution here\n}\n`,
  },
];

function extractVersion(name: string): string | undefined {
  const match = /\(([^)]+)\)/.exec(name);
  return match ? match[1].trim() : undefined;
}

function slugifyLanguageName(name: string): string {
  const base = name.replace(/\([^)]*\)/g, '').trim().toLowerCase();
  const slug = base.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'text';
}

export function mapJudge0Language(raw: RawJudge0Language): SupportedLanguage {
  const name = String(raw.name || '').trim();
  const lower = name.toLowerCase();
  const version = extractVersion(name);

  const matched = LANGUAGE_SPECS.find((spec) => spec.matcher(lower));
  if (matched) {
    return {
      id: Number(raw.id),
      key: matched.key,
      name,
      version,
      monacoLanguage: matched.monacoLanguage,
      isCompiled: matched.isCompiled,
      starterCode: matched.starterCode,
    };
  }

  return {
    id: Number(raw.id),
    key: slugifyLanguageName(name),
    name,
    version,
    monacoLanguage: 'plaintext',
    isCompiled: false,
    starterCode: '',
  };
}

export function sortSupportedLanguages(languages: SupportedLanguage[]): SupportedLanguage[] {
  const priorityByKey = new Map(LANGUAGE_SPECS.map((s) => [s.key, s.priority]));
  return [...languages].sort((a, b) => {
    const pa = priorityByKey.get(a.key) ?? 100;
    const pb = priorityByKey.get(b.key) ?? 100;
    if (pa !== pb) return pa - pb;
    // Prefer newer version or higher ID within the same language key when multiple versions exist
    return a.name.localeCompare(b.name);
  });
}

/**
 * Normalizes question memory_limit values from Turso without mutating existing DB rows.
 * Existing seeded questions store `128` (MB), while newer records or APIs may pass KB (e.g. `128000`).
 * Values <= 4096 are treated as MB and converted to KB (`mb * 1024`).
 */
export function normalizeMemoryLimitKb(rawValue: unknown, fallbackKb = 131072): number {
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num <= 0) {
    return fallbackKb;
  }
  const asKb = num <= 4096 ? Math.round(num * 1024) : Math.round(num);
  // Clamp to Judge0 Isolate safe range: 16 MB (16384 KB) to 512 MB (524288 KB)
  return Math.min(524288, Math.max(16384, asKb));
}
