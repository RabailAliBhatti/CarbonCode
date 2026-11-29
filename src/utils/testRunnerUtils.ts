/**
 * Automated Test Cases Runner Utilities
 * Handles whitespace normalization, line-by-line expected vs. actual diffing,
 * and per-file test case persistence.
 */

export interface TestCaseItem {
    id: string
    name: string
    input: string
    expectedOutput: string
}

export type TestCaseVerdict = 'idle' | 'passed' | 'failed' | 'timeout' | 'runtime-error'

export interface TestDiffLine {
    lineNumber: number
    expected: string
    actual: string
    match: boolean
}

export interface TestCaseRawExecution {
    id: string
    stdout: string
    stderr: string
    exitCode: number | null
    timedOut: boolean
    executionTimeMs: number
}

export interface TestCaseGradedResult {
    id: string
    verdict: TestCaseVerdict
    actualOutput: string
    stderr: string
    exitCode: number | null
    executionTimeMs: number
    expectedNormalized: string
    actualNormalized: string
    diffLines: TestDiffLine[]
}

/**
 * Normalizes line endings (\r\n -> \n). When strictWhitespace is false,
 * trims trailing spaces per line and trailing blank lines (standard judge grading).
 */
export function normalizeOutput(raw: string, strictWhitespace = false): string {
    const unix = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    if (strictWhitespace) {
        return unix
    }
    return unix
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/g, ''))
        .join('\n')
        .replace(/\n+$/g, '')
}

export function gradeTestCase(
    item: TestCaseItem,
    raw: TestCaseRawExecution,
    strictWhitespace = false
): TestCaseGradedResult {
    const expectedNormalized = normalizeOutput(item.expectedOutput, strictWhitespace)
    const actualNormalized = normalizeOutput(raw.stdout, strictWhitespace)

    const expLines = expectedNormalized === '' ? [] : expectedNormalized.split('\n')
    const actLines = actualNormalized === '' ? [] : actualNormalized.split('\n')
    const maxLen = Math.max(expLines.length, actLines.length)

    const diffLines: TestDiffLine[] = []
    for (let i = 0; i < maxLen; i++) {
        const exp = expLines[i] ?? ''
        const act = actLines[i] ?? ''
        diffLines.push({
            lineNumber: i + 1,
            expected: exp,
            actual: act,
            match: i < expLines.length && i < actLines.length && exp === act
        })
    }

    let verdict: TestCaseVerdict
    if (raw.timedOut) {
        verdict = 'timeout'
    } else if (raw.exitCode !== null && raw.exitCode !== 0) {
        verdict = 'runtime-error'
    } else if (expectedNormalized === actualNormalized) {
        verdict = 'passed'
    } else {
        verdict = 'failed'
    }

    return {
        id: item.id,
        verdict,
        actualOutput: raw.stdout,
        stderr: raw.stderr,
        exitCode: raw.exitCode,
        executionTimeMs: raw.executionTimeMs,
        expectedNormalized,
        actualNormalized,
        diffLines
    }
}

export function getTestStorageKey(filePath?: string | null, fileName?: string): string {
    const ident = filePath || fileName || 'untitled'
    return `carboncode:tests:${ident}`
}

export function loadSavedTestCases(storageKey: string): TestCaseItem[] {
    try {
        const raw = localStorage.getItem(storageKey)
        if (raw) {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed) && parsed.length > 0) {
                return parsed
            }
        }
    } catch { }
    return [
        {
            id: 'tc-1',
            name: 'Test Case 1',
            input: '',
            expectedOutput: ''
        }
    ]
}

export function saveTestCases(storageKey: string, items: TestCaseItem[]): void {
    try {
        localStorage.setItem(storageKey, JSON.stringify(items))
    } catch { }
}
