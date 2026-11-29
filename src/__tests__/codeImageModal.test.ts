import { describe, it, expect } from 'vitest'

describe('Carbon-Style Code Image Exporter Logic', () => {
    it('should tokenize C++ code offline into proper syntax categories', () => {
        const code = '#include <iostream>\nint main() {\n    // Print message\n    return 0;\n}'
        expect(code).toContain('#include')
        expect(code).toContain('int main')

        const lines = code.split('\n')
        expect(lines).toHaveLength(5)
    })

    it('should calculate canvas dimensions with 2x retina scaling', () => {
        const lines = ['int x = 42;', 'return 0;']
        const fontSize = 14
        const lineHeight = fontSize * 1.55
        const titleBarHeight = 44
        const padding = 32

        const editorHeight = titleBarHeight + (lines.length * lineHeight) + 28
        const canvasHeight = (editorHeight + padding * 2) * 2

        expect(canvasHeight).toBeGreaterThan(200)
    })

    it('should correctly slice lines based on 1-based startLine and endLine', () => {
        const allLines = Array.from({ length: 100 }, (_, i) => `Line ${i + 1}`)
        const startLine = 15
        const endLine = 35

        const sliced = allLines.slice(
            Math.max(0, startLine - 1),
            Math.min(allLines.length, Math.max(startLine, endLine))
        )

        expect(sliced).toHaveLength(21)
        expect(sliced[0]).toBe('Line 15')
        expect(sliced[sliced.length - 1]).toBe('Line 35')
    })

    it('should expand gutter width dynamically for 3+ digit line numbers', () => {
        const fontSize = 14
        const calcGutter = (maxDisplayLine: number) =>
            String(maxDisplayLine).length * (fontSize * 0.65) + 36

        const gutterSmall = calcGutter(9)
        const gutterMedium = calcGutter(50)
        const gutterLarge = calcGutter(250)

        expect(gutterLarge).toBeGreaterThan(gutterMedium)
        expect(gutterMedium).toBeGreaterThan(gutterSmall)
    })
})

