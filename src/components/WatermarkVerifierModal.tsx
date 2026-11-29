import React, { useState, useRef } from 'react'
import {
    decodeTraceTokenFromText,
    ExtractedWatermarkResult,
    extractPngTextChunk,
    extractWatermarkFromPdfBytes,
    extractWatermarkFromRgba,
    PNG_WATERMARK_KEY
} from '../utils/exportWatermark'

interface WatermarkVerifierModalProps {
    isOpen: boolean
    onClose: () => void
}

async function decodeImageFileLsb(blob: Blob) {
    const bitmap = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
        bitmap.close()
        return null
    }
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return extractWatermarkFromRgba(imgData.data)
}

function formatTimestamp(iso: string | null): string {
    if (!iso) return 'Not saved to disk at time of export'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    return `${d.toLocaleString()} (${iso})`
}

export const WatermarkVerifierModal: React.FC<WatermarkVerifierModalProps> = ({
    isOpen,
    onClose
}) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null)
    const [fileName, setFileName] = useState<string | null>(null)
    const [isDragging, setIsDragging] = useState(false)
    const [isScanning, setIsScanning] = useState(false)
    const [result, setResult] = useState<ExtractedWatermarkResult | null>(null)

    if (!isOpen) return null

    const inspectFile = async (file: File) => {
        setIsScanning(true)
        setFileName(file.name)
        setResult(null)

        try {
            const bytes = new Uint8Array(await file.arrayBuffer())
            const lower = file.name.toLowerCase()

            if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
                const payload = extractWatermarkFromPdfBytes(bytes)
                if (payload) {
                    setResult({ found: true, source: 'pdf-stream', payload })
                } else {
                    setResult({
                        found: false,
                        error: 'No CarbonCode hidden authorship watermark was detected in this PDF.'
                    })
                }
                return
            }

            if (lower.endsWith('.png') || file.type.startsWith('image/')) {
                // 1. Try lossless PNG tEXt chunk first
                const rawToken = extractPngTextChunk(bytes, PNG_WATERMARK_KEY)
                if (rawToken) {
                    const chunkPayload = decodeTraceTokenFromText(rawToken)
                    if (chunkPayload) {
                        setResult({ found: true, source: 'png-chunk', payload: chunkPayload })
                        return
                    }
                }

                // 2. Fall back to invisible pixel LSB steganography (survives clipboard copy/paste)
                const lsbPayload = await decodeImageFileLsb(file)
                if (lsbPayload) {
                    setResult({ found: true, source: 'png-lsb', payload: lsbPayload })
                    return
                }

                setResult({
                    found: false,
                    error: 'No hidden CarbonCode watermark found. Compressed screenshots or re-encoded JPEGs strip pixel LSBs.'
                })
                return
            }

            setResult({
                found: false,
                error: 'Unsupported file type. Please select a PNG image or PDF lab report exported from CarbonCode.'
            })
        } catch (err: any) {
            setResult({
                found: false,
                error: err?.message || 'Failed to inspect file.'
            })
        } finally {
            setIsScanning(false)
        }
    }

    const handlePaste = async (e: React.ClipboardEvent) => {
        const items = e.clipboardData?.items
        if (!items) return
        for (const item of items) {
            if (item.type.startsWith('image/')) {
                const file = item.getAsFile()
                if (file) {
                    await inspectFile(file)
                    return
                }
            }
        }
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fade-in"
            onPaste={handlePaste}
        >
            <div className="bg-carbon-surface border border-carbon-border rounded-xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col">
                {/* Header */}
                <div className="px-5 py-3.5 border-b border-carbon-border flex items-center justify-between bg-carbon-secondary/50">
                    <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 text-base">
                            🔍
                        </div>
                        <div>
                            <h2 className="text-sm font-semibold text-carbon-text-primary">
                                Inspect Export Watermark
                            </h2>
                            <p className="text-xs text-carbon-text-muted">
                                Verify hidden device username, saved time &amp; export time from a PNG or PDF.
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-carbon-text-muted hover:text-white hover:bg-carbon-elevated transition-colors"
                        title="Close"
                    >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Body */}
                <div className="p-5 space-y-4 text-xs">
                    {/* Drop Zone */}
                    <div
                        onDragOver={(e) => {
                            e.preventDefault()
                            setIsDragging(true)
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={(e) => {
                            e.preventDefault()
                            setIsDragging(false)
                            const f = e.dataTransfer.files?.[0]
                            if (f) void inspectFile(f)
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                            isDragging
                                ? 'border-carbon-accent bg-carbon-accent/10'
                                : 'border-carbon-border hover:border-carbon-accent/60 bg-carbon-bg/50'
                        }`}
                    >
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".png,.pdf,image/png,application/pdf"
                            className="hidden"
                            onChange={(e) => {
                                const f = e.target.files?.[0]
                                if (f) void inspectFile(f)
                                e.target.value = ''
                            }}
                        />
                        <div className="text-2xl mb-1.5">🛡️</div>
                        <div className="font-medium text-carbon-text-primary">
                            {isScanning ? 'Scanning hidden watermark...' : 'Drop PNG / PDF here, click to browse, or Ctrl+V paste image'}
                        </div>
                        {fileName && (
                            <div className="mt-1 font-mono text-[11px] text-carbon-accent truncate">
                                Selected: {fileName}
                            </div>
                        )}
                    </div>

                    {/* Result Card */}
                    {result && result.found && result.payload && (
                        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2.5">
                            <div className="flex items-center justify-between border-b border-emerald-500/20 pb-2">
                                <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                                    ✅ Verified CarbonCode Authorship Trace
                                </span>
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                                    {result.source === 'png-lsb'
                                        ? 'Pixel LSB Steganography'
                                        : result.source === 'png-chunk'
                                            ? 'PNG Metadata Chunk'
                                            : 'PDF Metadata Stream'}
                                </span>
                            </div>

                            <div className="grid grid-cols-1 gap-1.5 text-xs">
                                <div className="flex justify-between gap-3">
                                    <span className="text-carbon-text-muted">Device Username:</span>
                                    <span className="font-mono font-semibold text-white">{result.payload.deviceUser}</span>
                                </div>
                                <div className="flex justify-between gap-3">
                                    <span className="text-carbon-text-muted">Device Hostname:</span>
                                    <span className="font-mono text-carbon-text-primary">{result.payload.deviceHost}</span>
                                </div>
                                <div className="flex justify-between gap-3">
                                    <span className="text-carbon-text-muted">Source File(s):</span>
                                    <span className="font-mono text-carbon-text-primary truncate max-w-[260px]">{result.payload.fileName}</span>
                                </div>
                                <div className="flex justify-between gap-3">
                                    <span className="text-carbon-text-muted shrink-0">Code Saved At:</span>
                                    <span className="font-mono text-carbon-text-primary text-right">
                                        {formatTimestamp(result.payload.savedAt)}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-3">
                                    <span className="text-carbon-text-muted shrink-0">Exported At:</span>
                                    <span className="font-mono text-carbon-text-primary text-right">
                                        {formatTimestamp(result.payload.exportedAt)}
                                    </span>
                                </div>
                                <div className="pt-1 border-t border-emerald-500/20">
                                    <span className="text-carbon-text-muted block mb-0.5">Code SHA-256 Fingerprint:</span>
                                    <code className="block font-mono text-[10px] text-emerald-200 break-all bg-black/30 p-1.5 rounded">
                                        {result.payload.codeSha256}
                                    </code>
                                </div>
                            </div>
                        </div>
                    )}

                    {result && !result.found && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200">
                            ⚠️ {result.error}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-5 py-3 border-t border-carbon-border bg-carbon-secondary/40 flex justify-end">
                    <button
                        onClick={onClose}
                        className="px-4 py-1.5 rounded-lg text-xs bg-carbon-elevated hover:bg-carbon-border text-carbon-text-primary transition-colors"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    )
}

export default WatermarkVerifierModal
