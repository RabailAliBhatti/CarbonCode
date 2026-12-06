import { execSync, spawn, ChildProcess, SpawnOptions } from 'child_process'
import { writeFileSync, readFileSync, unlinkSync, existsSync, mkdirSync, rmSync, readdirSync } from 'fs'
import { basename, extname, join, dirname } from 'path'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import { app } from 'electron'

export type SupportedLanguage = 'c' | 'cpp' | 'java' | 'python' | 'plaintext'

export interface RuntimeInfo {
    language: SupportedLanguage
    compilerPath: string | null
    runtimePath?: string | null
    source: 'custom' | 'bundled' | 'system' | 'none'
    version?: string
}

export interface RunRequest {
    language: SupportedLanguage
    code: string
    filePath?: string | null
    rootPath?: string | null
    cppStandard?: string
    cStandard?: string
    runInExternalConsole?: boolean
}

// Store running processes for potential cancellation
let currentProcess: ChildProcess | null = null

// Store the detected compiler path
let detectedCompilerPath: string | null = null
let detectedCCompilerPath: string | null = null
let detectedJavaCompilerPath: string | null = null
let detectedJavaRuntimePath: string | null = null
let detectedPythonPath: string | null = null

// Whether the detected compiler is the bundled one
let isBundledCompiler = false

// ponytail: one helper replaces 7 identical try/rmSync/catch blocks
function cleanupDir(dir: string) {
    try {
        if (!dir || (!dir.includes('carboncode-') && !dir.includes('tmp') && !dir.includes('Temp'))) return
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    } catch { }
}

// ponytail: merged getBundledCompilerPath + getBundledMingwBinDir into one lookup
function findBundledMingw(): string | null {
    const candidates: string[] = []
    if (process.resourcesPath) {
        candidates.push(join(process.resourcesPath, 'mingw64', 'bin'))
    }
    try {
        if (app?.getAppPath) {
            candidates.push(join(app.getAppPath(), 'vendor', 'mingw64', 'bin'))
        }
    } catch { }

    for (const dir of candidates) {
        try { if (existsSync(dir)) return dir } catch { }
    }
    return null
}

function getBundledCompilerPath(): string | null {
    const binDir = findBundledMingw()
    if (!binDir) return null
    const gpp = join(binDir, 'g++.exe')
    return existsSync(gpp) ? gpp : null
}

function getBundledCCompilerPath(): string | null {
    const binDir = findBundledMingw()
    if (!binDir) return null
    const gcc = join(binDir, 'gcc.exe')
    return existsSync(gcc) ? gcc : null
}

function getBundledMingwEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env }
    const binDir = findBundledMingw()
    if (binDir) env.PATH = `${binDir};${env.PATH || ''}`
    return env
}

// Track the source type for UI display
let compilerSource: 'custom' | 'bundled' | 'system' | 'none' = 'none'
let javaSource: 'custom' | 'bundled' | 'system' | 'none' = 'none'
let javaVersion: string | undefined
let pythonSource: 'custom' | 'system' | 'none' = 'none'
let pythonVersion: string | undefined

/**
 * Set a custom compiler path from user settings.
 * Resets the cached detection so the next compile uses the new path.
 */
export function setCustomCompilerPath(customPath: string): void {
    // Reset cache to force re-detection
    detectedCompilerPath = null
    detectedCCompilerPath = null
    isBundledCompiler = false
    compilerSource = 'none'

    if (customPath && existsSync(customPath)) {
        console.log('Custom compiler path set:', customPath)
        detectedCompilerPath = customPath
        detectedCCompilerPath = customPath
        isBundledCompiler = false
        compilerSource = 'custom'
    }
}

/**
 * Get information about the active compiler for UI display
 */
export function getCompilerInfo(): { path: string | null, source: string } {
    return {
        path: detectedCompilerPath,
        source: compilerSource
    }
}

export function setCustomJavaPath(javaPath: string): void {
    detectedJavaCompilerPath = null
    detectedJavaRuntimePath = null
    javaSource = 'none'
    javaVersion = undefined

    if (javaPath && existsSync(javaPath)) {
        detectedJavaCompilerPath = javaPath
        detectedJavaRuntimePath = javaPath.replace(/javac(\.exe)?$/i, process.platform === 'win32' ? 'java.exe' : 'java')
        javaSource = 'custom'
    }
}

export function hydrateJavaRuntimeCache(cached: {
    compilerPath: string
    runtimePath: string
    source: 'custom' | 'bundled' | 'system'
    version?: string
}): boolean {
    if (!cached.compilerPath || !cached.runtimePath) return false
    if (!existsSync(cached.compilerPath) || !existsSync(cached.runtimePath)) return false
    detectedJavaCompilerPath = cached.compilerPath
    detectedJavaRuntimePath = cached.runtimePath
    javaSource = cached.source
    javaVersion = cached.version
    return true
}

export function hydratePythonRuntimeCache(cached: {
    runtimePath: string
    source: 'custom' | 'system'
    version?: string
}): boolean {
    if (!cached.runtimePath || !existsSync(cached.runtimePath)) return false
    detectedPythonPath = cached.runtimePath
    pythonSource = cached.source
    pythonVersion = cached.version
    return true
}

function normalizeJavaToolPath(basePath: string, tool: 'java' | 'javac') {
    const exe = process.platform === 'win32' ? `${tool}.exe` : tool
    return basePath.toLowerCase().endsWith(exe.toLowerCase()) ? basePath : join(basePath, 'bin', exe)
}

function getBundledJdkPath(tool: 'java' | 'javac'): string | null {
    const exe = process.platform === 'win32' ? `${tool}.exe` : tool
    const candidates = [
        join(process.resourcesPath || '', 'jdk', 'bin', exe),
        join(app.getAppPath(), 'vendor', 'jdk', 'bin', exe)
    ]

    return candidates.find(candidate => existsSync(candidate)) || null
}

function getJavaVersion(javacPath: string): string | undefined {
    try {
        const cmd = javacPath.includes(' ') ? `"${javacPath}" -version` : `${javacPath} -version`
        const output = execSync(cmd, {
            stdio: 'pipe',
            timeout: 5000,
            windowsHide: true
        }).toString()
        return output.trim()
    } catch (e: unknown) {
        if (e instanceof Error) {
            const stderr = (e as NodeJS.ErrnoException & { stderr?: Buffer }).stderr?.toString?.().trim()
            return stderr || undefined
        }
        return undefined
    }
}

export async function detectJavaRuntime(javaHome?: string, javaCompilerPath?: string): Promise<RuntimeInfo> {
    if (detectedJavaCompilerPath && detectedJavaRuntimePath) {
        return {
            language: 'java',
            compilerPath: detectedJavaCompilerPath,
            runtimePath: detectedJavaRuntimePath,
            source: javaSource,
            version: javaVersion
        }
    }

    const customCandidates: Array<{ javac: string, java: string, source: 'custom' | 'bundled' | 'system' }> = []

    if (javaCompilerPath) {
        customCandidates.push({
            javac: javaCompilerPath,
            java: javaCompilerPath.replace(/javac(\.exe)?$/i, process.platform === 'win32' ? 'java.exe' : 'java'),
            source: 'custom'
        })
    }

    if (javaHome) {
        customCandidates.push({
            javac: normalizeJavaToolPath(javaHome, 'javac'),
            java: normalizeJavaToolPath(javaHome, 'java'),
            source: 'custom'
        })
    }

    const bundledJavac = getBundledJdkPath('javac')
    const bundledJava = getBundledJdkPath('java')
    if (bundledJavac && bundledJava) {
        customCandidates.push({ javac: bundledJavac, java: bundledJava, source: 'bundled' })
    }

    if (process.env.JAVA_HOME) {
        customCandidates.push({
            javac: normalizeJavaToolPath(process.env.JAVA_HOME, 'javac'),
            java: normalizeJavaToolPath(process.env.JAVA_HOME, 'java'),
            source: 'system'
        })
    }

    for (const candidate of customCandidates) {
        if (!existsSync(candidate.javac) || !existsSync(candidate.java)) continue
        try {
            execSync(`${candidate.javac.includes(' ') ? `"${candidate.javac}"` : candidate.javac} -version`, {
                stdio: 'pipe',
                timeout: 5000,
                windowsHide: true
            })
            detectedJavaCompilerPath = candidate.javac
            detectedJavaRuntimePath = candidate.java
            javaSource = candidate.source
            javaVersion = getJavaVersion(candidate.javac)
            return {
                language: 'java',
                compilerPath: detectedJavaCompilerPath,
                runtimePath: detectedJavaRuntimePath,
                source: javaSource,
                version: javaVersion
            }
        } catch {
            // Try next candidate
        }
    }

    try {
        execSync('javac -version', {
            stdio: 'pipe',
            timeout: 5000,
            windowsHide: true
        })
        execSync('java -version', {
            stdio: 'pipe',
            timeout: 5000,
            windowsHide: true
        })
        detectedJavaCompilerPath = 'javac'
        detectedJavaRuntimePath = 'java'
        javaSource = 'system'
        javaVersion = getJavaVersion('javac')
        return {
            language: 'java',
            compilerPath: detectedJavaCompilerPath,
            runtimePath: detectedJavaRuntimePath,
            source: javaSource,
            version: javaVersion
        }
    } catch {
        javaSource = 'none'
        return {
            language: 'java',
            compilerPath: null,
            runtimePath: null,
            source: 'none'
        }
    }
}

export function setCustomPythonPath(pythonPath: string): void {
    detectedPythonPath = null
    pythonSource = 'none'
    pythonVersion = undefined

    if (pythonPath && existsSync(pythonPath)) {
        detectedPythonPath = pythonPath
        pythonSource = 'custom'
        try {
            const cmd = pythonPath.includes(' ') ? `"${pythonPath}" --version` : `${pythonPath} --version`
            const out = execSync(cmd, { stdio: 'pipe', timeout: 5000, windowsHide: true }).toString().trim()
            if (out && !out.toLowerCase().includes('was not found')) {
                pythonVersion = out
            }
        } catch { }
    }
}

export function getPythonInfo(): { path: string | null, source: string, version?: string } {
    return {
        path: detectedPythonPath,
        source: pythonSource,
        version: pythonVersion
    }
}

function getPythonVersionString(pythonPathOrCmd: string): string | undefined {
    try {
        const cmd = pythonPathOrCmd.includes(' ') ? `"${pythonPathOrCmd}" --version` : `${pythonPathOrCmd} --version`
        const out = execSync(cmd, { stdio: 'pipe', timeout: 5000, windowsHide: true }).toString().trim()
        if (out && !out.toLowerCase().includes('was not found') && !out.toLowerCase().includes('microsoft store')) {
            return out
        }
    } catch { }
    return undefined
}

export async function detectPython(customPath?: string): Promise<RuntimeInfo> {
    if (detectedPythonPath) {
        return {
            language: 'python',
            compilerPath: null,
            runtimePath: detectedPythonPath,
            source: pythonSource,
            version: pythonVersion
        }
    }

    // 1. Check custom path if supplied
    if (customPath && existsSync(customPath)) {
        const ver = getPythonVersionString(customPath)
        if (ver) {
            detectedPythonPath = customPath
            pythonSource = 'custom'
            pythonVersion = ver
            return {
                language: 'python',
                compilerPath: null,
                runtimePath: detectedPythonPath,
                source: pythonSource,
                version: pythonVersion
            }
        }
    }

    // 2. On Windows, check py launcher first as it detects active python installations
    if (process.platform === 'win32') {
        try {
            const exePath = execSync('py -c "import sys; print(sys.executable)"', {
                stdio: 'pipe',
                timeout: 5000,
                windowsHide: true
            }).toString().trim()

            if (exePath && existsSync(exePath)) {
                const ver = getPythonVersionString(exePath)
                if (ver) {
                    detectedPythonPath = exePath
                    pythonSource = 'system'
                    pythonVersion = ver
                    return {
                        language: 'python',
                        compilerPath: null,
                        runtimePath: detectedPythonPath,
                        source: pythonSource,
                        version: pythonVersion
                    }
                }
            }
        } catch { }

        // Also check standard AppData/Local/Programs/Python paths on Windows
        try {
            const localAppData = process.env.LOCALAPPDATA
            if (localAppData) {
                const pyDir = join(localAppData, 'Programs', 'Python')
                if (existsSync(pyDir)) {
                    const { readdirSync } = await import('fs')
                    const entries = readdirSync(pyDir)
                    for (const entry of entries) {
                        const candidate = join(pyDir, entry, 'python.exe')
                        if (existsSync(candidate)) {
                            const ver = getPythonVersionString(candidate)
                            if (ver) {
                                detectedPythonPath = candidate
                                pythonSource = 'system'
                                pythonVersion = ver
                                return {
                                    language: 'python',
                                    compilerPath: null,
                                    runtimePath: detectedPythonPath,
                                    source: pythonSource,
                                    version: pythonVersion
                                }
                            }
                        }
                    }
                }
            }
        } catch { }
    }

    // 3. Try standard candidate commands
    const candidates = process.platform === 'win32'
        ? ['python.exe', 'python3.exe', 'py.exe']
        : ['python3', 'python']

    for (const cmd of candidates) {
        const ver = getPythonVersionString(cmd)
        if (ver) {
            detectedPythonPath = cmd
            pythonSource = 'system'
            pythonVersion = ver
            return {
                language: 'python',
                compilerPath: null,
                runtimePath: detectedPythonPath,
                source: pythonSource,
                version: pythonVersion
            }
        }
    }

    pythonSource = 'none'
    return {
        language: 'python',
        compilerPath: null,
        runtimePath: null,
        source: 'none'
    }
}

/**
 * Detect available C++ compiler
 * Priority: Custom user path > Bundled MinGW > System PATH
 */
export async function detectCompiler(customPath?: string): Promise<string | null> {
    // Return cached result if available
    if (detectedCompilerPath) return detectedCompilerPath

    // 1. Check custom user-defined path FIRST
    if (customPath && existsSync(customPath)) {
        console.log('Using custom compiler from settings:', customPath)
        detectedCompilerPath = customPath
        isBundledCompiler = false
        compilerSource = 'custom'
        return customPath
    }

    // 2. Check for bundled compiler
    const bundledPath = getBundledCompilerPath()
    if (bundledPath) {
        console.log('Using bundled MinGW compiler:', bundledPath)
        detectedCompilerPath = bundledPath
        isBundledCompiler = true
        compilerSource = 'bundled'
        return bundledPath
    }

    // 3. Fall back to system PATH compilers
    console.log('No custom or bundled compiler found. Searching system PATH...')
    const compilers = [
        { cmd: 'g++', args: ['--version'] },
        { cmd: 'clang++', args: ['--version'] },
        { cmd: 'cl.exe', args: [] }  // MSVC
    ]

    for (const compiler of compilers) {
        try {
            execSync(`${compiler.cmd} ${compiler.args.join(' ')}`, {
                stdio: 'pipe',
                timeout: 5000,
                windowsHide: true
            })
            console.log('Found system compiler:', compiler.cmd)
            detectedCompilerPath = compiler.cmd
            isBundledCompiler = false
            compilerSource = 'system'
            return compiler.cmd
        } catch {
            // Try next compiler
        }
    }

    compilerSource = 'none'
    return null
}

/**
 * Detect available C compiler
 * Priority: Custom user path > Bundled MinGW gcc > System PATH (gcc, clang, cl.exe)
 */
export async function detectCCompiler(customPath?: string): Promise<string | null> {
    if (detectedCCompilerPath) return detectedCCompilerPath

    if (customPath && existsSync(customPath)) {
        console.log('Using custom C compiler from settings:', customPath)
        detectedCCompilerPath = customPath
        isBundledCompiler = false
        compilerSource = 'custom'
        return customPath
    }

    const bundledPath = getBundledCCompilerPath()
    if (bundledPath) {
        console.log('Using bundled MinGW C compiler:', bundledPath)
        detectedCCompilerPath = bundledPath
        isBundledCompiler = true
        compilerSource = 'bundled'
        return bundledPath
    }

    const compilers = [
        { cmd: 'gcc', args: ['--version'] },
        { cmd: 'clang', args: ['--version'] },
        { cmd: 'cl.exe', args: [] }
    ]

    for (const compiler of compilers) {
        try {
            execSync(`${compiler.cmd} ${compiler.args.join(' ')}`, {
                stdio: 'pipe',
                timeout: 5000,
                windowsHide: true
            })
            console.log('Found system C compiler:', compiler.cmd)
            detectedCCompilerPath = compiler.cmd
            isBundledCompiler = false
            compilerSource = 'system'
            return compiler.cmd
        } catch {
            // Try next
        }
    }

    return null
}

/**
 * Get the actual compiler path to use for compilation
 */
function getCompilerPath(): string | null {
    return detectedCompilerPath
}

// Result of compilation phase only
export interface CompileResult {
    success: boolean
    error?: string
    executablePath?: string
    tempDir?: string // Need to keep temp dir to run
    compileTime?: number
}

/**
 * Resolve include directories from the active source file and workspace root
 */
function getIncludeDirs(filePath?: string | null, rootPath?: string | null): string[] {
    const dirs: string[] = []
    if (filePath) {
        try {
            const dir = dirname(filePath)
            if (dir && existsSync(dir) && !dirs.includes(dir)) {
                dirs.push(dir)
            }
        } catch { }
    }
    if (rootPath) {
        try {
            if (existsSync(rootPath) && !dirs.includes(rootPath)) {
                dirs.push(rootPath)
            }
            const incDir = join(rootPath, 'include')
            if (existsSync(incDir) && !dirs.includes(incDir)) {
                dirs.push(incDir)
            }
        } catch { }
    }
    return dirs
}

/**
 * Compile C++ code only
 */
export async function compileCode(
    code: string,
    cppStandard: string,
    filePath?: string | null,
    rootPath?: string | null,
    debugSymbols = false
): Promise<CompileResult> {
    const compiler = await detectCompiler()

    if (!compiler) {
        return {
            success: false,
            error: '❌ No C++ compiler found!\n\nThe bundled compiler was not detected. Please reinstall CarbonCode or install MinGW-w64 / Visual Studio Build Tools manually.'
        }
    }

    // Create unique temporary directory
    const tempDir = join(tmpdir(), `cpp-ide-${randomUUID()}`)
    const sourceFile = join(tempDir, 'main.cpp')
    const exeExtension = process.platform === 'win32' ? '.exe' : ''
    const executableFile = join(tempDir, `main${exeExtension}`)

    try {
        // Create temp directory
        mkdirSync(tempDir, { recursive: true })

        // Write source code to temp file
        writeFileSync(sourceFile, code, 'utf-8')

        // Auto-promote C++ standard if newer features are explicitly used in source code
        let effectiveCppStandard = cppStandard || 'c++17'
        const stdHierarchy: Record<string, number> = {
            'c++11': 11,
            'c++14': 14,
            'c++17': 17,
            'c++20': 20,
            'c++23': 23
        }
        const currentStdLevel = stdHierarchy[effectiveCppStandard.toLowerCase()] || 17

        if (currentStdLevel < 17 && (code.includes('<filesystem>') || code.includes('std::filesystem') || code.includes('<string_view>') || code.includes('std::string_view') || code.includes('<optional>') || code.includes('std::optional') || code.includes('<variant>') || code.includes('std::variant') || code.includes('<any>') || code.includes('std::any'))) {
            effectiveCppStandard = 'c++17'
        } else if (currentStdLevel < 20 && (code.includes('<ranges>') || code.includes('std::ranges') || code.includes('<concepts>') || code.includes('<format>') || code.includes('std::format') || code.includes('std::span') || code.includes('<span') || code.includes('<coroutine>') || code.includes('<numbers>') || code.includes('<barrier>') || code.includes('<latch>') || code.includes('<semaphore>') || code.includes('<stop_token>') || code.includes('<source_location>'))) {
            effectiveCppStandard = 'c++20'
        } else if (currentStdLevel < 23 && (code.includes('<print>') || code.includes('std::print') || code.includes('std::println'))) {
            effectiveCppStandard = 'c++23'
        }

        // Detect sibling or src/ .cpp files to compile multi-file projects seamlessly
        const extraCppFiles: string[] = []
        if (filePath && rootPath) {
            try {
                const targetDirs = [dirname(filePath), join(rootPath, 'src')]
                const currentBase = basename(filePath)
                for (const d of targetDirs) {
                    if (existsSync(d)) {
                        const entries = readdirSync(d)
                        for (const entry of entries) {
                            if (entry.endsWith('.cpp') && entry !== currentBase && !entry.startsWith('test_')) {
                                const fullEntryPath = join(d, entry)
                                if (!extraCppFiles.includes(fullEntryPath)) {
                                    extraCppFiles.push(fullEntryPath)
                                }
                            }
                        }
                    }
                }
            } catch { }
        }

        // Build compile command
        let compileCmd: string
        let compileArgs: string[]

        // Get the actual compiler path (might be bundled)
        const compilerPath = getCompilerPath() || compiler
        const includeDirs = getIncludeDirs(filePath, rootPath)

        if (compiler === 'cl.exe') {
            // MSVC compiler
            const msvcStd = effectiveCppStandard === 'c++23'
                ? '/std:c++latest'
                : (effectiveCppStandard === 'c++11' ? '/std:c++14' : `/std:${effectiveCppStandard}`)
            compileArgs = [
                '/EHsc',
                msvcStd,
                '/W4',
                ...(debugSymbols ? ['/Zi'] : []),
                `/Fe:${executableFile}`,
                sourceFile
            ]
            for (const inc of includeDirs) {
                compileArgs.push(`/I${inc}`)
            }
            compileCmd = compilerPath
        } else {
            // GCC/Clang
            compileArgs = [
                `-std=${effectiveCppStandard}`,
                '-Wall',
                '-Wextra',
                ...(debugSymbols ? ['-g', '-O0'] : []),
                '-o', executableFile,
                sourceFile
            ]
            for (const inc of includeDirs) {
                compileArgs.push(`-I${inc}`)
            }
            if (code.includes('graphics.h') || code.includes('windows.h') || code.includes('wingdi.h') || code.includes('raylib.h')) {
                if (!compileArgs.includes('-lgdi32')) compileArgs.push('-lgdi32')
                if (!compileArgs.includes('-luser32')) compileArgs.push('-luser32')
            }
            for (const extra of extraCppFiles) {
                compileArgs.push(extra)
            }
            if (code.includes('raylib.h')) {
                compileArgs.push('-lraylib', '-lopengl32', '-lgdi32', '-lwinmm')
            }
            if (code.includes('graphics.h') || code.includes('windows.h') || code.includes('wingdi.h')) {
                if (!compileArgs.includes('-lgdi32')) compileArgs.push('-lgdi32')
                if (!compileArgs.includes('-luser32')) compileArgs.push('-luser32')
            }
            compileCmd = compilerPath
        }

        // Build env with bundled MinGW path if applicable
        const compileEnv = isBundledCompiler ? getBundledMingwEnv() : undefined

        // Compile
        const compileStart = Date.now()
        const compileResult = await runCompilationProcess(compileCmd, compileArgs, tempDir, 30000, compileEnv)
        const compileTime = Date.now() - compileStart

        if (!compileResult.success) {
            cleanupDir(tempDir)

            let errorOutput = compileResult.stderr || compileResult.stdout
            if (errorOutput.includes("'std::filesystem' has not been declared") || (errorOutput.includes("filesystem") && errorOutput.includes("not been declared"))) {
                errorOutput += '\n\n💡 Tip: std::filesystem requires C++17 or higher. Set C++ Standard to C++17 or later in the top toolbar.'
            }

            return {
                success: false,
                error: `🔧 Compilation Error:\n\n${errorOutput}`,
                compileTime
            }
        }

        // Check if executable was created
        if (!existsSync(executableFile)) {
            cleanupDir(tempDir)

            return {
                success: false,
                error: '❌ Compilation failed: Executable not created',
                compileTime
            }
        }

        return {
            success: true,
            executablePath: executableFile,
            tempDir,
            compileTime
        }

    } catch (e: unknown) {
        cleanupDir(tempDir)
        const message = e instanceof Error ? e.message : String(e)
        return {
            success: false,
            error: `❌ Unexpected error: ${message}`
        }
    }
}

/**
 * Compile C code only
 */
export async function compileCCode(
    code: string,
    cStandard: string,
    filePath?: string | null,
    rootPath?: string | null,
    debugSymbols = false
): Promise<CompileResult> {
    const compiler = await detectCCompiler()

    if (!compiler) {
        return {
            success: false,
            error: '❌ No C compiler found!\n\nThe bundled compiler was not detected. Please reinstall CarbonCode or install MinGW-w64 / GCC manually.'
        }
    }

    // Create unique temporary directory
    const tempDir = join(tmpdir(), `c-ide-${randomUUID()}`)
    const sourceFile = join(tempDir, 'main.c')
    const exeExtension = process.platform === 'win32' ? '.exe' : ''
    const executableFile = join(tempDir, `main${exeExtension}`)

    try {
        // Create temp directory
        mkdirSync(tempDir, { recursive: true })

        // Write source code to temp file
        writeFileSync(sourceFile, code, 'utf-8')

        let compileCmd: string
        let compileArgs: string[]

        const compilerPath = detectedCCompilerPath || compiler
        const includeDirs = getIncludeDirs(filePath, rootPath)

        if (compiler === 'cl.exe' || compilerPath.toLowerCase().endsWith('cl.exe')) {
            // MSVC C compiler
            const msvcStd = (cStandard === 'c11' || cStandard === 'c17') ? `/std:${cStandard}` : '/std:c11'
            compileArgs = [
                '/EHsc',
                msvcStd,
                '/W4',
                ...(debugSymbols ? ['/Zi'] : []),
                `/Fe:${executableFile}`,
                sourceFile
            ]
            for (const inc of includeDirs) {
                compileArgs.push(`/I${inc}`)
            }
            compileCmd = compilerPath
        } else {
            // GCC / Clang
            compileArgs = [
                `-std=${cStandard || 'c17'}`,
                '-Wall',
                '-Wextra',
                ...(debugSymbols ? ['-g', '-O0'] : []),
                '-o', executableFile,
                sourceFile
            ]
            for (const inc of includeDirs) {
                compileArgs.push(`-I${inc}`)
            }
            if (code.includes('graphics.h') || code.includes('windows.h') || code.includes('wingdi.h') || code.includes('raylib.h')) {
                if (!compileArgs.includes('-lgdi32')) compileArgs.push('-lgdi32')
                if (!compileArgs.includes('-luser32')) compileArgs.push('-luser32')
            }
            compileCmd = compilerPath
        }

        const compileEnv = isBundledCompiler ? getBundledMingwEnv() : undefined

        const compileStart = Date.now()
        const compileResult = await runCompilationProcess(compileCmd, compileArgs, tempDir, 30000, compileEnv)
        const compileTime = Date.now() - compileStart

        if (!compileResult.success) {
            cleanupDir(tempDir)

            return {
                success: false,
                error: `🔧 Compilation Error:\n\n${compileResult.stderr || compileResult.stdout}`,
                compileTime
            }
        }

        if (!existsSync(executableFile)) {
            cleanupDir(tempDir)

            return {
                success: false,
                error: '❌ Compilation failed: Executable not created',
                compileTime
            }
        }

        return {
            success: true,
            executablePath: executableFile,
            tempDir,
            compileTime
        }

    } catch (e: unknown) {
        cleanupDir(tempDir)
        const message = e instanceof Error ? e.message : String(e)
        return {
            success: false,
            error: `❌ Unexpected error: ${message}`
        }
    }
}



export async function compileJavaCode(code: string, filePath?: string | null, rootPath?: string | null): Promise<CompileResult & { mainClass?: string }> {
    const runtime = await detectJavaRuntime()

    if (!runtime.compilerPath || !runtime.runtimePath) {
        return {
            success: false,
            error: 'No Java JDK found!\n\nInstall a JDK with javac, set JAVA_HOME, or configure the Java compiler path in Settings.'
        }
    }

    const tempDir = join(tmpdir(), `carboncode-java-${randomUUID()}`)

    // Extract the public class name from code to ensure filename matches
    let mainClass = 'Main'
    const classMatch = code.match(/\bpublic\s+class\s+(\w+)/)
    if (classMatch) {
        mainClass = classMatch[1]
    } else if (filePath) {
        mainClass = basename(filePath, extname(filePath))
    }

    const packageMatch = code.match(/\bpackage\s+([\w.]+)\s*;/)
    const packageName = packageMatch ? packageMatch[1] : ''
    const qualifiedMainClass = packageName ? `${packageName}.${mainClass}` : mainClass

    const sourceName = `${mainClass}.java`
    const sourceFile = join(tempDir, sourceName)

    try {
        mkdirSync(tempDir, { recursive: true })
        writeFileSync(sourceFile, code, 'utf-8')

        const javacCmd = runtime.compilerPath
        const javacArgs: string[] = ['-encoding', 'UTF-8']

        const sourceDirs: string[] = []
        if (filePath) {
            try {
                const dir = dirname(filePath)
                if (dir && existsSync(dir)) sourceDirs.push(dir)
            } catch { }
        }
        if (rootPath && existsSync(rootPath)) {
            if (!sourceDirs.includes(rootPath)) sourceDirs.push(rootPath)
            const srcSub = join(rootPath, 'src')
            if (existsSync(srcSub) && !sourceDirs.includes(srcSub)) {
                sourceDirs.push(srcSub)
            }
        }

        if (sourceDirs.length > 0) {
            const sep = process.platform === 'win32' ? ';' : ':'
            javacArgs.push('-sourcepath', sourceDirs.join(sep))
            javacArgs.push('-cp', `${tempDir}${sep}${sourceDirs.join(sep)}`)
        }

        javacArgs.push(sourceFile)

        const compileStart = Date.now()
        const compileResult = await runCompilationProcess(javacCmd, javacArgs, tempDir, 30000)
        const compileTime = Date.now() - compileStart

        if (!compileResult.success) {
            cleanupDir(tempDir)

            return {
                success: false,
                error: `Java Compilation Error:\n\n${compileResult.stderr || compileResult.stdout}`,
                compileTime
            }
        }

        return {
            success: true,
            tempDir,
            executablePath: runtime.runtimePath,
            compileTime,
            mainClass: qualifiedMainClass
        }
    } catch (e: unknown) {
        cleanupDir(tempDir)
        const message = e instanceof Error ? e.message : String(e)
        return {
            success: false,
            error: `Unexpected Java error: ${message}`
        }
    }
}

/**
 * Buffers and throttles a child-process stream so that output is forwarded to the
 * renderer in batches rather than one IPC message per tiny flush.
 */
function createThrottledStreamHandler(
    onData: (data: string) => void,
    flushIntervalMs = 100,
    maxBufferSize = 4096
) {
    let buffer = ''
    let timer: NodeJS.Timeout | null = null

    const flush = () => {
        if (timer) {
            clearTimeout(timer)
            timer = null
        }
        if (buffer) {
            onData(buffer)
            buffer = ''
        }
    }

    return {
        write: (chunk: string) => {
            buffer += chunk
            if (buffer.length >= maxBufferSize) {
                flush()
            } else if (!timer) {
                timer = setTimeout(flush, flushIntervalMs)
            }
        },
        flush
    }
}

// ponytail: merged startInteractiveProcess + startInteractiveCommand into one
function spawnProcess(
    command: string, args: string[], cwd: string,
    onStdout: (d: string) => void, onStderr: (d: string) => void, onExit: (code: number) => void,
    env?: NodeJS.ProcessEnv,
    tempDirToCleanup?: string
): ChildProcess {
    currentProcess = spawn(command, args, {
        cwd, shell: false, detached: true, windowsHide: true, ...(env ? { env } : {})
    })

    const stdoutH = createThrottledStreamHandler(onStdout)
    const stderrH = createThrottledStreamHandler(onStderr)

    const timeout = setTimeout(() => {
        if (currentProcess) {
            stderrH.write('\n⏱ Execution timed out after 30 seconds. Process was killed.\n')
            stderrH.flush()
            killProcess()
            onExit(-1)
        }
    }, 30000)

    currentProcess.stdout?.on('data', (d) => stdoutH.write(d.toString()))
    currentProcess.stderr?.on('data', (d) => stderrH.write(d.toString()))

    currentProcess.on('close', (code) => {
        clearTimeout(timeout)
        stdoutH.flush()
        stderrH.flush()
        currentProcess = null
        onExit(code || 0)
        if (tempDirToCleanup) {
            setTimeout(() => cleanupDir(tempDirToCleanup), 500)
        }
    })

    currentProcess.on('error', (err) => {
        onStderr(`Spawn Error: ${err.message}`)
        currentProcess = null
        onExit(1)
        if (tempDirToCleanup) {
            setTimeout(() => cleanupDir(tempDirToCleanup), 500)
        }
    })

    return currentProcess
}

export function startInteractiveProcess(
    executablePath: string,
    cwd: string,
    onStdout: (d: string) => void, onStderr: (d: string) => void, onExit: (code: number) => void,
    tempDirToCleanup?: string
): ChildProcess {
    const cmd = process.platform === 'win32' ? executablePath : `./${basename(executablePath)}`
    const env = isBundledCompiler ? getBundledMingwEnv() : undefined
    return spawnProcess(cmd, [], cwd, onStdout, onStderr, onExit, env, tempDirToCleanup)
}

export function startJavaProcess(
    javaPath: string,
    tempDir: string,
    mainClass: string,
    cwd: string,
    onStdout: (d: string) => void, onStderr: (d: string) => void, onExit: (code: number) => void
): ChildProcess {
    const cpSep = process.platform === 'win32' ? ';' : ':'
    const classpath = tempDir === cwd ? tempDir : `${tempDir}${cpSep}${cwd}`
    return spawnProcess(javaPath, ['-cp', classpath, mainClass], cwd, onStdout, onStderr, onExit, undefined, tempDir)
}

export function startPythonProcess(
    pythonPath: string,
    scriptPath: string,
    cwd: string,
    onStdout: (d: string) => void, onStderr: (d: string) => void, onExit: (code: number) => void,
    tempDirToCleanup?: string,
    env?: NodeJS.ProcessEnv
): ChildProcess {
    return spawnProcess(pythonPath, ['-u', scriptPath], cwd, onStdout, onStderr, onExit, env, tempDirToCleanup)
}

export function startExternalConsoleProcess(
    options: {
        title: string
        command: string
        args?: string[]
        cwd: string
        env?: NodeJS.ProcessEnv
        tempDirToCleanup?: string
    },
    onExit: (code: number) => void
): ChildProcess {
    const tempDir = options.tempDirToCleanup || join(tmpdir(), `carboncode-ext-${randomUUID()}`)
    if (!existsSync(tempDir)) {
        mkdirSync(tempDir, { recursive: true })
    }

    const batFile = join(tempDir, 'run_external.bat')
    const mingwBin = findBundledMingw()
    const cleanTitle = options.title.replace(/[&|<>^"']/g, '')

    let fullCommand = options.command.includes(' ') ? `"${options.command}"` : options.command
    if (options.args && options.args.length > 0) {
        const formattedArgs = options.args.map(a => a.includes(' ') ? `"${a}"` : a).join(' ')
        fullCommand += ` ${formattedArgs}`
    }

    const batLines = [
        '@echo off',
        'chcp 65001 >nul',
        `title CarbonCode - ${cleanTitle}`,
        mingwBin ? `set "PATH=${mingwBin};%PATH%"` : '',
        `cd /d "${options.cwd}"`,
        'cls',
        fullCommand,
        'set CC_EXIT_CODE=%ERRORLEVEL%',
        'echo.',
        'echo --------------------------------',
        'echo Process exited with return value %CC_EXIT_CODE%',
        'echo Press any key to continue . . .',
        'pause >nul',
        'exit %CC_EXIT_CODE%'
    ].filter(line => line !== '').join('\n')

    writeFileSync(batFile, batLines, 'utf-8')

    let proc: ChildProcess

    if (process.platform === 'win32') {
        proc = spawn('cmd.exe', ['/c', 'start', `CarbonCode - ${cleanTitle}`, '/wait', batFile], {
            cwd: options.cwd,
            shell: false,
            windowsHide: false,
            stdio: 'ignore'
        })
    } else if (process.platform === 'darwin') {
        const script = `tell application "Terminal" to do script "cd \\"${options.cwd}\\" && ${fullCommand}; echo ''; echo '--------------------------------'; read -n 1 -s -r -p 'Press any key to continue . . .'; exit"`
        proc = spawn('osascript', ['-e', script], { stdio: 'ignore' })
    } else {
        const bashCmd = `cd "${options.cwd}" && ${fullCommand}; echo ""; echo "--------------------------------"; read -n 1 -s -r -p "Press any key to continue . . ."`
        proc = spawn('x-terminal-emulator', ['-e', `bash -c '${bashCmd}'`], { stdio: 'ignore' })
    }

    currentProcess = proc

    proc.on('close', (code) => {
        if (currentProcess === proc) {
            currentProcess = null
        }
        onExit(code || 0)
        if (options.tempDirToCleanup) {
            setTimeout(() => cleanupDir(options.tempDirToCleanup!), 1000)
        }
    })

    proc.on('error', (err) => {
        console.error('External console process error:', err)
        if (currentProcess === proc) {
            currentProcess = null
        }
        onExit(1)
        if (options.tempDirToCleanup) {
            setTimeout(() => cleanupDir(options.tempDirToCleanup!), 1000)
        }
    })

    return proc
}

/**
 * Write to the running process stdin
 */
export function writeToProcess(input: string): boolean {
    if (currentProcess && currentProcess.stdin) {
        try {
            currentProcess.stdin.write(input)
            // Add newline if not present? Usually std::cin expects newline to flush buffer.
            // But let user handle Enter key.
            return true
        } catch (e: unknown) {
            console.error('Failed to write to process:', e)
            return false
        }
    }
    return false
}

export function killProcess(): boolean {
    if (currentProcess) {
        const pid = currentProcess.pid
        if (pid) {
            try {
                // On Windows, kill the entire process tree (parent + children)
                if (process.platform === 'win32') {
                    spawn('taskkill', ['/F', '/T', '/PID', String(pid)], {
                        stdio: 'ignore',
                        detached: true,
                        windowsHide: true
                    }).unref()
                } else {
                    // On Unix, send SIGTERM to process group
                    process.kill(-pid, 'SIGTERM')
                }
            } catch {
                // Fallback: kill the direct process
                try { currentProcess.kill('SIGKILL') } catch { }
            }
        } else {
            currentProcess.kill('SIGKILL')
        }
        currentProcess = null
        return true
    }
    return false
}


/**
 * Run compilation process (helper wrapper around runProcess for compile step)
 */
function runCompilationProcess(
    cmd: string,
    args: string[],
    cwd: string,
    timeout: number,
    env?: NodeJS.ProcessEnv
): Promise<{
    success: boolean
    stdout: string
    stderr: string
    exitCode: number | null
}> {
    return new Promise((resolve) => {
        let stdout = ''
        let stderr = ''

        const spawnOptions: SpawnOptions = {
            cwd,
            shell: false,
            windowsHide: true,
            ...(env ? { env } : {})
        }

        const proc = spawn(cmd, args, spawnOptions)

        const timer = setTimeout(() => {
            proc.kill()
        }, timeout)

        proc.stdout?.on('data', (data) => {
            stdout += data.toString()
        })

        proc.stderr?.on('data', (data) => {
            stderr += data.toString()
        })

        proc.on('close', (code) => {
            clearTimeout(timer)
            resolve({
                success: code === 0,
                stdout,
                stderr,
                exitCode: code
            })
        })

        proc.on('error', (err) => {
            clearTimeout(timer)
            resolve({
                success: false,
                stdout,
                stderr: err.message,
                exitCode: 1
            })
        })
    })
}

export type TestMatchMode = 'exact' | 'contains' | 'regex' | 'variable'

export interface TestCaseRunInput {
    id: string
    name: string
    input: string
    matchMode?: TestMatchMode
    variableCheck?: {
        expression: string
        lineNumber?: number | null
    }
}

export interface TestCaseRunRequest {
    language: SupportedLanguage
    code: string
    filePath?: string | null
    rootPath?: string | null
    cppStandard?: string
    cStandard?: string
    testCases: TestCaseRunInput[]
    timeoutMs?: number
}

export interface TestCaseRawResult {
    id: string
    stdout: string
    stderr: string
    exitCode: number | null
    timedOut: boolean
    executionTimeMs: number
    evaluatedValue?: string
    evaluationError?: string
    inspectedLine?: number
}

export interface TestBatchResponse {
    compileSuccess: boolean
    compileError?: string
    compileTimeMs?: number
    results: TestCaseRawResult[]
}

const MAX_TEST_CAPTURE_BYTES = 512 * 1024

function runSingleTestProcess(
    id: string,
    cmd: string,
    args: string[],
    cwd: string,
    stdinInput: string,
    timeoutMs: number,
    env?: NodeJS.ProcessEnv
): Promise<TestCaseRawResult> {
    return new Promise((resolve) => {
        const start = Date.now()
        let stdout = ''
        let stderr = ''
        let timedOut = false
        let resolved = false

        const proc = spawn(cmd, args, {
            cwd,
            shell: false,
            windowsHide: true,
            ...(env ? { env } : {})
        })

        const killTree = () => {
            try {
                if (process.platform === 'win32' && proc.pid) {
                    spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], {
                        stdio: 'ignore',
                        detached: true,
                        windowsHide: true
                    }).unref()
                } else {
                    proc.kill('SIGKILL')
                }
            } catch {
                try { proc.kill('SIGKILL') } catch { }
            }
        }

        const timer = setTimeout(() => {
            timedOut = true
            killTree()
        }, timeoutMs)

        proc.stdout?.on('data', (chunk: Buffer) => {
            if (stdout.length < MAX_TEST_CAPTURE_BYTES) {
                stdout += chunk.toString('utf-8')
            } else if (!timedOut) {
                timedOut = true
                stderr += '\n[Output truncated: exceeded 512KB limit]'
                killTree()
            }
        })

        proc.stderr?.on('data', (chunk: Buffer) => {
            if (stderr.length < MAX_TEST_CAPTURE_BYTES) {
                stderr += chunk.toString('utf-8')
            }
        })

        try {
            if (proc.stdin) {
                if (stdinInput.length > 0) {
                    proc.stdin.write(stdinInput.endsWith('\n') ? stdinInput : `${stdinInput}\n`)
                }
                proc.stdin.end()
            }
        } catch { }

        const finish = (code: number | null) => {
            if (resolved) return
            resolved = true
            clearTimeout(timer)
            resolve({
                id,
                stdout,
                stderr,
                exitCode: code,
                timedOut,
                executionTimeMs: Date.now() - start
            })
        }

        proc.on('close', (code) => finish(code))
        proc.on('error', (err) => {
            stderr += err.message
            finish(1)
        })
    })
}

/**
 * Locate the closing checkpoint line inside C/C++ main() (top-level return or closing brace).
 */
export function resolveMainExitLine(code: string): number | null {
    const isIdent = (ch: string) => /[A-Za-z0-9_]/.test(ch)
    let line = 1
    let braceDepth = 0
    let inMain = false
    let parenDepth = 0
    let expectingMainParen = false
    let expectingMainBrace = false
    let lastTopLevelReturnLine: number | null = null

    for (let i = 0; i < code.length; i++) {
        const ch = code[i]
        const next = code[i + 1]

        if (ch === '\n') {
            line++
            continue
        }

        // Line comment
        if (ch === '/' && next === '/') {
            i += 2
            while (i < code.length && code[i] !== '\n') i++
            if (i < code.length && code[i] === '\n') line++
            continue
        }

        // Block comment
        if (ch === '/' && next === '*') {
            i += 2
            while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) {
                if (code[i] === '\n') line++
                i++
            }
            i++
            continue
        }

        // String or char literal
        if (ch === '"' || ch === "'") {
            const quote = ch
            i++
            while (i < code.length) {
                if (code[i] === '\\') {
                    if (code[i + 1] === '\n') line++
                    i += 2
                    continue
                }
                if (code[i] === '\n') line++
                if (code[i] === quote) break
                i++
            }
            continue
        }

        // Handle waiting for main(...) signature
        if (expectingMainParen) {
            if (/\s/.test(ch)) continue
            if (ch === '(') {
                expectingMainParen = false
                parenDepth = 1
                continue
            }
            expectingMainParen = false
        }

        if (parenDepth > 0) {
            if (ch === '(') parenDepth++
            else if (ch === ')') {
                parenDepth--
                if (parenDepth === 0) expectingMainBrace = true
            }
            continue
        }

        if (expectingMainBrace) {
            if (/\s/.test(ch)) continue
            if (ch === '{') {
                expectingMainBrace = false
                inMain = true
                braceDepth = 1
                continue
            }
            expectingMainBrace = false
        }

        if (ch === '{') {
            braceDepth++
            continue
        }

        if (ch === '}') {
            braceDepth = Math.max(0, braceDepth - 1)
            if (inMain && braceDepth === 0) {
                return lastTopLevelReturnLine ?? line
            }
            continue
        }

        // Match identifiers at top-level or direct main scope
        if (/[A-Za-z_]/.test(ch)) {
            const prevChar = i > 0 ? code[i - 1] : ''
            if (isIdent(prevChar)) continue
            let end = i + 1
            while (end < code.length && isIdent(code[end])) end++
            const word = code.slice(i, end)

            if (!inMain && braceDepth === 0 && word === 'main') {
                expectingMainParen = true
            } else if (inMain && braceDepth === 1 && word === 'return') {
                lastTopLevelReturnLine = line
            }
            i = end - 1
        }
    }

    return lastTopLevelReturnLine
}

function findGdbTool(): string | null {
    const exeName = process.platform === 'win32' ? 'gdb.exe' : 'gdb'
    const binDir = findBundledMingw()
    if (binDir) {
        const bundledGdb = join(binDir, exeName)
        if (existsSync(bundledGdb)) return bundledGdb
    }
    try {
        execSync('gdb --version', { stdio: 'pipe', timeout: 3000, windowsHide: true })
        return 'gdb'
    } catch {
        return null
    }
}

function unescapeGdbMiString(raw: string): string {
    return raw
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t')
        .replace(/\\r/g, '\r')
}

function runSingleGdbTestProcess(
    id: string,
    gdbPath: string,
    exePath: string,
    sourceFileName: string,
    cwd: string,
    stdinInput: string,
    expression: string,
    targetLine: number,
    timeoutMs: number,
    tempDir: string,
    env?: NodeJS.ProcessEnv
): Promise<TestCaseRawResult> {
    const trimmedExpr = expression.trim()
    if (!trimmedExpr) {
        return Promise.resolve({
            id,
            stdout: '',
            stderr: '',
            exitCode: null,
            timedOut: false,
            executionTimeMs: 0,
            evaluationError: 'Enter a variable or expression to check.',
            inspectedLine: targetLine
        })
    }

    return new Promise((resolve) => {
        const start = Date.now()
        const safeId = id.replace(/[^A-Za-z0-9_-]/g, '_')
        const stdinFile = join(tempDir, `gdb-in-${safeId}-${randomUUID()}.txt`)
        const stdoutFile = join(tempDir, `gdb-out-${safeId}-${randomUUID()}.txt`)
        const fwd = (p: string) => p.replace(/\\/g, '/')

        writeFileSync(
            stdinFile,
            stdinInput.length > 0 ? (stdinInput.endsWith('\n') ? stdinInput : `${stdinInput}\n`) : '',
            'utf-8'
        )
        writeFileSync(stdoutFile, '', 'utf-8')

        const proc = spawn(gdbPath, ['--interpreter=mi', '-q', exePath], {
            cwd,
            shell: false,
            windowsHide: true,
            ...(env ? { env } : {})
        })

        let lineBuf = ''
        let stderr = ''
        let timedOut = false
        let resolved = false
        let exitCode: number | null = null
        let evaluatedValue: string | undefined
        let evaluationError: string | undefined
        let phase: 'init' | 'break' | 'run' | 'eval' | 'continue' | 'exiting' = 'init'

        const killTree = () => {
            try {
                if (process.platform === 'win32' && proc.pid) {
                    spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], {
                        stdio: 'ignore',
                        detached: true,
                        windowsHide: true
                    }).unref()
                } else {
                    proc.kill('SIGKILL')
                }
            } catch {
                try { proc.kill('SIGKILL') } catch { }
            }
        }

        const timer = setTimeout(() => {
            timedOut = true
            killTree()
        }, timeoutMs)

        const sendMi = (cmd: string) => {
            try {
                proc.stdin?.write(`${cmd}\n`)
            } catch { }
        }

        const exitGdb = () => {
            if (phase === 'exiting') return
            phase = 'exiting'
            sendMi('-gdb-exit')
        }

        const handleLine = (line: string) => {
            const trimmed = line.trim()
            if (!trimmed) return

            if (phase === 'init') {
                if (trimmed === '(gdb)') {
                    phase = 'break'
                    sendMi(`-break-insert -t ${sourceFileName}:${targetLine}`)
                }
                return
            }

            if (phase === 'break') {
                if (trimmed.startsWith('^error,')) {
                    const msgMatch = trimmed.match(/msg="((?:[^"\\]|\\.)*)"/)
                    evaluationError = msgMatch ? unescapeGdbMiString(msgMatch[1]) : `Could not set breakpoint at line ${targetLine}`
                    exitGdb()
                } else if (trimmed === '(gdb)' && !evaluationError) {
                    phase = 'run'
                    sendMi(`-interpreter-exec console "run < \\"${fwd(stdinFile)}\\" > \\"${fwd(stdoutFile)}\\""`)
                }
                return
            }

            if (phase === 'run') {
                if (trimmed.startsWith('*stopped,')) {
                    if (trimmed.includes('reason="breakpoint-hit"')) {
                        phase = 'eval'
                        const escapedExpr = trimmedExpr.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
                        sendMi(`-data-evaluate-expression "${escapedExpr}"`)
                    } else if (trimmed.includes('reason="exited-normally"')) {
                        exitCode = 0
                        evaluationError = `Program exited before reaching line ${targetLine}`
                        exitGdb()
                    } else if (trimmed.includes('reason="exited"')) {
                        const codeMatch = trimmed.match(/exit-code="([^"]+)"/)
                        exitCode = codeMatch ? parseInt(codeMatch[1], 8) : 1
                        evaluationError = `Program exited (code ${exitCode}) before reaching line ${targetLine}`
                        exitGdb()
                    } else {
                        const sigMatch = trimmed.match(/signal-meaning="([^"]+)"/)
                        exitCode = 1
                        evaluationError = sigMatch
                            ? `Program stopped (${sigMatch[1]}) before reaching line ${targetLine}`
                            : `Execution stopped before reaching line ${targetLine}`
                        exitGdb()
                    }
                }
                return
            }

            if (phase === 'eval') {
                if (trimmed.startsWith('^done,value="')) {
                    const valMatch = trimmed.match(/value="((?:[^"\\]|\\.)*)"/)
                    evaluatedValue = valMatch ? unescapeGdbMiString(valMatch[1]) : ''
                } else if (trimmed.startsWith('^error,')) {
                    const msgMatch = trimmed.match(/msg="((?:[^"\\]|\\.)*)"/)
                    evaluationError = msgMatch ? unescapeGdbMiString(msgMatch[1]) : `Failed to evaluate "${trimmedExpr}"`
                } else if (trimmed === '(gdb)' && (evaluatedValue !== undefined || evaluationError !== undefined)) {
                    phase = 'continue'
                    sendMi('-exec-continue')
                }
                return
            }

            if (phase === 'continue') {
                if (trimmed.startsWith('*stopped,')) {
                    if (trimmed.includes('reason="exited-normally"')) {
                        exitCode = 0
                    } else if (trimmed.includes('reason="exited"')) {
                        const codeMatch = trimmed.match(/exit-code="([^"]+)"/)
                        exitCode = codeMatch ? parseInt(codeMatch[1], 8) : 1
                    } else {
                        exitCode = 1
                    }
                    exitGdb()
                }
            }
        }

        proc.stdout?.on('data', (chunk: Buffer) => {
            lineBuf += chunk.toString('utf-8')
            const lines = lineBuf.split(/\r?\n/)
            lineBuf = lines.pop() || ''
            for (const l of lines) handleLine(l)
        })

        proc.stderr?.on('data', (chunk: Buffer) => {
            if (stderr.length < MAX_TEST_CAPTURE_BYTES) {
                stderr += chunk.toString('utf-8')
            }
        })

        const finish = (fallbackCode: number | null) => {
            if (resolved) return
            resolved = true
            clearTimeout(timer)
            if (lineBuf) handleLine(lineBuf)

            let stdout = ''
            try {
                if (existsSync(stdoutFile)) {
                    stdout = readFileSync(stdoutFile, 'utf-8').slice(0, MAX_TEST_CAPTURE_BYTES)
                }
            } catch { }

            try { if (existsSync(stdinFile)) unlinkSync(stdinFile) } catch { }
            try { if (existsSync(stdoutFile)) unlinkSync(stdoutFile) } catch { }

            resolve({
                id,
                stdout,
                stderr,
                exitCode: exitCode ?? fallbackCode,
                timedOut,
                executionTimeMs: Date.now() - start,
                evaluatedValue,
                evaluationError,
                inspectedLine: targetLine
            })
        }

        proc.on('close', (code) => finish(code))
        proc.on('error', (err) => {
            stderr += err.message
            evaluationError = evaluationError || err.message
            finish(1)
        })
    })
}

/**
 * Compile once (for C/C++/Java) and run all automated test cases sequentially with stdin + timeout protection.
 */
export async function runTestCasesBatch(request: TestCaseRunRequest): Promise<TestBatchResponse> {
    const timeoutMs = request.timeoutMs ?? 5000
    const needsVariableCheck = request.testCases.some((tc) => tc.matchMode === 'variable')
    const compileWithDebug = needsVariableCheck && (request.language === 'cpp' || request.language === 'c')
    let tempDirToCleanup: string | undefined
    let cmd = ''
    let args: string[] = []
    let cwd = ''
    let env: NodeJS.ProcessEnv | undefined
    let compileTimeMs = 0
    let sourceFileName = request.language === 'c' ? 'main.c' : 'main.cpp'

    try {
        if (request.language === 'cpp') {
            const comp = await compileCode(request.code, request.cppStandard || 'c++17', request.filePath, request.rootPath, compileWithDebug)
            compileTimeMs = comp.compileTime || 0
            if (!comp.success || !comp.executablePath) {
                return { compileSuccess: false, compileError: comp.error || 'Compilation failed', compileTimeMs, results: [] }
            }
            tempDirToCleanup = comp.tempDir
            cmd = comp.executablePath
            cwd = request.filePath ? dirname(request.filePath) : comp.tempDir!
            env = isBundledCompiler ? getBundledMingwEnv() : undefined
        } else if (request.language === 'c') {
            const comp = await compileCCode(request.code, request.cStandard || 'c17', request.filePath, request.rootPath, compileWithDebug)
            compileTimeMs = comp.compileTime || 0
            if (!comp.success || !comp.executablePath) {
                return { compileSuccess: false, compileError: comp.error || 'Compilation failed', compileTimeMs, results: [] }
            }
            tempDirToCleanup = comp.tempDir
            cmd = comp.executablePath
            cwd = request.filePath ? dirname(request.filePath) : comp.tempDir!
            env = isBundledCompiler ? getBundledMingwEnv() : undefined
        } else if (request.language === 'java') {
            const comp = await compileJavaCode(request.code, request.filePath, request.rootPath)
            compileTimeMs = comp.compileTime || 0
            if (!comp.success || !comp.tempDir) {
                return { compileSuccess: false, compileError: comp.error || 'Java compilation failed', compileTimeMs, results: [] }
            }
            tempDirToCleanup = comp.tempDir
            cmd = detectedJavaRuntimePath || 'java'
            cwd = request.filePath ? dirname(request.filePath) : comp.tempDir
            const cpSep = process.platform === 'win32' ? ';' : ':'
            const classpath = comp.tempDir === cwd ? comp.tempDir : `${comp.tempDir}${cpSep}${cwd}`
            args = ['-cp', classpath, comp.mainClass || 'Main']
        } else if (request.language === 'python') {
            const pyInfo = await detectPython()
            if (!pyInfo.compilerPath) {
                return { compileSuccess: false, compileError: 'Python interpreter not found. Configure Python in Settings.', results: [] }
            }
            tempDirToCleanup = join(tmpdir(), `carboncode-pytests-${randomUUID()}`)
            mkdirSync(tempDirToCleanup, { recursive: true })
            const scriptPath = join(tempDirToCleanup, 'main.py')
            writeFileSync(scriptPath, request.code, 'utf-8')
            cmd = pyInfo.compilerPath
            args = ['-u', scriptPath]
            cwd = request.filePath ? dirname(request.filePath) : tempDirToCleanup
            env = { ...process.env, PYTHONIOENCODING: 'utf-8' }
        } else {
            return { compileSuccess: false, compileError: `Unsupported language for test runner: ${request.language}`, results: [] }
        }

        const gdbPath = compileWithDebug ? findGdbTool() : null
        const defaultExitLine = compileWithDebug ? resolveMainExitLine(request.code) : null

        const results: TestCaseRawResult[] = []
        for (const tc of request.testCases) {
            if (tc.matchMode === 'variable') {
                if (request.language !== 'c' && request.language !== 'cpp') {
                    results.push({
                        id: tc.id,
                        stdout: '',
                        stderr: '',
                        exitCode: null,
                        timedOut: false,
                        executionTimeMs: 0,
                        evaluationError: 'Variable checks are currently supported for C and C++ only.'
                    })
                    continue
                }
                if (!gdbPath) {
                    results.push({
                        id: tc.id,
                        stdout: '',
                        stderr: '',
                        exitCode: null,
                        timedOut: false,
                        executionTimeMs: 0,
                        evaluationError: 'GDB debugger not found. Please ensure MinGW with gdb.exe is installed.'
                    })
                    continue
                }
                const targetLine = tc.variableCheck?.lineNumber && tc.variableCheck.lineNumber > 0
                    ? tc.variableCheck.lineNumber
                    : defaultExitLine
                if (!targetLine) {
                    results.push({
                        id: tc.id,
                        stdout: '',
                        stderr: '',
                        exitCode: null,
                        timedOut: false,
                        executionTimeMs: 0,
                        evaluationError: 'Could not find the end of main(). Specify a line number manually.'
                    })
                    continue
                }
                const res = await runSingleGdbTestProcess(
                    tc.id,
                    gdbPath,
                    cmd,
                    sourceFileName,
                    cwd,
                    tc.input,
                    tc.variableCheck?.expression || '',
                    targetLine,
                    timeoutMs,
                    tempDirToCleanup!,
                    env
                )
                results.push(res)
                continue
            }

            const res = await runSingleTestProcess(tc.id, cmd, args, cwd, tc.input, timeoutMs, env)
            results.push(res)
        }

        return {
            compileSuccess: true,
            compileTimeMs,
            results
        }
    } finally {
        if (tempDirToCleanup) {
            setTimeout(() => cleanupDir(tempDirToCleanup!), 350)
        }
    }
}
