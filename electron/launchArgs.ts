import { existsSync, statSync } from 'fs'
import { extname, resolve, normalize } from 'path'

export interface LaunchTargets {
    files: string[]
    folders: string[]
}

const SUPPORTED_OPEN_EXTENSIONS = new Set([
    '.c',
    '.cpp',
    '.cc',
    '.cxx',
    '.h',
    '.hpp',
    '.hh',
    '.hxx',
    '.java',
    '.py',
    '.pyw',
    '.txt',
    '.md',
    '.json',
    '.csv',
    '.in',
    '.out',
    '.yml',
    '.yaml'
])

function normalizeForCompare(p: string): string {
    const resolved = normalize(resolve(p))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/**
 * Extract valid source files and project directories from CLI / Explorer launch arguments.
 */
export function extractLaunchTargets(
    argv: string[],
    workingDir: string = process.cwd(),
    ignoredDirs: string[] = []
): LaunchTargets {
    const files: string[] = []
    const folders: string[] = []
    const seenFiles = new Set<string>()
    const seenFolders = new Set<string>()
    const ignoredSet = new Set(ignoredDirs.filter(Boolean).map(normalizeForCompare))

    for (let i = 1; i < argv.length; i++) {
        const rawArg = argv[i]
        if (!rawArg || rawArg.startsWith('-')) continue

        // Skip bare "." or app-entry scripts passed by Electron during dev launch
        if (rawArg === '.' || rawArg === './' || rawArg === '.\\') continue

        let candidate: string
        try {
            candidate = resolve(workingDir, rawArg)
        } catch {
            continue
        }

        const key = normalizeForCompare(candidate)
        if (ignoredSet.has(key)) continue

        try {
            if (!existsSync(candidate)) continue
            const stats = statSync(candidate)
            if (stats.isDirectory()) {
                if (!seenFolders.has(key)) {
                    seenFolders.add(key)
                    folders.push(candidate)
                }
            } else if (stats.isFile()) {
                const ext = extname(candidate).toLowerCase()
                if (SUPPORTED_OPEN_EXTENSIONS.has(ext) && !seenFiles.has(key)) {
                    seenFiles.add(key)
                    files.push(candidate)
                }
            }
        } catch {
            // Skip inaccessible paths
        }
    }

    return { files, folders }
}
