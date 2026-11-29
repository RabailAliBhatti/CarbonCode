import { useRef, useEffect, useCallback } from 'react'
import MonacoEditor, { OnMount, loader, Monaco } from '@monaco-editor/react'
import type * as monacoEditor from 'monaco-editor'
import { SupportedLanguage } from '../types/language'
import type { CompileError } from '../utils/parseCompileErrors'
import { FileTab } from './TabBar'
import {
    getJavaCompletionItems,
    updateJavaProjectFiles,
    ProjectJavaFile,
    JAVA_ALL_CLASS_IMPORTS,
    getAllProjectSymbols
} from '../utils/javaIntellisense'
import { getPythonCompletionItems } from '../utils/pythonIntellisense'
import { resolveDefinition, findSymbolReferences } from '../utils/symbolNavigation'
import { formatDocument } from '../utils/codeFormatter'

// Configure Monaco loader to use local distribution for 100% offline support
loader.config({
    paths: {
        vs: './monaco/vs'
    }
})

// Global tracker to dispose completion providers on remount and prevent duplicate suggestions
let registeredCompletionProviders: monacoEditor.IDisposable[] = []

/**
 * Parses C/C++ source code to extract user-declared variables:
 * - Function parameters (e.g. int argc, char* argv[])
 * - Range-based and traditional for loop variables
 * - Local variable declarations (e.g. int count = 0, std::string text)
 */
function extractCppVariables(content: string): Array<{ name: string; type: string }> {
    const vars = new Map<string, { name: string; type: string }>()

    const cleanContent = content
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*/g, '')
        .replace(/"(?:\\.|[^"\\])*"/g, '""')
        .replace(/'(?:\\.|[^'\\])*'/g, "''")

    const CPP_KEYWORDS = new Set([
        'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor',
        'bool', 'break', 'case', 'catch', 'char', 'class', 'compl', 'concept',
        'const', 'consteval', 'constexpr', 'constinit', 'const_cast', 'continue',
        'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete',
        'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit', 'export',
        'extern', 'false', 'float', 'for', 'friend', 'goto', 'if', 'inline',
        'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'not_eq',
        'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public',
        'reflexpr', 'register', 'reinterpret_cast', 'requires', 'return', 'short',
        'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct',
        'switch', 'template', 'this', 'thread_local', 'throw', 'true', 'try',
        'typedef', 'typeid', 'typename', 'union', 'unsigned', 'using', 'virtual',
        'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq', 'std'
    ])

    // 1. Function / method parameters: e.g. int main(int argc, char* argv[])
    const funcRegex = /\b(?:[A-Za-z0-9_:*&<>]+)\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)\s*(?:const\s*)?(?:noexcept\s*)?\{/g
    let fMatch: RegExpExecArray | null
    while ((fMatch = funcRegex.exec(cleanContent)) !== null) {
        const rawParams = fMatch[2].trim()
        if (!rawParams || rawParams === 'void') continue
        const params = rawParams.split(',')
        for (const p of params) {
            const clean = p.trim().replace(/^const\s+/, '')
            const m = clean.match(/([A-Za-z0-9_:*&<>]+)\s+([*&]*)([A-Za-z0-9_]+)(?:\s*\[\s*\])?$/)
            if (m && !CPP_KEYWORDS.has(m[3])) {
                vars.set(m[3], { name: m[3], type: m[1] + (m[2] ? ' ' + m[2] : '') })
            }
        }
    }

    // 2. For loop variables: e.g. for (int i = 0; ...), for (const auto& item : items)
    const forRangeRegex = /for\s*\(\s*(?:const\s+)?(?:auto|int|[A-Za-z0-9_:<>]+)[*&\s]+([A-Za-z0-9_]+)\s*:/g
    let rMatch: RegExpExecArray | null
    while ((rMatch = forRangeRegex.exec(cleanContent)) !== null) {
        if (!CPP_KEYWORDS.has(rMatch[1])) {
            vars.set(rMatch[1], { name: rMatch[1], type: 'auto' })
        }
    }

    const forLoopRegex = /for\s*\(\s*(?:const\s+)?([A-Za-z0-9_:*&<>]+)\s+([A-Za-z0-9_]+)\s*=/g
    let flMatch: RegExpExecArray | null
    while ((flMatch = forLoopRegex.exec(cleanContent)) !== null) {
        if (!CPP_KEYWORDS.has(flMatch[2])) {
            vars.set(flMatch[2], { name: flMatch[2], type: flMatch[1] })
        }
    }

    // 3. Local variable declarations: e.g. int count = 0; double total; string s;
    const stmtRegex = /(?:^|[;{}])\s*(?:const\s+)?([A-Za-z0-9_:*&<>]+)\s+([A-Za-z0-9_]+(?:\s*=\s*[^;,{}]+|\s*,\s*[A-Za-z0-9_]+(?:\s*=\s*[^;,{}]+)?)*)\s*;/g
    let sMatch: RegExpExecArray | null
    while ((sMatch = stmtRegex.exec(cleanContent)) !== null) {
        const rawType = sMatch[1].trim()
        if (CPP_KEYWORDS.has(rawType) && !['int', 'double', 'float', 'char', 'bool', 'long', 'short', 'unsigned', 'signed', 'auto', 'size_t'].includes(rawType)) {
            continue
        }
        const decls = sMatch[2]
        let depth = 0
        let current = ''
        for (let i = 0; i < decls.length; i++) {
            const ch = decls[i]
            if (ch === '(' || ch === '{' || ch === '<' || ch === '[') depth++
            else if (ch === ')' || ch === '}' || ch === '>' || ch === ']') depth = Math.max(0, depth - 1)
            else if (ch === ',' && depth === 0) {
                const varNameMatch = current.trim().match(/^([*&]*\s*)([A-Za-z0-9_]+)/)
                if (varNameMatch && !CPP_KEYWORDS.has(varNameMatch[2])) {
                    vars.set(varNameMatch[2], { name: varNameMatch[2], type: rawType })
                }
                current = ''
                continue
            }
            current += ch
        }
        if (current.trim()) {
            const varNameMatch = current.trim().match(/^([*&]*\s*)([A-Za-z0-9_]+)/)
            if (varNameMatch && !CPP_KEYWORDS.has(varNameMatch[2])) {
                vars.set(varNameMatch[2], { name: varNameMatch[2], type: rawType })
            }
        }
    }

    return Array.from(vars.values())
}

interface EditorProps {
    value: string
    language: SupportedLanguage
    onChange: (value: string | undefined) => void
    onEditorMount?: (editor: monacoEditor.editor.IStandaloneCodeEditor) => void
    fontSize?: number
    tabSize?: number
    theme?: 'dark' | 'light'
    minimap?: boolean
    wordWrap?: boolean
    onRun?: () => void
    parsedErrors?: CompileError[]
    tabs?: FileTab[]
    rootPath?: string | null
    onOpenFile?: (filePath: string, line?: number, column?: number) => void
    formatOnSave?: boolean
    activeTabId?: string | null
    activeTab?: FileTab | null
    onSave?: () => void
    onSaveAs?: () => void
    onCloseTab?: () => void
    onOpenSettings?: () => void
    onDebugStart?: () => void
    onDebugStop?: () => void
    onDebugStepOver?: () => void
    onDebugStepInto?: () => void
    onDebugStepOut?: () => void
    onDebugContinue?: () => void
    onToggleBreakpoint?: () => void
    onToggleExplorer?: () => void
    onToggleSearch?: () => void
    onToggleSplit?: () => void
    isSecondaryPane?: boolean
}

// CarbonCode Dark theme colors
const editorThemeDark = {
    base: 'vs-dark' as const,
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
        { token: 'preprocessor', foreground: 'C084FC' },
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
        'editorBracketMatch.border': '#1688F5',
        'scrollbarSlider.background': '#20345266',
        'scrollbarSlider.hoverBackground': '#1688F588',
        'scrollbarSlider.activeBackground': '#1688F5CC',
    }
}

// Light theme colors (Dev-C++ Classic / Embarcadero styling)
const editorThemeLight = {
    base: 'vs' as const,
    inherit: true,
    rules: [
        // Comments: Blue, Italic (exact Dev-C++ match)
        { token: 'comment', foreground: '0066CC', fontStyle: 'italic' },
        { token: 'comment.line', foreground: '0066CC', fontStyle: 'italic' },
        { token: 'comment.block', foreground: '0066CC', fontStyle: 'italic' },

        // Keywords: Bold Black (signature Dev-C++ style)
        { token: 'keyword', foreground: '000000', fontStyle: 'bold' },
        { token: 'keyword.cpp', foreground: '000000', fontStyle: 'bold' },
        { token: 'keyword.c', foreground: '000000', fontStyle: 'bold' },
        { token: 'keyword.java', foreground: '000000', fontStyle: 'bold' },
        { token: 'keyword.python', foreground: '000000', fontStyle: 'bold' },

        // Preprocessor (#include, #define, headers): Forest Green
        { token: 'preprocessor', foreground: '008000', fontStyle: 'bold' },
        { token: 'keyword.directive', foreground: '008000', fontStyle: 'bold' },
        { token: 'keyword.directive.include', foreground: '008000', fontStyle: 'bold' },
        { token: 'string.include', foreground: '008000' },
        { token: 'string.include.identifier', foreground: '008000' },
        { token: 'header', foreground: '008000' },

        // Strings & Characters: Dev-C++ Classic Blue
        { token: 'string', foreground: '0000FF' },
        { token: 'string.quote', foreground: '0000FF' },
        { token: 'string.escape', foreground: '800080' },
        { token: 'character', foreground: '0000FF' },

        // Numbers: Purple / Magenta
        { token: 'number', foreground: '800080' },
        { token: 'number.hex', foreground: '800080' },
        { token: 'number.float', foreground: '800080' },

        // Types (int, double, char, void): Bold Black
        { token: 'type', foreground: '000000', fontStyle: 'bold' },
        { token: 'type.identifier', foreground: '000000', fontStyle: 'bold' },

        // Functions & Identifiers: Standard Black
        { token: 'function', foreground: '000000' },
        { token: 'variable', foreground: '000000' },
        { token: 'identifier', foreground: '000000' },

        // Operators & Delimiters (<<, >>, +, -, ;, (), {}): Red
        { token: 'operator', foreground: 'CC0000' },
        { token: 'operator.cpp', foreground: 'CC0000' },
        { token: 'delimiter', foreground: 'CC0000' },
        { token: 'delimiter.curly', foreground: 'CC0000' },
        { token: 'delimiter.parenthesis', foreground: 'CC0000' },
        { token: 'delimiter.bracket', foreground: 'CC0000' },
    ],
    colors: {
        'editor.background': '#FFFFFF',
        'editor.foreground': '#000000',
        'editor.lineHighlightBackground': '#E8F6FE',
        'editor.lineHighlightBorder': '#D2EDFC',
        'editor.selectionBackground': '#B4D7FF',
        'editor.inactiveSelectionBackground': '#E8F1FC',
        'editorCursor.foreground': '#000000',
        'editorWhitespace.foreground': '#E0E0E0',
        'editorIndentGuide.background': '#00000000',
        'editorIndentGuide.activeBackground': '#00000000',
        'editorLineNumber.foreground': '#000000',
        'editorLineNumber.activeForeground': '#000000',
        'editorGutter.background': '#F2F2F2',
        'editorBracketMatch.background': '#FFE5E5',
        'editorBracketMatch.border': '#CC0000',
        'scrollbarSlider.background': '#64646433',
        'scrollbarSlider.hoverBackground': '#64646466',
        'scrollbarSlider.activeBackground': '#00000099',
    }
}

function toMonacoLanguage(lang?: SupportedLanguage): string {
    switch (lang) {
        case 'python': return 'python'
        case 'java': return 'java'
        case 'c': return 'c'
        case 'plaintext': return 'plaintext'
        case 'cpp':
        default:
            return 'cpp'
    }
}

function Editor({
    value,
    language,
    onChange,
    onEditorMount,
    fontSize = 14,
    tabSize = 4,
    minimap = true,
    wordWrap = false,
    theme = 'dark',
    onRun,
    parsedErrors = [],
    tabs,
    rootPath,
    onOpenFile,
    formatOnSave: _formatOnSave,
    activeTabId,
    activeTab,
    onSave,
    onSaveAs,
    onCloseTab,
    onOpenSettings,
    onDebugStart,
    onDebugStop,
    onDebugStepOver,
    onDebugStepInto,
    onDebugStepOut,
    onDebugContinue,
    onToggleBreakpoint,
    onToggleExplorer,
    onToggleSearch,
    onToggleSplit,
    isSecondaryPane = false
}: EditorProps) {
    const editorRef = useRef<monacoEditor.editor.IStandaloneCodeEditor | null>(null)
    const monacoRef = useRef<Monaco | null>(null)
    const diskFilesCacheRef = useRef<Map<string, ProjectJavaFile>>(new Map())
    const onOpenFileRef = useRef(onOpenFile)
    onOpenFileRef.current = onOpenFile
    const tabSizeRef = useRef(tabSize)
    tabSizeRef.current = tabSize
    const languageRef = useRef(language)
    languageRef.current = language
    const rootPathRef = useRef(rootPath)
    rootPathRef.current = rootPath

    const onSaveRef = useRef(onSave)
    onSaveRef.current = onSave
    const onSaveAsRef = useRef(onSaveAs)
    onSaveAsRef.current = onSaveAs
    const onCloseTabRef = useRef(onCloseTab)
    onCloseTabRef.current = onCloseTab
    const onOpenSettingsRef = useRef(onOpenSettings)
    onOpenSettingsRef.current = onOpenSettings
    const onDebugStartRef = useRef(onDebugStart)
    onDebugStartRef.current = onDebugStart
    const onDebugStopRef = useRef(onDebugStop)
    onDebugStopRef.current = onDebugStop
    const onDebugStepOverRef = useRef(onDebugStepOver)
    onDebugStepOverRef.current = onDebugStepOver
    const onDebugStepIntoRef = useRef(onDebugStepInto)
    onDebugStepIntoRef.current = onDebugStepInto
    const onDebugStepOutRef = useRef(onDebugStepOut)
    onDebugStepOutRef.current = onDebugStepOut
    const onDebugContinueRef = useRef(onDebugContinue)
    onDebugContinueRef.current = onDebugContinue
    const onToggleBreakpointRef = useRef(onToggleBreakpoint)
    onToggleBreakpointRef.current = onToggleBreakpoint
    const onToggleExplorerRef = useRef(onToggleExplorer)
    onToggleExplorerRef.current = onToggleExplorer
    const onToggleSearchRef = useRef(onToggleSearch)
    onToggleSearchRef.current = onToggleSearch
    const onToggleSplitRef = useRef(onToggleSplit)
    onToggleSplitRef.current = onToggleSplit

    // Dedicated models map and view states map per tab to fully isolate undo/redo and cursors
    const modelsMapRef = useRef<Map<string, monacoEditor.editor.ITextModel>>(new Map())
    const viewStatesMapRef = useRef<Map<string, monacoEditor.editor.ICodeEditorViewState | null>>(new Map())
    const prevTabIdRef = useRef<string | null>(null)
    const isExternalUpdateRef = useRef<boolean>(false)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const onRunRef = useRef(onRun)
    onRunRef.current = onRun

    const currentActiveTab: FileTab | null = activeTab
        || (activeTabId && tabs ? tabs.find(t => t.id === activeTabId) || null : null)
        || (tabs && tabs.length > 0 ? tabs[0] : null)
        || (value !== undefined ? { id: '__default__', fileName: 'untitled', filePath: null, content: value, isDirty: false, language } : null)

    const getOrCreateTabModel = useCallback((tab: FileTab, monacoInstance: Monaco): monacoEditor.editor.ITextModel => {
        let model = modelsMapRef.current.get(tab.id)
        if (model && !model.isDisposed()) {
            return model
        }

        const monacoLang = toMonacoLanguage(tab.language)
        const uri = monacoInstance.Uri.parse(`inmemory://workspace/${tab.id}/${encodeURIComponent(tab.fileName || 'file')}`)
        const existing = monacoInstance.editor.getModel(uri)
        if (existing && !existing.isDisposed()) {
            model = existing
        } else {
            model = monacoInstance.editor.createModel(tab.content, monacoLang, uri)
        }

        modelsMapRef.current.set(tab.id, model)
        return model
    }, [])

    useEffect(() => {
        onOpenFileRef.current = onOpenFile
    }, [onOpenFile])

    useEffect(() => {
        tabSizeRef.current = tabSize
    }, [tabSize])

    // 1. Scan rootPath for disk .java files when rootPath changes
    useEffect(() => {
        let isMounted = true

        const scanDiskJavaFiles = async () => {
            if (!rootPath || !window.electronAPI?.readDirectory || !window.electronAPI?.readFile) {
                diskFilesCacheRef.current.clear()
                return
            }

            const diskMap = new Map<string, ProjectJavaFile>()
            try {
                const scanDir = async (dirPath: string, depth = 0) => {
                    if (depth > 6 || !isMounted) return
                    const items = await window.electronAPI.readDirectory(dirPath)
                    for (const item of items) {
                        if (!isMounted) return
                        if (item.isDirectory) {
                            if (!['node_modules', '.git', 'bin', 'target', 'out', 'dist', 'build', '.idea', '.vscode'].includes(item.name)) {
                                await scanDir(item.path, depth + 1)
                            }
                        } else if (item.name.endsWith('.java')) {
                            try {
                                const content = await window.electronAPI.readFile(item.path)
                                if (content !== null && isMounted) {
                                    diskMap.set(item.name, {
                                        fileName: item.name,
                                        content,
                                        filePath: item.path
                                    })
                                }
                            } catch {
                                // Ignore read errors
                            }
                        }
                    }
                }

                await scanDir(rootPath)
                if (isMounted) {
                    diskFilesCacheRef.current = diskMap
                }
            } catch {
                // Ignore directory scan errors
            }
        }

        scanDiskJavaFiles()

        return () => {
            isMounted = false
        }
    }, [rootPath])

    // 2. Synchronize active in-memory tabs & current editor value on top of disk files
    useEffect(() => {
        const mergedFiles = new Map<string, ProjectJavaFile>(diskFilesCacheRef.current)

        // Overlay open tabs (they contain unsaved/fresher in-memory content)
        if (tabs && tabs.length > 0) {
            for (const tab of tabs) {
                if (tab.language === 'java' || tab.fileName.endsWith('.java')) {
                    mergedFiles.set(tab.fileName, {
                        fileName: tab.fileName,
                        content: tab.content,
                        filePath: tab.filePath
                    })
                }
            }
        }

        // Overlay currently active file content
        if (language === 'java' && value !== undefined) {
            const activeTab = tabs?.find(t => t.language === 'java' || t.fileName.endsWith('.java'))
            const currentFileName = activeTab?.fileName || 'Main.java'
            mergedFiles.set(currentFileName, {
                fileName: currentFileName,
                content: value,
                filePath: activeTab?.filePath
            })
        }

        updateJavaProjectFiles(Array.from(mergedFiles.values()))
    }, [tabs, value, language, rootPath])

    const handleEditorMount: OnMount = (editor, monaco) => {
        editorRef.current = editor
        monacoRef.current = monaco

        // Define custom themes
        monaco.editor.defineTheme('cpp-ide-dark', editorThemeDark)
        monaco.editor.defineTheme('cpp-ide-light', editorThemeLight)

        monaco.editor.setTheme(theme === 'dark' ? 'cpp-ide-dark' : 'cpp-ide-light')

        // Configure C++ language settings
        monaco.languages.setLanguageConfiguration('cpp', {
            comments: {
                lineComment: '//',
                blockComment: ['/*', '*/']
            },
            brackets: [
                ['{', '}'],
                ['[', ']'],
                ['(', ')']
            ],
            autoClosingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            surroundingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            indentationRules: {
                increaseIndentPattern: /^.*\{[^}"']*$/,
                decreaseIndentPattern: /^(.*\*\/)?\s*\}.*$/
            }
        })

        // Clean up previously registered completion providers to prevent duplicates on remount
        registeredCompletionProviders.forEach(d => d.dispose())
        registeredCompletionProviders = []

        // Enhanced C++ IntelliSense
        const cppProvider = monaco.languages.registerCompletionItemProvider('cpp', {
            provideCompletionItems: (model, position) => {
                const word = model.getWordUntilPosition(position);
                const range = {
                    startLineNumber: position.lineNumber,
                    endLineNumber: position.lineNumber,
                    startColumn: word.startColumn,
                    endColumn: word.endColumn
                };

                const userVars = extractCppVariables(model.getValue())
                const varSuggestions = userVars.map(v => ({
                    label: v.name,
                    kind: monaco.languages.CompletionItemKind.Variable,
                    detail: `${v.type} ${v.name} (variable)`,
                    insertText: v.name,
                    range,
                    sortText: '0_0_var_' + v.name
                }))

                const suggestions = [
                    ...varSuggestions,
                    // Keywords (Expanded)
                    ...['alignas', 'alignof', 'and', 'and_eq', 'asm', 'atomic_cancel', 'atomic_commit', 'atomic_noexcept', 'auto', 'bitand', 'bitor', 'bool', 'break', 'case', 'catch', 'char', 'char8_t', 'char16_t', 'char32_t', 'class', 'compl', 'concept', 'const', 'consteval', 'constexpr', 'constinit', 'const_cast', 'continue', 'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete', 'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for', 'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'not_eq', 'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public', 'reflexpr', 'register', 'reinterpret_cast', 'requires', 'return', 'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct', 'switch', 'synchronized', 'template', 'this', 'thread_local', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename', 'union', 'unsigned', 'using', 'virtual', 'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq'].map(k => ({
                        label: k,
                        kind: monaco.languages.CompletionItemKind.Keyword,
                        insertText: k,
                        range: range
                    })),

                    // Standard Library (Expanded)
                    ...['std', 'string', 'wstring', 'u8string', 'u16string', 'u32string', 'string_view', 'vector', 'map', 'unordered_map', 'set', 'unordered_set', 'list', 'forward_list', 'deque', 'queue', 'priority_queue', 'stack', 'span', 'array', 'bitset', 'tuple', 'pair', 'optional', 'variant', 'any', 'cout', 'cin', 'cerr', 'clog', 'endl', 'flush', 'fstream', 'ifstream', 'ofstream', 'stringstream', 'istringstream', 'ostringstream', 'unique_ptr', 'shared_ptr', 'weak_ptr', 'make_unique', 'make_shared', 'function', 'bind', 'thread', 'mutex', 'lock_guard', 'unique_lock', 'condition_variable', 'future', 'promise', 'atomic', 'filesystem', 'chrono', 'regex', 'exception', 'runtime_error', 'logic_error', 'sort', 'find', 'find_if', 'transform', 'accumulate', 'reduce', 'copy', 'copy_if', 'move', 'swap', 'max', 'min', 'clamp'].map(k => ({
                        label: k,
                        kind: monaco.languages.CompletionItemKind.Class,
                        insertText: k,
                        range: range
                    })),

                    // Common Headers
                    ...['iostream', 'vector', 'string', 'algorithm', 'cmath', 'cstdio', 'memory', 'map', 'set', 'fstream', 'filesystem', 'thread', 'chrono', 'sstream', 'queue', 'stack', 'deque', 'list', 'tuple', 'utility', 'functional', 'numeric', 'iterator', 'climits', 'cstdint', 'cstring', 'cctype', 'cassert', 'iomanip'].map(h => ({
                        label: `<${h}>`,
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: `#include <${h}>`,
                        range: range,
                        documentation: `Include <${h}>`
                    })),

                    // File Stream & IO Methods & Flags
                    ...['is_open', 'open', 'close', 'good', 'eof', 'fail', 'bad', 'clear', 'getline', 'seekg', 'seekp', 'tellg', 'tellp', 'read', 'write', 'flush', 'peek', 'gcount', 'sync'].map(m => ({
                        label: m,
                        kind: monaco.languages.CompletionItemKind.Method,
                        insertText: `${m}($1)`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range: range,
                        documentation: `Stream method ${m}()`
                    })),
                    ...['ios::in', 'ios::out', 'ios::app', 'ios::ate', 'ios::trunc', 'ios::binary'].map(f => ({
                        label: f,
                        kind: monaco.languages.CompletionItemKind.Constant,
                        insertText: f,
                        range: range,
                        documentation: `File open mode flag ${f}`
                    })),

                    // Snippets
                    {
                        label: 'main',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'int main() {',
                            '\t$0',
                            '\treturn 0;',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Main function',
                        range: range
                    },
                    {
                        label: 'cout',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: 'std::cout << $1 << std::endl;',
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Print to standard output',
                        range: range
                    },
                    {
                        label: 'cin',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: 'std::cin >> $1;',
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Read from standard input',
                        range: range
                    },
                    {
                        label: 'for',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'for (int ${1:i} = 0; $1 < ${2:count}; ++$1) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'For loop',
                        range: range
                    },
                    {
                        label: 'range-for',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'for (const auto& ${1:item} : ${2:container}) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Range-based for loop',
                        range: range
                    },
                    {
                        label: 'if',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'if (${1:condition}) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'If block',
                        range: range
                    },
                    {
                        label: 'ifelse',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'if (${1:condition}) {',
                            '\t$2',
                            '} else {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'If-Else block',
                        range: range
                    },
                    {
                        label: 'while',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'while (${1:condition}) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'While loop',
                        range: range
                    },
                    {
                        label: 'do-while',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'do {',
                            '\t$0',
                            '} while (${1:condition});'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Do-While loop',
                        range: range
                    },
                    {
                        label: 'switch',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'switch (${1:expression}) {',
                            '\tcase ${2:constant}:',
                            '\t\t$3',
                            '\t\tbreak;',
                            '\tdefault:',
                            '\t\t$0',
                            '\t\tbreak;',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Switch statement',
                        range: range
                    },
                    {
                        label: 'class',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'class ${1:ClassName} {',
                            'public:',
                            '\t$1();',
                            '\t~$1();',
                            '',
                            'private:',
                            '\t$0',
                            '};'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Class definition',
                        range: range
                    },
                    {
                        label: 'struct',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'struct ${1:StructName} {',
                            '\t$0',
                            '};'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Struct definition',
                        range: range
                    },
                    {
                        label: 'try',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'try {',
                            '\t$1',
                            '} catch (const std::exception& e) {',
                            '\tstd::cerr << e.what() << std::endl;',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Try-Catch block',
                        range: range
                    },
                    {
                        label: 'ifstream-read',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'std::ifstream ${1:inFile}("${2:data.txt}");',
                            'if (!${1:inFile}.is_open()) {',
                            '\tstd::cerr << "Error: Could not open file ${2:data.txt}" << std::endl;',
                            '\treturn 1;',
                            '}',
                            '',
                            'std::string ${3:line};',
                            'while (std::getline(${1:inFile}, ${3:line})) {',
                            '\t$0',
                            '}',
                            '${1:inFile}.close();'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Read file line-by-line using std::ifstream',
                        range: range
                    },
                    {
                        label: 'ofstream-write',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'std::ofstream ${1:outFile}("${2:output.txt}");',
                            'if (!${1:outFile}.is_open()) {',
                            '\tstd::cerr << "Error: Could not open file for writing!" << std::endl;',
                            '\treturn 1;',
                            '}',
                            '',
                            '${1:outFile} << ${3:"Hello, World!"} << std::endl;',
                            '$0',
                            '${1:outFile}.close();'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Write text to file using std::ofstream',
                        range: range
                    },
                    {
                        label: 'ofstream-app',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'std::ofstream ${1:outFile}("${2:output.txt}", std::ios::app);',
                            'if (!${1:outFile}.is_open()) {',
                            '\tstd::cerr << "Error: Could not open file for appending!" << std::endl;',
                            '\treturn 1;',
                            '}',
                            '',
                            '${1:outFile} << ${3:"Appended line"} << std::endl;',
                            '$0',
                            '${1:outFile}.close();'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Append text to file using std::ofstream and std::ios::app',
                        range: range
                    },
                    {
                        label: 'ifstream-tokens',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'std::ifstream ${1:inFile}("${2:data.txt}");',
                            'if (!${1:inFile}.is_open()) {',
                            '\tstd::cerr << "Error: Could not open file!" << std::endl;',
                            '\treturn 1;',
                            '}',
                            '',
                            '${3:std::string} ${4:token};',
                            'while (${1:inFile} >> ${4:token}) {',
                            '\t$0',
                            '}',
                            '${1:inFile}.close();'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Read file token-by-token using std::ifstream >>',
                        range: range
                    },
                    {
                        label: 'fstream-rw',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'std::fstream ${1:file}("${2:data.txt}", std::ios::in | std::ios::out);',
                            'if (!${1:file}.is_open()) {',
                            '\tstd::cerr << "Error opening file!" << std::endl;',
                            '\treturn 1;',
                            '}',
                            '$0',
                            '${1:file}.close();'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Open file for both reading and writing using std::fstream',
                        range: range
                    },
                    {
                        label: 'fs-exists',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'if (std::filesystem::exists("${1:data.txt}")) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Check if file exists using std::filesystem::exists',
                        range: range
                    },
                    {
                        label: 'fs-iterate',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'for (const auto& ${1:entry} : std::filesystem::directory_iterator("${2:.}")) {',
                            '\tstd::cout << ${1:entry}.path() << std::endl;',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Iterate directory entries using std::filesystem::directory_iterator',
                        range: range
                    }
                ];
                return { suggestions: suggestions };
            }
        });

        // Configure C language settings
        monaco.languages.setLanguageConfiguration('c', {
            comments: {
                lineComment: '//',
                blockComment: ['/*', '*/']
            },
            brackets: [
                ['{', '}'],
                ['[', ']'],
                ['(', ')']
            ],
            autoClosingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            surroundingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            indentationRules: {
                increaseIndentPattern: /^.*\{[^}"']*$/,
                decreaseIndentPattern: /^(.*\*\/)?\s*\}.*$/
            }
        })

        // Enhanced C IntelliSense & Snippets
        const cProvider = monaco.languages.registerCompletionItemProvider('c', {
            provideCompletionItems: (model, position) => {
                const word = model.getWordUntilPosition(position)
                const range = {
                    startLineNumber: position.lineNumber,
                    endLineNumber: position.lineNumber,
                    startColumn: word.startColumn,
                    endColumn: word.endColumn
                }

                const userVars = extractCppVariables(model.getValue())
                const varSuggestions = userVars.map(v => ({
                    label: v.name,
                    kind: monaco.languages.CompletionItemKind.Variable,
                    detail: `${v.type} ${v.name} (variable)`,
                    insertText: v.name,
                    range,
                    sortText: '0_0_var_' + v.name
                }))

                const suggestions = [
                    ...varSuggestions,
                    // Keywords
                    ...['auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register', 'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while', '_Bool', '_Complex', '_Imaginary', '_Atomic', '_Generic', '_Static_assert', '_Thread_local', 'bool', 'true', 'false', 'NULL'].map(k => ({
                        label: k,
                        kind: monaco.languages.CompletionItemKind.Keyword,
                        insertText: k,
                        range
                    })),

                    // Standard Types
                    ...['size_t', 'ssize_t', 'ptrdiff_t', 'intptr_t', 'uintptr_t', 'FILE', 'time_t', 'clock_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t'].map(t => ({
                        label: t,
                        kind: monaco.languages.CompletionItemKind.TypeParameter,
                        insertText: t,
                        range,
                        detail: 'Standard C type'
                    })),

                    // Standard Library Functions
                    ...['printf', 'scanf', 'fprintf', 'sprintf', 'snprintf', 'fopen', 'fclose', 'fread', 'fwrite', 'fgets', 'fputs', 'getchar', 'putchar', 'perror', 'fflush', 'remove', 'rename', 'rewind', 'fseek', 'ftell', 'feof'].map(f => ({
                        label: f,
                        kind: monaco.languages.CompletionItemKind.Function,
                        insertText: `${f}($1)`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range,
                        detail: 'stdio.h function'
                    })),

                    ...['malloc', 'calloc', 'realloc', 'free', 'exit', 'abort', 'atoi', 'atof', 'atol', 'strtol', 'strtod', 'qsort', 'bsearch', 'rand', 'srand', 'abs', 'labs', 'system', 'getenv'].map(f => ({
                        label: f,
                        kind: monaco.languages.CompletionItemKind.Function,
                        insertText: `${f}($1)`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range,
                        detail: 'stdlib.h function'
                    })),

                    ...['strlen', 'strcpy', 'strncpy', 'strcat', 'strncat', 'strcmp', 'strncmp', 'strchr', 'strrchr', 'strstr', 'strtok', 'memset', 'memcpy', 'memmove', 'memcmp', 'strdup'].map(f => ({
                        label: f,
                        kind: monaco.languages.CompletionItemKind.Function,
                        insertText: `${f}($1)`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range,
                        detail: 'string.h function'
                    })),

                    ...['sqrt', 'pow', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'exp', 'log', 'log10', 'floor', 'ceil', 'round', 'fabs', 'fmod'].map(f => ({
                        label: f,
                        kind: monaco.languages.CompletionItemKind.Function,
                        insertText: `${f}($1)`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range,
                        detail: 'math.h function'
                    })),

                    ...['isalpha', 'isdigit', 'isalnum', 'isspace', 'isupper', 'islower', 'toupper', 'tolower'].map(f => ({
                        label: f,
                        kind: monaco.languages.CompletionItemKind.Function,
                        insertText: `${f}($1)`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range,
                        detail: 'ctype.h function'
                    })),

                    // Header Includes
                    ...['stdio.h', 'stdlib.h', 'string.h', 'stdbool.h', 'stdint.h', 'math.h', 'time.h', 'ctype.h', 'assert.h', 'limits.h', 'float.h'].map(h => ({
                        label: `#include <${h}>`,
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: `#include <${h}>`,
                        range,
                        documentation: `Include <${h}>`
                    })),

                    // Code Snippets
                    {
                        label: 'main',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'int main(void) {',
                            '\t$0',
                            '\treturn 0;',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Standard main function',
                        range
                    },
                    {
                        label: 'main-args',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'int main(int argc, char *argv[]) {',
                            '\t$0',
                            '\treturn 0;',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Main function with command-line arguments',
                        range
                    },
                    {
                        label: 'printf',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: 'printf("${1:%s}\\n"${2});',
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Formatted print statement',
                        range
                    },
                    {
                        label: 'scanf',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: 'scanf("${1:%d}", &${2:var});',
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Formatted input statement',
                        range
                    },
                    {
                        label: 'for',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'for (int ${1:i} = 0; $1 < ${2:count}; $1++) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'For loop',
                        range
                    },
                    {
                        label: 'while',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'while (${1:condition}) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'While loop',
                        range
                    },
                    {
                        label: 'do-while',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'do {',
                            '\t$0',
                            '} while (${1:condition});'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Do-while loop',
                        range
                    },
                    {
                        label: 'if',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'if (${1:condition}) {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'If block',
                        range
                    },
                    {
                        label: 'ifelse',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'if (${1:condition}) {',
                            '\t$2',
                            '} else {',
                            '\t$0',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'If-else block',
                        range
                    },
                    {
                        label: 'switch',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'switch (${1:expression}) {',
                            '\tcase ${2:value}:',
                            '\t\t$0',
                            '\t\tbreak;',
                            '\tdefault:',
                            '\t\tbreak;',
                            '}'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Switch statement',
                        range
                    },
                    {
                        label: 'struct',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'typedef struct {',
                            '\t$0',
                            '} ${1:Name};'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Typedef struct definition',
                        range
                    },
                    {
                        label: 'malloc',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: '${1:type}* ${2:ptr} = (${1:type}*)malloc(${3:size} * sizeof(${1:type}));',
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Dynamic memory allocation',
                        range
                    },
                    {
                        label: 'fopen-read',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'FILE *${1:fp} = fopen("${2:data.txt}", "r");',
                            'if (${1:fp} == NULL) {',
                            '\tperror("Error opening file ${2:data.txt}");',
                            '\treturn 1;',
                            '}',
                            'char ${3:buffer}[${4:256}];',
                            'while (fgets(${3:buffer}, sizeof(${3:buffer}), ${1:fp}) != NULL) {',
                            '\t$0',
                            '}',
                            'fclose(${1:fp});'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Read file line-by-line using fopen and fgets',
                        range
                    },
                    {
                        label: 'fopen-write',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'FILE *${1:fp} = fopen("${2:output.txt}", "w");',
                            'if (${1:fp} == NULL) {',
                            '\tperror("Error opening file ${2:output.txt}");',
                            '\treturn 1;',
                            '}',
                            'fprintf(${1:fp}, "${3:%s}\\n", ${4:"Hello World"});',
                            '$0',
                            'fclose(${1:fp});'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Write formatted text to file using fopen and fprintf',
                        range
                    },
                    {
                        label: 'fopen-append',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'FILE *${1:fp} = fopen("${2:output.txt}", "a");',
                            'if (${1:fp} == NULL) {',
                            '\tperror("Error opening file ${2:output.txt}");',
                            '\treturn 1;',
                            '}',
                            'fprintf(${1:fp}, "${3:%s}\\n", ${4:"Log entry"});',
                            '$0',
                            'fclose(${1:fp});'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Append formatted text to file using fopen mode "a"',
                        range
                    },
                    {
                        label: 'fopen-binary',
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: [
                            'FILE *${1:fp} = fopen("${2:data.bin}", "rb");',
                            'if (${1:fp} == NULL) {',
                            '\tperror("Error opening binary file ${2:data.bin}");',
                            '\treturn 1;',
                            '}',
                            'char ${3:buffer}[${4:1024}];',
                            'size_t ${5:bytesRead} = fread(${3:buffer}, 1, sizeof(${3:buffer}), ${1:fp});',
                            '$0',
                            'fclose(${1:fp});'
                        ].join('\n'),
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        documentation: 'Read binary file using fopen mode "rb" and fread',
                        range
                    }
                ]

                return { suggestions }
            }
        })

        monaco.languages.setLanguageConfiguration('java', {
            comments: {
                lineComment: '//',
                blockComment: ['/*', '*/']
            },
            brackets: [
                ['{', '}'],
                ['[', ']'],
                ['(', ')']
            ],
            autoClosingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            surroundingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            indentationRules: {
                increaseIndentPattern: /^.*\{[^}"']*$/,
                decreaseIndentPattern: /^(.*\*\/)?\s*\}.*$/
            }
        })

        monaco.languages.setLanguageConfiguration('python', {
            comments: {
                lineComment: '#'
            },
            brackets: [
                ['{', '}'],
                ['[', ']'],
                ['(', ')']
            ],
            autoClosingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            surroundingPairs: [
                { open: '{', close: '}' },
                { open: '[', close: ']' },
                { open: '(', close: ')' },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            indentationRules: {
                increaseIndentPattern: /^.*:\s*(?:#.*)?$/,
                decreaseIndentPattern: /^\s*(elif|else|except|finally)\b.*:$/
            }
        })

        const javaProvider = monaco.languages.registerCompletionItemProvider('java', {
            triggerCharacters: ['.', ' ', '*', '@'],
            provideCompletionItems: (model, position) => {
                return getJavaCompletionItems(model, position, monaco)
            }
        })

        const pythonProvider = monaco.languages.registerCompletionItemProvider('python', {
            triggerCharacters: ['.', ' '],
            provideCompletionItems: (model, position) => {
                return getPythonCompletionItems(model, position, monaco)
            }
        })

        registeredCompletionProviders.push(cppProvider, cProvider, javaProvider, pythonProvider)

        // Register Definition, Reference, and Document Formatting providers for Java, C++, C, and Python
        const navLanguages: ('java' | 'cpp' | 'c' | 'python')[] = ['java', 'cpp', 'c', 'python']
        navLanguages.forEach(lang => {
            // Go to Definition (F12 / Ctrl+Click)
            const defProvider = monaco.languages.registerDefinitionProvider(lang, {
                provideDefinition: (model, position) => {
                    return resolveDefinition(model, position, lang, monaco, onOpenFileRef.current)
                }
            })

            // Peek References (Shift+F12)
            const refProvider = monaco.languages.registerReferenceProvider(lang, {
                provideReferences: (model, position) => {
                    return findSymbolReferences(model, position, lang)
                }
            })

            // Document Formatting (Shift+Alt+F & Format on Save)
            const formatProvider = monaco.languages.registerDocumentFormattingEditProvider(lang, {
                provideDocumentFormattingEdits: (model) => {
                    const fullRange = model.getFullModelRange()
                    const text = model.getValue()
                    const formatted = formatDocument(text, lang, tabSizeRef.current)
                    return [{
                        range: fullRange,
                        text: formatted
                    }]
                }
            })

            registeredCompletionProviders.push(defProvider, refProvider, formatProvider)
        })

        // Add keyboard shortcut for format document (Shift+Alt+F)
        editor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => {
            editor.getAction('editor.action.formatDocument')?.run()
        })

        // Add keyboard shortcut for running code (F5)
        editor.addCommand(monaco.KeyCode.F5, () => {
            onRunRef.current?.()
        })

        // Save (Ctrl+S)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
            onSaveRef.current?.()
        })

        // Save As (Ctrl+Shift+S)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS, () => {
            onSaveAsRef.current?.()
        })

        // Close Tab (Ctrl+W)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyW, () => {
            onCloseTabRef.current?.()
        })

        // Open Settings (Ctrl+,)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Comma, () => {
            onOpenSettingsRef.current?.()
        })

        // Toggle Split Editor (Ctrl+\)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Backslash, () => {
            onToggleSplitRef.current?.()
        })

        // Start Debugging (Ctrl+F5)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.F5, () => {
            onDebugStartRef.current?.()
        })

        // Stop Debugging (Ctrl+Shift+F5)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.F5, () => {
            onDebugStopRef.current?.()
        })

        // Stop Execution (Shift+F5)
        editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F5, () => {
            onDebugStopRef.current?.()
        })

        // Toggle Breakpoint (F9)
        editor.addCommand(monaco.KeyCode.F9, () => {
            onToggleBreakpointRef.current?.()
        })

        // Step Over (F10)
        editor.addCommand(monaco.KeyCode.F10, () => {
            onDebugStepOverRef.current?.()
        })

        // Step Into (F11)
        editor.addCommand(monaco.KeyCode.F11, () => {
            onDebugStepIntoRef.current?.()
        })

        // Step Out (Shift+F11)
        editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F11, () => {
            onDebugStepOutRef.current?.()
        })

        // Debug Continue (F8)
        editor.addCommand(monaco.KeyCode.F8, () => {
            onDebugContinueRef.current?.()
        })

        // Toggle Explorer (Ctrl+B)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB, () => {
            onToggleExplorerRef.current?.()
        })

        // Toggle Search (Ctrl+Shift+F)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => {
            onToggleSearchRef.current?.()
        })

        // Add keyboard shortcut for duplicating line (Ctrl+D)
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyD, () => {
            editor.trigger('keyboard', 'editor.action.copyLinesDownAction', null)
        })

        // Add keyboard shortcut for moving line up (Alt+Up)
        editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.UpArrow, () => {
            editor.trigger('keyboard', 'editor.action.moveLinesUpAction', null)
        })

        // Add keyboard shortcut for moving line down (Alt+Down)
        editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.DownArrow, () => {
            editor.trigger('keyboard', 'editor.action.moveLinesDownAction', null)
        })

        // Java missing import diagnostic service with full standard libraries
        const javaImportMap: Record<string, string> = {
            ...JAVA_ALL_CLASS_IMPORTS,
            'Scanner': 'java.util.Scanner',
            'ArrayList': 'java.util.ArrayList',
            'LinkedList': 'java.util.LinkedList',
            'HashMap': 'java.util.HashMap',
            'TreeMap': 'java.util.TreeMap',
            'HashSet': 'java.util.HashSet',
            'TreeSet': 'java.util.TreeSet',
            'List': 'java.util.List',
            'Map': 'java.util.Map',
            'Set': 'java.util.Set',
            'Collections': 'java.util.Collections',
            'Arrays': 'java.util.Arrays',
            'Comparator': 'java.util.Comparator',
            'Comparable': 'java.lang.Comparable',
            'Optional': 'java.util.Optional',
            'Stream': 'java.util.stream.Stream',
            'File': 'java.io.File',
            'FileReader': 'java.io.FileReader',
            'FileWriter': 'java.io.FileWriter',
            'BufferedReader': 'java.io.BufferedReader',
            'PrintWriter': 'java.io.PrintWriter',
            'IOException': 'java.io.IOException',
            'Serializable': 'java.io.Serializable',
            'BigDecimal': 'java.math.BigDecimal',
            'BigInteger': 'java.math.BigInteger',
            'LocalDate': 'java.time.LocalDate',
            'LocalTime': 'java.time.LocalTime',
            'LocalDateTime': 'java.time.LocalDateTime',
            'Pattern': 'java.util.regex.Pattern',
            'Matcher': 'java.util.regex.Matcher',
            'StringBuilder': 'java.lang.StringBuilder',
            'Integer': 'java.lang.Integer',
            'Double': 'java.lang.Double',
            'Boolean': 'java.lang.Boolean',
        }

        const resolveJavaImport = (className: string): string | undefined => {
            const projectSyms = getAllProjectSymbols()
            const projClass = projectSyms.find(s => s.name === className)
            if (projClass) {
                if (projClass.packageName) {
                    return `${projClass.packageName}.${className}`
                }
                return undefined // Same/default package, no import needed
            }
            return javaImportMap[className]
        }

        // Quick fix action: Add import
        editor.addAction({
            id: 'java.add-import',
            label: 'Add Import',
            keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.Enter],
            contextMenuGroupId: 'navigation',
            contextMenuOrder: 1.5,
            run: (ed) => {
                const model = ed.getModel()
                if (!model || (model.getLanguageId() !== 'java' && languageRef.current !== 'java')) return

                const position = ed.getPosition()
                if (!position) return
                const word = model.getWordAtPosition(position)
                if (!word) return

                const className = word.word
                const fullImport = resolveJavaImport(className)
                if (!fullImport) return

                const code = model.getValue()

                // Check if import already exists
                if (code.includes(`import ${fullImport};`)) return

                // Find where to insert (after package or at top, but after initial comment lines if no package)
                const packageMatch = code.match(/package\s+[\w.]+;\s*\n/)
                if (packageMatch) {
                    const insertPos = model.getPositionAt(code.indexOf(packageMatch[0]) + packageMatch[0].length)
                    model.applyEdits([{
                        range: new monaco.Range(insertPos.lineNumber, insertPos.column, insertPos.lineNumber, insertPos.column),
                        text: `\nimport ${fullImport};`
                    }])
                } else {
                    // Insert at the top, but after any initial comment lines (single-line comments)
                    let insertLine = 1
                    let insertColumn = 1
                    const lines = code.split('\n')
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i]
                        // If we hit a non-empty line that is not a comment, break
                        if (line.trim() !== '' && !line.trim().startsWith('//')) {
                            break
                        }
                        insertLine = i + 2 // because we want to insert after this line
                        insertColumn = 1
                    }

                    model.applyEdits([{
                        range: new monaco.Range(insertLine, insertColumn, insertLine, insertColumn),
                        text: `import ${fullImport};\n`
                    }])
                }
            }
        })

        // Register code action provider for quick fixes
        const actionProvider = monaco.languages.registerCodeActionProvider('java', {
            provideCodeActions: (model, _range, _context, _token) => {
                const actions: monacoEditor.languages.CodeAction[] = []
                const code = model.getValue()
                const lines = code.split('\n')

                const projectSyms = getAllProjectSymbols()
                const projectClassNames = new Set(projectSyms.map(s => s.name))

                // Check each line for missing imports
                for (const className of Object.keys(javaImportMap)) {
                    if (projectClassNames.has(className) || new RegExp(`\\b(class|interface|enum|record)\\s+${className}\\b`).test(code)) {
                        continue
                    }
                    const fullImport = javaImportMap[className]

                    // Check if class is used but not imported
                    const classRegex = new RegExp(`\\b${className}\\b`, 'g')
                    if (classRegex.test(code) && !code.includes(`import ${fullImport};`)) {
                        // Find all occurrences
                        let match
                        while ((match = classRegex.exec(code)) !== null) {
                            const lineNumber = code.substring(0, match.index).split('\n').length
                            const line = lines[lineNumber - 1]

                            // Check if it's in an import statement
                            if (line.trim().startsWith('import')) continue

                            const startCol = match.index - code.lastIndexOf('\n', match.index - 1)
                            const endCol = startCol + className.length

                            // Find where to insert imports
                            let insertLineNumber = 1
                            let insertColumn = 1
                            const packageLineIndex = lines.findIndex(l => l.trimStart().startsWith('package '))
                            if (packageLineIndex !== -1) {
                                // Find first blank line after package statement
                                let found = false
                                for (let i = packageLineIndex + 1; i < lines.length; i++) {
                                    if (lines[i].trim() === '') {
                                        insertLineNumber = i + 1
                                        insertColumn = 1
                                        found = true
                                        break
                                    }
                                }
                                // If no blank line found, insert right after the package line
                                if (!found) {
                                    insertLineNumber = packageLineIndex + 2
                                    insertColumn = 1
                                }
                            } else {
                                // No package statement: insert after initial comment lines
                                for (let i = 0; i < lines.length; i++) {
                                    if (lines[i].trim() !== '' && !lines[i].trim().startsWith('//')) {
                                        break
                                    }
                                    insertLineNumber = i + 2
                                    insertColumn = 1
                                }
                            }

                            actions.push({
                                title: `Import '${className}'`,
                                kind: 'quickfix',
                                diagnostics: [{
                                    severity: monaco.MarkerSeverity.Warning,
                                    message: `Cannot resolve symbol '${className}'`,
                                    startLineNumber: lineNumber,
                                    startColumn: startCol,
                                    endLineNumber: lineNumber,
                                    endColumn: endCol,
                                    source: 'Java'
                                }],
                                edit: {
                                    edits: [{
                                        resource: model.uri,
                                        versionId: model.getVersionId(),
                                        textEdit: {
                                            range: {
                                                startLineNumber: insertLineNumber,
                                                startColumn: insertColumn,
                                                endLineNumber: insertLineNumber,
                                                endColumn: insertColumn
                                            },
                                            text: `import ${fullImport};\n`
                                        }
                                    }]
                                },
                                isPreferred: true
                            })
                        }
                    }
                }

                return { actions, dispose: () => {} }
            }
        })
        registeredCompletionProviders.push(actionProvider)

        // Set markers for missing imports on content change
        const updateDiagnostics = () => {
            const model = editor.getModel()
            if (!model || (model.getLanguageId() !== 'java' && languageRef.current !== 'java')) return

            const code = model.getValue()
            const markers: monacoEditor.editor.IMarkerData[] = []
            const lines = code.split('\n')

            const projectSyms = getAllProjectSymbols()
            const projectClassNames = new Set(projectSyms.map(s => s.name))

            for (const className of Object.keys(javaImportMap)) {
                if (projectClassNames.has(className) || new RegExp(`\\b(class|interface|enum|record)\\s+${className}\\b`).test(code)) {
                    continue
                }
                const fullImport = javaImportMap[className]
                const classRegex = new RegExp(`\\b${className}\\b`, 'g')
                let match

                if (classRegex.test(code) && !code.includes(`import ${fullImport};`)) {
                    classRegex.lastIndex = 0
                    while ((match = classRegex.exec(code)) !== null) {
                        const lineNumber = code.substring(0, match.index).split('\n').length
                        const line = lines[lineNumber - 1]
                        if (line.trim().startsWith('import')) continue

                        const startCol = match.index - code.lastIndexOf('\n', match.index - 1)
                        const endCol = startCol + className.length

                        markers.push({
                            severity: monaco.MarkerSeverity.Warning,
                            message: `Cannot resolve symbol '${className}'. Press Alt+Enter to import.`,
                            startLineNumber: lineNumber,
                            startColumn: startCol,
                            endLineNumber: lineNumber,
                            endColumn: endCol,
                            source: 'Java',
                            tags: [monaco.MarkerTag.Unnecessary]
                        })
                    }
                }
            }

            monaco.editor.setModelMarkers(model, 'java-imports', markers)
        }

        // Run diagnostics on content change
        editor.onDidChangeModelContent(() => {
            updateDiagnostics()
            if (isExternalUpdateRef.current) return
            const currentModel = editor.getModel()
            if (currentModel) {
                onChangeRef.current?.(currentModel.getValue())
            }
        })

        // Attach initial model for current active tab
        if (currentActiveTab) {
            const initialModel = getOrCreateTabModel(currentActiveTab, monaco)
            editor.setModel(initialModel)
            prevTabIdRef.current = currentActiveTab.id
        }

        // Run initial diagnostics
        updateDiagnostics()

        // Focus the editor
        editor.focus()

        // Call the mount callback
        onEditorMount?.(editor)
    }

    // Update theme when it changes
    useEffect(() => {
        if (monacoRef.current) {
            monacoRef.current.editor.setTheme(theme === 'dark' ? 'cpp-ide-dark' : 'cpp-ide-light')
        }
    }, [theme])

    // Switch models when active tab changes with full undo/redo and cursor preservation
    useEffect(() => {
        const editor = editorRef.current
        const monaco = monacoRef.current
        if (!editor || !monaco || !currentActiveTab) return

        // 1. Save view state (cursor and scroll position) of the previous tab
        if (prevTabIdRef.current && prevTabIdRef.current !== currentActiveTab.id) {
            try {
                const vs = editor.saveViewState()
                if (vs) {
                    viewStatesMapRef.current.set(prevTabIdRef.current, vs)
                }
            } catch { }
        }

        // 2. Get or create model for the newly active tab
        const model = getOrCreateTabModel(currentActiveTab, monaco)

        // 3. Ensure language is correct
        const monacoLang = toMonacoLanguage(currentActiveTab.language)
        if (model.getLanguageId() !== monacoLang) {
            monaco.editor.setModelLanguage(model, monacoLang)
        }

        // 4. Switch editor model if different
        if (editor.getModel() !== model) {
            editor.setModel(model)
            const savedVs = viewStatesMapRef.current.get(currentActiveTab.id)
            if (savedVs) {
                editor.restoreViewState(savedVs)
            }
            editor.focus()
        }

        prevTabIdRef.current = currentActiveTab.id
    }, [currentActiveTab?.id, currentActiveTab?.language, currentActiveTab?.fileName, getOrCreateTabModel])

    // Synchronize external content updates (e.g. reload from disk, format document)
    useEffect(() => {
        if (!currentActiveTab || !monacoRef.current) return
        const model = modelsMapRef.current.get(currentActiveTab.id)
        if (model && !model.isDisposed()) {
            const currentModelVal = model.getValue()
            if (currentActiveTab.content !== currentModelVal) {
                isExternalUpdateRef.current = true
                model.setValue(currentActiveTab.content)
                isExternalUpdateRef.current = false
            }
        }
    }, [currentActiveTab?.content])

    // Clean up models for closed tabs (only managed by primary editor instance)
    useEffect(() => {
        if (isSecondaryPane || !tabs) return
        const currentTabIds = new Set(tabs.map(t => t.id))
        for (const [id, model] of modelsMapRef.current.entries()) {
            if (id !== '__default__' && !currentTabIds.has(id)) {
                if (!model.isDisposed()) {
                    model.dispose()
                }
                modelsMapRef.current.delete(id)
                viewStatesMapRef.current.delete(id)
            }
        }
    }, [tabs])

    // Handle window/container resize - update editor layout
    useEffect(() => {
        const handleResize = () => {
            // Delay to allow container to finish resizing
            setTimeout(() => {
                editorRef.current?.layout()
            }, 100)
        }

        window.addEventListener('resize', handleResize)

        // Also check periodically for container size changes
        const interval = setInterval(() => {
            editorRef.current?.layout()
        }, 1000)

        return () => {
            window.removeEventListener('resize', handleResize)
            clearInterval(interval)
        }
    }, [])

    // Set compile error markers scoped strictly to the current active file
    useEffect(() => {
        const model = editorRef.current?.getModel()
        if (!model || !monacoRef.current) return

        // Normalize paths for reliable matching on Windows
        const normalize = (p?: string | null) => (p || '').replace(/\\/g, '/').toLowerCase().trim()
        const activePath = normalize(activeTab?.filePath)
        const activeTitle = normalize(activeTab?.fileName)

        // Filter errors: include only if matches the current activeTab filePath, filename, or temp name
        const matchingErrors = parsedErrors.filter(err => {
            if (!err.file) return true
            const errPath = normalize(err.file)
            if (activePath && (errPath === activePath || errPath.endsWith('/' + activeTitle) || activePath.endsWith('/' + errPath))) {
                return true
            }
            if (activeTitle && (errPath === activeTitle || errPath.endsWith('/' + activeTitle))) {
                return true
            }
            // If active tab is untitled or single file, match temporary compiler filenames
            if (activeTitle && (errPath === 'main.cpp' || errPath === 'main.c' || errPath === 'main.py' || errPath === 'main.java')) {
                return true
            }
            return false
        })

        const markers: monacoEditor.editor.IMarkerData[] = matchingErrors
            .filter(err => err.line && err.line > 0)
            .map(err => {
                const totalLines = model.getLineCount()
                const line = Math.max(1, Math.min(err.line, totalLines))
                const lineContent = model.getLineContent(line) || ''
                const maxCol = Math.max(lineContent.length + 1, 2)
                const startCol = err.column && err.column <= maxCol ? Math.max(1, err.column - 1) : 1
                const endCol = maxCol

                return {
                    severity: err.severity === 'error' ? monacoRef.current!.MarkerSeverity.Error : monacoRef.current!.MarkerSeverity.Warning,
                    message: err.message,
                    startLineNumber: line,
                    startColumn: startCol,
                    endLineNumber: line,
                    endColumn: endCol,
                    source: 'compiler'
                }
            })

        monacoRef.current.editor.setModelMarkers(model, 'compiler', markers)
    }, [parsedErrors, activeTabId, activeTab?.filePath, activeTab?.fileName])

    return (
        <div className="h-full w-full">
            <MonacoEditor
                height="100%"
                theme="vs-dark"
                onMount={handleEditorMount}
                options={{
                    fontSize: fontSize,
                    fontFamily: "'Consolas', 'Cascadia Code', 'Fira Code', 'Courier New', monospace",
                    fontLigatures: true,
                    lineNumbers: 'on',
                    renderLineHighlight: 'all',
                    cursorBlinking: 'smooth',
                    cursorSmoothCaretAnimation: 'on',
                    smoothScrolling: true,
                    contextmenu: true,
                    minimap: {
                        enabled: minimap,
                        scale: 1,
                        showSlider: 'mouseover'
                    },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: tabSize,
                    insertSpaces: true,
                    wordWrap: wordWrap ? 'on' : 'off',
                    folding: true,
                    foldingHighlight: true,
                    showFoldingControls: 'mouseover',
                    bracketPairColorization: {
                        enabled: theme === 'dark'
                    },
                    guides: {
                        bracketPairs: theme === 'dark',
                        indentation: theme === 'dark'
                    },
                    suggest: {
                        showKeywords: true,
                        showSnippets: true,
                        showClasses: true,
                        showFunctions: true,
                        showVariables: true
                    },
                    quickSuggestions: {
                        other: true,
                        comments: false,
                        strings: false
                    },
                    quickSuggestionsDelay: 0,
                    parameterHints: {
                        enabled: true
                    },
                    formatOnPaste: true,
                    formatOnType: true,
                    renderWhitespace: 'selection',
                    mouseWheelZoom: true,
                    padding: {
                        top: 10,
                        bottom: 10
                    },
                    stickyScroll: {
                        enabled: true
                    }
                }}
                loading={
                    <div className="h-full w-full flex items-center justify-center bg-editor-bg">
                        <div className="flex flex-col items-center gap-4">
                            <div className="w-12 h-12 border-4 border-accent border-t-transparent rounded-full animate-spin" />
                            <span className="text-text-secondary">Loading editor...</span>
                        </div>
                    </div>
                }
            />
        </div>
    )
}

export default Editor
