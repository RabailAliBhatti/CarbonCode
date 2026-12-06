import React, { useState, useEffect, useRef } from 'react'
import { FileTab } from './TabBar'
import { buildLabReportHtml } from '../utils/labPdfTemplate'
import { encodeStealthPdfRef, ExportWatermarkPayload, sha256Hex } from '../utils/exportWatermark'

interface CompilationResult {
    success: boolean
    output: string
    error: string
    compileTime?: number
    executionTime?: number
}

interface LabReportModalProps {
    isOpen: boolean
    onClose: () => void
    tabs: FileTab[]
    activeTabId: string | null
    compilationResult: CompilationResult | null
    outputsByTab?: Record<string, CompilationResult>
    rootPath?: string | null
    cppStandard?: string
    cStandard?: string
}

interface FileOutputEntry {
    sampleInput: string
    outputText: string
    outputError: string
    executionTimeMs?: number
}

const isRunnableTab = (tab: FileTab) =>
    ['c', 'cpp', 'java', 'python'].includes(tab.language) &&
    !/\.(h|hpp|hh|hxx)$/i.test(tab.fileName)

const PROFILE_STORAGE_KEY = 'carboncode:lab-profile'

export const LabReportModal: React.FC<LabReportModalProps> = ({
    isOpen,
    onClose,
    tabs,
    activeTabId,
    compilationResult,
    outputsByTab = {},
    rootPath,
    cppStandard,
    cStandard
}) => {
    const [studentName, setStudentName] = useState('')
    const [rollNumber, setRollNumber] = useState('')
    const [courseName, setCourseName] = useState('')
    const [instructorName, setInstructorName] = useState('')
    const [labTitle, setLabTitle] = useState('')
    const [objective, setObjective] = useState('')
    const [includeOutput, setIncludeOutput] = useState(true)
    const [selectedTabIds, setSelectedTabIds] = useState<string[]>([])
    const [fileOutputs, setFileOutputs] = useState<Record<string, FileOutputEntry>>({})
    const [expandedTabIds, setExpandedTabIds] = useState<Record<string, boolean>>({})
    const [runningTabIds, setRunningTabIds] = useState<Record<string, boolean>>({})
    const [isRunningAll, setIsRunningAll] = useState(false)
    const [isExporting, setIsExporting] = useState(false)
    const [exportError, setExportError] = useState<string | null>(null)
    const [exportedPath, setExportedPath] = useState<string | null>(null)
    const wasOpenRef = useRef(false)

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false
            return
        }
        if (wasOpenRef.current) return
        wasOpenRef.current = true

        setExportError(null)
        setExportedPath(null)

        // Load saved student profile
        try {
            const raw = localStorage.getItem(PROFILE_STORAGE_KEY)
            if (raw) {
                const parsed = JSON.parse(raw)
                if (parsed.studentName) setStudentName(parsed.studentName)
                if (parsed.rollNumber) setRollNumber(parsed.rollNumber)
                if (parsed.courseName) setCourseName(parsed.courseName)
                if (parsed.instructorName) setInstructorName(parsed.instructorName)
            }
        } catch { }

        // Default student name to device user if empty
        window.electronAPI?.getAuthorName?.().then((name) => {
            setStudentName((prev) => prev || name || '')
        }).catch(() => { })

        // Pre-populate per-tab recorded execution outputs
        const initialOutputs: Record<string, FileOutputEntry> = {}
        for (const t of tabs) {
            const recorded = outputsByTab[t.id] || (t.id === activeTabId ? compilationResult : null)
            initialOutputs[t.id] = {
                sampleInput: '',
                outputText: recorded?.output || '',
                outputError: recorded?.error || '',
                executionTimeMs: recorded?.executionTime
            }
        }
        setFileOutputs(initialOutputs)
        setExpandedTabIds({})

        // Default selection to active tab (or first tab)
        const active = tabs.find((t) => t.id === activeTabId) || tabs[0]
        if (active) {
            setSelectedTabIds([active.id])
            setLabTitle(`Lab Submission — ${active.fileName}`)
        } else {
            setSelectedTabIds([])
            setLabTitle('Lab Submission')
        }
    }, [isOpen, activeTabId, tabs, outputsByTab, compilationResult])

    if (!isOpen) return null

    const toggleTab = (id: string) => {
        setSelectedTabIds((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
        )
    }

    const updateFileOutput = (tabId: string, patch: Partial<FileOutputEntry>) => {
        setFileOutputs((prev) => {
            const existing = prev[tabId] || { sampleInput: '', outputText: '', outputError: '' }
            return {
                ...prev,
                [tabId]: { ...existing, ...patch }
            }
        })
    }

    const runAndCaptureTab = async (tab: FileTab) => {
        if (!isRunnableTab(tab) || !window.electronAPI?.runTestCasesBatch) return
        const entry = fileOutputs[tab.id] || { sampleInput: '', outputText: '', outputError: '' }
        setRunningTabIds((prev) => ({ ...prev, [tab.id]: true }))
        setExpandedTabIds((prev) => ({ ...prev, [tab.id]: true }))

        try {
            const batch = await window.electronAPI.runTestCasesBatch({
                language: tab.language,
                code: tab.content,
                filePath: tab.filePath,
                rootPath,
                cppStandard,
                cStandard,
                testCases: [
                    {
                        id: tab.id,
                        name: tab.fileName,
                        input: entry.sampleInput || ''
                    }
                ],
                timeoutMs: 5000
            })

            if (!batch) {
                updateFileOutput(tab.id, { outputError: 'Could not run file for output capture.' })
                return
            }

            if (!batch.compileSuccess) {
                updateFileOutput(tab.id, {
                    outputText: '',
                    outputError: batch.compileError || 'Compilation failed.',
                    executionTimeMs: batch.compileTimeMs
                })
                return
            }

            const raw = batch.results.find((r) => r.id === tab.id) || batch.results[0]
            if (raw) {
                const errText = raw.timedOut
                    ? [raw.stderr, '[Timed out after 5s — enter required inputs above or check loops]'].filter(Boolean).join('\n')
                    : raw.stderr
                updateFileOutput(tab.id, {
                    outputText: raw.stdout || '',
                    outputError: errText || '',
                    executionTimeMs: raw.executionTimeMs
                })
            }
        } catch (err: any) {
            updateFileOutput(tab.id, { outputError: err?.message || 'Execution failed.' })
        } finally {
            setRunningTabIds((prev) => ({ ...prev, [tab.id]: false }))
        }
    }

    const handleRunAllSelected = async () => {
        const runnableSelected = tabs.filter((t) => selectedTabIds.includes(t.id) && isRunnableTab(t))
        if (runnableSelected.length === 0 || isRunningAll) return
        setIsRunningAll(true)
        try {
            for (const tab of runnableSelected) {
                await runAndCaptureTab(tab)
            }
        } finally {
            setIsRunningAll(false)
        }
    }

    const handleExportPdf = async () => {
        const chosenTabs = tabs.filter((t) => selectedTabIds.includes(t.id))
        if (chosenTabs.length === 0) {
            setExportError('Please select at least one source file to include in the PDF.')
            return
        }

        setIsExporting(true)
        setExportError(null)
        setExportedPath(null)

        try {
            // Persist student metadata profile
            localStorage.setItem(
                PROFILE_STORAGE_KEY,
                JSON.stringify({ studentName, rollNumber, courseName, instructorName })
            )
        } catch { }

        try {
            const primaryTab = chosenTabs[0]
            const stamp = await window.electronAPI?.getDeviceStamp?.(primaryTab.filePath)
            const combinedCode = chosenTabs.map((t) => `// === ${t.fileName} ===\n${t.content}`).join('\n\n')
            const codeSha256 = await sha256Hex(chosenTabs.length === 1 ? primaryTab.content : combinedCode)

            const payload: ExportWatermarkPayload = {
                v: 1,
                deviceUser: stamp?.username || studentName || 'unknown',
                deviceHost: stamp?.hostname || 'unknown-host',
                fileName: chosenTabs.map((t) => t.fileName).join(', '),
                savedAt: stamp?.fileSavedAt || null,
                exportedAt: new Date().toISOString(),
                exportType: 'pdf',
                codeSha256
            }

            const traceToken = encodeStealthPdfRef(payload)
            const dateStr = new Date().toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric'
            })

            const htmlContent = buildLabReportHtml({
                metadata: {
                    studentName,
                    rollNumber,
                    courseName,
                    labTitle,
                    instructorName,
                    objective,
                    dateStr
                },
                files: chosenTabs.map((t) => {
                    const entry = fileOutputs[t.id]
                    return {
                        fileName: t.fileName,
                        language: t.language,
                        content: t.content,
                        sampleInput: entry?.sampleInput || '',
                        outputText: entry?.outputText || '',
                        outputError: entry?.outputError || '',
                        executionTimeMs: entry?.executionTimeMs
                    }
                }),
                includeOutput,
                outputText: compilationResult?.output || '',
                outputError: compilationResult?.error || '',
                executionTimeMs: compilationResult?.executionTime
            })

            const safeBase = (labTitle || primaryTab.fileName || 'Lab-Report')
                .replace(/[^a-zA-Z0-9._-]+/g, '-')
                .replace(/^-+|-+$/g, '')

            const result = await window.electronAPI?.exportLabReportPdf?.({
                htmlContent,
                suggestedFileName: `${safeBase}.pdf`,
                documentTitle: labTitle || 'CarbonCode Lab Report',
                author: studentName || payload.deviceUser,
                traceToken
            })

            if (result?.canceled) {
                return
            }

            if (result?.success && result.filePath) {
                setExportedPath(result.filePath)
                window.electronAPI?.trackEvent?.('lab_pdf_exported', {
                    fileCount: chosenTabs.length,
                    includeOutput
                })
            } else {
                setExportError(result?.error || 'Could not export PDF.')
            }
        } catch (err: any) {
            setExportError(err?.message || 'Unexpected error while exporting PDF.')
        } finally {
            setIsExporting(false)
        }
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fade-in">
            <div className="bg-carbon-surface border border-carbon-border rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-5 py-3.5 border-b border-carbon-border flex items-center justify-between bg-carbon-secondary/50">
                    <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-blue-500/20 border border-blue-500/40 flex items-center justify-center text-blue-400 text-base">
                            📄
                        </div>
                        <div>
                            <h2 className="text-sm font-semibold text-carbon-text-primary flex items-center gap-2">
                                <span>Export Lab Submission PDF</span>
                            </h2>
                            <p className="text-xs text-carbon-text-muted">
                                Print-ready academic A4 PDF with syntax-highlighted source code &amp; console output.
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-carbon-text-muted hover:text-white hover:bg-carbon-elevated transition-colors"
                        title="Close"
                    >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Body */}
                <div className="p-5 overflow-y-auto space-y-4 text-xs">
                    {/* Student Metadata */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label className="block text-carbon-text-secondary font-medium mb-1">Student Name</label>
                            <input
                                type="text"
                                value={studentName}
                                onChange={(e) => setStudentName(e.target.value)}
                                placeholder="e.g. Rabail Ali"
                                className="w-full bg-carbon-elevated border border-carbon-border rounded-lg px-3 py-1.5 text-carbon-text-primary focus:border-carbon-accent outline-none"
                            />
                        </div>
                        <div>
                            <label className="block text-carbon-text-secondary font-medium mb-1">Roll / Registration No.</label>
                            <input
                                type="text"
                                value={rollNumber}
                                onChange={(e) => setRollNumber(e.target.value)}
                                placeholder="e.g. 2312104"
                                className="w-full bg-carbon-elevated border border-carbon-border rounded-lg px-3 py-1.5 text-carbon-text-primary focus:border-carbon-accent outline-none"
                            />
                        </div>
                        <div>
                            <label className="block text-carbon-text-secondary font-medium mb-1">Course Name / Code</label>
                            <input
                                type="text"
                                value={courseName}
                                onChange={(e) => setCourseName(e.target.value)}
                                placeholder="e.g. CS-102 Data Structures"
                                className="w-full bg-carbon-elevated border border-carbon-border rounded-lg px-3 py-1.5 text-carbon-text-primary focus:border-carbon-accent outline-none"
                            />
                        </div>
                        <div>
                            <label className="block text-carbon-text-secondary font-medium mb-1">Instructor Name (Optional)</label>
                            <input
                                type="text"
                                value={instructorName}
                                onChange={(e) => setInstructorName(e.target.value)}
                                placeholder="e.g. Prof. Ahmed"
                                className="w-full bg-carbon-elevated border border-carbon-border rounded-lg px-3 py-1.5 text-carbon-text-primary focus:border-carbon-accent outline-none"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-carbon-text-secondary font-medium mb-1">Lab Assignment Title</label>
                        <input
                            type="text"
                            value={labTitle}
                            onChange={(e) => setLabTitle(e.target.value)}
                            placeholder="e.g. Lab 04 — Linked List Implementation"
                            className="w-full bg-carbon-elevated border border-carbon-border rounded-lg px-3 py-1.5 text-carbon-text-primary focus:border-carbon-accent outline-none"
                        />
                    </div>

                    <div>
                        <label className="block text-carbon-text-secondary font-medium mb-1">Objective / Notes (Optional)</label>
                        <textarea
                            rows={2}
                            value={objective}
                            onChange={(e) => setObjective(e.target.value)}
                            placeholder="Briefly describe the lab task or approach..."
                            className="w-full bg-carbon-elevated border border-carbon-border rounded-lg px-3 py-1.5 text-carbon-text-primary focus:border-carbon-accent outline-none resize-none"
                        />
                    </div>

                    {/* Open Files Selection & Per-File Input/Output */}
                    <div>
                        <div className="flex items-center justify-between mb-1.5 gap-2 flex-wrap">
                            <label className="text-carbon-text-secondary font-medium">
                                Files &amp; Per-File Output ({selectedTabIds.length}/{tabs.length})
                            </label>
                            <div className="flex items-center gap-3">
                                {includeOutput && tabs.some((t) => selectedTabIds.includes(t.id) && isRunnableTab(t)) && (
                                    <button
                                        type="button"
                                        onClick={handleRunAllSelected}
                                        disabled={isRunningAll}
                                        className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] disabled:opacity-50 transition-colors"
                                    >
                                        {isRunningAll ? 'Running Selected...' : '▶ Run All Selected'}
                                    </button>
                                )}
                                {tabs.length > 1 && (
                                    <button
                                        type="button"
                                        onClick={() => setSelectedTabIds(selectedTabIds.length === tabs.length ? [] : tabs.map((t) => t.id))}
                                        className="text-[11px] text-carbon-accent hover:underline"
                                    >
                                        {selectedTabIds.length === tabs.length ? 'Deselect All' : 'Select All Open Tabs'}
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="max-h-64 overflow-y-auto border border-carbon-border rounded-lg bg-carbon-bg/50 divide-y divide-carbon-border/50">
                            {tabs.map((tab) => {
                                const isChecked = selectedTabIds.includes(tab.id)
                                const entry = fileOutputs[tab.id] || { sampleInput: '', outputText: '', outputError: '' }
                                const hasOutput = Boolean(entry.outputText.trim() || entry.outputError.trim())
                                const isExpanded = !!expandedTabIds[tab.id]
                                const isRunningThis = !!runningTabIds[tab.id]
                                const runnable = isRunnableTab(tab)

                                return (
                                    <div key={tab.id} className="bg-carbon-bg/30">
                                        <div className="flex items-center justify-between px-3 py-2 hover:bg-carbon-elevated/50 gap-2">
                                            <label className="flex items-center gap-2 cursor-pointer min-w-0">
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => toggleTab(tab.id)}
                                                    className="accent-carbon-accent rounded cursor-pointer shrink-0"
                                                />
                                                <span className="font-mono text-carbon-text-primary truncate">{tab.fileName}</span>
                                                <span className="text-[10px] uppercase font-mono text-carbon-text-muted shrink-0">
                                                    {tab.language} &middot; {tab.content.split('\n').length} ln
                                                </span>
                                            </label>

                                            <div className="flex items-center gap-2 shrink-0">
                                                {includeOutput && runnable && (
                                                    <>
                                                        <span
                                                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                                                hasOutput
                                                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                                                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                                            }`}
                                                        >
                                                            {hasOutput ? 'Output Ready' : 'No Output'}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setExpandedTabIds((prev) => ({ ...prev, [tab.id]: !isExpanded }))
                                                            }
                                                            className="text-[11px] text-carbon-accent hover:underline"
                                                        >
                                                            {isExpanded ? 'Hide I/O' : 'Input / Output'}
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>

                                        {includeOutput && runnable && isExpanded && (
                                            <div className="px-3 pb-3 pt-1.5 bg-carbon-bg/60 border-t border-carbon-border/40 space-y-2">
                                                <div className="flex items-end gap-2">
                                                    <div className="flex-1">
                                                        <label className="block text-[10px] uppercase tracking-wider text-carbon-text-muted mb-1">
                                                            Sample Input (stdin, optional)
                                                        </label>
                                                        <textarea
                                                            rows={2}
                                                            value={entry.sampleInput}
                                                            onChange={(e) => updateFileOutput(tab.id, { sampleInput: e.target.value })}
                                                            placeholder="e.g. 25 (values typed into cin / input())"
                                                            className="w-full bg-carbon-surface border border-carbon-border rounded px-2 py-1 text-[11px] font-mono text-carbon-text-primary focus:border-carbon-accent outline-none resize-y"
                                                        />
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => void runAndCaptureTab(tab)}
                                                        disabled={isRunningThis || isRunningAll}
                                                        className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50 shrink-0 transition-colors"
                                                    >
                                                        {isRunningThis ? 'Running...' : '▶ Run & Capture'}
                                                    </button>
                                                </div>

                                                <div>
                                                    <label className="block text-[10px] uppercase tracking-wider text-carbon-text-muted mb-1">
                                                        Execution Output for {tab.fileName} (auto-captured or editable)
                                                    </label>
                                                    <textarea
                                                        rows={3}
                                                        value={
                                                            entry.outputError && !entry.outputText
                                                                ? entry.outputError
                                                                : entry.outputText
                                                        }
                                                        onChange={(e) =>
                                                            updateFileOutput(tab.id, {
                                                                outputText: e.target.value,
                                                                outputError: ''
                                                            })
                                                        }
                                                        placeholder="Click 'Run & Capture' above or paste console output here..."
                                                        className="w-full bg-carbon-surface border border-carbon-border rounded px-2 py-1 text-[11px] font-mono text-carbon-text-primary focus:border-carbon-accent outline-none resize-y"
                                                    />
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    </div>

                    {/* Console Output Toggle */}
                    <label className="flex items-center justify-between p-2.5 rounded-lg border border-carbon-border bg-carbon-bg/40 cursor-pointer">
                        <div>
                            <span className="font-medium text-carbon-text-primary block">Include Per-File Execution Output</span>
                            <span className="text-[11px] text-carbon-text-muted">
                                Attaches each selected file&apos;s recorded or captured console output (and sample inputs) under its code.
                            </span>
                        </div>
                        <input
                            type="checkbox"
                            checked={includeOutput}
                            onChange={(e) => setIncludeOutput(e.target.checked)}
                            className="accent-carbon-accent w-4 h-4 cursor-pointer"
                        />
                    </label>

                    {exportError && (
                        <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300">
                            {exportError}
                        </div>
                    )}

                    {exportedPath && (
                        <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center justify-between gap-2">
                            <span className="truncate">✅ Saved PDF: <strong className="font-mono">{exportedPath}</strong></span>
                            <button
                                onClick={() => window.electronAPI?.showItemInFolder?.(exportedPath)}
                                className="px-2.5 py-1 rounded bg-emerald-600/30 hover:bg-emerald-600/50 text-white shrink-0 text-[11px]"
                            >
                                Show Folder
                            </button>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-5 py-3.5 border-t border-carbon-border bg-carbon-secondary/40 flex items-center justify-between">
                    <span className="text-[11px] text-carbon-text-muted">
                        Ready for academic A4 submission.
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={onClose}
                            className="px-3.5 py-1.5 rounded-lg text-xs text-carbon-text-secondary hover:text-white hover:bg-carbon-elevated transition-colors"
                        >
                            Close
                        </button>
                        <button
                            onClick={handleExportPdf}
                            disabled={isExporting || selectedTabIds.length === 0}
                            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-carbon-accent hover:bg-carbon-accent-hover text-white shadow-md disabled:opacity-50 transition-all"
                        >
                            {isExporting ? 'Generating PDF...' : 'Export Lab Report PDF'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    )
}

export default LabReportModal
