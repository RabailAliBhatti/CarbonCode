import { contextBridge, ipcRenderer } from 'electron'

// ponytail: IPC listener helper — one function instead of 20 identical blocks
function onIpc(channel: string, callback: (...args: any[]) => void) {
    const handler = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => callback(...args)
    ipcRenderer.on(channel, handler)
    return () => ipcRenderer.removeListener(channel, handler)
}

console.log('[Preload] Initializing ContextBridge electronAPI...')
contextBridge.exposeInMainWorld('electronAPI', {
    // File operations
    openFile: () => ipcRenderer.invoke('dialog:open-file'),
    saveFile: (content: string, existingPath?: string, language?: string) =>
        ipcRenderer.invoke('dialog:save-file', content, existingPath, language),
    readFile: (filePath: string) => ipcRenderer.invoke('file:read', filePath),

    // Folder operations
    openFolder: () => ipcRenderer.invoke('dialog:open-folder'),
    openFolderByPath: (folderPath: string) => ipcRenderer.invoke('folder:open-by-path', folderPath),
    readDirectory: (dirPath: string) => ipcRenderer.invoke('file:read-directory', dirPath),
    createFile: (dirPath: string, fileName: string) => ipcRenderer.invoke('fs:create-file', dirPath, fileName),
    createProjectFromTemplate: (payload: {
        templateId: string
        projectName: string
        parentDir: string
        files: Array<{ path: string; content: string }>
        primaryFile: string
    }) => ipcRenderer.invoke('project:create-template', payload),

    // State management
    setDirty: (dirty: boolean) => ipcRenderer.invoke('state:set-dirty', dirty),

    // Compiler operations
    detectCompiler: (customPath?: string) => ipcRenderer.invoke('compiler:detect', customPath),
    browseCompiler: () => ipcRenderer.invoke('compiler:browse'),
    setCustomCompilerPath: (customPath: string) => ipcRenderer.invoke('compiler:set-custom-path', customPath),
    getCompilerInfo: () => ipcRenderer.invoke('compiler:get-info'),
    detectJavaRuntime: (javaHome?: string, javaCompilerPath?: string) =>
        ipcRenderer.invoke('java:detect', javaHome, javaCompilerPath),
    browseJavaCompiler: () => ipcRenderer.invoke('java:browse-compiler'),
    setCustomJavaPath: (customPath: string) => ipcRenderer.invoke('java:set-custom-path', customPath),
    detectPythonRuntime: (customPath?: string) =>
        ipcRenderer.invoke('python:detect', customPath),
    browsePythonInterpreter: () => ipcRenderer.invoke('python:browse'),
    setCustomPythonPath: (customPath: string) => ipcRenderer.invoke('python:set-custom-path', customPath),
    getPythonInfo: () => ipcRenderer.invoke('python:get-info'),

    // Interactive Process
    startProcess: (request: unknown) =>
        ipcRenderer.invoke('process:start', request),
    writeProcess: (data: string) => ipcRenderer.invoke('process:write', data),
    stopProcess: () => ipcRenderer.invoke('process:stop'),
    runTestCasesBatch: (request: {
        language: string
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
    }) => ipcRenderer.invoke('tests:run-batch', request),
    runCppcheckAnalysis: (request: {
        code: string
        language: 'c' | 'cpp'
        filePath?: string | null
        fileName?: string
        standard?: string
    }) => ipcRenderer.invoke('analyzer:run-cppcheck', request),

    // Recent folders
    getDefaultProjectsDir: () => ipcRenderer.invoke('path:get-default-projects-dir'),
    getRecentFolders: () => ipcRenderer.invoke('recent-folders:get'),
    addRecentFolder: (folderPath: string) => ipcRenderer.invoke('recent-folders:add', folderPath),
    removeRecentFolder: (folderPath: string) => ipcRenderer.invoke('recent-folders:remove', folderPath),

    // Process Listeners
    onProcessStdout: (cb: (data: string) => void) => onIpc('process:stdout', cb),
    onProcessStderr: (cb: (data: string) => void) => onIpc('process:stderr', cb),
    onProcessExit: (cb: (code: number) => void) => onIpc('process:exit', cb),

    // Debugger API
    debugStart: (code: string, breakpoints: { line: number }[], language?: 'c' | 'cpp', filePath?: string | null, rootPath?: string | null) =>
        ipcRenderer.invoke('debugger:start', code, breakpoints, language, filePath, rootPath),
    debugEvaluate: (expression: string) =>
        ipcRenderer.invoke('debugger:evaluate', expression),
    debugStop: () => ipcRenderer.invoke('debugger:stop'),
    debugStepOver: () => ipcRenderer.invoke('debugger:step-over'),
    debugStepInto: () => ipcRenderer.invoke('debugger:step-into'),
    debugStepOut: () => ipcRenderer.invoke('debugger:step-out'),
    debugContinue: () => ipcRenderer.invoke('debugger:continue'),
    debugGetState: () => ipcRenderer.invoke('debugger:get-state'),
    debugSetBreakpoint: (file: string, line: number) =>
        ipcRenderer.invoke('debugger:set-breakpoint', file, line),
    debugRemoveBreakpoint: (id: number) =>
        ipcRenderer.invoke('debugger:remove-breakpoint', id),

    // Debugger event listeners
    onDebugStateChanged: (cb: (state: unknown) => void) => onIpc('debugger:state-changed', cb),
    onDebugStdout: (cb: (data: string) => void) => onIpc('debugger:stdout', cb),
    onDebugStderr: (cb: (data: string) => void) => onIpc('debugger:stderr', cb),

    // Dialog operations
    showMessage: (options: Electron.MessageBoxOptions) =>
        ipcRenderer.invoke('dialog:show-message', options),

    // System info & export
    getAuthorName: () => ipcRenderer.invoke('get-author-name'),
    getDeviceStamp: (filePath?: string | null) => ipcRenderer.invoke('system:get-device-stamp', filePath),
    exportLabReportPdf: (payload: {
        htmlContent: string
        suggestedFileName: string
        documentTitle: string
        author: string
        traceToken: string
    }) => ipcRenderer.invoke('export:pdf-lab-report', payload),
    saveWatermarkedPng: (payload: { bytes: Uint8Array; suggestedFileName: string }) =>
        ipcRenderer.invoke('export:save-png', payload),

    // Menu event listeners
    onNewFile: (cb: () => void) => onIpc('menu:new-file', cb),
    onOpenFile: (cb: () => void) => onIpc('menu:open-file', cb),
    onCloseFolder: (cb: () => void) => onIpc('menu:close-folder', cb),
    onSave: (cb: () => void) => onIpc('menu:save', cb),
    onSaveAs: (cb: () => void) => onIpc('menu:save-as', cb),
    onCloseTab: (cb: () => void) => onIpc('menu:close-tab', cb),
    onOpenSettings: (cb: () => void) => onIpc('menu:settings', cb),
    onRun: (cb: () => void) => onIpc('menu:run', cb),
    onStop: (cb: () => void) => onIpc('menu:stop', cb),
    onDebugStart: (cb: () => void) => onIpc('menu:debug-start', cb),
    onDebugStop: (cb: () => void) => onIpc('menu:debug-stop', cb),
    onDebugStepOver: (cb: () => void) => onIpc('menu:debug-step-over', cb),
    onDebugStepInto: (cb: () => void) => onIpc('menu:debug-step-into', cb),
    onDebugStepOut: (cb: () => void) => onIpc('menu:debug-step-out', cb),
    onDebugContinue: (cb: () => void) => onIpc('menu:debug-continue', cb),
    onDebugToggleBreakpoint: (cb: () => void) => onIpc('menu:debug-toggle-breakpoint', cb),

    // Analytics API
    trackEvent: (eventName: string, params?: Record<string, unknown>) => ipcRenderer.invoke('analytics:track', eventName, params),
    setAnalyticsConsent: (consent: boolean) => ipcRenderer.invoke('analytics:set-consent', consent),
    getAnalyticsConsent: () => ipcRenderer.invoke('analytics:get-consent'),
    hasBeenAskedAnalytics: () => ipcRenderer.invoke('analytics:has-been-asked'),
    openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url),
    showItemInFolder: (filePath: string) => ipcRenderer.invoke('shell:show-item-in-folder', filePath),

    // Find in files
    findInFiles: (rootPath: string, query: string, options?: {
        caseSensitive?: boolean
        wholeWord?: boolean
        regex?: boolean
        includePattern?: string
    }) => ipcRenderer.invoke('fs:find-in-files', rootPath, query, options),

    // File watch API
    watchFile: (filePath: string) => ipcRenderer.invoke('file:watch-start', filePath),
    unwatchFile: (filePath: string) => ipcRenderer.invoke('file:watch-stop', filePath),
    onFileChanged: (cb: (filePath: string) => void) => onIpc('file:changed', cb),
    onWorkspaceRefresh: (cb: () => void) => onIpc('workspace:refresh', cb),

    // Session management
    onSessionDiscard: (cb: () => void) => onIpc('session:discard', cb),
    consumeLaunchPaths: () => ipcRenderer.invoke('app:consume-launch-paths'),
    onOpenPaths: (cb: (targets: { files: string[]; folders: string[] }) => void) => onIpc('app:open-paths', cb),

    // Auto-updater API
    checkForUpdates: (manual?: boolean) => ipcRenderer.invoke('updater:check', manual),
    downloadUpdate: (customUrl?: string) => ipcRenderer.invoke('updater:download', customUrl),
    installUpdate: () => ipcRenderer.invoke('updater:install'),
    getUpdateStatus: () => ipcRenderer.invoke('updater:get-status'),
    onUpdateStatus: (cb: (info: any) => void) => onIpc('updater:status-changed', cb)
})
