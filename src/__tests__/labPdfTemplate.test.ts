import { describe, it, expect } from 'vitest'
import { buildLabReportHtml, escapeHtml } from '../utils/labPdfTemplate'

describe('Academic Lab Report PDF Template', () => {
    it('safely escapes HTML special characters in C++ headers and operators', () => {
        expect(escapeHtml('#include <iostream>')).toBe('#include &lt;iostream&gt;')
        expect(escapeHtml('cout << "A & B" << endl;')).toBe('cout &lt;&lt; &quot;A &amp; B&quot; &lt;&lt; endl;')
    })

    it('renders clean academic HTML without visible watermark or trace DOM elements', () => {
        const html = buildLabReportHtml({
            metadata: {
                studentName: 'Rabail Ali',
                rollNumber: '2312104',
                courseName: 'CS-101 Programming',
                labTitle: 'Lab 03 — Arrays',
                instructorName: 'Prof. Khan',
                objective: 'Practice loops & arrays',
                dateStr: 'Nov 29, 2026'
            },
            files: [
                {
                    fileName: 'main.cpp',
                    language: 'cpp',
                    content: '#include <iostream>\nint main() {\n    std::cout << "Hi";\n    return 0;\n}'
                },
                {
                    fileName: 'helper.h',
                    language: 'cpp',
                    content: '#pragma once\nint add(int a, int b);'
                }
            ],
            includeOutput: true,
            outputText: 'Hi',
            outputError: '',
            executionTimeMs: 42
        })

        expect(html).toContain('Rabail Ali')
        expect(html).toContain('2312104')
        expect(html).toContain('main.cpp')
        expect(html).toContain('helper.h')
        expect(html).toContain('&lt;iostream&gt;')
        expect(html).toContain('Execution Output')
        expect(html).toContain('Runtime: 42 ms')
        expect(html).not.toContain('cc-trace-invisible')
        expect(html).not.toContain('CCW1')
        expect(html).not.toContain('keywords')
    })

    it('renders per-file execution outputs and sample stdin inputs for multi-file submissions', () => {
        const html = buildLabReportHtml({
            metadata: {
                studentName: 'Abdul Jabbar',
                rollNumber: '2512111',
                courseName: 'Fundamentals of Programming',
                labTitle: 'Lab 02 — Conditionals',
                instructorName: 'Rabail Ali',
                objective: 'Multi-file submission',
                dateStr: 'Dec 7, 2026'
            },
            files: [
                {
                    fileName: 'C1.cpp',
                    language: 'cpp',
                    content: 'int main() { return 0; }',
                    sampleInput: '25',
                    outputText: 'Enter Temperature in Celsius: Temperature in fahrenheit = 77.0\nPleasant',
                    outputError: '',
                    executionTimeMs: 18
                },
                {
                    fileName: 'helper.h',
                    language: 'cpp',
                    content: '#pragma once',
                    sampleInput: '',
                    outputText: '',
                    outputError: ''
                },
                {
                    fileName: 'C2.cpp',
                    language: 'cpp',
                    content: 'int main() { return 0; }',
                    sampleInput: '10 20',
                    outputText: 'Sum = 30',
                    outputError: '',
                    executionTimeMs: 12
                }
            ],
            includeOutput: true
        })

        expect(html).toContain('Execution Output — C1.cpp')
        expect(html).toContain('Execution Output — C2.cpp')
        expect(html).toContain('Input (stdin):')
        expect(html).toContain('25')
        expect(html).toContain('Temperature in fahrenheit = 77.0')
        expect(html).toContain('10 20')
        expect(html).toContain('Sum = 30')
        expect(html).not.toContain('Execution Output — helper.h')
    })
})
