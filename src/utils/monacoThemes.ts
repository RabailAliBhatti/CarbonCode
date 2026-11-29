import type { editor as monacoEditor } from 'monaco-editor'
import type { Monaco } from '@monaco-editor/react'

export type EditorThemeId = 'carbon-dark' | 'dracula' | 'one-dark-pro' | 'monokai' | 'clean-light'
export type EditorFontFamily = 'JetBrains Mono' | 'Cascadia Code' | 'Fira Code' | 'Consolas'

export interface EditorThemeMeta {
    id: EditorThemeId
    label: string
    isDark: boolean
    definition: monacoEditor.IStandaloneThemeData
}

export const EDITOR_FONT_OPTIONS: Array<{ id: EditorFontFamily; label: string; ligaturesSupported: boolean }> = [
    { id: 'JetBrains Mono', label: 'JetBrains Mono (Bundled Ligatures)', ligaturesSupported: true },
    { id: 'Cascadia Code', label: 'Cascadia Code (Bundled Ligatures)', ligaturesSupported: true },
    { id: 'Fira Code', label: 'Fira Code (Bundled Ligatures)', ligaturesSupported: true },
    { id: 'Consolas', label: 'Consolas (Classic Windows)', ligaturesSupported: false }
]

export const EDITOR_THEME_PRESETS: EditorThemeMeta[] = [
    {
        id: 'carbon-dark',
        label: 'Carbon Dark (Default)',
        isDark: true,
        definition: {
            base: 'vs-dark',
            inherit: true,
            rules: [
                { token: 'comment', foreground: '6F8099', fontStyle: 'italic' },
                { token: 'keyword', foreground: '25B8FF' },
                { token: 'string', foreground: '20D4B0' },
                { token: 'number', foreground: 'F4B740' },
                { token: 'type', foreground: '38BDF8' },
                { token: 'function', foreground: '60A5FA' },
                { token: 'variable', foreground: 'F4F7FB' },
                { token: 'operator', foreground: 'A9B7CC' },
                { token: 'delimiter', foreground: 'A9B7CC' },
                { token: 'preprocessor', foreground: 'C084FC' }
            ],
            colors: {
                'editor.background': '#080D17',
                'editor.foreground': '#F4F7FB',
                'editor.lineHighlightBackground': '#0F1929',
                'editor.selectionBackground': '#203452',
                'editor.inactiveSelectionBackground': '#17263B',
                'editorCursor.foreground': '#25B8FF',
                'editorWhitespace.foreground': '#17263B',
                'editorIndentGuide.background': '#17263B',
                'editorIndentGuide.activeBackground': '#203452',
                'editor.selectionHighlightBackground': '#1688F526',
                'editorLineNumber.foreground': '#6F8099',
                'editorLineNumber.activeForeground': '#F4F7FB',
                'editorGutter.background': '#080D17',
                'editorBracketMatch.background': '#111D30',
                'editorBracketMatch.border': '#1688F5'
            }
        }
    },
    {
        id: 'dracula',
        label: 'Dracula',
        isDark: true,
        definition: {
            base: 'vs-dark',
            inherit: true,
            rules: [
                { token: 'comment', foreground: '6272A4', fontStyle: 'italic' },
                { token: 'keyword', foreground: 'FF79C6' },
                { token: 'string', foreground: 'F1FA8C' },
                { token: 'number', foreground: 'BD93F9' },
                { token: 'type', foreground: '8BE9FD', fontStyle: 'italic' },
                { token: 'function', foreground: '50FA7B' },
                { token: 'variable', foreground: 'F8F8F2' },
                { token: 'operator', foreground: 'FF79C6' },
                { token: 'preprocessor', foreground: 'FFB86C' }
            ],
            colors: {
                'editor.background': '#282A36',
                'editor.foreground': '#F8F8F2',
                'editor.lineHighlightBackground': '#44475A55',
                'editor.selectionBackground': '#44475A',
                'editorCursor.foreground': '#F8F8F2',
                'editorLineNumber.foreground': '#6272A4',
                'editorLineNumber.activeForeground': '#F8F8F2',
                'editorGutter.background': '#282A36',
                'editorBracketMatch.border': '#BD93F9'
            }
        }
    },
    {
        id: 'one-dark-pro',
        label: 'One Dark Pro',
        isDark: true,
        definition: {
            base: 'vs-dark',
            inherit: true,
            rules: [
                { token: 'comment', foreground: '5C6370', fontStyle: 'italic' },
                { token: 'keyword', foreground: 'C678DD' },
                { token: 'string', foreground: '98C379' },
                { token: 'number', foreground: 'D19A66' },
                { token: 'type', foreground: 'E5C07B' },
                { token: 'function', foreground: '61AFEF' },
                { token: 'variable', foreground: 'E06C75' },
                { token: 'operator', foreground: '56B6C2' },
                { token: 'preprocessor', foreground: 'C678DD' }
            ],
            colors: {
                'editor.background': '#282C34',
                'editor.foreground': '#ABB2BF',
                'editor.lineHighlightBackground': '#2C313C',
                'editor.selectionBackground': '#3E4451',
                'editorCursor.foreground': '#528BFF',
                'editorLineNumber.foreground': '#495162',
                'editorLineNumber.activeForeground': '#ABB2BF',
                'editorGutter.background': '#282C34',
                'editorBracketMatch.border': '#528BFF'
            }
        }
    },
    {
        id: 'monokai',
        label: 'Monokai Classic',
        isDark: true,
        definition: {
            base: 'vs-dark',
            inherit: true,
            rules: [
                { token: 'comment', foreground: '75715E', fontStyle: 'italic' },
                { token: 'keyword', foreground: 'F92672' },
                { token: 'string', foreground: 'E6DB74' },
                { token: 'number', foreground: 'AE81FF' },
                { token: 'type', foreground: '66D9EF', fontStyle: 'italic' },
                { token: 'function', foreground: 'A6E22E' },
                { token: 'variable', foreground: 'F8F8F2' },
                { token: 'operator', foreground: 'F92672' },
                { token: 'preprocessor', foreground: 'FD971F' }
            ],
            colors: {
                'editor.background': '#272822',
                'editor.foreground': '#F8F8F2',
                'editor.lineHighlightBackground': '#3E3D32',
                'editor.selectionBackground': '#49483E',
                'editorCursor.foreground': '#F8F8F0',
                'editorLineNumber.foreground': '#90908A',
                'editorLineNumber.activeForeground': '#F8F8F2',
                'editorGutter.background': '#272822',
                'editorBracketMatch.border': '#A6E22E'
            }
        }
    },
    {
        id: 'clean-light',
        label: 'Clean Light (Dev-C++)',
        isDark: false,
        definition: {
            base: 'vs',
            inherit: true,
            rules: [
                { token: 'comment', foreground: '0066CC', fontStyle: 'italic' },
                { token: 'comment.line', foreground: '0066CC', fontStyle: 'italic' },
                { token: 'comment.block', foreground: '0066CC', fontStyle: 'italic' },
                { token: 'keyword', foreground: '000000', fontStyle: 'bold' },
                { token: 'preprocessor', foreground: '008000', fontStyle: 'bold' },
                { token: 'string', foreground: '0000FF' },
                { token: 'number', foreground: '800080' },
                { token: 'type', foreground: '000000', fontStyle: 'bold' },
                { token: 'function', foreground: '000000' },
                { token: 'variable', foreground: '000000' },
                { token: 'operator', foreground: 'CC0000' },
                { token: 'delimiter', foreground: 'CC0000' }
            ],
            colors: {
                'editor.background': '#FFFFFF',
                'editor.foreground': '#000000',
                'editor.lineHighlightBackground': '#E8F6FE',
                'editor.lineHighlightBorder': '#D2EDFC',
                'editor.selectionBackground': '#B4D7FF',
                'editorCursor.foreground': '#000000',
                'editorLineNumber.foreground': '#475569',
                'editorLineNumber.activeForeground': '#000000',
                'editorGutter.background': '#F2F2F2',
                'editorBracketMatch.background': '#FFE5E5',
                'editorBracketMatch.border': '#CC0000'
            }
        }
    }
]

export function registerMonacoThemes(monaco: Monaco): void {
    for (const preset of EDITOR_THEME_PRESETS) {
        monaco.editor.defineTheme(preset.id, preset.definition)
    }
}

export function resolveMonacoTheme(editorTheme?: EditorThemeId, appTheme: 'dark' | 'light' = 'dark'): EditorThemeId {
    if (appTheme === 'light') {
        return 'clean-light'
    }
    if (editorTheme && editorTheme !== 'clean-light') {
        return editorTheme
    }
    return 'carbon-dark'
}

export function buildMonacoFontFamily(preferred: EditorFontFamily = 'JetBrains Mono'): string {
    const stack = [
        `'${preferred}'`,
        "'JetBrains Mono'",
        "'Cascadia Code'",
        "'Fira Code'",
        "'Consolas'",
        "'Courier New'",
        'monospace'
    ]
    return Array.from(new Set(stack)).join(', ')
}
