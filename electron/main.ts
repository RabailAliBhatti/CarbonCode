import { app, BrowserWindow, Menu, ipcMain, dialog, globalShortcut, shell } from 'electron'
import { join, dirname, basename, isAbsolute } from 'path'
import { readFileSync, writeFileSync, readdirSync, statSync, watch, existsSync, mkdirSync, type FSWatcher } from 'fs'
import { randomUUID } from 'crypto'
import os from 'os'
import { detectCompiler, detectJavaRuntime, detectPython, compileCode, compileCCode, compileJavaCode, startInteractiveProcess, startJavaProcess, startPythonProcess, startExternalConsoleProcess, writeToProcess, killProcess, setCustomCompilerPath, setCustomJavaPath, setCustomPythonPath, hydrateJavaRuntimeCache, hydratePythonRuntimeCache, getCompilerInfo, getPythonInfo, runTestCasesBatch, TestCaseRunRequest, RuntimeInfo, RunRequest } from './compiler'
import { getDebugger, DebugState } from './debugger'
import { runCppcheckAnalysis, AnalyzeRequest } from './analyzer'
import * as analytics from './analytics'
import { initUpdater, isUpdateMandatoryActive } from './updater'
import { extractLaunchTargets, type LaunchTargets } from './launchArgs'

// Set app name BEFORE anything else for Windows taskbar
app.name = 'CarbonCode'
app.setName('CarbonCode')
app.setAppUserModelId('com.rabailalibhatti.carboncode')

// Single-instance lock: forward Explorer/CLI double-clicks to the active window
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
    app.quit()
}

// Store main window reference
let mainWindow: BrowserWindow | null = null
let rendererReadyForPaths = false
const pendingLaunchFiles: string[] = []
const pendingLaunchFolders: string[] = []

function enqueueLaunchTargets(targets: LaunchTargets) {
    for (const f of targets.files) {
        if (!pendingLaunchFiles.includes(f)) pendingLaunchFiles.push(f)
    }
    for (const d of targets.folders) {
        if (!pendingLaunchFolders.includes(d)) pendingLaunchFolders.push(d)
    }
}

function dispatchOrQueueLaunchTargets(targets: LaunchTargets) {
    if (targets.files.length === 0 && targets.folders.length === 0) return
    if (mainWindow && !mainWindow.isDestroyed() && rendererReadyForPaths) {
        mainWindow.webContents.send('app:open-paths', targets)
    } else {
        enqueueLaunchTargets(targets)
    }
}

if (gotSingleInstanceLock) {
    enqueueLaunchTargets(extractLaunchTargets(process.argv, process.cwd(), [app.getAppPath()]))

    app.on('second-instance', (_event, commandLine, workingDirectory) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore()
            mainWindow.show()
            mainWindow.focus()
        }
        const targets = extractLaunchTargets(commandLine, workingDirectory, [app.getAppPath()])
        dispatchOrQueueLaunchTargets(targets)
    })

    app.on('open-file', (event, filePath) => {
        event.preventDefault()
        const targets = extractLaunchTargets(['carboncode', filePath], process.cwd(), [app.getAppPath()])
        dispatchOrQueueLaunchTargets(targets)
    })
}

// Store current file state
let isDirty = false

// File watchers
const fileWatchers = new Map<string, { watcher: FSWatcher; timeout: ReturnType<typeof setTimeout> | null }>()

function createWindow() {
    // Create splash screen with spacious dimensions
    const splash = new BrowserWindow({
        width: 580,
        height: 370,
        frame: false,
        resizable: false,
        alwaysOnTop: true,
        transparent: true,
        hasShadow: false,
        skipTaskbar: true,
        center: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    })
    splash.loadFile(join(__dirname, '../public/splash.html'))

    const preloadPath = join(__dirname, 'preload.js')
    console.log('[Main] Preload path:', preloadPath, 'exists:', existsSync(preloadPath))

    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 800,
        minHeight: 600,
        backgroundColor: '#080D17',
        titleBarStyle: 'default',
        autoHideMenuBar: true,
        title: 'CarbonCode',
        icon: join(__dirname, '../public/icon.png'),
        show: false,
        webPreferences: {
            preload: join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: false
        }
    })

    // Hide the menu bar completely
    mainWindow.setMenuBarVisibility(false)

    // Force the window title
    mainWindow.setTitle('CarbonCode')

    // Initialize background auto-updater
    initUpdater(mainWindow)

    // Fast, responsive splash to main window transition
    let splashClosed = false
    const showMainAndCloseSplash = () => {
        if (splashClosed) return
        splashClosed = true
        mainWindow?.maximize()
        mainWindow?.show()
        if (splash && !splash.isDestroyed()) {
            splash.close()
        }
    }

    mainWindow.once('ready-to-show', showMainAndCloseSplash)

    // Fallback: If ready-to-show is delayed by worker or font initialization, show immediately after finish-load
    mainWindow.webContents.once('did-finish-load', () => {
        setImmediate(showMainAndCloseSplash)
    })

    // Load the app
    if (process.env.VITE_DEV_SERVER_URL) {
        mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
    } else {
        mainWindow.loadFile(join(__dirname, '../dist/index.html'))
    }

    // Force title after page loads
    mainWindow.webContents.on('did-start-loading', () => {
        rendererReadyForPaths = false
    })

    mainWindow.webContents.on('did-finish-load', () => {
        if (mainWindow) {
            mainWindow.setTitle('CarbonCode')
        }
    })

    // Handle renderer crash
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        console.error('Renderer process gone:', details.reason)
        killProcess()
        dialog.showMessageBox(mainWindow!, {
            type: 'error',
            title: 'CarbonCode Crashed',
            message: 'The application encountered a critical error and needs to reload.',
            detail: `Reason: ${details.reason}`,
            buttons: ['Reload', 'Close']
        }).then(({ response }) => {
            if (response === 0) {
                mainWindow?.reload()
            } else {
                mainWindow?.close()
            }
        })
    })

    mainWindow.webContents.on('unresponsive', () => {
        dialog.showMessageBox(mainWindow!, {
            type: 'warning',
            title: 'CarbonCode Not Responding',
            message: 'The application is not responding. Do you want to reload?',
            buttons: ['Reload', 'Wait', 'Close']
        }).then(({ response }) => {
            if (response === 0) mainWindow?.reload()
            else if (response === 2) mainWindow?.close()
        })
    })

    // Create application menu
    createApplicationMenu()

    // Handle window close
    mainWindow.on('close', async (e) => {
        if (isDirty) {
            e.preventDefault()
            const result = await dialog.showMessageBox(mainWindow!, {
                type: 'warning',
                buttons: ['Save', "Don't Save", 'Cancel'],
                defaultId: 0,
                cancelId: 2,
                title: 'Unsaved Changes',
                message: 'You have unsaved changes. Do you want to save before closing?'
            })

            if (result.response === 0) {
                // Save
                mainWindow?.webContents.send('menu:save')
                // Wait a bit for save to complete
                setTimeout(() => {
                    isDirty = false
                    mainWindow?.close()
                }, 100)
            } else if (result.response === 1) {
                // Don't save - clear tab storage then close
                mainWindow?.webContents.send('session:discard')
                isDirty = false
                setTimeout(() => mainWindow?.close(), 50)
            }
            // Cancel - do nothing
        }
    })

    mainWindow.on('closed', () => {
        mainWindow = null
    })
}

function createApplicationMenu() {
    const template: Electron.MenuItemConstructorOptions[] = [
        {
            label: 'File',
            submenu: [
                {
                    label: 'New File',
                    accelerator: 'CmdOrCtrl+N',
                    click: () => mainWindow?.webContents.send('menu:new-file')
                },
                {
                    label: 'Open File...',
                    accelerator: 'CmdOrCtrl+O',
                    click: () => mainWindow?.webContents.send('menu:open-file')
                },
                { type: 'separator' },
                {
                    label: 'Save',
                    accelerator: 'CmdOrCtrl+S',
                    click: () => mainWindow?.webContents.send('menu:save')
                },
                {
                    label: 'Save As...',
                    accelerator: 'CmdOrCtrl+Shift+S',
                    click: () => mainWindow?.webContents.send('menu:save-as')
                },
                {
                    label: 'Close Tab',
                    accelerator: 'CmdOrCtrl+W',
                    click: () => mainWindow?.webContents.send('menu:close-tab')
                },
                {
                    label: 'Close Folder',
                    click: () => mainWindow?.webContents.send('menu:close-folder')
                },
                { type: 'separator' },
                {
                    label: 'Settings...',
                    accelerator: 'CmdOrCtrl+,',
                    click: () => mainWindow?.webContents.send('menu:settings')
                },
                { type: 'separator' },
                {
                    label: 'Quit',
                    accelerator: 'CmdOrCtrl+Q',
                    click: () => app.quit()
                }
            ]
        },
        {
            label: 'Edit',
            submenu: [
                { role: 'undo' },
                { role: 'redo' },
                { type: 'separator' },
                { role: 'cut' },
                { role: 'copy' },
                { role: 'paste' },
                { role: 'selectAll' }
            ]
        },
        {
            label: 'Run',
            submenu: [
                {
                    label: 'Compile & Run',
                    accelerator: 'F5',
                    click: () => mainWindow?.webContents.send('menu:run')
                },
                {
                    label: 'Stop Execution',
                    accelerator: 'Shift+F5',
                    click: () => mainWindow?.webContents.send('menu:stop')
                }
            ]
        },
        {
            label: 'Debug',
            submenu: [
                {
                    label: 'Start Debugging',
                    accelerator: 'Ctrl+F5',
                    click: () => mainWindow?.webContents.send('menu:debug-start')
                },
                {
                    label: 'Stop Debugging',
                    accelerator: 'Ctrl+Shift+F5',
                    click: () => mainWindow?.webContents.send('menu:debug-stop')
                },
                { type: 'separator' },
                {
                    label: 'Step Over',
                    accelerator: 'F10',
                    click: () => mainWindow?.webContents.send('menu:debug-step-over')
                },
                {
                    label: 'Step Into',
                    accelerator: 'F11',
                    click: () => mainWindow?.webContents.send('menu:debug-step-into')
                },
                {
                    label: 'Step Out',
                    accelerator: 'Shift+F11',
                    click: () => mainWindow?.webContents.send('menu:debug-step-out')
                },
                {
                    label: 'Continue',
                    accelerator: 'F8',
                    click: () => mainWindow?.webContents.send('menu:debug-continue')
                },
                { type: 'separator' },
                {
                    label: 'Toggle Breakpoint',
                    accelerator: 'F9',
                    click: () => mainWindow?.webContents.send('menu:debug-toggle-breakpoint')
                }
            ]
        },
        {
            label: 'View',
            submenu: [
                { role: 'reload' },
                { role: 'forceReload' },
                { role: 'toggleDevTools' },
                { type: 'separator' },
                { role: 'resetZoom' },
                { role: 'zoomIn' },
                { role: 'zoomOut' },
                { type: 'separator' },
                { role: 'togglefullscreen' }
            ]
        },
        {
            label: 'Help',
            submenu: [
                {
                    label: 'About CarbonCode',
                    click: async () => {
                        const compiler = await detectCompiler()
                        const javaRuntime = await detectJavaRuntime()
                        const pythonRuntime = await detectPython()
                        dialog.showMessageBox(mainWindow!, {
                            type: 'info',
                            title: 'About CarbonCode',
                            message: 'CarbonCode',
                            detail: `Version: ${app.getVersion()}\n\nA lightweight, offline IDE for C, C++, Java, and Python built with Electron, React, and Monaco Editor.\n\nDeveloped by: Rabail Ali Bhatti\n\nC / C++ Compiler: ${compiler || 'Not detected - Please install gcc/g++ or clang'}\nJava Compiler: ${javaRuntime.compilerPath || 'Not detected - Please install JDK'}\nPython Interpreter: ${pythonRuntime.runtimePath || 'Not detected - Please install Python'}`
                        })
                    }
                }
            ]
        }
    ]

    const menu = Menu.buildFromTemplate(template)
    Menu.setApplicationMenu(menu)
}

// IPC Handlers

// Open file dialog and read file
ipcMain.handle('dialog:open-file', async () => {
    if (!mainWindow) return null

    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [
            { name: 'Supported Files', extensions: ['c', 'cpp', 'cc', 'cxx', 'c++', 'h', 'hpp', 'hxx', 'java', 'py', 'txt', 'csv', 'tsv', 'dat', 'in', 'out', 'log', 'json', 'md'] },
            { name: 'Text & Data Files', extensions: ['txt', 'csv', 'tsv', 'dat', 'in', 'out', 'log', 'json', 'md'] },
            { name: 'Python Files', extensions: ['py', 'pyw'] },
            { name: 'C/C++ Files', extensions: ['cpp', 'cc', 'cxx', 'c++', 'c', 'h', 'hpp', 'hxx'] },
            { name: 'Java Files', extensions: ['java'] },
            { name: 'All Files', extensions: ['*'] }
        ]
    })

    if (result.canceled || result.filePaths.length === 0) {
        return null
    }

    const filePath = result.filePaths[0]
    try {
        const content = readFileSync(filePath, 'utf-8')
        isDirty = false
        return { filePath, content }
    } catch (error) {
        dialog.showErrorBox('Error', `Failed to read file: ${error}`)
        return null
    }
})

// Save file (to existing path or show save dialog)
ipcMain.handle('dialog:save-file', async (_, content: string, existingPath?: string, language?: string) => {
    if (!mainWindow) return null

    let filePath = existingPath

    if (!filePath) {
        const filters = language === 'python'
            ? [
                { name: 'Python Files', extensions: ['py'] },
                { name: 'All Files', extensions: ['*'] }
              ]
            : language === 'java'
            ? [
                { name: 'Java Files', extensions: ['java'] },
                { name: 'All Files', extensions: ['*'] }
              ]
            : language === 'c'
            ? [
                { name: 'C Files', extensions: ['c'] },
                { name: 'Header Files', extensions: ['h'] },
                { name: 'All Files', extensions: ['*'] }
              ]
            : language === 'plaintext'
            ? [
                { name: 'Text Files', extensions: ['txt'] },
                { name: 'Data Files', extensions: ['csv', 'tsv', 'dat', 'in', 'out', 'log', 'json'] },
                { name: 'All Files', extensions: ['*'] }
              ]
            : language === 'cpp'
            ? [
                { name: 'C++ Files', extensions: ['cpp', 'cc', 'cxx', 'c++'] },
                { name: 'Header Files', extensions: ['h', 'hpp', 'hxx'] },
                { name: 'All Files', extensions: ['*'] }
              ]
            : [
                { name: 'Text Files', extensions: ['txt', 'csv', 'dat', 'in', 'out'] },
                { name: 'Python Files', extensions: ['py'] },
                { name: 'C Files', extensions: ['c'] },
                { name: 'C++ Files', extensions: ['cpp', 'cc', 'cxx', 'c++'] },
                { name: 'Java Files', extensions: ['java'] },
                { name: 'Header Files', extensions: ['h', 'hpp', 'hxx'] },
                { name: 'All Files', extensions: ['*'] }
              ]

        const defaultPath = language === 'python' ? 'untitled.py' : language === 'java' ? 'Untitled.java' : language === 'c' ? 'untitled.c' : language === 'plaintext' ? 'untitled.txt' : 'untitled.cpp'

        const result = await dialog.showSaveDialog(mainWindow, {
            defaultPath,
            filters
        })

        if (result.canceled || !result.filePath) {
            return null
        }

        filePath = result.filePath
    }

    try {
        writeFileSync(filePath, content, 'utf-8')
        isDirty = false
        return { filePath, success: true }
    } catch (error) {
        dialog.showErrorBox('Error', `Failed to save file: ${error}`)
        return null
    }
})

// Update dirty state
ipcMain.handle('state:set-dirty', (_, dirty: boolean) => {
    isDirty = dirty
})

// Detect compiler
ipcMain.handle('compiler:detect', async (_, customPath?: string) => {
    return await detectCompiler(customPath)
})

// Browse for compiler executable
ipcMain.handle('compiler:browse', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [
            { name: 'C++ Compiler', extensions: ['exe'] },
            { name: 'All Files', extensions: ['*'] }
        ],
        title: 'Select C++ Compiler (g++.exe, clang++.exe, etc.)'
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
})

// Set custom compiler path
ipcMain.handle('compiler:set-custom-path', (_, customPath: string) => {
    setCustomCompilerPath(customPath)
})

interface ToolchainCache {
    java?: {
        compilerPath: string
        runtimePath: string
        source: 'custom' | 'bundled' | 'system'
        version?: string
        javaHome?: string
        javaCompilerPath?: string
    }
    python?: {
        runtimePath: string
        source: 'custom' | 'system'
        version?: string
        customPath?: string
    }
}

let cachedToolchain: ToolchainCache | null = null

function getToolchainCachePath(): string {
    return join(app.getPath('userData'), 'toolchain-cache.json')
}

function readToolchainCache(): ToolchainCache {
    if (cachedToolchain) return cachedToolchain
    try {
        const cachePath = getToolchainCachePath()
        if (existsSync(cachePath)) {
            cachedToolchain = JSON.parse(readFileSync(cachePath, 'utf-8')) as ToolchainCache
            return cachedToolchain
        }
    } catch { }
    cachedToolchain = {}
    return cachedToolchain
}

function writeToolchainCache(next: ToolchainCache): void {
    cachedToolchain = next
    try {
        const cachePath = getToolchainCachePath()
        mkdirSync(dirname(cachePath), { recursive: true })
        writeFileSync(cachePath, JSON.stringify(next, null, 2), 'utf-8')
    } catch { }
}

// Java Runtime Detection
ipcMain.handle('java:detect', async (_, javaHome?: string, javaCompilerPath?: string): Promise<RuntimeInfo> => {
    const cache = readToolchainCache()
    const cached = cache.java
    if (
        cached &&
        (cached.javaHome || '') === (javaHome || '') &&
        (cached.javaCompilerPath || '') === (javaCompilerPath || '') &&
        isAbsolute(cached.compilerPath) &&
        isAbsolute(cached.runtimePath) &&
        hydrateJavaRuntimeCache(cached)
    ) {
        return {
            language: 'java',
            compilerPath: cached.compilerPath,
            runtimePath: cached.runtimePath,
            source: cached.source,
            version: cached.version
        }
    }

    const detected = await detectJavaRuntime(javaHome, javaCompilerPath)
    if (
        detected.compilerPath &&
        detected.runtimePath &&
        detected.source !== 'none' &&
        isAbsolute(detected.compilerPath) &&
        isAbsolute(detected.runtimePath)
    ) {
        writeToolchainCache({
            ...cache,
            java: {
                compilerPath: detected.compilerPath,
                runtimePath: detected.runtimePath,
                source: detected.source,
                version: detected.version,
                javaHome,
                javaCompilerPath
            }
        })
    }
    return detected
})

ipcMain.handle('java:browse-compiler', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [
            { name: 'Java Compiler', extensions: process.platform === 'win32' ? ['exe'] : ['*'] },
            { name: 'All Files', extensions: ['*'] }
        ],
        title: 'Select Java Compiler (javac)'
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
})

ipcMain.handle('java:set-custom-path', (_, customPath: string) => {
    setCustomJavaPath(customPath)
    const cache = readToolchainCache()
    if (cache.java) {
        const next = { ...cache }
        delete next.java
        writeToolchainCache(next)
    }
})

// Python Runtime Detection & Settings
ipcMain.handle('python:detect', async (_, customPath?: string): Promise<RuntimeInfo> => {
    const cache = readToolchainCache()
    const cached = cache.python
    if (
        cached &&
        (cached.customPath || '') === (customPath || '') &&
        isAbsolute(cached.runtimePath) &&
        hydratePythonRuntimeCache(cached)
    ) {
        return {
            language: 'python',
            compilerPath: null,
            runtimePath: cached.runtimePath,
            source: cached.source,
            version: cached.version
        }
    }

    const detected = await detectPython(customPath)
    if (
        detected.runtimePath &&
        (detected.source === 'custom' || detected.source === 'system') &&
        isAbsolute(detected.runtimePath)
    ) {
        writeToolchainCache({
            ...cache,
            python: {
                runtimePath: detected.runtimePath,
                source: detected.source,
                version: detected.version,
                customPath
            }
        })
    }
    return detected
})

ipcMain.handle('python:browse', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [
            { name: 'Python Interpreter', extensions: process.platform === 'win32' ? ['exe'] : ['*'] },
            { name: 'All Files', extensions: ['*'] }
        ],
        title: 'Select Python Interpreter (python.exe)'
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
})

ipcMain.handle('python:set-custom-path', (_, customPath: string) => {
    setCustomPythonPath(customPath)
    const cache = readToolchainCache()
    if (cache.python) {
        const next = { ...cache }
        delete next.python
        writeToolchainCache(next)
    }
})

ipcMain.handle('python:get-info', () => {
    return getPythonInfo()
})

// Get compiler info (path + source)
ipcMain.handle('compiler:get-info', () => {
    return getCompilerInfo()
})

// Get author name (system username)
ipcMain.handle('get-author-name', () => {
    return os.userInfo().username
})

// Get device stamp & file saved timestamp for export authorship watermark
ipcMain.handle('system:get-device-stamp', (_, targetFilePath?: string | null) => {
    let fileSavedAt: string | null = null
    if (targetFilePath) {
        try {
            if (existsSync(targetFilePath)) {
                fileSavedAt = statSync(targetFilePath).mtime.toISOString()
            }
        } catch {
            fileSavedAt = null
        }
    }
    return {
        username: os.userInfo().username,
        hostname: os.hostname(),
        fileSavedAt
    }
})

function escapePdfLiteral(str: string): string {
    return str
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)')
        .replace(/[\r\n]/g, ' ')
}

function appendPdfWatermarkMetadata(
    pdfBuf: Buffer,
    meta: { title: string; author: string; keywords: string }
): Buffer {
    const latin = pdfBuf.toString('latin1')
    const startxrefIdx = latin.lastIndexOf('startxref')
    const trailerIdx = latin.lastIndexOf('trailer')

    if (startxrefIdx !== -1 && trailerIdx !== -1 && trailerIdx < startxrefIdx) {
        const trailerSection = latin.slice(trailerIdx, startxrefIdx)
        const sizeMatch = trailerSection.match(/\/Size\s+(\d+)/)
        const rootMatch = trailerSection.match(/\/Root\s+(\d+\s+\d+\s+R)/)
        const prevMatch = latin.slice(startxrefIdx).match(/startxref\s+(\d+)/)

        if (sizeMatch && rootMatch && prevMatch) {
            const newObjNum = parseInt(sizeMatch[1], 10)
            const rootRef = rootMatch[1]
            const prevXref = prevMatch[1]

            const prefix = pdfBuf[pdfBuf.length - 1] === 0x0a ? '' : '\n'
            const newObjOffset = pdfBuf.length + prefix.length

            const infoObj =
                `${newObjNum} 0 obj\n` +
                `<< /Title (${escapePdfLiteral(meta.title)}) ` +
                `/Author (${escapePdfLiteral(meta.author)}) ` +
                `/Subject (Lab Assignment Submission) ` +
                `/Creator (CarbonCode IDE) ` +
                `/DocRef (${meta.keywords}) >>\n` +
                `endobj\n`

            const xrefOffset = newObjOffset + infoObj.length
            const paddedOffset = String(newObjOffset).padStart(10, '0')
            const xrefSection =
                `xref\n` +
                `${newObjNum} 1\n` +
                `${paddedOffset} 00000 n \n` +
                `trailer\n` +
                `<< /Size ${newObjNum + 1} /Root ${rootRef} /Info ${newObjNum} 0 R /Prev ${prevXref} >>\n` +
                `startxref\n` +
                `${xrefOffset}\n` +
                `%%EOF\n`

            return Buffer.concat([pdfBuf, Buffer.from(prefix + infoObj + xrefSection, 'latin1')])
        }
    }

    return Buffer.concat([pdfBuf, Buffer.from(`\n% /DocRef (${meta.keywords})\n`, 'latin1')])
}

// Export Lab Report PDF via hidden BrowserWindow + embedded authorship metadata
ipcMain.handle('export:pdf-lab-report', async (_, payload: {
    htmlContent: string
    suggestedFileName: string
    documentTitle: string
    author: string
    traceToken: string
}) => {
    if (isUpdateMandatoryActive()) {
        return { success: false, error: 'Update required: Please install the latest version of CarbonCode to continue.' }
    }
    const { canceled, filePath: outPath } = await dialog.showSaveDialog({
        title: 'Export Lab Submission PDF',
        defaultPath: payload.suggestedFileName || 'Lab-Report.pdf',
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }]
    })

    if (canceled || !outPath) {
        return { success: false, canceled: true }
    }

    const tempHtmlPath = join(os.tmpdir(), `carboncode-pdf-${randomUUID()}.html`)
    let printWin: BrowserWindow | null = null

    try {
        writeFileSync(tempHtmlPath, payload.htmlContent, 'utf-8')
        printWin = new BrowserWindow({
            show: false,
            width: 820,
            height: 1100,
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true
            }
        })

        await printWin.loadFile(tempHtmlPath)
        const rawPdf = await printWin.webContents.printToPDF({
            printBackground: true,
            pageSize: 'A4',
            margins: {
                top: 0.45,
                bottom: 0.45,
                left: 0.45,
                right: 0.45
            }
        })

        const watermarkedPdf = appendPdfWatermarkMetadata(rawPdf, {
            title: payload.documentTitle || 'CarbonCode Lab Report',
            author: payload.author || os.userInfo().username,
            keywords: payload.traceToken
        })

        writeFileSync(outPath, watermarkedPdf)
        return { success: true, filePath: outPath }
    } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to generate PDF' }
    } finally {
        if (printWin && !printWin.isDestroyed()) {
            printWin.destroy()
        }
        try {
            if (existsSync(tempHtmlPath)) {
                const { unlinkSync } = await import('fs')
                unlinkSync(tempHtmlPath)
            }
        } catch { }
    }
})

// Save Watermarked PNG Image using native Save dialog
ipcMain.handle('export:save-png', async (_, payload: { bytes: Uint8Array; suggestedFileName: string }) => {
    const { canceled, filePath: outPath } = await dialog.showSaveDialog({
        title: 'Save Watermarked Code Image',
        defaultPath: payload.suggestedFileName || 'snippet-carboncode.png',
        filters: [{ name: 'PNG Image', extensions: ['png'] }]
    })

    if (canceled || !outPath) {
        return { success: false, canceled: true }
    }

    try {
        writeFileSync(outPath, Buffer.from(payload.bytes))
        return { success: true, filePath: outPath }
    } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to save PNG' }
    }
})

// Interactive Process Handlers

// Start interactive process
ipcMain.handle('process:start', async (_, requestOrCode: RunRequest | string, legacyCppStandard?: string) => {
    if (isUpdateMandatoryActive()) {
        return {
            success: false,
            error: 'Update required: Please download and install the latest version of CarbonCode to continue.'
        }
    }

    const request: RunRequest = typeof requestOrCode === 'string'
        ? { language: 'cpp', code: requestOrCode, cppStandard: legacyCppStandard }
        : requestOrCode

    // Safety: detect language from file extension
    if (request.filePath) {
        const lowerPath = request.filePath.toLowerCase()
        if (lowerPath.endsWith('.java')) {
            request.language = 'java'
        } else if (lowerPath.endsWith('.c')) {
            request.language = 'c'
        } else if (lowerPath.endsWith('.py')) {
            request.language = 'python'
        }
    }

    if (request.language === 'plaintext') {
        return {
            success: false,
            error: 'Cannot run a text document. Switch to a C, C++, Java, or Python file to run.'
        }
    }

    // Safety: detect Python or Java from code content if language was not set correctly
    if (request.language !== 'java' && request.language !== 'c' && request.language !== 'python') {
        const trimmed = request.code.trim()
        if (
            /^\s*import\s+java\./m.test(trimmed) ||
            /\bpublic\s+class\b/.test(trimmed) ||
            /\bextends\s+\w+/.test(trimmed) ||
            /\bSystem\.out\./.test(trimmed) ||
            /\bSystem\.in\./.test(trimmed)
        ) {
            request.language = 'java'
        } else if (
            /^\s*(def|class)\s+\w+.*:/m.test(trimmed) ||
            /^\s*(import|from)\s+[a-zA-Z_]\w*/m.test(trimmed) ||
            /\bprint\s*\(/.test(trimmed) ||
            /\binput\s*\(/.test(trimmed) ||
            /__name__\s*==\s*['"]__main__['"]/.test(trimmed)
        ) {
            request.language = 'python'
        }
    }

    // Resolve execution working directory for relative file handling
    let executionCwd = ''
    if (request.filePath) {
        try {
            const dir = dirname(request.filePath)
            if (existsSync(dir)) {
                executionCwd = dir
            }
        } catch { }
    }
    if (!executionCwd && request.rootPath) {
        try {
            if (existsSync(request.rootPath)) {
                executionCwd = request.rootPath
            }
        } catch { }
    }

    const targetFileName = request.filePath ? basename(request.filePath) : (request.language === 'python' ? 'main.py' : request.language === 'java' ? 'Main.java' : request.language === 'c' ? 'main.c' : 'main.cpp')
    const lineCount = (request.code || '').split('\n').length
    analytics.trackCodeRun(request.language, lineCount, request.runInExternalConsole ? 'cmd' : 'integrated')

    if (request.language === 'java') {
        // Static analysis: warn if Scanner is created but never read from
        const code = request.code
        const hasScanner = /new\s+Scanner\s*\(\s*System\.in\s*\)/.test(code)
        const hasAnyScanRead = /(\w+)\.(next|nextLine|nextInt|nextDouble|nextFloat|nextBoolean|nextLong|nextByte|nextShort)\s*\(/.test(code)
        let warningMsg = ''
        if (hasScanner && !hasAnyScanRead) {
            warningMsg = '\n⚠️ Warning: Your code creates a Scanner to read from System.in, but no read method (next(), nextLine(), etc.) was found. The Scanner is unused.\n\n'
        }

        const compileResult = await compileJavaCode(request.code, request.filePath, request.rootPath)
        analytics.trackCodeCompiled('java', lineCount)

        if (!compileResult.success || !compileResult.executablePath || !compileResult.tempDir || !compileResult.mainClass) {
            return {
                success: false,
                error: compileResult.error || 'Java compilation failed',
                compileTime: compileResult.compileTime
            }
        }

        const targetCwd = executionCwd || compileResult.tempDir

        if (request.runInExternalConsole) {
            mainWindow?.webContents.send('process:stdout', `🖥️ Running in external console (Dev-C++ CMD window)...\n[Title: CarbonCode - ${targetFileName}]\n`)
            const cpSep = process.platform === 'win32' ? ';' : ':'
            const classpath = compileResult.tempDir === targetCwd ? compileResult.tempDir : `${compileResult.tempDir}${cpSep}${targetCwd}`
            startExternalConsoleProcess({
                title: targetFileName,
                command: compileResult.executablePath,
                args: ['-cp', classpath, compileResult.mainClass],
                cwd: targetCwd,
                tempDirToCleanup: compileResult.tempDir
            }, (code) => {
                mainWindow?.webContents.send('process:exit', code)
                mainWindow?.webContents.send('workspace:refresh')
            })

            if (warningMsg) {
                mainWindow?.webContents.send('process:stdout', warningMsg)
            }

            return {
                success: true,
                compileTime: compileResult.compileTime
            }
        }

        startJavaProcess(
            compileResult.executablePath,
            compileResult.tempDir,
            compileResult.mainClass,
            targetCwd,
            (data) => {
                mainWindow?.webContents.send('process:stdout', data)
            },
            (data) => {
                mainWindow?.webContents.send('process:stderr', data)
            },
            (code) => {
                mainWindow?.webContents.send('process:exit', code)
                mainWindow?.webContents.send('workspace:refresh')
            }
        )

        // Send Scanner warning before process output
        if (warningMsg) {
            mainWindow?.webContents.send('process:stdout', warningMsg)
        }

        return {
            success: true,
            compileTime: compileResult.compileTime
        }
    }

    if (request.language === 'python') {
        const pythonInfo = await detectPython()
        if (!pythonInfo.runtimePath) {
            return {
                success: false,
                error: 'Python is not detected on your system. Please install Python from https://www.python.org or configure the interpreter path in Settings.'
            }
        }

        let scriptPath: string
        let tempDir: string | undefined

        // If file exists on disk, run directly from disk so local imports work seamlessly
        if (request.filePath) {
            try {
                writeFileSync(request.filePath, request.code, 'utf8')
            } catch { }
            scriptPath = request.filePath
        } else {
            tempDir = join(os.tmpdir(), 'carboncode-py-' + randomUUID())
            mkdirSync(tempDir, { recursive: true })
            scriptPath = join(tempDir, 'main.py')
            writeFileSync(scriptPath, request.code, 'utf8')
        }

        const targetCwd = executionCwd || (request.filePath ? dirname(request.filePath) : os.tmpdir())

        // Build PYTHONPATH including file directory and workspace root
        const pyPaths = [targetCwd]
        if (request.rootPath && existsSync(request.rootPath) && !pyPaths.includes(request.rootPath)) {
            pyPaths.push(request.rootPath)
        }
        if (process.env.PYTHONPATH) {
            pyPaths.push(process.env.PYTHONPATH)
        }
        const pySep = process.platform === 'win32' ? ';' : ':'
        const pythonEnv: NodeJS.ProcessEnv = {
            ...process.env,
            PYTHONUNBUFFERED: '1',
            PYTHONIOENCODING: 'utf-8',
            PYTHONPATH: pyPaths.join(pySep)
        }

        if (request.runInExternalConsole) {
            mainWindow?.webContents.send('process:stdout', `🖥️ Running in external console (Dev-C++ CMD window)...\n[Title: CarbonCode - ${targetFileName}]\n`)
            startExternalConsoleProcess({
                title: targetFileName,
                command: pythonInfo.runtimePath,
                args: ['-u', scriptPath],
                cwd: targetCwd,
                env: pythonEnv,
                tempDirToCleanup: tempDir
            }, (code) => {
                mainWindow?.webContents.send('process:exit', code)
                mainWindow?.webContents.send('workspace:refresh')
            })

            return {
                success: true,
                compileTime: 0
            }
        }

        startPythonProcess(
            pythonInfo.runtimePath,
            scriptPath,
            targetCwd,
            (data) => {
                mainWindow?.webContents.send('process:stdout', data)
            },
            (data) => {
                mainWindow?.webContents.send('process:stderr', data)
            },
            (code) => {
                mainWindow?.webContents.send('process:exit', code)
                mainWindow?.webContents.send('workspace:refresh')
            },
            tempDir,
            pythonEnv
        )

        return {
            success: true,
            compileTime: 0
        }
    }

    if (request.language === 'c') {
        const compileResult = await compileCCode(request.code, request.cStandard || 'c17', request.filePath, request.rootPath)
        analytics.trackCodeCompiled('c', lineCount)

        if (!compileResult.success || !compileResult.executablePath || !compileResult.tempDir) {
            return {
                success: false,
                error: compileResult.error || 'C compilation failed',
                compileTime: compileResult.compileTime
            }
        }

        const targetCwd = executionCwd || compileResult.tempDir

        if (request.runInExternalConsole) {
            mainWindow?.webContents.send('process:stdout', `🖥️ Running in external console (Dev-C++ CMD window)...\n[Title: CarbonCode - ${targetFileName}]\n`)
            startExternalConsoleProcess({
                title: targetFileName,
                command: compileResult.executablePath,
                cwd: targetCwd,
                tempDirToCleanup: compileResult.tempDir
            }, (code) => {
                mainWindow?.webContents.send('process:exit', code)
                mainWindow?.webContents.send('workspace:refresh')
            })

            return {
                success: true,
                compileTime: compileResult.compileTime
            }
        }

        startInteractiveProcess(
            compileResult.executablePath,
            targetCwd,
            (data) => {
                mainWindow?.webContents.send('process:stdout', data)
            },
            (data) => {
                mainWindow?.webContents.send('process:stderr', data)
            },
            (code) => {
                mainWindow?.webContents.send('process:exit', code)
                mainWindow?.webContents.send('workspace:refresh')
            },
            compileResult.tempDir
        )

        return {
            success: true,
            compileTime: compileResult.compileTime
        }
    }

    // C++ path
    const compileResult = await compileCode(request.code, request.cppStandard || 'c++17', request.filePath, request.rootPath)
    analytics.trackCodeCompiled('cpp', lineCount)

    if (!compileResult.success || !compileResult.executablePath || !compileResult.tempDir) {
        return {
            success: false,
            error: compileResult.error || 'Compilation failed',
            compileTime: compileResult.compileTime
        }
    }

    const targetCwd = executionCwd || compileResult.tempDir

    if (request.runInExternalConsole) {
        mainWindow?.webContents.send('process:stdout', `🖥️ Running in external console (Dev-C++ CMD window)...\n[Title: CarbonCode - ${targetFileName}]\n`)
        startExternalConsoleProcess({
            title: targetFileName,
            command: compileResult.executablePath,
            cwd: targetCwd,
            tempDirToCleanup: compileResult.tempDir
        }, (code) => {
            mainWindow?.webContents.send('process:exit', code)
            mainWindow?.webContents.send('workspace:refresh')
        })

        return {
            success: true,
            compileTime: compileResult.compileTime
        }
    }

    startInteractiveProcess(
        compileResult.executablePath,
        targetCwd,
        (data) => {
            mainWindow?.webContents.send('process:stdout', data)
        },
        (data) => {
            mainWindow?.webContents.send('process:stderr', data)
        },
        (code) => {
            mainWindow?.webContents.send('process:exit', code)
            mainWindow?.webContents.send('workspace:refresh')
        },
        compileResult.tempDir
    )

    return {
        success: true,
        compileTime: compileResult.compileTime
    }
})

// Run automated test cases batch
ipcMain.handle('tests:run-batch', async (_, request: TestCaseRunRequest) => {
    if (isUpdateMandatoryActive()) {
        return {
            compileSuccess: false,
            compileError: 'Update required: Please download and install the latest version of CarbonCode to continue.',
            results: []
        }
    }
    return runTestCasesBatch(request)
})

// Run offline C/C++ Cppcheck static bug & memory leak analyzer
ipcMain.handle('analyzer:run-cppcheck', async (_, request: AnalyzeRequest) => {
    return runCppcheckAnalysis(request)
})

// Write to process stdin
ipcMain.handle('process:write', (_, data: string) => {
    writeToProcess(data)
})

// Stop process
ipcMain.handle('process:stop', () => {
    killProcess()
})

// Force stop process (used by crash recovery)
ipcMain.on('process:force-stop', () => {
    killProcess()
})

// Show confirmation dialog
ipcMain.handle('dialog:show-message', async (_, options: Electron.MessageBoxOptions) => {
    if (!mainWindow) return null
    return await dialog.showMessageBox(mainWindow, options)
})

// Read a single file
ipcMain.handle('file:read', async (_, filePath: string) => {
    try {
        const content = readFileSync(filePath, 'utf-8')
        return content
    } catch (error) {
        console.error('Failed to read file:', error)
        return null
    }
})

// Open a folder by path (for recent folders)
ipcMain.handle('folder:open-by-path', async (_, folderPath: string) => {
    try {
        if (statSync(folderPath).isDirectory()) {
            return folderPath
        }
    } catch {
        // fall through
    }
    return null
})

// Open folder dialog
ipcMain.handle('dialog:open-folder', async () => {
    if (!mainWindow) return null

    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) {
        return null
    }

    return result.filePaths[0]
})

// Read directory contents
ipcMain.handle('file:read-directory', async (_, dirPath: string) => {
    try {
        const entries = readdirSync(dirPath)
        const results = entries.map(name => {
            const fullPath = join(dirPath, name)
            try {
                const stats = statSync(fullPath)
                return {
                    name,
                    path: fullPath,
                    isDirectory: stats.isDirectory()
                }
            } catch {
                return null
            }
        }).filter(Boolean)

        return results
    } catch (error) {
        console.error('Failed to read directory:', error)
        return []
    }
})

// Create a new empty file in a directory
ipcMain.handle('fs:create-file', async (_, dirPath: string, fileName: string) => {
    try {
        if (!dirPath || !fileName) {
            return { success: false, error: 'Directory path and file name are required' }
        }
        // Sanitize file name (no path traversal)
        const sanitized = fileName.replace(/[\\/]/g, '').trim()
        if (!sanitized) {
            return { success: false, error: 'Invalid file name' }
        }
        const fullPath = join(dirPath, sanitized)
        if (existsSync(fullPath)) {
            return { success: false, error: 'File already exists', filePath: fullPath }
        }
        writeFileSync(fullPath, '', 'utf-8')
        return { success: true, filePath: fullPath }
    } catch (error) {
        console.error('Failed to create file:', error)
        return { success: false, error: String(error) }
    }
})

// Recent folders management
const RECENT_FOLDERS_PATH = join(app.getPath('userData'), 'recent-folders.json')
const MAX_RECENT_FOLDERS = 10

function loadRecentFolders(): string[] {
    try {
        if (existsSync(RECENT_FOLDERS_PATH)) {
            const data = readFileSync(RECENT_FOLDERS_PATH, 'utf-8')
            return JSON.parse(data)
        }
    } catch (err) {
        console.error('Failed to load recent folders:', err)
    }
    return []
}

function saveRecentFolders(folders: string[]): void {
    try {
        writeFileSync(RECENT_FOLDERS_PATH, JSON.stringify(folders, null, 2), 'utf-8')
    } catch (err) {
        console.error('Failed to save recent folders:', err)
    }
}


// Create a new project from a starter template
ipcMain.handle('project:create-template', async (_, payload: {
    templateId: string
    projectName: string
    parentDir: string
    files: Array<{ path: string; content: string }>
    primaryFile: string
}) => {
    try {
        const { projectName, parentDir, files, primaryFile } = payload
        analytics.trackProjectCreated(payload.templateId, projectName)
        if (!projectName || !parentDir) {
            return { success: false, error: 'Project name and destination directory are required.' }
        }
        // Sanitize project name
        const sanitizedName = projectName.replace(/[\\/:*?"<>|]/g, '').trim()
        if (!sanitizedName) {
            return { success: false, error: 'Invalid project name.' }
        }

        const projectDir = join(parentDir, sanitizedName)
        if (existsSync(projectDir)) {
            const existing = readdirSync(projectDir)
            if (existing.length > 0) {
                return { success: false, error: `Folder "${sanitizedName}" already exists and is not empty.` }
            }
        } else {
            mkdirSync(projectDir, { recursive: true })
        }

        for (const file of files) {
            const fullFilePath = join(projectDir, file.path)
            const parent = dirname(fullFilePath)
            if (!existsSync(parent)) {
                mkdirSync(parent, { recursive: true })
            }
            writeFileSync(fullFilePath, file.content, 'utf-8')
        }

        const fullPrimaryPath = join(projectDir, primaryFile)

        return {
            success: true,
            projectPath: projectDir,
            primaryFilePath: existsSync(fullPrimaryPath) ? fullPrimaryPath : null
        }
    } catch (err: unknown) {
        console.error('Failed to create project from template:', err)
        return { success: false, error: err instanceof Error ? err.message : String(err) }
    }
})

ipcMain.handle('path:get-default-projects-dir', () => {
    try {
        const docs = app.getPath('documents')
        const carbonProjects = join(docs, 'CarbonCode Projects')
        if (!existsSync(carbonProjects)) {
            mkdirSync(carbonProjects, { recursive: true })
        }
        return carbonProjects
    } catch {
        return app.getPath('home')
    }
})

ipcMain.handle('recent-folders:get', () => {
    return loadRecentFolders()
})

ipcMain.handle('recent-folders:add', (_, folderPath: string) => {
    const folders = loadRecentFolders()
    // Remove duplicate, prepend to front
    const filtered = folders.filter(f => f !== folderPath)
    filtered.unshift(folderPath)
    // Trim to max
    const trimmed = filtered.slice(0, MAX_RECENT_FOLDERS)
    saveRecentFolders(trimmed)
    return trimmed
})

ipcMain.handle('recent-folders:remove', (_, folderPath: string) => {
    const folders = loadRecentFolders().filter(f => f !== folderPath)
    saveRecentFolders(folders)
    return folders
})

// Debugger IPC Handlers
const debugService = getDebugger()

// Forward debugger events to renderer
debugService.on('stateChanged', (state: DebugState) => {
    mainWindow?.webContents.send('debugger:state-changed', state)
})

debugService.on('stdout', (data: string) => {
    mainWindow?.webContents.send('debugger:stdout', data)
})

debugService.on('stderr', (data: string) => {
    mainWindow?.webContents.send('debugger:stderr', data)
})

ipcMain.handle('debugger:start', async (_, code: string, breakpoints: { line: number }[], language?: 'c' | 'cpp', filePath?: string, rootPath?: string) => {
    if (isUpdateMandatoryActive()) {
        return {
            success: false,
            error: 'Update required: Please download and install the latest version of CarbonCode to continue.'
        }
    }
    analytics.trackDebugStarted(language || 'cpp')
    return await debugService.start(code, breakpoints, language, filePath, rootPath)
})

ipcMain.handle('debugger:evaluate', async (_, expression: string) => {
    return await debugService.evaluateExpression(expression)
})

ipcMain.handle('debugger:stop', async () => {
    await debugService.stop()
})

ipcMain.handle('debugger:step-over', async () => {
    await debugService.stepOver()
})

ipcMain.handle('debugger:step-into', async () => {
    await debugService.stepInto()
})

ipcMain.handle('debugger:step-out', async () => {
    await debugService.stepOut()
})

ipcMain.handle('debugger:continue', async () => {
    await debugService.continue()
})

ipcMain.handle('debugger:get-state', () => {
    return debugService.getState()
})

ipcMain.handle('debugger:set-breakpoint', async (_, file: string, line: number) => {
    return await debugService.setBreakpoint(file, line)
})

ipcMain.handle('debugger:remove-breakpoint', async (_, id: number) => {
    await debugService.removeBreakpoint(id)
})

// Analytics IPC handlers
ipcMain.handle('analytics:track', (_, eventName: string, params?: Record<string, unknown>) => {
    switch (eventName) {
        case 'file_created':
            analytics.trackFileCreated(params?.language as string || 'unknown')
            break
        case 'file_opened':
            analytics.trackFileOpened(params?.language as string || 'unknown')
            break
        case 'code_compiled':
            analytics.trackCodeCompiled(params?.language as string || 'unknown', params?.lineCount as number || 0)
            break
        case 'code_run':
            analytics.trackCodeRun(params?.language as string || 'unknown', params?.lineCount as number || 0, params?.consoleMode as string)
            break
        case 'code_run_error':
            analytics.trackCodeRunError(params?.language as string || 'unknown', params?.lineCount as number || 0, params?.errorMessage as string || '')
            break
        case 'debug_started':
            analytics.trackDebugStarted(params?.language as string || 'unknown')
            break
        case 'code_image_exported':
            analytics.trackCodeImageExported(params?.language as string || 'unknown', params?.action as string || 'unknown', params?.theme as string || 'unknown')
            break
        case 'project_created':
            analytics.trackProjectCreated(params?.templateId as string || 'unknown', params?.projectName as string)
            break
        default:
            analytics.trackGeneric(eventName, params)
            break
    }
})

ipcMain.handle('analytics:set-consent', (_, consent: boolean) => {
    analytics.setAnalyticsConsent(consent)
})

ipcMain.handle('analytics:get-consent', () => {
    return analytics.hasAnalyticsConsent()
})

ipcMain.handle('analytics:has-been-asked', () => {
    return analytics.hasBeenAskedAboutAnalytics()
})

// File watch handlers
ipcMain.handle('file:watch-start', (_, filePath: string) => {
    if (fileWatchers.has(filePath)) return

    const watcher = watch(filePath, { persistent: false }, () => {
        const entry = fileWatchers.get(filePath)
        if (!entry) return

        // Debounce: cancel previous timeout, set new one (300ms)
        if (entry.timeout) clearTimeout(entry.timeout)
        entry.timeout = setTimeout(() => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('file:changed', filePath)
            }
        }, 300)
    })

    fileWatchers.set(filePath, { watcher, timeout: null })
})

ipcMain.handle('file:watch-stop', (_, filePath: string) => {
    const entry = fileWatchers.get(filePath)
    if (entry) {
        if (entry.timeout) clearTimeout(entry.timeout)
        entry.watcher.close()
        fileWatchers.delete(filePath)
    }
})

ipcMain.handle('shell:open-external', (_, url: string) => {
    if (!url.startsWith('https:')) {
        console.warn(`Blocked opening of non-https URL: ${url}`)
        return
    }
    shell.openExternal(url)
})

ipcMain.handle('shell:show-item-in-folder', (_, filePath: string) => {
    if (!filePath) return
    shell.showItemInFolder(filePath)
})

// Find in files
const DEFAULT_SEARCH_EXCLUDE = ['node_modules', '.git', 'build', 'dist', 'release', '.vscode', '.idea', '__pycache__']
const MAX_SEARCH_RESULTS = 1000

function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface SearchOptions {
    caseSensitive?: boolean
    wholeWord?: boolean
    regex?: boolean
    includePattern?: string
}

interface SearchResult {
    file: string
    line: number
    column: number
    matchText: string
    lineContent: string
}

function matchesIncludePattern(fileName: string, pattern?: string): boolean {
    if (!pattern) return true
    // Simple glob-to-regex conversion for basic patterns like "*.cpp" or "*.{cpp,h}"
    const rxStr = pattern
        .replace(/\./g, '\\.')
        .replace(/\*/g, '.*')
        .replace(/\{/g, '(')
        .replace(/}/g, ')')
        .replace(/,/g, '|')
    return new RegExp(`^${rxStr}$`, 'i').test(fileName)
}

ipcMain.handle('fs:find-in-files', async (_, rootPath: string, query: string, options?: SearchOptions): Promise<{ results: SearchResult[]; truncated: boolean }> => {
    if (!query || !rootPath || !existsSync(rootPath)) {
        return { results: [], truncated: false }
    }

    const caseSensitive = options?.caseSensitive ?? false
    const wholeWord = options?.wholeWord ?? false
    const isRegex = options?.regex ?? false
    const includePattern = options?.includePattern

    // Build the regex
    let pattern: string
    if (isRegex) {
        pattern = query
    } else {
        pattern = escapeRegex(query)
    }
    if (wholeWord) {
        pattern = `\\b${pattern}\\b`
    }
    const flags = caseSensitive ? 'g' : 'gi'
    let rx: RegExp
    try {
        rx = new RegExp(pattern, flags)
    } catch {
        return { results: [], truncated: false }
    }

    const results: SearchResult[] = []
    let truncated = false

    // Walk file tree recursively
    function walkDir(dir: string): void {
        if (truncated) return
        let entries: string[]
        try {
            entries = readdirSync(dir)
        } catch {
            return
        }
        for (const entry of entries) {
            if (truncated) return
            const fullPath = join(dir, entry)
            try {
                const st = statSync(fullPath)
                if (st.isDirectory()) {
                    if (!DEFAULT_SEARCH_EXCLUDE.includes(entry) && !entry.startsWith('.') && fullPath !== rootPath) {
                        walkDir(fullPath)
                    }
                } else if (st.isFile()) {
                    // Check include pattern
                    if (!matchesIncludePattern(entry, includePattern)) continue
                    // Skip binary-ish files
                    const ext = entry.split('.').pop()?.toLowerCase() || ''
                    if (['exe', 'dll', 'so', 'dylib', 'bin', 'obj', 'o', 'class', 'jar', 'png', 'jpg', 'jpeg', 'gif', 'ico', 'svg', 'woff', 'woff2', 'ttf', 'eot', 'zip', 'tar', 'gz', '7z', 'rar'].includes(ext)) continue

                    try {
                        const content = readFileSync(fullPath, 'utf-8')
                        const lines = content.split('\n')
                        for (let i = 0; i < lines.length; i++) {
                            rx.lastIndex = 0
                            const match = rx.exec(lines[i])
                            if (match) {
                                const column = (match.index || 0) + 1
                                results.push({
                                    file: fullPath,
                                    line: i + 1,
                                    column,
                                    matchText: match[0],
                                    lineContent: lines[i].trimEnd()
                                })
                                if (results.length >= MAX_SEARCH_RESULTS) {
                                    truncated = true
                                    return
                                }
                            }
                        }
                    } catch {
                        // Skip unreadable files
                    }
                }
            } catch {
                // Skip inaccessible entries
            }
        }
    }

    walkDir(rootPath)
    return { results, truncated }
})

ipcMain.handle('app:consume-launch-paths', () => {
    rendererReadyForPaths = true
    const files = pendingLaunchFiles.splice(0, pendingLaunchFiles.length)
    const folders = pendingLaunchFolders.splice(0, pendingLaunchFolders.length)
    return { files, folders }
})

// App lifecycle
app.whenReady().then(() => {
    if (!gotSingleInstanceLock) return
    // Force app name for Windows taskbar
    app.setName('CarbonCode')

    createWindow()

    // Track app launch (only if user has consented)
    analytics.trackAppLaunch()
    analytics.startHeartbeat()

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow()
        }
    })
})

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit()
    }
})

app.on('before-quit', () => {
    analytics.flushAndSaveOnQuit()
    debugService.stop()
    // Close all file watchers
    for (const [, entry] of fileWatchers) {
        if (entry.timeout) clearTimeout(entry.timeout)
        entry.watcher.close()
    }
    fileWatchers.clear()
})

app.on('will-quit', () => {
    globalShortcut.unregisterAll()
})
