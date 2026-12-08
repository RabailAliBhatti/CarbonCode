// src/components/UpdateNotificationToast.tsx
// Non-intrusive floating toast notification for background updates

import React, { useState, useEffect } from 'react'

interface UpdateInfo {
    status: string
    currentVersion: string
    newVersion?: string
    releaseNotes?: string
    downloadUrl?: string
    downloadPercent?: number
    errorMessage?: string
    updateRequired?: boolean
}

interface UpdateNotificationToastProps {
    onOpenSettings?: () => void
}

const isMandatoryActive = (info: UpdateInfo | null): boolean =>
    Boolean(info?.updateRequired) ||
    info?.status === 'update-available' ||
    info?.status === 'downloading' ||
    info?.status === 'update-downloaded'

export const UpdateNotificationToast: React.FC<UpdateNotificationToastProps> = ({ onOpenSettings: _onOpenSettings }) => {
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
    const [isDismissed, setIsDismissed] = useState(false)
    const [showNotes, setShowNotes] = useState(false)

    useEffect(() => {
        if (!window.electronAPI) return

        // Get initial status
        window.electronAPI.getUpdateStatus?.().then((st) => {
            if (st && (st.updateRequired || st.status === 'update-available' || st.status === 'downloading' || st.status === 'update-downloaded')) {
                setUpdateInfo(st)
            }
        })

        // Listen for status changes
        const unsubscribe = window.electronAPI.onUpdateStatus?.((info) => {
            if (!info) return
            if (info.updateRequired || info.status === 'update-available' || info.status === 'downloading' || info.status === 'update-downloaded') {
                setUpdateInfo(info)
                setIsDismissed(false)
            } else {
                setUpdateInfo(null)
            }
        })

        return () => {
            unsubscribe?.()
        }
    }, [])

    if (!updateInfo || (!updateInfo.updateRequired && isDismissed)) {
        return null
    }

    const locked = Boolean(updateInfo.updateRequired) || isMandatoryActive(updateInfo)

    const handleDownload = async () => {
        await window.electronAPI?.downloadUpdate?.()
    }

    const handleRestart = () => {
        window.electronAPI?.installUpdate?.()
    }

    const handleOpenReleases = () => {
        window.electronAPI?.openExternal?.('https://github.com/RabailAliBhatti/CarbonCode/releases/latest')
    }

    if (locked) {
        return (
            <div className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 select-none">
                <div className="w-full max-w-lg bg-carbon-surface border border-carbon-accent/50 rounded-2xl shadow-2xl p-6 text-carbon-text-primary flex flex-col gap-4">
                    <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/40 flex items-center justify-center shrink-0">
                            {updateInfo.status === 'downloading' ? (
                                <div className="w-5 h-5 border-2 border-carbon-accent border-t-transparent rounded-full animate-spin" />
                            ) : updateInfo.status === 'update-downloaded' ? (
                                <svg className="w-5 h-5 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                            ) : (
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.65 18h16.7a1 1 0 00.86-1.5l-7.5-13a1 1 0 00-1.72 0z" />
                                </svg>
                            )}
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-base font-bold text-white tracking-tight">
                                    {updateInfo.status === 'update-downloaded'
                                        ? 'Update Ready — Restart Required'
                                        : updateInfo.status === 'downloading'
                                            ? `Downloading ${updateInfo.newVersion || 'Update'}...`
                                            : 'Update Required to Continue'}
                                </h3>
                                {updateInfo.newVersion && (
                                    <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-carbon-accent/20 text-carbon-accent border border-carbon-accent/40">
                                        v{updateInfo.currentVersion} → {updateInfo.newVersion}
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-carbon-text-secondary mt-1 leading-relaxed">
                                {updateInfo.status === 'update-downloaded'
                                    ? 'The new CarbonCode installer has finished downloading. Click below to install and relaunch.'
                                    : 'This version of CarbonCode is outdated. Please update to the latest release to continue using the IDE.'}
                            </p>
                        </div>
                    </div>

                    {updateInfo.status === 'downloading' && (
                        <div className="space-y-1.5">
                            <div className="flex justify-between text-xs">
                                <span className="text-carbon-text-secondary">Downloading installer...</span>
                                <span className="font-mono text-carbon-accent font-semibold">{updateInfo.downloadPercent || 0}%</span>
                            </div>
                            <div className="w-full bg-carbon-border rounded-full h-2.5 overflow-hidden">
                                <div
                                    className="bg-gradient-to-r from-carbon-accent to-carbon-accent-secondary h-2.5 rounded-full transition-all duration-300"
                                    style={{ width: `${updateInfo.downloadPercent || 0}%` }}
                                />
                            </div>
                        </div>
                    )}

                    {updateInfo.errorMessage && (
                        <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 text-xs">
                            {updateInfo.errorMessage}
                        </div>
                    )}

                    {updateInfo.releaseNotes && (
                        <div>
                            <button
                                onClick={() => setShowNotes(!showNotes)}
                                className="text-xs text-carbon-accent hover:underline flex items-center gap-1"
                            >
                                <span>{showNotes ? 'Hide Release Notes' : "What's New in This Release"}</span>
                            </button>
                            {showNotes && (
                                <div className="mt-1.5 p-2.5 rounded-lg bg-carbon-bg border border-carbon-border text-[11px] font-mono text-carbon-text-secondary max-h-32 overflow-y-auto whitespace-pre-wrap select-text">
                                    {updateInfo.releaseNotes}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-carbon-border/60 flex-wrap">
                        <button
                            onClick={handleOpenReleases}
                            className="text-xs text-carbon-text-muted hover:text-carbon-accent underline transition-colors"
                        >
                            Download manually from GitHub
                        </button>

                        <div className="flex items-center gap-2">
                            {(updateInfo.status === 'update-available' || updateInfo.status === 'error' || updateInfo.status === 'checking') && (
                                <button
                                    onClick={handleDownload}
                                    disabled={updateInfo.status === 'checking'}
                                    className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-carbon-accent to-carbon-accent-secondary hover:from-carbon-accent-highlight hover:to-carbon-accent shadow-glow disabled:opacity-50 transition-all"
                                >
                                    {updateInfo.status === 'error' ? 'Retry Download' : 'Download & Update Now'}
                                </button>
                            )}

                            {updateInfo.status === 'update-downloaded' && (
                                <button
                                    onClick={handleRestart}
                                    className="px-4 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 shadow-glow transition-all flex items-center gap-1.5"
                                >
                                    <span>Restart &amp; Install Update</span>
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        )
    }

    return null
}

export default UpdateNotificationToast
