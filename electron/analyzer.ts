import { spawn } from 'child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import { app } from 'electron'

export interface AnalyzerDiagnostic {
    file: string | null
    line: number
    column?: number
    severity: 'error' | 'warning'
    ruleId: string
    message: string
    raw: string
}

export interface AnalyzeRequest {
    code: string
    language: 'c' | 'cpp'
    filePath?: string | null
    fileName?: string
    standard?: string
}

export interface AnalyzeResponse {
    success: boolean
    diagnostics: AnalyzerDiagnostic[]
    toolFound: boolean
    elapsedMs: number
    error?: string
}

export function findBundledCppcheck(): string | null {
    const candidates: string[] = []
    if (process.resourcesPath) {
        candidates.push(join(process.resourcesPath, 'mingw64', 'bin', 'cppcheck.exe'))
    }
    try {
        if (app?.getAppPath) {
            candidates.push(join(app.getAppPath(), 'vendor', 'mingw64', 'bin', 'cppcheck.exe'))
        }
    } catch { }
    candidates.push(join(process.cwd(), 'vendor', 'mingw64', 'bin', 'cppcheck.exe'))

    for (const p of candidates) {
        try {
            if (existsSync(p)) return p
        } catch { }
    }
    return null
}

/**
 * Parses `cppcheck --template="{line}:::{column}:::{severity}:::{id}:::{message}"` lines.
 */
export function parseCppcheckOutput(rawOutput: string, targetFile: string | null): AnalyzerDiagnostic[] {
    const diagnostics: AnalyzerDiagnostic[] = []
    const seen = new Set<string>()

    for (const rawLine of rawOutput.split(/\r?\n/)) {
        const lineStr = rawLine.trim()
        if (!lineStr) continue

        const parts = lineStr.split(':::')
        if (parts.length < 5) continue

        const lineNum = parseInt(parts[0], 10)
        const colNum = parseInt(parts[1], 10)
        const sevRaw = parts[2].trim().toLowerCase()
        const ruleId = parts[3].trim()
        const message = parts.slice(4).join(':::').trim()

        if (!Number.isFinite(lineNum) || lineNum <= 0 || !message) continue
        // Ignore meta noise like information/nofile checks
        if (ruleId === 'missingIncludeSystem' || ruleId === 'missingInclude' || ruleId === 'checkersReport') continue

        const dedupeKey = `${lineNum}:${ruleId}:${message}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)

        diagnostics.push({
            file: targetFile,
            line: lineNum,
            column: Number.isFinite(colNum) && colNum > 0 ? colNum : undefined,
            severity: sevRaw === 'error' ? 'error' : 'warning',
            ruleId,
            message,
            raw: lineStr
        })
    }

    return diagnostics
}

function mapCppcheckStd(language: 'c' | 'cpp', standard?: string): string {
    if (language === 'c') {
        if (standard === 'c99') return '--std=c99'
        if (standard === 'c11') return '--std=c11'
        return '--std=c17'
    }
    if (standard === 'c++11') return '--std=c++11'
    if (standard === 'c++14') return '--std=c++14'
    if (standard === 'c++20' || standard === 'c++23') return '--std=c++20'
    return '--std=c++17'
}

export async function runCppcheckAnalysis(request: AnalyzeRequest): Promise<AnalyzeResponse> {
    const start = Date.now()
    const cppcheckExe = findBundledCppcheck() || 'cppcheck'

    const tempDir = join(tmpdir(), `carboncode-analyze-${randomUUID()}`)
    const safeName = basename(request.filePath || request.fileName || (request.language === 'c' ? 'main.c' : 'main.cpp'))
    const tempFile = join(tempDir, safeName)

    try {
        mkdirSync(tempDir, { recursive: true })
        writeFileSync(tempFile, request.code, 'utf-8')

        const args = [
            '--enable=warning,style,performance,portability',
            '--suppress=missingIncludeSystem',
            '--suppress=missingInclude',
            '--suppress=checkersReport',
            mapCppcheckStd(request.language, request.standard),
            '--template={line}:::{column}:::{severity}:::{id}:::{message}',
            tempFile
        ]

        const stderrText = await new Promise<string>((resolve, reject) => {
            let stderr = ''
            const proc = spawn(cppcheckExe, args, {
                cwd: tempDir,
                shell: false,
                windowsHide: true
            })

            const timer = setTimeout(() => {
                try { proc.kill('SIGKILL') } catch { }
                reject(new Error('Cppcheck analysis timed out'))
            }, 8000)

            proc.stderr?.on('data', (chunk: Buffer) => {
                stderr += chunk.toString('utf-8')
            })
            proc.on('close', () => {
                clearTimeout(timer)
                resolve(stderr)
            })
            proc.on('error', (err) => {
                clearTimeout(timer)
                reject(err)
            })
        })

        const diagnostics = parseCppcheckOutput(stderrText, request.filePath || request.fileName || safeName)
        return {
            success: true,
            diagnostics,
            toolFound: true,
            elapsedMs: Date.now() - start
        }
    } catch (err: any) {
        const notFound = err?.code === 'ENOENT'
        return {
            success: false,
            diagnostics: [],
            toolFound: !notFound,
            elapsedMs: Date.now() - start,
            error: notFound
                ? 'Cppcheck executable was not found in bundled tools or system PATH.'
                : (err?.message || 'Static analysis failed')
        }
    } finally {
        try {
            if (existsSync(tempDir)) {
                rmSync(tempDir, { recursive: true, force: true })
            }
        } catch { }
    }
}
