import type { SupportedLanguage } from './compiler'

const CPP_EXTENSIONS = ['.cpp', '.cc', '.cxx', '.c++', '.hpp', '.hh', '.hxx']
const PYTHON_EXTENSIONS = ['.py', '.pyw']
const PLAINTEXT_EXTENSIONS = ['.txt', '.csv', '.tsv', '.dat', '.in', '.out', '.log', '.text', '.json', '.md']

function getAuthoritativeExtensionLanguage(
    filePath: string | undefined,
    requestedLanguage: SupportedLanguage
): SupportedLanguage | null {
    if (!filePath) return null
    const lowerPath = filePath.toLowerCase()

    if (lowerPath.endsWith('.java')) return 'java'
    if (lowerPath.endsWith('.c')) return 'c'
    if (PYTHON_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))) return 'python'
    if (CPP_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))) return 'cpp'
    if (lowerPath.endsWith('.h')) {
        return requestedLanguage === 'c' || requestedLanguage === 'cpp' ? requestedLanguage : 'c'
    }
    if (PLAINTEXT_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))) return 'plaintext'

    return null
}

function looksLikeCppOrC(code: string): boolean {
    return (
        /^\s*#\s*include\s*[<"]/m.test(code) ||
        /\busing\s+namespace\s+\w+\s*;/.test(code) ||
        /\bint\s+main\s*\(/.test(code) ||
        /\bstd::/.test(code) ||
        /\b(?:cout|cin|cerr|clog)\s*(?:<<|>>|\.)/.test(code) ||
        /\b(?:ifstream|ofstream|fstream)\s+[A-Za-z_]\w*/.test(code) ||
        /\b(?:printf|scanf)\s*\(/.test(code)
    )
}

/**
 * Resolves the execution language for a RunRequest.
 *
 * 1. Explicit file extensions (.cpp, .c, .java, .py, .txt, etc.) are authoritative
 *    and are never overridden by content-based heuristics.
 * 2. For unsaved / extensionless buffers defaulting to 'cpp', C/C++ markers are checked
 *    before falling back to Java or Python heuristics so C++ code like
 *    `ifstream input("points.txt");` or `void print(...)` is never misrouted to Python.
 */
export function resolveRunLanguage(
    requestedLanguage: SupportedLanguage,
    filePath: string | undefined,
    code: string
): SupportedLanguage {
    const extLanguage = getAuthoritativeExtensionLanguage(filePath, requestedLanguage)
    if (extLanguage !== null) {
        return extLanguage
    }

    if (requestedLanguage !== 'cpp') {
        return requestedLanguage
    }

    const trimmed = (code || '').trim()
    if (!trimmed || looksLikeCppOrC(trimmed)) {
        return 'cpp'
    }

    if (
        /^\s*import\s+java\./m.test(trimmed) ||
        /\bpublic\s+class\b/.test(trimmed) ||
        /\bclass\s+\w+\s+extends\s+\w+/.test(trimmed) ||
        /\bSystem\.out\./.test(trimmed) ||
        /\bSystem\.in\./.test(trimmed)
    ) {
        return 'java'
    }

    if (
        /^\s*(?:def|class)\s+\w+.*:/m.test(trimmed) ||
        /^\s*(?:import|from)\s+[a-zA-Z_]\w*/m.test(trimmed) ||
        /__name__\s*==\s*['"]__main__['"]/.test(trimmed) ||
        /\bprint\s*\(/.test(trimmed) ||
        /\binput\s*\(/.test(trimmed)
    ) {
        return 'python'
    }

    return 'cpp'
}
