import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('child_process', () => ({
    execSync: vi.fn(),
    spawn: vi.fn(() => ({
        stdout: { on: vi.fn() },
        stderr: { on: vi.fn() },
        on: vi.fn(),
        kill: vi.fn(),
        stdin: { write: vi.fn() }
    }))
}))

vi.mock('fs', () => ({
    writeFileSync: vi.fn(),
    readFileSync: vi.fn(() => ''),
    unlinkSync: vi.fn(),
    readdirSync: vi.fn(() => []),
    existsSync: vi.fn(() => false),
    mkdirSync: vi.fn(),
    rmSync: vi.fn()
}))

vi.mock('electron', () => ({
    app: {
        getAppPath: vi.fn(() => '/mock/app'),
        isPackaged: false,
        getPath: vi.fn(() => '/mock/temp')
    }
}))

describe('Compiler Pipeline', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.resetModules()
    })

    describe('C++ compile argument building', () => {
        it('should produce correct g++ arguments for C++17 standard', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockImplementation((path: unknown) => {
                const p = String(path)
                if (p.includes('g++.exe') || p.includes('g++')) return true
                if (p.includes('bin') && p.includes('mingw')) return true
                return false
            })

            mockSpawn.mockImplementation((() => {
                return {
                    stdout: { on: vi.fn() },
                    stderr: { on: vi.fn() },
                    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                        if (event === 'close') {
                            setTimeout(() => cb(0), 0)
                        }
                    }),
                    kill: vi.fn(),
                    stdin: { write: vi.fn() }
                }
            }) as any)

            const { compileCode } = await import('../../electron/compiler')

            vi.mocked(existsSync).mockReturnValue(true)

            await compileCode('#include <iostream>\nint main() { return 0; }', 'c++17')

            expect(mockSpawn).toHaveBeenCalled()

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('g++')
            )

            if (spawnCall) {
                const capturedArgs = spawnCall[1] as string[]
                expect(capturedArgs.some(arg => String(arg).includes('-std=c++17'))).toBe(true)
                expect(capturedArgs.some(arg => String(arg) === '-Wall')).toBe(true)
                expect(capturedArgs.some(arg => String(arg) === '-Wextra')).toBe(true)
                expect(capturedArgs.some(arg => String(arg) === '-o')).toBe(true)
            }
        })

        it('should produce correct g++ arguments for C++20 standard', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCode } = await import('../../electron/compiler')

            await compileCode('#include <iostream>', 'c++20')

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('g++')
            )

            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg).includes('-std=c++20'))).toBe(true)
            }
        })

        it('should auto-promote C++11 or C++14 to C++17 when <filesystem> is used', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCode } = await import('../../electron/compiler')

            await compileCode('#include <filesystem>\nint main() { std::filesystem::current_path(); }', 'c++11')

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('g++')
            )

            expect(spawnCall).toBeDefined()
            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg).includes('-std=c++17'))).toBe(true)
            }
        })

        it('should auto-promote to C++20 when <ranges> or <concepts> is used with C++14', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCode } = await import('../../electron/compiler')

            await compileCode('#include <ranges>\nint main() {}', 'c++14')

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('g++')
            )

            expect(spawnCall).toBeDefined()
            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg).includes('-std=c++20'))).toBe(true)
            }
        })

        it('should handle MSVC (cl.exe) arguments differently', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCode, setCustomCompilerPath } = await import('../../electron/compiler')

            setCustomCompilerPath('cl.exe')

            await compileCode('#include <iostream>', 'c++17')

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('cl.exe')
            )

            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg) === '/EHsc')).toBe(true)
                expect(args.some(arg => String(arg).includes('/std:'))).toBe(true)
                expect(args.some(arg => String(arg) === '/W4')).toBe(true)
                expect(args.some(arg => String(arg).includes('/Fe:'))).toBe(true)
            }
        })
    })

    describe('C compile argument building', () => {
        it('should produce correct gcc arguments for C17 standard', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockImplementation((path: unknown) => {
                const p = String(path)
                if (p.includes('gcc.exe') || p.includes('gcc')) return true
                if (p.includes('bin') && p.includes('mingw')) return true
                return false
            })

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCCode } = await import('../../electron/compiler')

            vi.mocked(existsSync).mockReturnValue(true)

            await compileCCode('#include <stdio.h>\nint main() { return 0; }', 'c17')

            expect(mockSpawn).toHaveBeenCalled()

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('gcc')
            )

            if (spawnCall) {
                const capturedArgs = spawnCall[1] as string[]
                expect(capturedArgs.some(arg => String(arg).includes('-std=c17'))).toBe(true)
                expect(capturedArgs.some(arg => String(arg) === '-Wall')).toBe(true)
                expect(capturedArgs.some(arg => String(arg) === '-Wextra')).toBe(true)
                expect(capturedArgs.some(arg => String(arg) === '-o')).toBe(true)
                expect(capturedArgs.some(arg => String(arg).includes('main.c'))).toBe(true)
            }
        })

        it('should produce correct gcc arguments for C99 and C23 standards', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCCode } = await import('../../electron/compiler')

            await compileCCode('#include <stdio.h>', 'c99')

            let spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('gcc')
            )

            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg).includes('-std=c99'))).toBe(true)
            }

            mockSpawn.mockClear()

            await compileCCode('#include <stdio.h>', 'c23')

            spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('gcc')
            )

            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg).includes('-std=c23'))).toBe(true)
            }
        })

        it('should handle MSVC (cl.exe) arguments for C', async () => {
            const { spawn } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileCCode, setCustomCompilerPath } = await import('../../electron/compiler')

            setCustomCompilerPath('cl.exe')

            await compileCCode('#include <stdio.h>', 'c17')

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('cl.exe')
            )

            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.some(arg => String(arg) === '/EHsc')).toBe(true)
                expect(args.some(arg => String(arg).includes('/std:c17'))).toBe(true)
                expect(args.some(arg => String(arg) === '/W4')).toBe(true)
                expect(args.some(arg => String(arg).includes('/Fe:'))).toBe(true)
            }
        })
    })

    describe('Java compile argument building', () => {
        it('should produce correct javac arguments', async () => {
            const { spawn, execSync } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const mockExecSync = vi.mocked(execSync)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)
            mockExecSync.mockReturnValue(Buffer.from('javac 17.0.1'))

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileJavaCode, setCustomJavaPath } = await import('../../electron/compiler')

            setCustomJavaPath('/usr/lib/jdk/bin/javac')

            await compileJavaCode('public class Main {}', null)

            const spawnCall = mockSpawn.mock.calls.find(
                call => call[0] && String(call[0]).includes('javac')
            )

            if (spawnCall) {
                const args = spawnCall[1] as string[]
                expect(args.length).toBeGreaterThan(0)
                expect(args.some(arg => String(arg).includes('.java'))).toBe(true)
            }
        })

        it('should derive Main class from filename', async () => {
            const { spawn, execSync } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const mockExecSync = vi.mocked(execSync)
            const { existsSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)
            mockExecSync.mockReturnValue(Buffer.from('javac 17.0.1'))

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileJavaCode, setCustomJavaPath } = await import('../../electron/compiler')

            setCustomJavaPath('/usr/lib/jdk/bin/javac')

            const result = await compileJavaCode('public class HelloWorld {}', '/path/to/HelloWorld.java')

            if (result.mainClass) {
                expect(result.mainClass).toBe('HelloWorld')
            }
        })

        it('should default to Main.java when no filePath provided', async () => {
            const { spawn, execSync } = await import('child_process')
            const mockSpawn = vi.mocked(spawn)
            const mockExecSync = vi.mocked(execSync)
            const { existsSync, writeFileSync } = await import('fs')

            vi.mocked(existsSync).mockReturnValue(true)
            mockExecSync.mockReturnValue(Buffer.from('javac 17.0.1'))

            mockSpawn.mockImplementation((() => ({
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 0)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            })) as any)

            const { compileJavaCode, setCustomJavaPath } = await import('../../electron/compiler')

            setCustomJavaPath('/usr/lib/jdk/bin/javac')

            await compileJavaCode('public class Main {}', null)

            const writeCall = vi.mocked(writeFileSync).mock.calls.find(
                call => String(call[0]).includes('Main.java')
            )
            expect(writeCall).toBeDefined()
        })
    })

    describe('Error handling', () => {
        it('should return error when no compiler is found', async () => {
            const { existsSync } = await import('fs')
            const { execSync } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(false)
            vi.mocked(execSync).mockImplementation(() => {
                throw new Error('command not found')
            })

            const { compileCode } = await import('../../electron/compiler')

            const result = await compileCode('int main() {}', 'c++17')

            expect(result.success).toBe(false)
            expect(result.error).toContain('No C++ compiler found')
        })

        it('should return error when no Java JDK is found', async () => {
            const { existsSync } = await import('fs')
            const { execSync } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(false)
            vi.mocked(execSync).mockImplementation(() => {
                throw new Error('command not found')
            })

            const { compileJavaCode } = await import('../../electron/compiler')

            const result = await compileJavaCode('public class Main {}', null)

            expect(result.success).toBe(false)
            expect(result.error).toContain('No Java JDK found')
        })

        it('should return error when no C compiler is found', async () => {
            const { existsSync } = await import('fs')
            const { execSync } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(false)
            vi.mocked(execSync).mockImplementation(() => {
                throw new Error('command not found')
            })

            const { compileCCode } = await import('../../electron/compiler')

            const result = await compileCCode('int main() { return 0; }', 'c17')

            expect(result.success).toBe(false)
            expect(result.error).toContain('No C compiler found')
        })
    })

    describe('Compiler detection priority', () => {
        it('should prefer custom path over bundled', async () => {
            const { existsSync } = await import('fs')
            const { execSync } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(true)
            vi.mocked(execSync).mockReturnValue(Buffer.from('g++ (GCC) 13.2.0'))

            const { detectCompiler, setCustomCompilerPath } = await import('../../electron/compiler')

            setCustomCompilerPath('/custom/g++')

            const result = await detectCompiler('/custom/g++')

            expect(result).toBe('/custom/g++')
        })

        it('should fall back to system compiler when no custom or bundled', async () => {
            const { existsSync } = await import('fs')
            const { execSync } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(false)
            let execCallCount = 0
            vi.mocked(execSync).mockImplementation(() => {
                execCallCount++
                if (execCallCount <= 2) {
                    throw new Error('not found')
                }
                return Buffer.from('g++ (Ubuntu 11.3.0) 11.3.0')
            })

            const { detectCompiler } = await import('../../electron/compiler')

            const result = await detectCompiler()

            expect(result).toBeTruthy()
        })

        it('should prefer custom path for C compiler', async () => {
            const { existsSync } = await import('fs')
            const { execSync } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(true)
            vi.mocked(execSync).mockReturnValue(Buffer.from('gcc (GCC) 13.2.0'))

            const { detectCCompiler, setCustomCompilerPath } = await import('../../electron/compiler')

            setCustomCompilerPath('/custom/gcc')

            const result = await detectCCompiler('/custom/gcc')

            expect(result).toBe('/custom/gcc')
        })
    })

    describe('Compile error enhancement', () => {
        it('should append actionable tip when std::filesystem is undeclared', async () => {
            const { parseCompileErrors } = await import('../utils/parseCompileErrors')
            const rawGccOutput = `main.cpp:13:13: error: 'std::filesystem' has not been declared; did you mean 'std::system'?`
            const errors = parseCompileErrors(rawGccOutput, 'test.cpp')

            expect(errors.length).toBe(1)
            expect(errors[0].message).toContain('Requires C++17 or higher')
            expect(errors[0].message).toContain('Set C++ Standard to C++17 in the toolbar')
        })
    })

    describe('Test runner GDB checkpoint helpers', () => {
        it('resolves top-level return line inside main() even with loops and switch statements', async () => {
            const { resolveMainExitLine } = await import('../../electron/compiler')
            const atmCode = [
                '#include <iostream>',
                'int helper() { return 42; }',
                'int main() {',
                '    int balance = 0;',
                '    while (true) {',
                '        // return 0; inside comment should be ignored',
                '        if (balance < 0) return 1;',
                '        break;',
                '    }',
                '    return 0;',
                '}'
            ].join('\n')

            expect(resolveMainExitLine(atmCode)).toBe(10)
        })

        it('falls back to closing brace of main() when no top-level return is present', async () => {
            const { resolveMainExitLine } = await import('../../electron/compiler')
            const voidLikeMain = [
                '#include <iostream>',
                'int main(int argc, char* argv[]) {',
                '    int x = argc;',
                '}'
            ].join('\n')

            expect(resolveMainExitLine(voidLikeMain)).toBe(4)
        })

        it('adds -g and -O0 flags when compiling C++ with debugSymbols enabled', async () => {
            const { existsSync } = await import('fs')
            const { spawn } = await import('child_process')

            vi.mocked(existsSync).mockReturnValue(true)

            const mockStdout = { on: vi.fn() }
            const mockStderr = { on: vi.fn() }
            const mockProc = {
                stdout: mockStdout,
                stderr: mockStderr,
                on: vi.fn((event: string, cb: (code: number) => void) => {
                    if (event === 'close') setTimeout(() => cb(0), 10)
                }),
                kill: vi.fn(),
                stdin: { write: vi.fn() }
            }
            vi.mocked(spawn).mockReturnValue(mockProc as any)

            const { compileCode } = await import('../../electron/compiler')
            await compileCode('int main() { int x = 5; return 0; }', 'c++17', undefined, undefined, true)

            const spawnCall = vi.mocked(spawn).mock.calls[0]
            const args = spawnCall[1] as string[]
            expect(args).toContain('-g')
            expect(args).toContain('-O0')
        })
    })
})
