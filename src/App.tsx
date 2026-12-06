import { useState, useEffect, useCallback, useRef, useMemo, MouseEvent, lazy, Suspense } from 'react'
import type { editor } from 'monaco-editor'
import Toolbar from './components/Toolbar'
import StatusBar from './components/StatusBar'
import WelcomeScreen from './components/WelcomeScreen'
import TabContextMenu from './components/TabContextMenu'
import NavigationRail, { NavItem } from './components/NavigationRail'
import UpdateNotificationToast from './components/UpdateNotificationToast'
import { useFileManager } from './hooks/useFileManager'
import { SupportedLanguage, getLanguageFromFileName } from './types/language'
import { useSettings, CppStandard, CStandard } from './hooks/useSettings'
import { parseCompileErrors } from './utils/parseCompileErrors'
import type { CompileError } from './utils/parseCompileErrors'
import { applyQuickFix } from './utils/errorTranslator'
import type { QuickFixAction } from './utils/errorTranslator'
import { loadProjectSettings } from './utils/loadProjectSettings'
import { addRecentFile } from './utils/recentFiles'
import { formatDocument } from './utils/codeFormatter'

const CodingScreen = lazy(() => import('./components/CodingScreen'))
const FindReplace = lazy(() => import('./components/FindReplace'))
const SearchPanel = lazy(() => import('./components/SearchPanel'))
const SettingsModal = lazy(() => import('./components/SettingsModal'))
const AnalyticsConsentDialog = lazy(() => import('./components/AnalyticsConsentDialog'))
const NewFileDialog = lazy(() => import('./components/NewFileDialog'))
const NewProjectModal = lazy(() =>
    import('./components/NewProjectModal').then((m) => ({ default: m.NewProjectModal }))
)
const KeyboardShortcutsModal = lazy(() => import('./components/KeyboardShortcutsModal'))
const CodeImageModal = lazy(() => import('./components/CodeImageModal'))
const LabReportModal = lazy(() => import('./components/LabReportModal'))

interface DebugState {
    status: 'idle' | 'running' | 'stopped' | 'exited'
    currentFile?: string
    currentLine?: number
    breakpoints: { id: number; file: string; line: number }[]
    locals: { name: string; value: string; type: string }[]
}

interface RuntimeInfo {
    language: SupportedLanguage
    compilerPath: string | null
    runtimePath?: string | null
    source: 'custom' | 'bundled' | 'system' | 'none'
    version?: string
}

// Cap accumulated output to prevent the renderer from running out of memory
// when a program prints in a tight infinite loop.
const MAX_OUTPUT_LENGTH = 500 * 1024 // 500 KB

function appendOutput(existing: string, chunk: string): string {
    const combined = existing + chunk
    if (combined.length <= MAX_OUTPUT_LENGTH) return combined
    const tail = combined.slice(-MAX_OUTPUT_LENGTH)
    return `\n... output truncated to last ${MAX_OUTPUT_LENGTH} characters ...\n` + tail
}

function App() {
    // Settings
    const { settings, updateSetting } = useSettings()
    const [showSettings, setShowSettings] = useState(false)
    const [showAnalyticsConsent, setShowAnalyticsConsent] = useState(false)
    const [showNewFileDialog, setShowNewFileDialog] = useState(false)
    const [showNewProjectModal, setShowNewProjectModal] = useState(false)
    const [newProjectTemplateId, setNewProjectTemplateId] = useState<string | null>(null)

    // Check if we need to show analytics consent on first launch
    useEffect(() => {
        if (settings.analyticsConsent === null) {
            // Show consent dialog on first launch
            setShowAnalyticsConsent(true)
        }
    }, [])

    // File management with tabs
    const fileManager = useFileManager()
    const {
        tabs,
        activeTab,
        activeTabId,
        createNewTab,
        openFile,
        updateTabContent,
        updateTabLanguage,
        markTabSaved,
        closeTab,
        duplicateTab,
        switchToTab,
        hasRecoveryData,
        acceptRecovery,
        dismissRecovery,
        discardAll,
        reloadTabFromDisk
    } = fileManager

    // Tab recovery: prompt user if previous session data exists
    useEffect(() => {
        if (!window.electronAPI) return
        if (hasRecoveryData) {
            const promptRecovery = async () => {
                try {
                    const result = await window.electronAPI.showMessage({
                        type: 'question',
                        buttons: ['Restore', 'Start Fresh'],
                        defaultId: 0,
                        title: 'Tab Recovery',
                        message: 'Previous session tabs were found. Would you like to restore them?'
                    })
                    if (result.response === 0) {
                        acceptRecovery()
                    } else {
                        dismissRecovery()
                    }
                } catch {
                    // Fallback: accept recovery if showMessage is not available
                    acceptRecovery()
                }
            }
            promptRecovery()
        }
    }, [hasRecoveryData, acceptRecovery, dismissRecovery])

    // UI state
    const [currentView, setCurrentView] = useState<'dashboard' | 'editor'>('dashboard')
    const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false)
    const [showCodeImageModal, setShowCodeImageModal] = useState<boolean>(false)
    const [showLabReportModal, setShowLabReportModal] = useState<boolean>(false)
    const [splitActiveTabId, setSplitActiveTabId] = useState<string | null>(null)
    const [showExplorer, setShowExplorer] = useState<boolean>(false)
    const [showFind, setShowFind] = useState<boolean>(false)
    const [showSearch, setShowSearch] = useState<boolean>(false)

    // Author name for new file templates
    const [authorName, setAuthorName] = useState<string>('')

    const [compilerInfo, setCompilerInfo] = useState<string | null>(null)
    const [javaRuntimeInfo, setJavaRuntimeInfo] = useState<RuntimeInfo | null>(null)
    const [pythonRuntimeInfo, setPythonRuntimeInfo] = useState<RuntimeInfo | null>(null)
    const [isDetecting, setIsDetecting] = useState<boolean>(true)
    const [isCompiling, setIsCompiling] = useState<boolean>(false)
    const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false)
    const [compilationResult, setCompilationResult] = useState<{
        success: boolean
        output: string
        error: string
        compileTime?: number
        executionTime?: number
    } | null>(null)
    const [outputsByTab, setOutputsByTab] = useState<Record<string, {
        success: boolean
        output: string
        error: string
        compileTime?: number
        executionTime?: number
    }>>({})
    const [parsedErrors, setParsedErrors] = useState<CompileError[]>([])

    // UI state
    const [outputWidth, setOutputWidth] = useState<number>(settings.outputWidth || 400)
    const [outputHeight, setOutputHeight] = useState<number>(settings.outputHeight || 240)
    const [cursorPosition, setCursorPosition] = useState<{ line: number; column: number }>({ line: 1, column: 1 })
    const [rootPath, setRootPath] = useState<string | null>(null)

    const handleUpdateSetting = useCallback((key: any, value: any) => {
        updateSetting(key, value)
        if (key === 'consoleMode' && value === 'external') {
            setCompilationResult(null)
            setParsedErrors([])
        }
    }, [updateSetting])

    // Apply theme
    useEffect(() => {
        document.documentElement.setAttribute('data-theme', settings.theme)
    }, [settings.theme])

    // Interactive Process State
    const [isRunning, setIsRunning] = useState<boolean>(false)

    // Java debug unsupported state
    const [javaDebugUnsupported, setJavaDebugUnsupported] = useState(false)

    // Debug state
    const [debugState, setDebugState] = useState<DebugState>({
        status: 'idle',
        breakpoints: [],
        locals: []
    })
    const [breakpointsByTab, setBreakpointsByTab] = useState<Record<string, number[]>>({})
    const breakpoints = useMemo(
        () => (activeTabId ? breakpointsByTab[activeTabId] || [] : []),
        [breakpointsByTab, activeTabId]
    )
    const [showDebugPanel, setShowDebugPanel] = useState(false)

    // Track execution start time & active run lifecycle
    const executionStartRef = useRef<number>(0)
    const activeTabRef = useRef(activeTab)
    activeTabRef.current = activeTab
    const runningTabIdRef = useRef<string | null>(null)
    const lastOutputTabIdRef = useRef<string | null>(null)
    const runSequenceRef = useRef<number>(0)
    const outputDismissedRef = useRef<boolean>(false)

    // Sync latest compilation/execution output into per-tab history for multi-file Lab PDF exports
    useEffect(() => {
        const targetId = lastOutputTabIdRef.current
        if (!compilationResult || !targetId) return
        setOutputsByTab(prev => ({
            ...prev,
            [targetId]: compilationResult
        }))
    }, [compilationResult])

    // High-performance stream buffer for stdout/stderr to prevent UI freeze on high throughput
    const pendingStdoutRef = useRef<string>('')
    const pendingStderrRef = useRef<string>('')
    const outputRafIdRef = useRef<number | null>(null)

    const flushOutputBuffer = useCallback(() => {
        if (outputRafIdRef.current) {
            cancelAnimationFrame(outputRafIdRef.current)
            outputRafIdRef.current = null
        }

        if (outputDismissedRef.current) {
            pendingStdoutRef.current = ''
            pendingStderrRef.current = ''
            return
        }

        const outChunk = pendingStdoutRef.current
        const errChunk = pendingStderrRef.current

        if (!outChunk && !errChunk) return

        pendingStdoutRef.current = ''
        pendingStderrRef.current = ''

        setCompilationResult(prev => {
            let newOut = prev?.output || ''
            let newErr = prev?.error || ''

            if (outChunk) {
                newOut = appendOutput(newOut, outChunk)
            }
            if (errChunk) {
                newErr = appendOutput(newErr, errChunk)
                const currentCode = editorRef.current?.getValue() || activeTabRef.current?.content || undefined
                const parsed = parseCompileErrors(newErr, activeTabRef.current?.filePath || activeTabRef.current?.fileName || undefined, currentCode)
                if (parsed.length > 0) {
                    setParsedErrors(parsed)
                }
            }

            return {
                success: prev?.success ?? true,
                output: newOut,
                error: newErr,
                compileTime: prev?.compileTime,
                executionTime: prev?.executionTime
            }
        })
    }, [])

    const scheduleOutputFlush = useCallback(() => {
        if (outputDismissedRef.current) return
        if (!outputRafIdRef.current) {
            outputRafIdRef.current = requestAnimationFrame(flushOutputBuffer)
        }
    }, [flushOutputBuffer])

    const destroyRunningOutput = useCallback(() => {
        runSequenceRef.current += 1
        outputDismissedRef.current = true
        runningTabIdRef.current = null
        pendingStdoutRef.current = ''
        pendingStderrRef.current = ''
        if (outputRafIdRef.current) {
            cancelAnimationFrame(outputRafIdRef.current)
            outputRafIdRef.current = null
        }
        window.electronAPI?.stopProcess?.().catch?.(() => { })
        setIsCompiling(false)
        setIsRunning(false)
        setCompilationResult(null)
        setParsedErrors([])
    }, [])

    // Sync Dashboard/Editor View and destroy lingering output when all tabs close
    useEffect(() => {
        if (tabs.length === 0) {
            destroyRunningOutput()
            setCurrentView('dashboard')
        }
    }, [tabs.length, destroyRunningOutput])

    // Listeners for process output
    useEffect(() => {
        if (!window.electronAPI) return

        const cleanStdout = window.electronAPI.onProcessStdout((data) => {
            if (outputDismissedRef.current) return
            pendingStdoutRef.current += data
            scheduleOutputFlush()
        })

        const cleanStderr = window.electronAPI.onProcessStderr((data) => {
            if (outputDismissedRef.current) return
            pendingStderrRef.current += data
            scheduleOutputFlush()
        })

        const cleanExit = window.electronAPI.onProcessExit((code) => {
            if (outputDismissedRef.current) {
                pendingStdoutRef.current = ''
                pendingStderrRef.current = ''
                runningTabIdRef.current = null
                setIsRunning(false)
                return
            }
            flushOutputBuffer()
            setIsRunning(false)
            runningTabIdRef.current = null
            const elapsed = Date.now() - executionStartRef.current
            setCompilationResult(prev => {
                if (!prev) return null
                if (code !== 0) {
                    const finalError = (prev.error || '') + `\nProgram exited with code ${code}`
                    const currentCode = editorRef.current?.getValue() || activeTabRef.current?.content || undefined
                    const parsed = parseCompileErrors(finalError, activeTabRef.current?.filePath || activeTabRef.current?.fileName || undefined, currentCode)
                    if (parsed.length > 0) {
                        setParsedErrors(parsed)
                    }
                    return {
                        ...prev,
                        success: false,
                        executionTime: elapsed,
                        error: finalError
                    }
                }
                return {
                    ...prev,
                    success: true,
                    executionTime: elapsed
                }
            })
        })

        return () => {
            if (outputRafIdRef.current) {
                cancelAnimationFrame(outputRafIdRef.current)
                outputRafIdRef.current = null
            }
            cleanStdout?.()
            cleanStderr?.()
            cleanExit?.()
        }
    }, [scheduleOutputFlush, flushOutputBuffer])

    const handleStop = useCallback(async () => {
        await window.electronAPI.stopProcess()
        setIsRunning(false)
    }, [])

    const activeLanguage: SupportedLanguage = activeTab?.language || 'cpp'

    const handleInput = useCallback((data: string) => {
        window.electronAPI.writeProcess(data)
        // Echo input to output for clarity so user sees typed text in terminal
        setCompilationResult(prev => ({
            ...prev!,
            output: appendOutput(prev?.output || '', data)
        }))
    }, [])
    const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
    const [editorInstance, setEditorInstance] = useState<editor.IStandaloneCodeEditor | null>(null)
    const activeRuntimeInfo = activeLanguage === 'python'
        ? (pythonRuntimeInfo?.runtimePath || null)
        : activeLanguage === 'java'
        ? (javaRuntimeInfo?.compilerPath || null)
        : compilerInfo
    const hasActiveRuntime = activeLanguage === 'python'
        ? !!pythonRuntimeInfo?.runtimePath
        : activeLanguage === 'java'
        ? !!javaRuntimeInfo?.compilerPath && !!javaRuntimeInfo?.runtimePath
        : !!compilerInfo

    // Check for compiler and fetch author name on mount
    // Check for compiler and fetch author name on mount concurrently
    useEffect(() => {
        if (!window.electronAPI) return
        let cancelled = false
        let deferredTimer: number | undefined

        const initStartupData = async () => {
            setIsDetecting(true)
            let detectedCompiler: string | null = null
            try {
                const [compiler, name] = await Promise.all([
                    window.electronAPI.detectCompiler(settings.compilerPath || undefined),
                    window.electronAPI.getAuthorName()
                ])
                if (cancelled) return
                detectedCompiler = compiler
                setCompilerInfo(compiler)
                setAuthorName(name)
            } finally {
                if (!cancelled) {
                    setIsDetecting(false)
                }
            }

            // Defer non-C/C++ runtime probing so welcome screen paints without blocking on javac/python subprocesses
            deferredTimer = window.setTimeout(async () => {
                if (cancelled || !window.electronAPI) return
                try {
                    const [javaRuntime, pythonRuntime] = await Promise.all([
                        window.electronAPI.detectJavaRuntime(settings.javaHome || undefined, settings.javaCompilerPath || undefined),
                        window.electronAPI.detectPythonRuntime(settings.pythonPath || undefined)
                    ])
                    if (cancelled) return
                    setJavaRuntimeInfo(javaRuntime)
                    setPythonRuntimeInfo(pythonRuntime)
                    window.electronAPI?.trackEvent?.('toolchain_detected', {
                        cpp_available: !!detectedCompiler ? 'yes' : 'no',
                        cpp_source: detectedCompiler ? (detectedCompiler.includes('mingw') ? 'bundled_mingw' : 'custom_or_system') : 'none',
                        java_available: !!javaRuntime?.compilerPath ? 'yes' : 'no',
                        python_available: !!pythonRuntime?.runtimePath ? 'yes' : 'no'
                    })
                } catch {
                    // Ignore secondary runtime detection errors during startup
                }
            }, 150)
        }

        void initStartupData()
        return () => {
            cancelled = true
            if (deferredTimer !== undefined) {
                window.clearTimeout(deferredTimer)
            }
        }
    }, [settings.compilerPath, settings.javaHome, settings.javaCompilerPath, settings.pythonPath])

    // Silently pre-warm heavy editor & project wizard chunks after first paint
    useEffect(() => {
        const prewarm = () => {
            void import('./components/CodingScreen')
            void import('./components/NewProjectModal')
        }
        const win = window as Window & {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
            cancelIdleCallback?: (id: number) => void
        }
        if (typeof win.requestIdleCallback === 'function') {
            const idleId = win.requestIdleCallback(prewarm, { timeout: 1200 })
            return () => win.cancelIdleCallback?.(idleId)
        }
        const timerId = window.setTimeout(prewarm, 700)
        return () => window.clearTimeout(timerId)
    }, [])

    // Update dirty state in main process
    useEffect(() => {
        if (!window.electronAPI) return
        const hasUnsaved = tabs.some(tab => tab.isDirty)
        window.electronAPI.setDirty(hasUnsaved)
    }, [tabs])

    // Watch files when tabs are opened, unwatch on close
    useEffect(() => {
        if (!window.electronAPI) return
        const filePaths = tabs.filter(t => t.filePath).map(t => t.filePath!)
        // Watch new files
        for (const fp of filePaths) {
            window.electronAPI.watchFile(fp)
        }
        // Cleanup: unwatch all on unmount or when tabs change
        return () => {
            for (const fp of filePaths) {
                window.electronAPI.unwatchFile(fp)
            }
        }
    }, [tabs])

    // Handle external file changes
    const handleFileChanged = useCallback(async (filePath: string) => {
        const tab = tabs.find(t => t.filePath === filePath)
        if (!tab) return

        if (!tab.isDirty) {
            await reloadTabFromDisk(filePath)
            return
        }

        // File is dirty — ask user
        const result = await window.electronAPI.showMessage({
            type: 'warning',
            buttons: ['Reload from disk', 'Keep my changes'],
            defaultId: 1,
            title: 'File Modified Externally',
            message: `This file was modified outside CarbonCode.\n\nReload and lose your unsaved changes, or keep your version?`
        })

        if (result.response === 0) {
            await reloadTabFromDisk(filePath)
        }
    }, [tabs, reloadTabFromDisk])

    // Listen for file change events
    useEffect(() => {
        if (!window.electronAPI) return
        const cleanup = window.electronAPI.onFileChanged(handleFileChanged)
        return () => {
            cleanup?.()
        }
    }, [handleFileChanged])

    // Handle code changes
    const handleCodeChange = useCallback((value: string | undefined) => {
        if (value !== undefined && activeTabId) {
            updateTabContent(activeTabId, value)
        }
    }, [activeTabId, updateTabContent])

    const handleSplitCodeChange = useCallback((value: string | undefined) => {
        if (value !== undefined && splitActiveTabId) {
            updateTabContent(splitActiveTabId, value)
        }
    }, [splitActiveTabId, updateTabContent])

    // Clean up split view if split tab is closed
    useEffect(() => {
        if (splitActiveTabId && !tabs.some(t => t.id === splitActiveTabId)) {
            setSplitActiveTabId(null)
        }
    }, [tabs, splitActiveTabId])

    const handleToggleSplit = useCallback((targetTabId?: string) => {
        if (targetTabId) {
            setSplitActiveTabId(targetTabId)
            return
        }
        setSplitActiveTabId((prev) => {
            if (prev) return null
            const otherTab = tabs.find(t => t.id !== activeTabId)
            return otherTab?.id || activeTabId || null
        })
    }, [tabs, activeTabId])

    // New file handler
    const handleNewFile = useCallback(async () => {
        setShowNewFileDialog(true)
    }, [])

    const handleNewFileSelect = useCallback((language: SupportedLanguage) => {
        setShowNewFileDialog(false)
        createNewTab(language, authorName || undefined)
        setCurrentView('editor')
        if (!rootPath) {
            setShowExplorer(false)
        }
        window.electronAPI?.trackEvent?.('file_created', { language })
    }, [createNewTab, authorName, rootPath])

    const handleOpenFile = useCallback(async () => {
        const file = await window.electronAPI.openFile()
        if (file) {
            openFile(file.filePath, file.content)
            const fileLang = getLanguageFromFileName(file.filePath)
            window.electronAPI?.trackEvent?.('file_opened', { language: fileLang })
            addRecentFile(file.filePath, file.filePath.split(/[\/\\]/).pop() || 'file', fileLang)
            setCurrentView('editor')
            if (!rootPath) {
                setShowExplorer(false)
            }
        }
    }, [openFile, rootPath])

    // New project wizard handlers
    const handleNewProject = useCallback((templateId?: string) => {
        setNewProjectTemplateId(templateId || null)
        setShowNewProjectModal(true)
    }, [])

    // Open specific file by path (from Recent Files card, Explorer, or Definition Navigation)
    const handleOpenFileByPath = useCallback(async (filePath: string, line?: number, column?: number) => {
        const content = await window.electronAPI.readFile(filePath)
        if (content !== null) {
            openFile(filePath, content)
            const fileLang = getLanguageFromFileName(filePath)
            addRecentFile(filePath, filePath.split(/[/\\]/).pop() || 'file', fileLang)
            setCurrentView('editor')
            if (line) {
                setTimeout(() => {
                    if (editorRef.current) {
                        editorRef.current.revealPositionInCenter({ lineNumber: line, column: column || 1 })
                        editorRef.current.setPosition({ lineNumber: line, column: column || 1 })
                        editorRef.current.focus()
                    }
                }, 100)
            }
        }
    }, [openFile])

    const handleOpenLaunchTargets = useCallback(async (targets: { files?: string[]; folders?: string[] }) => {
        const folders = targets?.folders || []
        const files = targets?.files || []
        if (folders.length > 0) {
            const folderPath = folders[0]
            setRootPath(folderPath)
            setShowExplorer(true)
            setCurrentView('editor')
            window.electronAPI?.addRecentFolder?.(folderPath)
            loadProjectSettings(folderPath)
        }
        for (const f of files) {
            await handleOpenFileByPath(f)
        }
    }, [handleOpenFileByPath])

    useEffect(() => {
        if (!window.electronAPI) return
        let cancelled = false

        const openInitialPaths = async () => {
            try {
                const initialTargets = await window.electronAPI.consumeLaunchPaths?.()
                if (!cancelled && initialTargets && (initialTargets.files.length > 0 || initialTargets.folders.length > 0)) {
                    await handleOpenLaunchTargets(initialTargets)
                }
            } catch { }
        }
        void openInitialPaths()

        const cleanupOpenPaths = window.electronAPI.onOpenPaths?.((targets) => {
            void handleOpenLaunchTargets(targets)
        })

        return () => {
            cancelled = true
            cleanupOpenPaths?.()
        }
    }, [handleOpenLaunchTargets])

    const handleProjectCreated = useCallback((projectPath: string, primaryFile: string | null) => {
        setRootPath(projectPath)
        setShowExplorer(true)
        setCurrentView('editor')
        window.electronAPI.addRecentFolder(projectPath)
        loadProjectSettings(projectPath)
        if (primaryFile) {
            handleOpenFileByPath(primaryFile)
        }
    }, [handleOpenFileByPath])

    // Open folder handler
    const handleOpenFolder = useCallback(async () => {
        const path = await window.electronAPI.openFolder()
        if (path) {
            setRootPath(path)
            setShowExplorer(true)
            setCurrentView('editor')
            // Save to recent folders (fire and forget)
            window.electronAPI.addRecentFolder(path)
        }
    }, [])

    // Close folder handler
    const handleCloseFolder = useCallback(() => {
        setRootPath(null)
        setShowExplorer(false)
        if (tabs.length === 0) {
            setCurrentView('dashboard')
        }
    }, [tabs.length])

    // Open a recent folder by path
    const handleOpenRecentFolder = useCallback(async (folderPath: string) => {
        const path = await window.electronAPI.openFolderByPath(folderPath)
        if (path) {
            setRootPath(path)
            setShowExplorer(true)
            setCurrentView('editor')
            window.electronAPI.addRecentFolder(path)
            // Load .carboncode project settings
            loadProjectSettings(path).then(projectSettings => {
                if (projectSettings?.cStandard) updateSetting('cStandard', projectSettings.cStandard as CStandard)
                if (projectSettings?.cppStandard) updateSetting('cppStandard', projectSettings.cppStandard as CppStandard)
                if (projectSettings?.compilerPath) updateSetting('compilerPath', projectSettings.compilerPath)
            })
        }
    }, [updateSetting])

    // Debug handlers — ponytail: 5 identical wrappers → one-liners
    const handleDebugStart = useCallback(async () => {
        if (!activeTab) return
        setShowDebugPanel(true)
        if (activeTab.language === 'java' || activeTab.language === 'python' || activeTab.language === 'plaintext') {
            setJavaDebugUnsupported(true)
            return
        }
        setJavaDebugUnsupported(false)
        const code = editorRef.current?.getValue() || activeTab.content
        const bpArray = breakpoints.map(line => ({ line }))
        const debugLang = (activeTab.language === 'c' ? 'c' : 'cpp') as 'c' | 'cpp'
        const result = await window.electronAPI.debugStart(code, bpArray, debugLang, activeTab.filePath, rootPath)
        if (result.success) {
            setCompilationResult(null)
            window.electronAPI?.trackEvent?.('debug_started', { language: activeLanguage })
        } else {
            setCompilationResult({
                success: false,
                output: '',
                error: result.error || 'Failed to start debugging'
            })
        }
    }, [activeTab, breakpoints, activeLanguage, rootPath])
    const handleDebugStop = useCallback(async () => { await window.electronAPI.debugStop() }, [])
    const handleDebugStepOver = useCallback(async () => { await window.electronAPI.debugStepOver() }, [])
    const handleDebugStepInto = useCallback(async () => { await window.electronAPI.debugStepInto() }, [])
    const handleDebugStepOut = useCallback(async () => { await window.electronAPI.debugStepOut() }, [])
    const handleDebugContinue = useCallback(async () => { await window.electronAPI.debugContinue() }, [])

    const toggleBreakpointAt = useCallback((line: number) => {
        if (!activeTabId) return
        setBreakpointsByTab(prev => {
            const current = prev[activeTabId] || []
            const next = current.includes(line) ? current.filter(l => l !== line) : [...current, line]
            return { ...prev, [activeTabId]: next }
        })
    }, [activeTabId])

    const handleToggleBreakpoint = useCallback(() => {
        const position = editorRef.current?.getPosition()
        if (position) toggleBreakpointAt(position.lineNumber)
    }, [toggleBreakpointAt])

    // Gutter click toggles a breakpoint (like Dev-C++ / VS Code)
    const toggleBreakpointAtRef = useRef(toggleBreakpointAt)
    toggleBreakpointAtRef.current = toggleBreakpointAt
    useEffect(() => {
        if (!editorInstance) return
        editorInstance.updateOptions({ glyphMargin: true })
        const sub = editorInstance.onMouseDown((e: any) => {
            // 2 = GUTTER_GLYPH_MARGIN, 3 = GUTTER_LINE_NUMBERS
            const t = e.target?.type
            if ((t === 2 || t === 3) && e.target.position) {
                toggleBreakpointAtRef.current(e.target.position.lineNumber)
            }
        })
        return () => sub?.dispose()
    }, [editorInstance])

    // Render breakpoint dots and the current paused line
    const debugDecorationsRef = useRef<any>(null)
    useEffect(() => {
        if (!editorInstance) return
        const monacoRange = (line: number) => ({ startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 })
        const decorations: any[] = breakpoints.map(line => ({
            range: monacoRange(line),
            options: { glyphMarginClassName: 'cc-breakpoint-glyph', glyphMarginHoverMessage: { value: 'Breakpoint (click to remove)' } }
        }))
        if (debugState.status === 'stopped' && debugState.currentLine && debugState.currentFile?.includes('debug_main')) {
            decorations.push({
                range: monacoRange(debugState.currentLine),
                options: { isWholeLine: true, className: 'cc-debug-current-line', glyphMarginClassName: 'cc-debug-current-glyph' }
            })
        }
        if (!debugDecorationsRef.current) {
            debugDecorationsRef.current = editorInstance.createDecorationsCollection(decorations)
        } else {
            debugDecorationsRef.current.set(decorations)
        }
    }, [editorInstance, breakpoints, debugState.status, debugState.currentLine, debugState.currentFile])

    // Reset java debug unsupported when switching tabs/languages
    useEffect(() => {
        setJavaDebugUnsupported(false)
    }, [activeTabId, activeTab?.language])

    // Listen for debug state changes
    useEffect(() => {
        if (!window.electronAPI) return
        const cleanup = window.electronAPI.onDebugStateChanged((state) => {
            setDebugState(state)
        })
        return () => {
            cleanup?.()
        }
    }, [])

    // Offline Cppcheck bug & memory leak analysis
    const handleAnalyzeBugs = useCallback(async (
        overrideTab?: typeof activeTab,
        silentWhenClean = false,
        overrideCode?: string
    ) => {
        const target = overrideTab || activeTab
        if (!target || (target.language !== 'c' && target.language !== 'cpp')) return
        if (!window.electronAPI?.runCppcheckAnalysis) return

        const codeToCheck = overrideCode
            ?? ((target.id === activeTabId ? editorRef.current?.getValue() : null) || target.content)

        setIsAnalyzing(true)
        try {
            const standard = target.language === 'c' ? settings.cStandard : settings.cppStandard
            const res = await window.electronAPI.runCppcheckAnalysis({
                code: codeToCheck,
                language: target.language,
                filePath: target.filePath,
                fileName: target.fileName,
                standard
            })

            if (!res.success) {
                if (!silentWhenClean) {
                    setCompilationResult({
                        success: false,
                        output: '',
                        error: res.error || 'Static analysis failed.'
                    })
                }
                return
            }

            const diagErrors: CompileError[] = res.diagnostics.map((d) => ({
                file: d.file,
                line: d.line,
                column: d.column,
                severity: d.severity,
                message: d.message,
                code: d.ruleId,
                raw: d.raw
            }))

            setParsedErrors(diagErrors)

            if (diagErrors.length > 0) {
                setCompilationResult({
                    success: false,
                    output: '',
                    error: diagErrors.map((e) => `Line ${e.line} [${e.code}]: ${e.message}`).join('\n')
                })
            } else if (!silentWhenClean) {
                setCompilationResult({
                    success: true,
                    output: `✅ Cppcheck Static Analysis: 0 bugs, memory leaks, or out-of-bounds errors found (${res.elapsedMs} ms).\n`,
                    error: ''
                })
            }

            window.electronAPI?.trackEvent?.('cppcheck_run', {
                language: target.language,
                issueCount: diagErrors.length
            })
        } finally {
            setIsAnalyzing(false)
        }
    }, [activeTab, activeTabId, settings.cStandard, settings.cppStandard])

    // Save file handler
    const handleSave = useCallback(async (tabId?: string, isAutoSave = false) => {
        const target = tabId ? tabs.find(t => t.id === tabId) : activeTab
        if (!target) return

        // Auto-save must NEVER pop up an interactive Save As dialog for untitled files
        if (isAutoSave && !target.filePath) return

        // Read live Monaco buffer only when saving the active tab; otherwise use stored content.
        let contentToSave = (tabId === undefined || tabId === activeTabId)
            ? (editorRef.current?.getValue() || target.content)
            : target.content

        // Format on save if enabled (skip during auto-save while compiling/running to avoid mutating running buffer)
        if (settings.formatOnSave && target.language && (!isAutoSave || (!isCompiling && !isRunning))) {
            const formatted = formatDocument(contentToSave, target.language, settings.tabSize)
            if (formatted !== contentToSave) {
                contentToSave = formatted
                if (tabId === undefined || tabId === activeTabId) {
                    if (editorRef.current) {
                        editorRef.current.setValue(formatted)
                    }
                }
                updateTabContent(target.id, formatted)
            }
        }

        if (!target.filePath) {
            // Save As (explicit user-requested save on untitled tab)
            const result = await window.electronAPI.saveFile(contentToSave, undefined, target.language)
            if (result && result.success) {
                markTabSaved(target.id, result.filePath)
                addRecentFile(result.filePath, result.filePath.split(/[/\\]/).pop() || target.fileName, target.language)
            }
        } else {
            // Save to existing path
            const result = await window.electronAPI.saveFile(contentToSave, target.filePath, target.language)
            if (result && result.success) {
                markTabSaved(target.id, target.filePath)
                addRecentFile(target.filePath, target.filePath.split(/[/\\]/).pop() || target.fileName, target.language)
                window.electronAPI?.trackEvent?.('file_saved', { language: target.language })
            }
        }

        if (settings.analyzeOnSave && !isAutoSave && (target.language === 'c' || target.language === 'cpp')) {
            void handleAnalyzeBugs(target, true, contentToSave)
        }
    }, [activeTab, activeTabId, tabs, markTabSaved, settings.formatOnSave, settings.analyzeOnSave, settings.tabSize, updateTabContent, isCompiling, isRunning, handleAnalyzeBugs])

    // Auto-save with debounce (only saves tabs that already exist on disk, pauses during compilation/execution)
    useEffect(() => {
        if (!settings.autoSave || !activeTab?.isDirty || !activeTab?.filePath || isCompiling || isRunning) return

        const timer = setTimeout(() => {
            handleSave(undefined, true)
        }, 2000)

        return () => clearTimeout(timer)
    }, [settings.autoSave, activeTab?.isDirty, activeTab?.filePath, activeTab?.content, handleSave, isCompiling, isRunning])

    // Save As handler
    const handleSaveAs = useCallback(async (tabId?: string) => {
        const target = tabId ? tabs.find(t => t.id === tabId) : activeTab
        if (!target) return
        const currentCode = (tabId === undefined || tabId === activeTabId)
            ? (editorRef.current?.getValue() || target.content)
            : target.content
        const result = await window.electronAPI.saveFile(currentCode, undefined, target.language)
        if (result && result.filePath) {
            markTabSaved(target.id, result.filePath)
            addRecentFile(result.filePath, result.filePath.split(/[/\\]/).pop() || target.fileName, target.language)
        }
    }, [activeTab, activeTabId, tabs, markTabSaved])

    // Run compilation handler
    const handleRun = useCallback(async () => {
        if (!activeTab) return

        if (isDetecting) {
            setCompilationResult({
                success: false,
                output: '',
                error: 'Detecting compilers, please wait...'
            })
            return
        }

        if (activeLanguage === 'plaintext') {
            return
        }

        if (!hasActiveRuntime) {
            setCompilationResult({
                success: false,
                output: '',
                error: activeLanguage === 'python'
                    ? 'No Python interpreter detected!\n\nPlease install Python from https://www.python.org or configure the interpreter path in Settings.'
                    : activeLanguage === 'java'
                    ? 'No Java JDK detected!\n\nInstall a JDK with javac, set JAVA_HOME, or configure Java in Settings.'
                    : activeLanguage === 'c'
                        ? 'No C compiler detected!\n\nPlease install a C compiler (gcc) and restart the application.'
                        : 'No C++ compiler detected!\n\nPlease install a C++ compiler and restart the application.'
            })
            return
        }

        // If already running, stop first? Or prevent run.
        if (isRunning) {
            // Use stop handler logic
            await window.electronAPI.stopProcess()
            // Wait a bit?
        }

        setIsCompiling(true)
        setCompilationResult(null)
        setParsedErrors([])
        const currentRunSeq = ++runSequenceRef.current
        outputDismissedRef.current = false
        runningTabIdRef.current = activeTab.id
        lastOutputTabIdRef.current = activeTab.id
        // Welcome screen logic handled by effect, but we can ensure it's hidden if running (should already be)

        const currentCode = editorRef.current?.getValue() || activeTab.content
        const lineCount = currentCode.split('\n').length

        // Track analytics - code compiled
        window.electronAPI?.trackEvent?.('code_compiled', { language: activeLanguage, lineCount })

        // Use new interactive process API
        const startResult = await window.electronAPI.startProcess({
            language: activeLanguage,
            code: currentCode,
            filePath: activeTab.filePath,
            rootPath,
            cppStandard: settings.cppStandard,
            cStandard: settings.cStandard,
            runInExternalConsole: settings.consoleMode === 'external'
        })

        if (runSequenceRef.current !== currentRunSeq) {
            // File/output was closed while compiling
            window.electronAPI?.stopProcess?.().catch?.(() => { })
            setIsCompiling(false)
            return
        }

        setIsCompiling(false)

        if (startResult.success) {
            executionStartRef.current = Date.now()
            setIsRunning(true)
            // Track analytics - code run successfully
            window.electronAPI?.trackEvent?.('code_run', { 
                language: activeLanguage, 
                lineCount,
                consoleMode: settings.consoleMode || 'integrated'
            })
            setCompilationResult({
                success: true,
                output: '',
                error: '',
                compileTime: startResult.compileTime
            })
            setParsedErrors([])
        } else {
            // Parse errors for clickable display
            const parsed = parseCompileErrors(startResult.error || '', activeTab?.filePath || activeTab?.fileName || undefined, currentCode)
            setParsedErrors(parsed)
            // Track analytics - code run error
            window.electronAPI?.trackEvent?.('code_run_error', { language: activeLanguage, lineCount, errorMessage: startResult.error || 'Unknown error' })
            setCompilationResult({
                success: false,
                output: '',
                error: startResult.error || 'Unknown error',
                compileTime: startResult.compileTime
            })
        }

    }, [activeTab, settings.cppStandard, settings.cStandard, settings.consoleMode, hasActiveRuntime, activeLanguage, isRunning, isDetecting])

    // Close a tab, prompting the user to save if dirty. Returns true if the tab
    // was closed (or the user chose Don't Save), false if the user cancelled.
    const closeWithPrompt = useCallback(async (tabId: string): Promise<boolean> => {
        const tab = tabs.find(t => t.id === tabId)

        if (tab?.isDirty) {
            const result = await window.electronAPI.showMessage({
                type: 'warning',
                buttons: ['Save', "Don't Save", 'Cancel'],
                defaultId: 0,
                cancelId: 2,
                title: 'Unsaved Changes',
                message: `Do you want to save changes to ${tab.fileName}?`
            })

            if (result.response === 2) {
                // Cancel
                return false
            }
            if (result.response === 0) {
                // Save first
                const currentCode = (tabId === activeTabId)
                    ? (editorRef.current?.getValue() || tab.content)
                    : tab.content
                const saveResult = await window.electronAPI.saveFile(currentCode, tab.filePath || undefined, tab.language)
                if (saveResult) {
                    markTabSaved(tabId, saveResult.filePath)
                }
            }
            // response === 1 ("Don't Save") falls through
        }
        if (tabId === activeTabId || tabId === runningTabIdRef.current || tabs.length <= 1) {
            destroyRunningOutput()
        }
        setOutputsByTab(prev => {
            if (!prev[tabId]) return prev
            const next = { ...prev }
            delete next[tabId]
            return next
        })
        await closeTab(tabId)
        return true
    }, [tabs, activeTabId, markTabSaved, closeTab, destroyRunningOutput])

    // Tab close handler (preserves the (tabId, MouseEvent) signature used by TabBar)
    const handleTabClose = useCallback(async (tabId: string, e?: MouseEvent) => {
        e?.stopPropagation?.()
        await closeWithPrompt(tabId)
    }, [closeWithPrompt])

    const handleRunRef = useRef(handleRun)
    handleRunRef.current = handleRun
    const handleStopRef = useRef(handleStop)
    handleStopRef.current = handleStop
    const handleDebugStartRef = useRef(handleDebugStart)
    handleDebugStartRef.current = handleDebugStart
    const handleDebugStopRef = useRef(handleDebugStop)
    handleDebugStopRef.current = handleDebugStop
    const handleDebugStepOverRef = useRef(handleDebugStepOver)
    handleDebugStepOverRef.current = handleDebugStepOver
    const handleDebugStepIntoRef = useRef(handleDebugStepInto)
    handleDebugStepIntoRef.current = handleDebugStepInto
    const handleDebugStepOutRef = useRef(handleDebugStepOut)
    handleDebugStepOutRef.current = handleDebugStepOut
    const handleDebugContinueRef = useRef(handleDebugContinue)
    handleDebugContinueRef.current = handleDebugContinue
    const handleToggleBreakpointRef = useRef(handleToggleBreakpoint)
    handleToggleBreakpointRef.current = handleToggleBreakpoint
    const closeWithPromptRef = useRef(closeWithPrompt)
    closeWithPromptRef.current = closeWithPrompt
    const activeTabIdRef = useRef(activeTabId)
    activeTabIdRef.current = activeTabId
    const currentViewRef = useRef(currentView)
    currentViewRef.current = currentView
    const tabsRef = useRef(tabs)
    tabsRef.current = tabs

    // Register menu event listeners
    useEffect(() => {
        if (!window.electronAPI) return
        const cleanupNewFile = window.electronAPI.onNewFile(handleNewFile)
        const cleanupOpenFile = window.electronAPI.onOpenFile(handleOpenFile)
        const cleanupCloseFolder = window.electronAPI.onCloseFolder(handleCloseFolder)
        const cleanupSave = window.electronAPI.onSave(handleSave)
        const cleanupSaveAs = window.electronAPI.onSaveAs(handleSaveAs)
        const cleanupCloseTab = window.electronAPI.onCloseTab(() => {
            if (activeTabIdRef.current) closeWithPromptRef.current(activeTabIdRef.current)
        })
        const cleanupSettings = window.electronAPI.onOpenSettings(() => {
            setShowSettings(true)
        })
        const cleanupRun = window.electronAPI.onRun(() => handleRunRef.current())
        const cleanupStop = window.electronAPI.onStop(handleStop)

        // Debug menu listeners
        const cleanupDebugStart = window.electronAPI.onDebugStart(handleDebugStart)
        const cleanupDebugStop = window.electronAPI.onDebugStop(handleDebugStop)
        const cleanupDebugStepOver = window.electronAPI.onDebugStepOver(handleDebugStepOver)
        const cleanupDebugStepInto = window.electronAPI.onDebugStepInto(handleDebugStepInto)
        const cleanupDebugStepOut = window.electronAPI.onDebugStepOut(handleDebugStepOut)
        const cleanupDebugContinue = window.electronAPI.onDebugContinue(handleDebugContinue)
        const cleanupDebugToggleBp = window.electronAPI.onDebugToggleBreakpoint(handleToggleBreakpoint)

        // Session discard listener (Don't Save on close)
        const cleanupSessionDiscard = window.electronAPI.onSessionDiscard(() => {
            discardAll()
        })

        return () => {
            cleanupNewFile?.()
            cleanupOpenFile?.()
            cleanupCloseFolder?.()
            cleanupSave?.()
            cleanupSaveAs?.()
            cleanupCloseTab?.()
            cleanupSettings?.()
            cleanupRun?.()
            cleanupStop?.()
            cleanupDebugStart?.()
            cleanupDebugStop?.()
            cleanupDebugStepOver?.()
            cleanupDebugStepInto?.()
            cleanupDebugStepOut?.()
            cleanupDebugContinue?.()
            cleanupDebugToggleBp?.()
            cleanupSessionDiscard?.()
        }
    }, [handleNewFile, handleOpenFile, handleCloseFolder, handleSave, handleSaveAs, handleStop, handleDebugStart, handleDebugStop, handleDebugStepOver, handleDebugStepInto, handleDebugStepOut, handleDebugContinue, handleToggleBreakpoint, discardAll])

    // Tab context menu state
    const [tabMenu, setTabMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)
    const closeTabMenu = useCallback(() => setTabMenu(null), [])

    const handleTabContextMenu = useCallback((tabId: string, x: number, y: number) => {
        setTabMenu({ tabId, x, y })
    }, [])

    const handleCloseOthers = useCallback(async (tabId: string) => {
        const others = tabs.filter(t => t.id !== tabId)
        for (const t of others) {
            const ok = await closeWithPrompt(t.id)
            if (!ok) break
        }
    }, [tabs, closeWithPrompt])

    const handleCloseAllFromMenu = useCallback(async () => {
        for (const t of [...tabs]) {
            const ok = await closeWithPrompt(t.id)
            if (!ok) break
        }
    }, [tabs, closeWithPrompt])

    const handleCloseSaved = useCallback(() => {
        for (const t of tabs.filter(t => !t.isDirty)) {
            closeTab(t.id)
        }
    }, [tabs, closeTab])

    const handleRevealInExplorer = useCallback((tabId: string) => {
        const tab = tabs.find(t => t.id === tabId)
        if (tab?.filePath) {
            void window.electronAPI.showItemInFolder(tab.filePath)
        }
    }, [tabs])

    const handleCopyPath = useCallback((tabId: string) => {
        const tab = tabs.find(t => t.id === tabId)
        if (tab?.filePath) {
            void navigator.clipboard.writeText(tab.filePath)
        }
    }, [tabs])

    const handleCopyFileName = useCallback((tabId: string) => {
        const tab = tabs.find(t => t.id === tabId)
        if (tab) {
            void navigator.clipboard.writeText(tab.fileName)
        }
    }, [tabs])

    const handleDuplicateFromMenu = useCallback((tabId: string) => {
        duplicateTab(tabId)
    }, [duplicateTab])

    // Shared navigation helper for error-clicks and search-result-clicks
    const pathsEqual = useCallback((a: string, b: string) => {
        return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
    }, [])

    const handleLocationClick = useCallback(async (file: string | null, line: number, column?: number) => {
        // If file is null/undefined or points to active tab or temporary compilation target, jump directly
        const isCurrentTabTarget = !file ||
            (activeTab && (
                (activeTab.filePath && pathsEqual(activeTab.filePath, file)) ||
                file === activeTab.fileName ||
                file.includes('carboncode-') ||
                file === 'main.cpp' || file === 'main.c' || file === 'main.py' ||
                file.endsWith('/main.cpp') || file.endsWith('\\main.cpp') ||
                file.endsWith('/main.c') || file.endsWith('\\main.c') ||
                file.endsWith('/main.py') || file.endsWith('\\main.py') ||
                file.endsWith('/' + activeTab.fileName) || file.endsWith('\\' + activeTab.fileName)
            ))

        if (isCurrentTabTarget) {
            if (editorRef.current) {
                editorRef.current.revealLineInCenter(line)
                editorRef.current.setPosition({ lineNumber: line, column: column ?? 1 })
                editorRef.current.focus()
            }
            return
        }

        const existing = tabs.find(t => t.filePath && pathsEqual(t.filePath, file))
        if (existing) {
            switchToTab(existing.id)
        } else {
            const content = await window.electronAPI.readFile(file)
            if (content !== null) {
                openFile(file, content)
            } else {
                // If temporary file no longer exists on disk, navigate inside the current editor
                if (editorRef.current) {
                    editorRef.current.revealLineInCenter(line)
                    editorRef.current.setPosition({ lineNumber: line, column: column ?? 1 })
                    editorRef.current.focus()
                }
                return
            }
        }
        // Small delay to let React render the tab switch
        setTimeout(() => {
            if (!editorRef.current) return
            editorRef.current.revealLineInCenter(line)
            editorRef.current.setPosition({ lineNumber: line, column: column ?? 1 })
            editorRef.current.focus()
        }, 50)
    }, [tabs, activeTab, switchToTab, openFile, pathsEqual])

    // Apply 1-click Quick Fix from Human-Readable Error Translator
    const handleApplyQuickFix = useCallback((action: QuickFixAction) => {
        if (action.type === 'set_standard' && action.recommendedStandard) {
            updateSetting('cppStandard', action.recommendedStandard as any)
            return
        }

        if (!activeTabId) return
        const currentTab = tabs.find(t => t.id === activeTabId)
        if (!currentTab) return

        const currentCode = editorRef.current?.getValue() || currentTab.content
        const fixResult = applyQuickFix(action, currentCode)

        if (fixResult.newCode !== undefined) {
            if (editorRef.current) {
                editorRef.current.setValue(fixResult.newCode)
                if (action.targetLine) {
                    editorRef.current.revealLineInCenter(action.targetLine)
                    editorRef.current.setPosition({ lineNumber: action.targetLine, column: 1 })
                    editorRef.current.focus()
                }
            }
            updateTabContent(activeTabId, fixResult.newCode)
        }
    }, [activeTabId, tabs, updateSetting, updateTabContent])

    // Global keyboard shortcuts
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // F1 - Open Help & Shortcuts Cheatsheet
            if (e.key === 'F1' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                setShowShortcutsModal(true)
                return
            }
            // Ctrl+Alt+S / Cmd+Alt+S - Share / Export Code Snippet Card
            if ((e.ctrlKey || e.metaKey) && e.altKey && (e.key === 's' || e.key === 'S')) {
                e.preventDefault()
                setShowCodeImageModal(true)
                return
            }
            // F5 - Run code (no modifiers)
            if (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleRunRef.current()
                return
            }
            // Shift+F5 - Stop execution
            if (e.key === 'F5' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleStopRef.current()
                return
            }
            // Ctrl+F5 - Start debugging
            if (e.key === 'F5' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleDebugStartRef.current()
                return
            }
            // Ctrl+Shift+F5 - Stop debugging
            if (e.key === 'F5' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleDebugStopRef.current()
                return
            }
            // F8 - Debug continue
            if (e.key === 'F8' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleDebugContinueRef.current()
                return
            }
            // F9 - Toggle breakpoint
            if (e.key === 'F9' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleToggleBreakpointRef.current()
                return
            }
            // F10 - Debug step over
            if (e.key === 'F10' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleDebugStepOverRef.current()
                return
            }
            // F11 - Debug step into
            if (e.key === 'F11' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleDebugStepIntoRef.current()
                return
            }
            // Shift+F11 - Debug step out
            if (e.key === 'F11' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                handleDebugStepOutRef.current()
                return
            }
            // Ctrl+W - Close active tab
            if (e.ctrlKey && (e.key === 'w' || e.key === 'W')) {
                e.preventDefault()
                if (activeTabIdRef.current) {
                    closeWithPromptRef.current(activeTabIdRef.current)
                }
                return
            }
            // Ctrl+, - Open Settings
            if (e.ctrlKey && e.key === ',') {
                e.preventDefault()
                setShowSettings(true)
                return
            }
            // Ctrl+B - Toggle explorer
            if (e.ctrlKey && (e.key === 'b' || e.key === 'B')) {
                e.preventDefault()
                setShowExplorer(prev => !prev)
                return
            }
            // Ctrl+F or Ctrl+H - Find/Replace
            if (e.ctrlKey && !e.shiftKey && (e.key === 'f' || e.key === 'F' || e.key === 'h' || e.key === 'H')) {
                e.preventDefault()
                setShowFind(true)
                return
            }
            // Ctrl+Shift+N - New Project Wizard
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'n' || e.key === 'N')) {
                e.preventDefault()
                setShowNewProjectModal(true)
                return
            }
            // Ctrl+Shift+F - Search in files
            if (e.ctrlKey && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
                e.preventDefault()
                if (currentViewRef.current === 'dashboard') {
                    if (tabsRef.current.length === 0) {
                        createNewTab('cpp', authorName || undefined)
                    }
                    setCurrentView('editor')
                }
                setShowSearch(prev => !prev)
                return
            }
            // Escape - Close dialogs
            if (e.key === 'Escape') {
                setShowFind(false)
                setShowSearch(false)
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [createNewTab, authorName])

    // Start coding (dismiss welcome screen, create first tab if none)
    const handleStartCoding = useCallback(() => {
        if (tabs.length === 0) {
            createNewTab('cpp', authorName || undefined)
        }
        setCurrentView('editor')
        if (!rootPath) {
            setShowExplorer(false)
        }
    }, [tabs.length, createNewTab, authorName, rootPath])

    // Navigation rail item select handler
    const handleNavSelect = useCallback((item: NavItem) => {
        if (item === 'home') {
            setCurrentView('dashboard')
        } else if (item === 'editor') {
            if (tabs.length === 0) {
                createNewTab('cpp', authorName || undefined)
            }
            setCurrentView('editor')
        } else if (item === 'files') {
            if (currentView === 'dashboard') {
                if (tabs.length === 0) {
                    createNewTab('cpp', authorName || undefined)
                }
                setCurrentView('editor')
                setShowExplorer(true)
            } else {
                setShowExplorer(prev => !prev)
            }
        } else if (item === 'search') {
            if (currentView === 'dashboard') {
                if (tabs.length === 0) {
                    createNewTab('cpp', authorName || undefined)
                }
                setCurrentView('editor')
            }
            setShowSearch(prev => !prev)
        } else if (item === 'debug') {
            // Toggle the debug panel instead of silently launching GDB
            if (currentView === 'dashboard') {
                if (tabs.length === 0) {
                    createNewTab('cpp', authorName || undefined)
                }
                setCurrentView('editor')
                setShowDebugPanel(true)
            } else {
                setShowDebugPanel(prev => !prev)
            }
        } else if (item === 'settings') {
            setShowSettings(true)
        }
    }, [currentView, tabs.length, createNewTab, authorName])

    return (
        <div className="h-screen w-screen flex flex-col bg-carbon-bg text-carbon-text-primary overflow-hidden select-none">
            {/* Top Unified Command Bar (from Dashboard Design New.png and Coding Screen.png) */}
            <Toolbar
                language={activeLanguage}
                onLanguageChange={(lang) => {
                    if (activeTabId) {
                        updateTabLanguage(activeTabId, lang)
                    }
                }}
                cppStandard={settings.cppStandard}
                onCppStandardChange={(std) => updateSetting('cppStandard', std)}
                cStandard={settings.cStandard}
                onCStandardChange={(std) => updateSetting('cStandard', std)}
                onRun={handleRun}
                onNewFile={handleNewFile}
                onNewProject={handleNewProject}
                onOpenFile={handleOpenFile}
                onSave={handleSave}
                isCompiling={isCompiling}
                hasCompiler={hasActiveRuntime}
                onOpenSettings={() => setShowSettings(true)}
                onOpenHelp={() => setShowShortcutsModal(true)}
                onExportImage={() => setShowCodeImageModal(true)}
                onExportPdf={() => setShowLabReportModal(true)}
                onAnalyzeBugs={() => { void handleAnalyzeBugs() }}
                isAnalyzing={isAnalyzing}
                consoleMode={settings.consoleMode || 'integrated'}
                onConsoleModeChange={(mode) => handleUpdateSetting('consoleMode', mode)}
            />

            {/* Main Application Area: Navigation Rail + Main Workspace */}
            <div className="flex-1 flex min-h-0 min-w-0 relative">
                {/* Left Navigation Rail (expanded in Dashboard, compact in Editor) */}
                <NavigationRail
                    mode={currentView === 'dashboard' ? 'expanded' : 'compact'}
                    activeItem={currentView === 'dashboard' ? 'home' : (showExplorer ? 'files' : (showSearch ? 'search' : (showDebugPanel ? 'debug' : 'editor')))}
                    onSelect={handleNavSelect}
                    theme={settings.theme}
                    onToggleTheme={() => updateSetting('theme', settings.theme === 'dark' ? 'light' : 'dark')}
                />

                {/* Workspace Container */}
                <main className="flex-1 flex min-h-0 min-w-0 relative overflow-hidden">
                    {/* Find & Replace Overlay */}
                    {showFind && currentView === 'editor' && (
                        <Suspense fallback={null}>
                            <FindReplace
                                editor={editorInstance}
                                isVisible={showFind}
                                onClose={() => setShowFind(false)}
                            />
                        </Suspense>
                    )}

                    {/* Search in Files Overlay */}
                    {showSearch && currentView === 'editor' && (
                        <Suspense fallback={null}>
                            <SearchPanel
                                rootPath={rootPath}
                                onResultClick={handleLocationClick}
                                onClose={() => setShowSearch(false)}
                                onOpenFolder={handleOpenFolder}
                            />
                        </Suspense>
                    )}

                    {/* View Switcher: Dashboard or CodingScreen */}
                    {currentView === 'dashboard' ? (
                        <WelcomeScreen
                            compilerInfo={compilerInfo}
                            javaRuntimeInfo={javaRuntimeInfo ? (javaRuntimeInfo.version || javaRuntimeInfo.compilerPath) : null}
                            pythonRuntimeInfo={pythonRuntimeInfo ? (pythonRuntimeInfo.version || pythonRuntimeInfo.runtimePath) : null}
                            language={activeLanguage}
                            cppStandard={settings.cppStandard}
                            cStandard={settings.cStandard}
                            onNewFile={handleNewFile}
                            onOpenFile={handleOpenFile}
                            onOpenFolder={handleOpenFolder}
                            onStartCoding={handleStartCoding}
                            onOpenRecentFolder={handleOpenRecentFolder}
                            onOpenFileByPath={handleOpenFileByPath}
                            onOpenShortcutsModal={() => setShowShortcutsModal(true)}
                            onNewProject={handleNewProject}
                        />
                    ) : (
                        <Suspense fallback={
                            <div className="flex-1 flex items-center justify-center bg-carbon-bg text-carbon-text-secondary text-sm">
                                Loading workspace...
                            </div>
                        }>
                            <CodingScreen
                                tabs={tabs}
                                activeTabId={activeTabId}
                                activeTab={activeTab}
                                onTabClick={switchToTab}
                                onTabClose={handleTabClose}
                                onNewTab={handleNewFile}
                                onContextMenu={handleTabContextMenu}
                                activeLanguage={activeLanguage}
                                onCodeChange={handleCodeChange}
                                onEditorMount={(editor) => {
                                    editorRef.current = editor
                                    setEditorInstance(editor)
                                    editor.onDidChangeCursorPosition((e: any) => {
                                        setCursorPosition({
                                            line: e.position.lineNumber,
                                            column: e.position.column
                                        })
                                    })
                                }}
                                cursorPosition={cursorPosition}
                                settings={settings}
                                onRun={handleRun}
                                onSave={(tabId?: string) => handleSave(tabId)}
                                onSaveAs={() => handleSaveAs()}
                                onCloseTab={() => {
                                    if (activeTabId) closeWithPrompt(activeTabId)
                                }}
                                onOpenSettings={() => setShowSettings(true)}
                                parsedErrors={parsedErrors}
                                showExplorer={showExplorer}
                                onToggleExplorer={() => setShowExplorer(prev => !prev)}
                                rootPath={rootPath}
                                onOpenFolder={handleOpenFolder}
                                onFileSelect={handleOpenFileByPath}
                                onToggleTheme={() => updateSetting('theme', settings.theme === 'dark' ? 'light' : 'dark')}
                                debugState={debugState}
                                showDebugPanel={showDebugPanel}
                                onCloseDebugPanel={() => setShowDebugPanel(false)}
                                breakpointCount={breakpoints.length}
                                javaDebugUnsupported={javaDebugUnsupported}
                                onDebugStart={handleDebugStart}
                                onDebugStop={handleDebugStop}
                                onDebugStepOver={handleDebugStepOver}
                                onDebugStepInto={handleDebugStepInto}
                                onDebugStepOut={handleDebugStepOut}
                                onDebugContinue={handleDebugContinue}
                                onToggleBreakpoint={handleToggleBreakpoint}
                                onToggleSearch={() => setShowSearch(prev => !prev)}
                                compilationResult={compilationResult}
                                isCompiling={isCompiling}
                                isRunning={isRunning}
                                onInput={handleInput}
                                onStop={handleStop}
                                onErrorClick={handleLocationClick}
                                outputWidth={settings.outputWidth || outputWidth}
                                onOutputWidthChange={(w) => {
                                    setOutputWidth(w)
                                    updateSetting('outputWidth', w)
                                }}
                                outputHeight={settings.outputHeight || outputHeight}
                                onOutputHeightChange={(h) => {
                                    setOutputHeight(h)
                                    updateSetting('outputHeight', h)
                                }}
                                onToggleOutputPosition={() => updateSetting('outputPosition', settings.outputPosition === 'bottom' ? 'right' : 'bottom')}
                                onClearOutput={() => setCompilationResult(null)}
                                onUpdateExplorerWidth={(w) => updateSetting('explorerWidth', w)}
                                onUpdateSetting={handleUpdateSetting}
                                onApplyQuickFix={handleApplyQuickFix}
                                splitActiveTabId={splitActiveTabId}
                                onSplitTabChange={setSplitActiveTabId}
                                onToggleSplit={handleToggleSplit}
                                onSplitCodeChange={handleSplitCodeChange}
                            />
                        </Suspense>
                    )}
                </main>
            </div>

            {/* Bottom Status Bar - Shown on Dashboard view per design spec */}
            {currentView === 'dashboard' && (
                <StatusBar
                    filePath={activeTab?.filePath || null}
                    language={activeLanguage}
                    cppStandard={settings.cppStandard}
                    cStandard={settings.cStandard}
                    runtimeInfo={activeRuntimeInfo}
                    isCompiling={isCompiling}
                    compilationResult={compilationResult}
                    cursorPosition={cursorPosition}
                    outputPosition={settings.outputPosition}
                    onToggleOutputPosition={() => updateSetting('outputPosition', settings.outputPosition === 'bottom' ? 'right' : 'bottom')}
                />
            )}

            {/* Context Menu for Tabs */}
            {tabMenu && (() => {
                const menuTab = tabs.find(t => t.id === tabMenu.tabId)
                if (!menuTab) return null
                return (
                    <TabContextMenu
                        x={tabMenu.x}
                        y={tabMenu.y}
                        tab={menuTab}
                        totalTabs={tabs.length}
                        hasSavedTabs={tabs.some(t => !t.isDirty)}
                        onClose={closeTabMenu}
                        onCloseTab={() => handleTabClose(menuTab.id)}
                        onCloseOthers={() => handleCloseOthers(menuTab.id)}
                        onCloseAll={handleCloseAllFromMenu}
                        onCloseSaved={handleCloseSaved}
                        onSave={() => handleSave(menuTab.id)}
                        onSaveAs={() => handleSaveAs(menuTab.id)}
                        onReveal={() => handleRevealInExplorer(menuTab.id)}
                        onCopyPath={() => handleCopyPath(menuTab.id)}
                        onCopyFileName={() => handleCopyFileName(menuTab.id)}
                        onDuplicate={() => handleDuplicateFromMenu(menuTab.id)}
                        onOpenToSide={() => handleToggleSplit(menuTab.id)}
                    />
                )
            })()}

            {/* Settings Modal */}
            {showSettings && (
                <Suspense fallback={null}>
                    <SettingsModal
                        isVisible={showSettings}
                        onClose={() => setShowSettings(false)}
                        settings={settings}
                        onUpdateSetting={handleUpdateSetting}
                    />
                </Suspense>
            )}

            {/* Analytics Consent Dialog */}
            {showAnalyticsConsent && (
                <Suspense fallback={null}>
                    <AnalyticsConsentDialog
                        isOpen={showAnalyticsConsent}
                        onConsent={(consent) => {
                            updateSetting('analyticsConsent', consent)
                            window.electronAPI?.setAnalyticsConsent?.(consent)
                            setShowAnalyticsConsent(false)
                        }}
                    />
                </Suspense>
            )}

            {/* New Project Wizard Modal */}
            {showNewProjectModal && (
                <Suspense fallback={null}>
                    <NewProjectModal
                        isOpen={showNewProjectModal}
                        onClose={() => setShowNewProjectModal(false)}
                        onProjectCreated={handleProjectCreated}
                        initialTemplateId={newProjectTemplateId}
                    />
                </Suspense>
            )}

            {/* New File Dialog */}
            {showNewFileDialog && (
                <Suspense fallback={null}>
                    <NewFileDialog
                        isOpen={showNewFileDialog}
                        onSelect={handleNewFileSelect}
                        onCancel={() => setShowNewFileDialog(false)}
                    />
                </Suspense>
            )}

            {/* Keyboard Shortcuts Modal */}
            {showShortcutsModal && (
                <Suspense fallback={null}>
                    <KeyboardShortcutsModal
                        isOpen={showShortcutsModal}
                        onClose={() => setShowShortcutsModal(false)}
                    />
                </Suspense>
            )}

            {/* 1-Click Carbon-Style Code Image Exporter */}
            {showCodeImageModal && (
                <Suspense fallback={null}>
                    <CodeImageModal
                        isOpen={showCodeImageModal}
                        onClose={() => setShowCodeImageModal(false)}
                        initialCode={(() => {
                            if (editorInstance) {
                                const selection = editorInstance.getSelection()
                                if (selection && !selection.isEmpty()) {
                                    const selected = editorInstance.getModel()?.getValueInRange(selection)
                                    if (selected && selected.trim().length > 0) return selected
                                }
                            }
                            return activeTab?.content || '// No code to export'
                        })()}
                        fileName={activeTab?.fileName || 'Untitled.cpp'}
                        filePath={activeTab?.filePath}
                        language={activeTab?.language || 'cpp'}
                    />
                </Suspense>
            )}

            {/* 1-Click Lab Submission PDF Exporter */}
            {showLabReportModal && (
                <Suspense fallback={null}>
                    <LabReportModal
                        isOpen={showLabReportModal}
                        onClose={() => setShowLabReportModal(false)}
                        tabs={tabs}
                        activeTabId={activeTabId}
                        compilationResult={compilationResult}
                        outputsByTab={outputsByTab}
                        rootPath={rootPath}
                        cppStandard={settings.cppStandard}
                        cStandard={settings.cStandard}
                    />
                </Suspense>
            )}

            {/* In-App Background Update Notification */}
            <UpdateNotificationToast
                onOpenSettings={() => setShowSettings(true)}
            />
        </div>
    )
}

export default App
