import { useState, useEffect } from 'react'
import type { EditorFontFamily, EditorThemeId } from '../utils/monacoThemes'

export type CppStandard = 'c++11' | 'c++14' | 'c++17' | 'c++20' | 'c++23'
export type CStandard = 'c99' | 'c11' | 'c17' | 'c23'
export type OutputStyle = 'modern' | 'dos'
export type DosTheme = 'classic' | 'matrix' | 'amber' | 'turboc'
export type ConsoleMode = 'integrated' | 'external'

export interface Settings {
    fontSize: number
    fontFamily: EditorFontFamily
    fontLigatures: boolean
    tabSize: number
    autoSave: boolean
    cStandard: CStandard
    cppStandard: CppStandard
    compilerPath: string
    javaCompilerPath: string
    javaHome: string
    pythonPath: string
    theme: 'dark' | 'light'
    editorTheme: EditorThemeId
    minimap: boolean
    wordWrap: boolean
    formatOnSave: boolean
    analyzeOnSave: boolean
    outputFontSize: number
    outputPosition: 'bottom' | 'right'
    outputStyle?: OutputStyle
    dosTheme?: DosTheme
    consoleMode?: ConsoleMode
    outputHeight?: number
    outputWidth?: number
    explorerWidth: number
    analyticsConsent: boolean | null  // null = not asked, true = opted in, false = opted out
}

const DEFAULT_SETTINGS: Settings = {
    fontSize: 14,
    fontFamily: 'JetBrains Mono',
    fontLigatures: true,
    tabSize: 4,
    autoSave: false,
    formatOnSave: true,
    analyzeOnSave: false,
    cStandard: 'c17',
    cppStandard: 'c++17',
    compilerPath: '',
    javaCompilerPath: '',
    javaHome: '',
    pythonPath: '',
    theme: 'dark',
    editorTheme: 'carbon-dark',
    minimap: true,
    wordWrap: false,
    outputFontSize: 13,
    outputPosition: 'bottom',
    outputStyle: 'modern',
    dosTheme: 'classic',
    consoleMode: 'integrated',
    outputHeight: 240,
    outputWidth: 400,
    explorerWidth: 250,
    analyticsConsent: true
}

export function useSettings() {
    const [settings, setSettings] = useState<Settings>(() => {
        try {
            const saved = localStorage.getItem('carbon-settings')
            return saved ? { ...DEFAULT_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SETTINGS
        } catch {
            return DEFAULT_SETTINGS
        }
    })

    useEffect(() => {
        localStorage.setItem('carbon-settings', JSON.stringify(settings))
    }, [settings])

    const updateSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => {
        setSettings(prev => ({ ...prev, [key]: value }))
    }

    return { settings, updateSetting }
}
