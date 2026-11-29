import { describe, it, expect } from 'vitest'
import { getTestStorageKey, gradeTestCase, normalizeOutput, TestCaseItem } from '../utils/testRunnerUtils'

describe('Automated Test Cases Runner Utilities', () => {
    it('normalizes CRLF and trailing whitespace in standard mode', () => {
        expect(normalizeOutput('10  \r\n20\t \r\n\r\n')).toBe('10\n20')
        expect(normalizeOutput('10  \r\n20\n', true)).toBe('10  \n20\n')
    })

    it('grades matching outputs as passed even when line endings differ', () => {
        const tc: TestCaseItem = {
            id: '1',
            name: 'Sample 1',
            input: '2 3',
            expectedOutput: 'Sum: 5\nDone'
        }
        const res = gradeTestCase(tc, {
            id: '1',
            stdout: 'Sum: 5  \r\nDone\r\n',
            stderr: '',
            exitCode: 0,
            timedOut: false,
            executionTimeMs: 12
        })
        expect(res.verdict).toBe('passed')
        expect(res.diffLines.every((l) => l.match)).toBe(true)
    })

    it('detects line-by-line mismatches on failed tests', () => {
        const tc: TestCaseItem = {
            id: '2',
            name: 'Sample 2',
            input: '4',
            expectedOutput: 'Line 1\nLine 2\nLine 3'
        }
        const res = gradeTestCase(tc, {
            id: '2',
            stdout: 'Line 1\nLine 99\nLine 3',
            stderr: '',
            exitCode: 0,
            timedOut: false,
            executionTimeMs: 15
        })
        expect(res.verdict).toBe('failed')
        expect(res.diffLines[0].match).toBe(true)
        expect(res.diffLines[1].match).toBe(false)
        expect(res.diffLines[1].expected).toBe('Line 2')
        expect(res.diffLines[1].actual).toBe('Line 99')
        expect(res.diffLines[2].match).toBe(true)
    })

    it('prioritizes timeout and runtime-error verdicts over output text', () => {
        const tc: TestCaseItem = { id: '3', name: 'Loop', input: '', expectedOutput: '' }

        const timeoutRes = gradeTestCase(tc, {
            id: '3',
            stdout: '',
            stderr: '',
            exitCode: null,
            timedOut: true,
            executionTimeMs: 5002
        })
        expect(timeoutRes.verdict).toBe('timeout')

        const crashRes = gradeTestCase(tc, {
            id: '3',
            stdout: '',
            stderr: 'Segmentation fault',
            exitCode: 139,
            timedOut: false,
            executionTimeMs: 18
        })
        expect(crashRes.verdict).toBe('runtime-error')
    })

    it('derives stable storage keys from file path or fallback name', () => {
        expect(getTestStorageKey('C:\\Code\\lab1.cpp', 'lab1.cpp')).toBe('carboncode:tests:C:\\Code\\lab1.cpp')
        expect(getTestStorageKey(null, 'Untitled.cpp')).toBe('carboncode:tests:Untitled.cpp')
    })
})
