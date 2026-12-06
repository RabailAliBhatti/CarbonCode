import React, { useState, useEffect, useMemo } from 'react'
import { SupportedLanguage } from '../types/language'
import {
    getTestStorageKey,
    gradeTestCase,
    loadSavedTestCases,
    saveTestCases,
    TestCaseGradedResult,
    TestCaseItem,
    TestMatchMode
} from '../utils/testRunnerUtils'

interface TestCasesPanelProps {
    language: SupportedLanguage
    code: string
    filePath?: string | null
    rootPath?: string | null
    fileName?: string
    cppStandard?: string
    cStandard?: string
    onSummaryChange?: (summary: { passed: number; total: number } | null) => void
}

export const TestCasesPanel: React.FC<TestCasesPanelProps> = ({
    language,
    code,
    filePath,
    rootPath,
    fileName,
    cppStandard,
    cStandard,
    onSummaryChange
}) => {
    const storageKey = useMemo(() => getTestStorageKey(filePath, fileName), [filePath, fileName])
    const [testCases, setTestCases] = useState<TestCaseItem[]>(() => loadSavedTestCases(storageKey))
    const [resultsById, setResultsById] = useState<Record<string, TestCaseGradedResult>>({})
    const [strictWhitespace, setStrictWhitespace] = useState(false)
    const [isRunningTests, setIsRunningTests] = useState(false)
    const [compileError, setCompileError] = useState<string | null>(null)
    const [compileTimeMs, setCompileTimeMs] = useState<number | null>(null)

    // Reload test cases when switching active file/tab
    useEffect(() => {
        setTestCases(loadSavedTestCases(storageKey))
        setResultsById({})
        setCompileError(null)
        setCompileTimeMs(null)
        onSummaryChange?.(null)
    }, [storageKey])

    // Persist on edits
    useEffect(() => {
        saveTestCases(storageKey, testCases)
    }, [storageKey, testCases])

    const handleAddCase = () => {
        const nextNum = testCases.length + 1
        setTestCases((prev) => [
            ...prev,
            {
                id: `tc-${Date.now()}-${nextNum}`,
                name: `Test Case ${nextNum}`,
                input: '',
                expectedOutput: ''
            }
        ])
    }

    const clearCaseResult = (id: string, nextCount = testCases.length) => {
        setResultsById((prev) => {
            if (!prev[id]) return prev
            const copy = { ...prev }
            delete copy[id]
            const values = Object.values(copy)
            if (values.length === 0) {
                onSummaryChange?.(null)
            } else {
                const passed = values.filter((r) => r.verdict === 'passed').length
                onSummaryChange?.({ passed, total: nextCount })
            }
            return copy
        })
    }

    const handleDeleteCase = (id: string) => {
        setTestCases((prev) => {
            const next = prev.filter((item) => item.id !== id)
            return next.length > 0 ? next : [{ id: `tc-${Date.now()}`, name: 'Test Case 1', input: '', expectedOutput: '' }]
        })
        clearCaseResult(id, Math.max(1, testCases.length - 1))
    }

    const updateCaseField = (id: string, field: 'name' | 'input' | 'expectedOutput', value: string) => {
        setTestCases((prev) =>
            prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
        )
        if (field !== 'name') {
            clearCaseResult(id)
        }
    }

    const updateCaseMatchMode = (id: string, matchMode: TestMatchMode) => {
        setTestCases((prev) =>
            prev.map((item) => {
                if (item.id !== id) return item
                return {
                    ...item,
                    matchMode,
                    variableCheck: matchMode === 'variable'
                        ? (item.variableCheck || { expression: '', lineNumber: null })
                        : item.variableCheck
                }
            })
        )
        clearCaseResult(id)
    }

    const updateCaseVariableCheck = (id: string, patch: { expression?: string; lineNumber?: number | null }) => {
        setTestCases((prev) =>
            prev.map((item) => {
                if (item.id !== id) return item
                const current = item.variableCheck || { expression: '', lineNumber: null }
                return {
                    ...item,
                    variableCheck: { ...current, ...patch }
                }
            })
        )
        clearCaseResult(id)
    }

    const handleRunAll = async () => {
        if (testCases.length === 0 || isRunningTests) return
        if (language === 'plaintext') {
            setCompileError('Switch to a C, C++, Java, or Python file to run test cases.')
            return
        }

        setIsRunningTests(true)
        setCompileError(null)
        setCompileTimeMs(null)
        setResultsById({})

        try {
            const response = await window.electronAPI?.runTestCasesBatch?.({
                language,
                code,
                filePath,
                rootPath,
                cppStandard,
                cStandard,
                testCases: testCases.map((tc) => ({
                    id: tc.id,
                    name: tc.name,
                    input: tc.input,
                    matchMode: tc.matchMode || 'exact',
                    variableCheck: tc.variableCheck
                })),
                timeoutMs: 5000
            })

            if (!response) {
                setCompileError('Test runner IPC is unavailable.')
                return
            }

            if (!response.compileSuccess) {
                setCompileError(response.compileError || 'Compilation failed.')
                onSummaryChange?.({ passed: 0, total: testCases.length })
                return
            }

            setCompileTimeMs(response.compileTimeMs ?? null)

            const gradedMap: Record<string, TestCaseGradedResult> = {}
            let passedCount = 0

            for (const tc of testCases) {
                const raw = response.results.find((r) => r.id === tc.id)
                if (raw) {
                    const graded = gradeTestCase(tc, raw, strictWhitespace)
                    gradedMap[tc.id] = graded
                    if (graded.verdict === 'passed') passedCount++
                }
            }

            setResultsById(gradedMap)
            onSummaryChange?.({ passed: passedCount, total: testCases.length })
            window.electronAPI?.trackEvent?.('test_cases_run', {
                language,
                total: testCases.length,
                passed: passedCount
            })
        } catch (err: any) {
            setCompileError(err?.message || 'Unexpected error running tests.')
        } finally {
            setIsRunningTests(false)
        }
    }

    const resultList = Object.values(resultsById)
    const passedCount = resultList.filter((r) => r.verdict === 'passed').length

    return (
        <div className="h-full flex flex-col bg-carbon-bg/40 select-text">
            {/* Toolbar */}
            <div className="px-3 py-2 border-b border-carbon-border/70 bg-carbon-secondary/30 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                    <button
                        onClick={handleRunAll}
                        disabled={isRunningTests || language === 'plaintext'}
                        className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm disabled:opacity-50 transition-all"
                    >
                        {isRunningTests ? (
                            <>
                                <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                                <span>Running...</span>
                            </>
                        ) : (
                            <>
                                <span>▶ Run All Tests ({testCases.length})</span>
                            </>
                        )}
                    </button>

                    <button
                        onClick={handleAddCase}
                        className="px-2.5 py-1 rounded-md text-xs bg-carbon-surface border border-carbon-border hover:border-carbon-accent text-carbon-text-primary hover:text-white transition-colors"
                    >
                        + Add Case
                    </button>
                </div>

                <div className="flex items-center gap-3 text-[11px]">
                    <label className="flex items-center gap-1.5 text-carbon-text-secondary cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={strictWhitespace}
                            onChange={(e) => setStrictWhitespace(e.target.checked)}
                            className="accent-carbon-accent rounded cursor-pointer"
                        />
                        <span>Strict whitespace</span>
                    </label>

                    {resultList.length > 0 && (
                        <span
                            className={`px-2 py-0.5 rounded-full font-mono font-semibold ${
                                passedCount === testCases.length
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            }`}
                        >
                            {passedCount}/{testCases.length} Passed
                            {compileTimeMs ? ` · compiled ${compileTimeMs}ms` : ''}
                        </span>
                    )}
                </div>
            </div>

            {/* Compile Error Banner */}
            {compileError && (
                <div className="m-3 p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 text-xs font-mono whitespace-pre-wrap max-h-36 overflow-y-auto shrink-0">
                    {compileError}
                </div>
            )}

            {/* Test Cases List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {testCases.map((tc) => {
                    const res = resultsById[tc.id]
                    const verdictBadge = res ? (
                        res.verdict === 'passed' ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-semibold">
                                ✅ Passed · {res.executionTimeMs}ms
                            </span>
                        ) : res.verdict === 'timeout' ? (
                            <span className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/40 text-[10px] font-semibold">
                                ⏱️ Timeout (5s)
                            </span>
                        ) : res.verdict === 'runtime-error' ? (
                            <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40 text-[10px] font-semibold">
                                💥 Runtime Error (exit {res.exitCode}) · {res.executionTimeMs}ms
                            </span>
                        ) : (
                            <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40 text-[10px] font-semibold">
                                ❌ Failed · {res.executionTimeMs}ms
                            </span>
                        )
                    ) : null

                    return (
                        <div
                            key={tc.id}
                            className={`rounded-lg border p-3 transition-colors ${
                                res?.verdict === 'passed'
                                    ? 'border-emerald-500/30 bg-emerald-500/5'
                                    : res
                                        ? 'border-red-500/30 bg-red-500/5'
                                        : 'border-carbon-border bg-carbon-surface/70'
                            }`}
                        >
                            {/* Case Header */}
                            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                                <div className="flex items-center gap-2 min-w-0">
                                    <input
                                        type="text"
                                        value={tc.name}
                                        onChange={(e) => updateCaseField(tc.id, 'name', e.target.value)}
                                        className="bg-transparent border-b border-transparent hover:border-carbon-border focus:border-carbon-accent outline-none text-xs font-semibold text-carbon-text-primary px-0.5 py-0.5 w-36"
                                    />
                                    {verdictBadge}
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <select
                                        value={tc.matchMode || 'exact'}
                                        onChange={(e) => updateCaseMatchMode(tc.id, e.target.value as TestMatchMode)}
                                        title="How expected output or variable state is graded"
                                        className="bg-carbon-bg border border-carbon-border rounded px-2 py-0.5 text-[11px] text-carbon-text-primary focus:border-carbon-accent outline-none cursor-pointer"
                                    >
                                        <option value="exact">Exact Output</option>
                                        <option value="contains">Contains Text</option>
                                        <option value="regex">Regex Match</option>
                                        <option
                                            value="variable"
                                            disabled={language !== 'c' && language !== 'cpp'}
                                        >
                                            Variable Check (C/C++)
                                        </option>
                                    </select>
                                    <button
                                        onClick={() => handleDeleteCase(tc.id)}
                                        className="text-carbon-text-muted hover:text-red-400 p-1 rounded transition-colors"
                                        title="Delete test case"
                                    >
                                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {/* Variable Inspection Target (when mode === 'variable') */}
                            {(tc.matchMode || 'exact') === 'variable' && (
                                <div className="mb-2 p-2 rounded bg-carbon-bg/70 border border-carbon-border/80 flex flex-wrap items-center gap-2 text-xs">
                                    <label className="flex items-center gap-1.5 flex-1 min-w-[160px]">
                                        <span className="text-[10px] uppercase tracking-wider text-carbon-text-muted font-semibold shrink-0">
                                            Variable
                                        </span>
                                        <input
                                            type="text"
                                            value={tc.variableCheck?.expression || ''}
                                            onChange={(e) => updateCaseVariableCheck(tc.id, { expression: e.target.value })}
                                            placeholder="e.g. balance or arr[0]"
                                            className="w-full bg-carbon-surface border border-carbon-border rounded px-2 py-1 text-xs font-mono text-carbon-text-primary focus:border-carbon-accent outline-none"
                                        />
                                    </label>
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] uppercase tracking-wider text-carbon-text-muted font-semibold">
                                            Check At
                                        </span>
                                        <select
                                            value={tc.variableCheck?.lineNumber ? 'line' : 'main-end'}
                                            onChange={(e) =>
                                                updateCaseVariableCheck(tc.id, {
                                                    lineNumber: e.target.value === 'line' ? 1 : null
                                                })
                                            }
                                            className="bg-carbon-surface border border-carbon-border rounded px-2 py-1 text-xs text-carbon-text-primary focus:border-carbon-accent outline-none cursor-pointer"
                                        >
                                            <option value="main-end">End of main()</option>
                                            <option value="line">Specific Line #</option>
                                        </select>
                                        {tc.variableCheck?.lineNumber ? (
                                            <input
                                                type="number"
                                                min={1}
                                                value={tc.variableCheck.lineNumber}
                                                onChange={(e) => {
                                                    const n = parseInt(e.target.value, 10)
                                                    updateCaseVariableCheck(tc.id, { lineNumber: Number.isFinite(n) && n > 0 ? n : 1 })
                                                }}
                                                className="w-16 bg-carbon-surface border border-carbon-border rounded px-2 py-1 text-xs font-mono text-carbon-text-primary focus:border-carbon-accent outline-none"
                                            />
                                        ) : null}
                                    </div>
                                </div>
                            )}

                            {/* Inputs & Expected vs Actual Grid */}
                            <div className={`grid gap-2 ${res ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'}`}>
                                <div>
                                    <span className="text-[10px] uppercase tracking-wider text-carbon-text-muted font-semibold block mb-1">
                                        Input (stdin)
                                    </span>
                                    <textarea
                                        rows={3}
                                        value={tc.input}
                                        onChange={(e) => updateCaseField(tc.id, 'input', e.target.value)}
                                        placeholder="e.g. 3 5000 4"
                                        className="w-full bg-carbon-bg border border-carbon-border rounded p-2 text-xs font-mono text-carbon-text-primary focus:border-carbon-accent outline-none resize-y"
                                    />
                                </div>

                                <div>
                                    <span className="text-[10px] uppercase tracking-wider text-carbon-text-muted font-semibold block mb-1">
                                        {(tc.matchMode || 'exact') === 'variable'
                                            ? 'Expected Value'
                                            : (tc.matchMode || 'exact') === 'contains'
                                                ? 'Expected Substring'
                                                : (tc.matchMode || 'exact') === 'regex'
                                                    ? 'Expected Regex Pattern'
                                                    : 'Expected Output'}
                                    </span>
                                    <textarea
                                        rows={3}
                                        value={tc.expectedOutput}
                                        onChange={(e) => updateCaseField(tc.id, 'expectedOutput', e.target.value)}
                                        placeholder={
                                            (tc.matchMode || 'exact') === 'variable'
                                                ? 'e.g. 5000'
                                                : (tc.matchMode || 'exact') === 'contains'
                                                    ? 'e.g. Your new balance is 5000'
                                                    : (tc.matchMode || 'exact') === 'regex'
                                                        ? 'e.g. balance is\\s+5000'
                                                        : 'e.g. 15'
                                        }
                                        className="w-full bg-carbon-bg border border-carbon-border rounded p-2 text-xs font-mono text-carbon-text-primary focus:border-carbon-accent outline-none resize-y"
                                    />
                                </div>

                                {res && (
                                    <div>
                                        <span className="text-[10px] uppercase tracking-wider text-carbon-text-muted font-semibold block mb-1">
                                            Actual Output {res.verdict === 'failed' && res.matchMode === 'exact' ? '(Diff)' : ''}
                                        </span>
                                        <div className="w-full min-h-[66px] max-h-40 overflow-y-auto bg-carbon-bg border border-carbon-border rounded p-2 text-xs font-mono">
                                            {res.matchMode === 'variable' && (
                                                <div
                                                    className={`mb-1.5 px-2 py-1 rounded border text-[11px] ${
                                                        res.verdict === 'passed'
                                                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                                                            : 'bg-red-500/15 border-red-500/40 text-red-200'
                                                    }`}
                                                >
                                                    {res.evaluationError ? (
                                                        <span>{res.evaluationError}</span>
                                                    ) : (
                                                        <span>
                                                            <strong>{tc.variableCheck?.expression || 'expr'}</strong>
                                                            {' = '}
                                                            <span>{res.evaluatedValue}</span>
                                                            {res.inspectedLine ? (
                                                                <span className="opacity-70 ml-1.5">(line {res.inspectedLine})</span>
                                                            ) : null}
                                                        </span>
                                                    )}
                                                </div>
                                            )}

                                            {res.matchMode === 'regex' && res.evaluationError && (
                                                <div className="mb-1.5 px-2 py-1 rounded bg-red-500/15 border border-red-500/40 text-red-200 text-[11px]">
                                                    {res.evaluationError}
                                                </div>
                                            )}

                                            {res.verdict === 'failed' && res.matchMode === 'exact' && res.diffLines.length > 0 ? (
                                                <div className="space-y-0.5">
                                                    {res.diffLines.map((line) => (
                                                        <div
                                                            key={line.lineNumber}
                                                            className={`px-1 rounded ${
                                                                line.match
                                                                    ? 'text-carbon-text-secondary'
                                                                    : 'bg-red-500/20 text-red-200'
                                                            }`}
                                                        >
                                                            <span className="text-[10px] text-carbon-text-muted mr-1.5">
                                                                {line.lineNumber}:
                                                            </span>
                                                            {line.actual || <span className="italic opacity-60">(empty)</span>}
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <pre className="whitespace-pre-wrap break-words text-carbon-text-primary m-0">
                                                    {res.actualOutput || (res.verdict === 'timeout' ? '(Timed out after 5s)' : '(empty)')}
                                                </pre>
                                            )}
                                            {res.stderr && (
                                                <pre className="mt-1 pt-1 border-t border-red-500/30 text-red-300 whitespace-pre-wrap text-[11px] m-0">
                                                    {res.stderr}
                                                </pre>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )
                })}
            </div>
        </div>
    )
}

export default TestCasesPanel
