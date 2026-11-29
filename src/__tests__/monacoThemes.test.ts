import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
    buildMonacoFontFamily,
    EDITOR_FONT_OPTIONS,
    EDITOR_THEME_PRESETS,
    resolveMonacoTheme
} from '../utils/monacoThemes'

describe('Monaco Color Themes & Offline Ligature Fonts', () => {
    it('defines all 5 curated Monaco color theme presets', () => {
        const ids = EDITOR_THEME_PRESETS.map((t) => t.id)
        expect(ids).toEqual(['carbon-dark', 'dracula', 'one-dark-pro', 'monokai', 'clean-light'])
        expect(EDITOR_THEME_PRESETS.every((t) => t.definition.rules.length >= 8)).toBe(true)
    })

    it('resolves theme correctly across light mode and custom dark themes', () => {
        expect(resolveMonacoTheme('dracula', 'dark')).toBe('dracula')
        expect(resolveMonacoTheme('dracula', 'light')).toBe('clean-light')
        expect(resolveMonacoTheme('clean-light', 'dark')).toBe('carbon-dark')
        expect(resolveMonacoTheme(undefined, 'dark')).toBe('carbon-dark')
    })

    it('builds prioritized deduplicated monospace font stack', () => {
        const stack = buildMonacoFontFamily('Fira Code')
        expect(stack.startsWith("'Fira Code', 'JetBrains Mono'")).toBe(true)
        const parts = stack.split(', ')
        expect(new Set(parts).size).toBe(parts.length)
        expect(EDITOR_FONT_OPTIONS.length).toBeGreaterThanOrEqual(4)
    })

    it('ships offline WOFF2 ligature fonts in public/fonts', () => {
        const fontsDir = path.resolve('public/fonts')
        expect(fs.existsSync(path.join(fontsDir, 'JetBrainsMono-Regular.woff2'))).toBe(true)
        expect(fs.existsSync(path.join(fontsDir, 'JetBrainsMono-Bold.woff2'))).toBe(true)
        expect(fs.existsSync(path.join(fontsDir, 'CascadiaCode-Regular.woff2'))).toBe(true)
        expect(fs.existsSync(path.join(fontsDir, 'FiraCode-Regular.woff2'))).toBe(true)
    })
})
