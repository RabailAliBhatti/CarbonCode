import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({
    app: {
        getVersion: vi.fn(() => '4.3.0'),
        getPath: vi.fn(() => '/mock/temp')
    },
    ipcMain: { handle: vi.fn() },
    BrowserWindow: class {},
    shell: { showItemInFolder: vi.fn() }
}))

import { isNewerVersion, selectInstallerAsset, shouldEnforceUpdate, type ReleaseAsset } from '../../electron/updater'

const makeAsset = (name: string): ReleaseAsset => ({
    name,
    browser_download_url: `https://example.com/${name}`,
    size: 100
})

describe('Auto-Updater Helpers', () => {
    describe('isNewerVersion', () => {
        it('detects minor upgrade v4.4.0 > 4.3.0', () => {
            expect(isNewerVersion('v4.4.0', '4.3.0')).toBe(true)
        })

        it('returns false when versions match or latest is older', () => {
            expect(isNewerVersion('4.4.0', '4.4.0')).toBe(false)
            expect(isNewerVersion('4.2.9', '4.3.0')).toBe(false)
        })
    })

    describe('selectInstallerAsset', () => {
        it('selects CarbonCode-Setup-4.4.0.exe for bundled MinGW even when Lite precedes it', () => {
            const assets = [
                makeAsset('latest.yml'),
                makeAsset('CarbonCode-Setup-4.4.0.exe.blockmap'),
                makeAsset('CarbonCode-Lite-4.4.0.exe'),
                makeAsset('CarbonCode-Setup-4.4.0.exe')
            ]

            expect(selectInstallerAsset(assets, true)?.name).toBe('CarbonCode-Setup-4.4.0.exe')
        })

        it('prefers Full over Setup for bundled MinGW installations', () => {
            const assets = [
                makeAsset('CarbonCode-Setup-4.4.0.exe'),
                makeAsset('CarbonCode-Full-4.4.0.exe'),
                makeAsset('CarbonCode-Lite-4.4.0.exe')
            ]

            expect(selectInstallerAsset(assets, true)?.name).toBe('CarbonCode-Full-4.4.0.exe')
        })

        it('does not downgrade bundled MinGW install to Lite if only Lite is listed', () => {
            const assets = [makeAsset('CarbonCode-Lite-4.4.0.exe')]
            expect(selectInstallerAsset(assets, true)).toBeUndefined()
        })

        it('prefers Lite over Setup for lightweight installations', () => {
            const assets = [
                makeAsset('CarbonCode-Setup-4.4.0.exe'),
                makeAsset('CarbonCode-Lite-4.4.0.exe')
            ]

            expect(selectInstallerAsset(assets, false)?.name).toBe('CarbonCode-Lite-4.4.0.exe')
        })

        it('falls back to Setup for lightweight install if Lite is absent', () => {
            const assets = [
                makeAsset('latest.yml'),
                makeAsset('CarbonCode-Setup-4.4.0.exe')
            ]

            expect(selectInstallerAsset(assets, false)?.name).toBe('CarbonCode-Setup-4.4.0.exe')
        })
    })

    describe('shouldEnforceUpdate', () => {
        it('enforces update lock when required version is newer than installed version', () => {
            expect(shouldEnforceUpdate('v4.5.0', '4.4.1')).toBe(true)
            expect(shouldEnforceUpdate('4.4.2', '4.4.1')).toBe(true)
        })

        it('clears lock when installed version matches or exceeds required version', () => {
            expect(shouldEnforceUpdate('v4.4.1', '4.4.1')).toBe(false)
            expect(shouldEnforceUpdate('4.4.0', '4.4.1')).toBe(false)
            expect(shouldEnforceUpdate(null, '4.4.1')).toBe(false)
        })
    })
})
