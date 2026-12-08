/// <reference types="vite/client" />

declare global {
    interface Window {
        electronAPI: {
            openFile: () => Promise<{ filePath: string; content: string } | null>
            saveFile: (content: string, existingPath?: string, language?: string) => Promise<{ filePath: string; success: boolean } | null>
            readFile: (filePath: string) => Promise<string | null>
            openFolder: () => Promise<string | null>
            openFolderByPath: (folderPath: string) => Promise<string | null>
            createProjectFromTemplate: (payload: {
                templateId: string
                projectName: string
                parentDir: string
                files: Array<{ path: string; content: string }>
                primaryFile: string
            }) => Promise<{ success: boolean; projectPath?: string; primaryFilePath?: string | null; error?: string }>
            readDirectory: (dirPath: string) => Promise<Array<{ name: string; path: string; isDirectory: boolean }>>
            createFile: (dirPath: string, fileName: string) => Promise<{ success: boolean; filePath?: string; error?: string }>
            setDirty: (dirty: boolean) => Promise<void>
            detectCompiler: (customPath?: string) => Promise<string | null>
            browseCompiler: () => Promise<string | null>
            setCustomCompilerPath: (customPath: string) => Promise<void>
            getCompilerInfo: () => Promise<{ path: string | null; source: string }>
            detectJavaRuntime: (javaHome?: string, javaCompilerPath?: string) => Promise<{
                language: 'c' | 'cpp' | 'java' | 'python'
                compilerPath: string | null
                runtimePath?: string | null
                source: 'custom' | 'bundled' | 'system' | 'none'
                version?: string
            }>
            browseJavaCompiler: () => Promise<string | null>
            setCustomJavaPath: (customPath: string) => Promise<void>
            detectPythonRuntime: (customPath?: string) => Promise<{
                language: 'c' | 'cpp' | 'java' | 'python'
                compilerPath: string | null
                runtimePath?: string | null
                source: 'custom' | 'bundled' | 'system' | 'none'
                version?: string
            }>
            browsePythonInterpreter: () => Promise<string | null>
            setCustomPythonPath: (customPath: string) => Promise<void>
            getPythonInfo: () => Promise<{ path: string | null; source: string; version?: string }>
            startProcess: (request: {
                language: 'c' | 'cpp' | 'java' | 'python' | 'plaintext'
                code: string
                filePath?: string | null
                rootPath?: string | null
                cppStandard?: string
                cStandard?: string
                runInExternalConsole?: boolean
            }) => Promise<{ success: boolean; error?: string; compileTime?: number }>
            writeProcess: (data: string) => Promise<void>
            stopProcess: () => Promise<void>
            runTestCasesBatch?: (request: {
                language: 'c' | 'cpp' | 'java' | 'python' | 'plaintext'
                code: string
                filePath?: string | null
                rootPath?: string | null
                cppStandard?: string
                cStandard?: string
                testCases: Array<{
                    id: string
                    name: string
                    input: string
                    matchMode?: 'exact' | 'contains' | 'regex' | 'variable'
                    variableCheck?: { expression: string; lineNumber?: number | null }
                }>
                timeoutMs?: number
            }) => Promise<{
                compileSuccess: boolean
                compileError?: string
                compileTimeMs?: number
                results: Array<{
                    id: string
                    stdout: string
                    stderr: string
                    exitCode: number | null
                    timedOut: boolean
                    executionTimeMs: number
                    evaluatedValue?: string
                    evaluationError?: string
                    inspectedLine?: number
                }>
            }>
            runCppcheckAnalysis?: (request: {
                code: string
                language: 'c' | 'cpp'
                filePath?: string | null
                fileName?: string
                standard?: string
            }) => Promise<{
                success: boolean
                diagnostics: Array<{
                    file: string | null
                    line: number
                    column?: number
                    severity: 'error' | 'warning'
                    ruleId: string
                    message: string
                    raw: string
                }>
                toolFound: boolean
                elapsedMs: number
                error?: string
            }>
            getDefaultProjectsDir?: () => Promise<string>
            getRecentFolders: () => Promise<string[]>
            addRecentFolder: (folderPath: string) => Promise<string[]>
            removeRecentFolder: (folderPath: string) => Promise<string[]>
            onProcessStdout: (callback: (data: string) => void) => () => void
            onProcessStderr: (callback: (data: string) => void) => () => void
            onProcessExit: (callback: (code: number) => void) => () => void
            debugStart: (code: string, breakpoints: { line: number }[], language?: 'c' | 'cpp', filePath?: string | null, rootPath?: string | null) => Promise<{ success: boolean; error?: string }>
            debugEvaluate: (expression: string) => Promise<{ success: boolean; value?: string; error?: string }>
            debugStop: () => Promise<void>
            debugStepOver: () => Promise<void>
            debugStepInto: () => Promise<void>
            debugStepOut: () => Promise<void>
            debugContinue: () => Promise<void>
            debugGetState: () => Promise<{
                status: 'idle' | 'running' | 'stopped' | 'exited'
                currentFile?: string
                currentLine?: number
                breakpoints: { id: number; file: string; line: number }[]
                locals: { name: string; value: string; type: string }[]
            }>
            debugSetBreakpoint: (file: string, line: number) => Promise<{ id: number; file: string; line: number } | null>
            debugRemoveBreakpoint: (id: number) => Promise<void>
            onDebugStateChanged: (callback: (state: {
                status: 'idle' | 'running' | 'stopped' | 'exited'
                currentFile?: string
                currentLine?: number
                breakpoints: { id: number; file: string; line: number }[]
                locals: { name: string; value: string; type: string }[]
            }) => void) => () => void
            onDebugStdout: (callback: (data: string) => void) => () => void
            onDebugStderr: (callback: (data: string) => void) => () => void
            showMessage: (options: Electron.MessageBoxOptions) => Promise<Electron.MessageBoxReturnValue>
            getAuthorName: () => Promise<string>
            getDeviceStamp?: (filePath?: string | null) => Promise<{
                username: string
                hostname: string
                fileSavedAt: string | null
            }>
            exportLabReportPdf?: (payload: {
                htmlContent: string
                suggestedFileName: string
                documentTitle: string
                author: string
                traceToken: string
            }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }>
            saveWatermarkedPng?: (payload: {
                bytes: Uint8Array
                suggestedFileName: string
            }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }>
            onNewFile: (callback: () => void) => () => void
            onOpenFile: (callback: () => void) => () => void
            onCloseFolder: (callback: () => void) => () => void
            onSave: (callback: () => void) => () => void
            onSaveAs: (callback: () => void) => () => void
            onCloseTab: (callback: () => void) => () => void
            onOpenSettings: (callback: () => void) => () => void
            onRun: (callback: () => void) => () => void
            onStop: (callback: () => void) => () => void
            onDebugStart: (callback: () => void) => () => void
            onDebugStop: (callback: () => void) => () => void
            onDebugStepOver: (callback: () => void) => () => void
            onDebugStepInto: (callback: () => void) => () => void
            onDebugStepOut: (callback: () => void) => () => void
            onDebugContinue: (callback: () => void) => () => void
            onDebugToggleBreakpoint: (callback: () => void) => () => void
            trackEvent: (eventName: string, params?: Record<string, unknown>) => Promise<void>
            setAnalyticsConsent: (consent: boolean) => Promise<void>
            getAnalyticsConsent: () => Promise<boolean | null>
            hasBeenAskedAnalytics: () => Promise<boolean>
            openExternal: (url: string) => Promise<void>
            showItemInFolder: (filePath: string) => Promise<void>
            watchFile: (filePath: string) => Promise<void>
            unwatchFile: (filePath: string) => Promise<void>
            findInFiles: (rootPath: string, query: string, options?: {
                caseSensitive?: boolean
                wholeWord?: boolean
                regex?: boolean
                includePattern?: string
            }) => Promise<{ results: { file: string; line: number; column: number; matchText: string; lineContent: string }[]; truncated: boolean }>
            onFileChanged: (callback: (filePath: string) => void) => () => void
            onWorkspaceRefresh: (callback: () => void) => () => void
            onSessionDiscard: (callback: () => void) => () => void
            consumeLaunchPaths?: () => Promise<{ files: string[]; folders: string[] }>
            onOpenPaths?: (callback: (targets: { files: string[]; folders: string[] }) => void) => () => void
            checkForUpdates: (manual?: boolean) => Promise<{ status: string; currentVersion: string; newVersion?: string; releaseNotes?: string; downloadUrl?: string; errorMessage?: string; updateRequired?: boolean }>
            downloadUpdate: (customUrl?: string) => Promise<boolean>
            installUpdate: () => Promise<boolean>
            getUpdateStatus: () => Promise<{ status: string; currentVersion: string; newVersion?: string; releaseNotes?: string; downloadUrl?: string; downloadPercent?: number; errorMessage?: string; updateRequired?: boolean }>
            onUpdateStatus: (callback: (info: { status: string; currentVersion: string; newVersion?: string; releaseNotes?: string; downloadUrl?: string; downloadPercent?: number; errorMessage?: string; updateRequired?: boolean }) => void) => () => void
        }
    }
}

export {}
