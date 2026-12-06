import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { extractLaunchTargets } from '../../electron/launchArgs'

describe('Launch Argument & Open-With Extraction', () => {
    let tempDir: string

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'carboncode-launch-'))
    })

    afterEach(() => {
        rmSync(tempDir, { recursive: true, force: true })
    })

    it('extracts supported source files and project directories while ignoring flags and app path', () => {
        const cppFile = join(tempDir, 'main.cpp')
        const pyFile = join(tempDir, 'script.py')
        const exeFile = join(tempDir, 'program.exe')
        const projectDir = join(tempDir, 'lab-project')
        const appDir = join(tempDir, 'app-root')

        writeFileSync(cppFile, 'int main() { return 0; }')
        writeFileSync(pyFile, 'print("hi")')
        writeFileSync(exeFile, 'binary')
        mkdirSync(projectDir)
        mkdirSync(appDir)

        const targets = extractLaunchTargets(
            ['CarbonCode.exe', '.', '--allow-file-access-from-files', appDir, 'main.cpp', pyFile, exeFile, 'lab-project', 'missing.cpp'],
            tempDir,
            [appDir]
        )

        expect(targets.files).toEqual([cppFile, pyFile])
        expect(targets.folders).toEqual([projectDir])
    })

    it('deduplicates repeated file paths cleanly', () => {
        const javaFile = join(tempDir, 'Main.java')
        const headerFile = join(tempDir, 'utils.h')
        writeFileSync(javaFile, 'class Main {}')
        writeFileSync(headerFile, '#pragma once')

        const targets = extractLaunchTargets(
            ['CarbonCode.exe', javaFile, 'Main.java', headerFile],
            tempDir
        )

        expect(targets.files).toHaveLength(2)
        expect(targets.files).toEqual([javaFile, headerFile])
    })
})
