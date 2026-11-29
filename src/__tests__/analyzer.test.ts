import { describe, it, expect } from 'vitest'
import { parseCppcheckOutput } from '../../electron/analyzer'
import { translateCompileError } from '../utils/errorTranslator'

describe('Offline Cppcheck Analyzer & ErrorTranslator Rules', () => {
    it('parses Cppcheck template output and filters meta noise / duplicates', () => {
        const raw = [
            '12:::5:::error:::arrayIndexOutOfBounds:::Array \'a[3]\' accessed at index 5, which is out of bounds.',
            '15:::10:::error:::memleak:::Memory leak: ptr',
            '15:::10:::error:::memleak:::Memory leak: ptr',
            '18:::8:::style:::knownConditionTrueFalse:::Condition \'y=5\' is always true',
            '1:::1:::information:::missingIncludeSystem:::Include file: <iostream> not found.',
            '22:::9:::error:::uninitvar:::Uninitialized variable: sum'
        ].join('\n')

        const diags = parseCppcheckOutput(raw, 'main.cpp')
        expect(diags).toHaveLength(4)

        expect(diags[0]).toMatchObject({
            file: 'main.cpp',
            line: 12,
            column: 5,
            severity: 'error',
            ruleId: 'arrayIndexOutOfBounds'
        })
        expect(diags[1].ruleId).toBe('memleak')
        expect(diags[2]).toMatchObject({ line: 18, severity: 'warning', ruleId: 'knownConditionTrueFalse' })
        expect(diags[3]).toMatchObject({ line: 22, ruleId: 'uninitvar' })
    })

    it('translates Cppcheck findings into plain-English ErrorTranslator explanations', () => {
        const memleakCard = translateCompileError(
            {
                file: 'main.cpp',
                line: 15,
                severity: 'error',
                message: 'Memory leak: ptr',
                code: 'memleak',
                raw: '15:::10:::error:::memleak:::Memory leak: ptr'
            },
            undefined,
            'cpp'
        )
        expect(memleakCard.category).toBe('Pointers & Memory')
        expect(memleakCard.title).toContain('Memory Leak')
        expect(memleakCard.codeSnippet?.good).toContain('delete[]')

        const oobCard = translateCompileError(
            {
                file: 'main.cpp',
                line: 12,
                severity: 'error',
                message: "Array 'a[3]' accessed at index 5, which is out of bounds.",
                code: 'arrayIndexOutOfBounds',
                raw: ''
            },
            undefined,
            'cpp'
        )
        expect(oobCard.title).toContain('Out of Bounds')

        const uninitCard = translateCompileError(
            {
                file: 'main.cpp',
                line: 22,
                severity: 'error',
                message: 'Uninitialized variable: sum',
                code: 'uninitvar',
                raw: ''
            },
            undefined,
            'cpp'
        )
        expect(uninitCard.title).toContain('Initialized')
    })
})
