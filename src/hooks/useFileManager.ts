import { useState, useCallback, useEffect, useRef } from 'react'
import { FileTab } from '../components/TabBar'
import { SupportedLanguage, getLanguageFromFileName } from '../types/language'

const STORAGE_KEY = 'carboncode-tabs'

function loadTabsFromStorage(): { tabs: FileTab[]; activeTabId: string | null } | null {
    try {
        const data = localStorage.getItem(STORAGE_KEY)
        if (data) {
            const parsed = JSON.parse(data)
            if (parsed.tabs && Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
                return parsed

            }
        }
    } catch { }
    return null
}

function saveTabsToStorage(tabs: FileTab[], activeTabId: string | null): void {
    try {
        if (tabs.length === 0) {
            localStorage.removeItem(STORAGE_KEY)
            return
        }

        // Lean serialization: For clean saved files on disk, strip the bulky content string
        // so we never exhaust the 5MB browser localStorage quota
        const leanTabs = tabs.map(tab => {
            if (tab.filePath && !tab.isDirty && tab.content.length > 500) {
                return { ...tab, content: '' } // content will be restored from disk on recovery
            }
            return tab
        })

        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ tabs: leanTabs, activeTabId }))
        } catch {
            // QuotaExceededError fallback: strip content from all disk-backed files
            const minimalTabs = tabs.map(tab => tab.filePath ? { ...tab, content: '' } : tab)
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ tabs: minimalTabs, activeTabId }))
        }
    } catch { }
}

function clearTabsFromStorage(): void {
    try {
        localStorage.removeItem(STORAGE_KEY)
    } catch { }
}

// Generate default C++ template with author info
const generateDefaultCode = (authorName: string): string => {
    const date = new Date().toLocaleDateString()
    return `// Author: ${authorName}
// Date: ${date}

#include <iostream>
using namespace std;

int main() {
    cout << "Hello, World!" << endl;
    cout << "Welcome to CarbonCode!" << endl;
     
    return 0;
}
`
}

const generateDefaultJavaCode = (authorName: string): string => {
    const date = new Date().toLocaleDateString()
    return `// Author: ${authorName}
// Date: ${date}

public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, World!");
        System.out.println("Welcome to CarbonCode!");
    }
}
`
}

const generateDefaultCCode = (authorName: string): string => {
    const date = new Date().toLocaleDateString()
    return `// Author: ${authorName}
// Date: ${date}

#include <stdio.h>

int main(void) {
    printf("Hello, World!\\n");
    printf("Welcome to CarbonCode!\\n");
    return 0;
}
`
}

const generateDefaultPythonCode = (authorName: string): string => {
    const date = new Date().toLocaleDateString()
    return `# Author: ${authorName}
# Date: ${date}

def main():
    print("Hello, World!")
    print("Welcome to CarbonCode!")

if __name__ == "__main__":
    main()
`
}

// Fallback template when author name is not available
const DEFAULT_CODE = `#include <iostream>
using namespace std;

int main() {
    cout << "Hello, World!" << endl;
    cout << "Welcome to CarbonCode!" << endl;
     
    return 0;
}
`

const DEFAULT_C_CODE = `#include <stdio.h>

int main(void) {
    printf("Hello, World!\\n");
    printf("Welcome to CarbonCode!\\n");
    return 0;
}
`

const DEFAULT_JAVA_CODE = `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, World!");
        System.out.println("Welcome to CarbonCode!");
    }
}
`

const DEFAULT_PYTHON_CODE = `def main():
    print("Hello, World!")
    print("Welcome to CarbonCode!")

if __name__ == "__main__":
    main()
`

const getDefaultContent = (language: SupportedLanguage, authorName?: string) => {
    if (language === 'plaintext') {
        return ''
    }
    if (language === 'python') {
        return authorName ? generateDefaultPythonCode(authorName) : DEFAULT_PYTHON_CODE
    }
    if (language === 'java') {
        return authorName ? generateDefaultJavaCode(authorName) : DEFAULT_JAVA_CODE
    }
    if (language === 'c') {
        return authorName ? generateDefaultCCode(authorName) : DEFAULT_C_CODE
    }

    return authorName ? generateDefaultCode(authorName) : DEFAULT_CODE
}

// Generate unique ID
const generateId = () => crypto.randomUUID()

// Get file name from path
const getFileName = (filePath: string | null) => {
    if (!filePath) return 'Untitled'
    const parts = filePath.split(/[\\/]/)
    return parts[parts.length - 1]
}

export function useFileManager() {
    const [tabs, setTabs] = useState<FileTab[]>([])
    const [activeTabId, setActiveTabId] = useState<string | null>(null)
    const [hasRecoveryData, setHasRecoveryData] = useState(false)
    const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const pendingRecoveryRef = useRef<{ tabs: FileTab[]; activeTabId: string | null } | null>(null)
    const tabsRef = useRef<FileTab[]>(tabs)
    tabsRef.current = tabs

    // Load from localStorage on mount — store in ref, don't apply yet
    useEffect(() => {
        const saved = loadTabsFromStorage()
        if (saved && saved.tabs.length > 0) {
            pendingRecoveryRef.current = saved
            setHasRecoveryData(true)
        }
    }, [])

    // Debounced save to localStorage
    useEffect(() => {
        if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current)
        }
        saveTimeoutRef.current = setTimeout(() => {
            saveTabsToStorage(tabs, activeTabId)
        }, 1000)
        return () => {
            if (saveTimeoutRef.current) {
                clearTimeout(saveTimeoutRef.current)
            }
        }
    }, [tabs, activeTabId])

    // Get active tab
    const activeTab = tabs.find(tab => tab.id === activeTabId) || null

    // Create new tab with optional author name for template
    const createNewTab = useCallback((language: SupportedLanguage = 'cpp', authorName?: string) => {
        const content = getDefaultContent(language, authorName)
        const fileName = language === 'python' ? 'untitled.py' : language === 'java' ? 'Untitled.java' : language === 'c' ? 'Untitled.c' : language === 'plaintext' ? 'untitled.txt' : 'Untitled.cpp'
        const newTab: FileTab = {
            id: generateId(),
            fileName,
            filePath: null,
            content: content,
            isDirty: false,
            language
        }
        setTabs(prev => [...prev, newTab])
        setActiveTabId(newTab.id)
        return newTab
    }, [])

    // Open file in new tab or existing tab
    const openFile = useCallback((filePath: string, content: string) => {
        const normalizedTarget = filePath.toLowerCase()
        const existingTab = tabsRef.current.find(
            tab => tab.filePath && tab.filePath.toLowerCase() === normalizedTarget
        )
        if (existingTab) {
            setActiveTabId(existingTab.id)
            return existingTab
        }

        // Create new tab for this file
        const newTab: FileTab = {
            id: generateId(),
            fileName: getFileName(filePath),
            filePath,
            content,
            isDirty: false,
            language: getLanguageFromFileName(filePath)
        }
        tabsRef.current = [...tabsRef.current, newTab]
        setTabs(prev => {
            if (prev.some(tab => tab.filePath && tab.filePath.toLowerCase() === normalizedTarget)) {
                return prev
            }
            return [...prev, newTab]
        })
        setActiveTabId(newTab.id)
        return newTab
    }, [])

    // Update tab content
    const updateTabContent = useCallback((tabId: string, content: string) => {
        setTabs(prev => prev.map(tab => {
            if (tab.id === tabId) {
                const isDirty = content !== tab.content || tab.isDirty
                return { ...tab, content, isDirty: tab.filePath ? content !== tab.content : isDirty }
            }
            return tab
        }))
    }, [])

    // Mark tab as saved
    const markTabSaved = useCallback((tabId: string, filePath: string) => {
        setTabs(prev => prev.map(tab => {
            if (tab.id === tabId) {
                return {
                    ...tab,
                    filePath,
                    fileName: getFileName(filePath),
                    language: getLanguageFromFileName(filePath),
                    isDirty: false
                }
            }
            return tab
        }))
    }, [])

    // Update tab language (e.g. from Toolbar language selector)
    const updateTabLanguage = useCallback((tabId: string, language: SupportedLanguage) => {
        setTabs(prev => prev.map(tab => {
            if (tab.id === tabId) {
                let newFileName = tab.fileName
                if (!tab.filePath) {
                    const baseName = tab.fileName.replace(/\.(cpp|cc|cxx|c|java|py|txt)$/i, '')
                    const ext = language === 'python' ? '.py' : language === 'java' ? '.java' : language === 'c' ? '.c' : language === 'plaintext' ? '.txt' : '.cpp'
                    newFileName = `${baseName}${ext}`
                }
                return {
                    ...tab,
                    language,
                    fileName: newFileName,
                    isDirty: true
                }
            }
            return tab
        }))
    }, [])

    // Close tab
    const closeTab = useCallback(async (tabId: string): Promise<boolean> => {
        // Remove tab
        const newTabs = tabs.filter(t => t.id !== tabId)
        setTabs(newTabs)

        // If closing active tab, switch to adjacent tab or null
        if (activeTabId === tabId) {
            if (newTabs.length > 0) {
                const closedIndex = tabs.findIndex(t => t.id === tabId)
                const newActiveIndex = Math.min(closedIndex, newTabs.length - 1)
                setActiveTabId(newTabs[newActiveIndex].id)
            } else {
                setActiveTabId(null)
            }
        }

        return true
    }, [tabs, activeTabId])

    // Switch to tab
    const switchToTab = useCallback((tabId: string) => {
        setActiveTabId(tabId)
    }, [])

    // Close all tabs except the given one (no save prompt — caller is responsible)
    const closeOtherTabs = useCallback(async (keepTabId: string) => {
        const ids = tabs.filter(t => t.id !== keepTabId).map(t => t.id)
        for (const id of ids) {
            await closeTab(id)
        }
    }, [tabs, closeTab])

    // Close every tab (no save prompt — caller is responsible)
    const closeAllTabs = useCallback(async () => {
        const ids = tabs.map(t => t.id)
        for (const id of ids) {
            await closeTab(id)
        }
    }, [tabs, closeTab])

    // Duplicate a tab: create a new untitled tab with the same content and language
    const duplicateTab = useCallback((tabId: string): FileTab | null => {
        const src = tabs.find(t => t.id === tabId)
        if (!src) return null
        const dup: FileTab = {
            id: generateId(),
            fileName: src.fileName,
            filePath: null,
            content: src.content,
            isDirty: true,
            language: src.language,
        }
        setTabs(prev => [...prev, dup])
        setActiveTabId(dup.id)
        return dup
    }, [tabs])

    // Check if any tab has unsaved changes
    const hasUnsavedChanges = tabs.some(tab => tab.isDirty)

    const acceptRecovery = useCallback(async () => {
        setHasRecoveryData(false)
        if (pendingRecoveryRef.current) {
            const rawTabs = pendingRecoveryRef.current.tabs
            const activeId = pendingRecoveryRef.current.activeTabId
            pendingRecoveryRef.current = null

            // If any tab had empty content because of lean serialization, restore it from disk
            const restoredTabs = await Promise.all(
                rawTabs.map(async (tab) => {
                    if (tab.filePath && (!tab.content || tab.content === '')) {
                        try {
                            const diskContent = await window.electronAPI?.readFile?.(tab.filePath)
                            if (typeof diskContent === 'string') {
                                return { ...tab, content: diskContent, isDirty: false }
                            }
                        } catch { }
                    }
                    return tab
                })
            )
            setTabs(prev => {
                if (prev.length === 0) return restoredTabs
                const existingPaths = new Set(
                    prev.map(t => t.filePath?.toLowerCase()).filter((p): p is string => Boolean(p))
                )
                const merged = [
                    ...restoredTabs.filter(t => !t.filePath || !existingPaths.has(t.filePath.toLowerCase())),
                    ...prev
                ]
                return merged
            })
            setActiveTabId(prevActive => prevActive || activeId)
        }
    }, [])

    const dismissRecovery = useCallback(() => {
        setHasRecoveryData(false)
        pendingRecoveryRef.current = null
        clearTabsFromStorage()
        // Preserve any external files already opened since boot (e.g. double-clicked in Explorer)
        setTabs(prev => (prev.length > 0 ? prev : []))
    }, [])

    // Force clear storage on "Don't Save" close
    const discardAll = useCallback(() => {
        pendingRecoveryRef.current = null
        clearTabsFromStorage()
        setTabs([])
        setActiveTabId(null)
    }, [])

    // Reload tab content from disk (for external file changes)
    const reloadTabFromDisk = useCallback(async (filePath: string) => {
        const content = await window.electronAPI.readFile(filePath)
        if (content === null) return

        setTabs(prev => prev.map(tab => {
            if (tab.filePath === filePath) {
                return { ...tab, content, isDirty: false }
            }
            return tab
        }))
    }, [])

    return {
        tabs,
        activeTab,
        activeTabId,
        createNewTab,
        openFile,
        updateTabContent,
        updateTabLanguage,
        markTabSaved,
        closeTab,
        closeOtherTabs,
        closeAllTabs,
        duplicateTab,
        switchToTab,
        hasUnsavedChanges,
        setActiveTabId,
        hasRecoveryData,
        acceptRecovery,
        dismissRecovery,
        discardAll,
        reloadTabFromDisk
    }
}

export type FileManager = ReturnType<typeof useFileManager>
