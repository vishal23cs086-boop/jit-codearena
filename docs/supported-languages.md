# Supported Languages & Verification Procedure

Code Arena **never hardcodes unverified Judge0 language IDs**. Every language offered in the student coding editor and accepted by `/api/code/run` and `/api/code/submit` is discovered dynamically from the configured Judge0 instance's `GET /languages` endpoint.

## 1. How Dynamic Language Discovery Works

1. `SelfHostedJudge0Provider.getSupportedLanguages()` (`src/lib/execution/providers/judge0.ts`) calls `GET /languages` on the configured Judge0 endpoint and filters out archived languages (`!lang.is_archived`).
2. `mapJudge0Language()` (`src/lib/execution/languages.ts`) maps each verified Judge0 `{ id, name }` entry to:
   - Canonical `key` (`python`, `c`, `cpp`, `java`, `javascript`, `csharp`, `php`, `go`, `ruby`, `rust`, `kotlin`, `swift`, etc., plus slugified keys for any additional Judge0 languages)
   - Exact engine-reported `name` & version (e.g., `Python (3.8.1)`, `C++ (GCC 9.2.0)`)
   - Monaco Editor `monacoLanguage` identifier for syntax highlighting
   - Default clean starter template (when no question-specific starter or saved student code exists)
3. `resolveRequestedLanguage()` (`src/lib/execution/index.ts`) rejects any `languageId` not present in the verified list from Judge0.
4. `GET /api/code/languages` serves this verified list to authenticated students and admins (cached in memory for `JUDGE0_LANGUAGE_CACHE_TTL_MS`, default 5 minutes; admins can pass `?refresh=true`).

## 2. Target Languages & Verification Matrix

Once Judge0 CE or Extra CE is running on the Dell Blade Server VM, run the verification command below and populate the verified IDs and versions observed on your instance:

```bash
curl -sS -H "X-Auth-Token: <AUTHN_TOKEN>" http://127.0.0.1:2358/languages
```

| Language | Canonical Key | Monaco Mode | Verified Judge0 ID (Fill After Install) | Verified Version (Fill After Install) | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Python | `python` | `python` | `TBD (from /languages)` | `TBD` | Pending server install |
| C | `c` | `c` | `TBD (from /languages)` | `TBD` | Pending server install |
| C++ | `cpp` | `cpp` | `TBD (from /languages)` | `TBD` | Pending server install |
| Java | `java` | `java` | `TBD (from /languages)` | `TBD` | Pending server install |
| JavaScript (Node.js) | `javascript` | `javascript` | `TBD (from /languages)` | `TBD` | Pending server install |
| C# | `csharp` | `csharp` | `TBD (from /languages)` | `TBD` | Pending server install |
| PHP | `php` | `php` | `TBD (from /languages)` | `TBD` | Pending server install |
| Go | `go` | `go` | `TBD (from /languages)` | `TBD` | Pending server install |
| Ruby | `ruby` | `ruby` | `TBD (from /languages)` | `TBD` | Pending server install |
| Rust | `rust` | `rust` | `TBD (from /languages)` | `TBD` | Pending server install |
| Kotlin | `kotlin` | `kotlin` | `TBD (from /languages)` | `TBD` | Pending server install |
| Swift | `swift` | `swift` | `TBD (from /languages)` | `TBD` | Pending server install |
| Other installed languages | `<slug>` | Mapped / `plaintext` | `TBD (from /languages)` | `TBD` | Auto-discovered |

## 3. Smoke Testing Each Installed Language

After deploying Judge0 on the college VM, verify compilation and execution for each enabled language through Code Arena (or using `scripts/loadtest-judge0.mjs` at `CONCURRENCY_LEVELS=1` in a non-production test):
- Valid solution (`Accepted`)
- Wrong output (`Wrong Answer`)
- Syntax / compile failure (`Compilation Error` with `compile_output` populated)
- Uncaught exception / non-zero exit (`Runtime Error`)
- Infinite loop (`Time Limit Exceeded`)
- Excessive allocation (`Memory Limit Exceeded`)

## 4. Question-Bank Note

Existing questions in Turso may store Python-specific `starter_code`. Code Arena uses `question.starter_code` for Python and uses each verified language's clean template (`src/lib/execution/clientState.ts`) when a student switches to C, C++, Java, JavaScript, or another language, preserving code separately per `(question, language)`.
