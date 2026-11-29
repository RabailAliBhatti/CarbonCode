import { describe, it, expect } from 'vitest'
import {
    decodeTraceTokenFromText,
    embedWatermarkInPdfBytes,
    encodeTraceToken,
    encodeWatermarkIntoRgba,
    ExportWatermarkPayload,
    extractPngTextChunk,
    extractWatermarkFromPdfBytes,
    extractWatermarkFromRgba,
    injectPngTextChunk,
    PNG_WATERMARK_KEY,
    sha256Hex
} from '../utils/exportWatermark'

const samplePayload: ExportWatermarkPayload = {
    v: 1,
    deviceUser: 'Rabail Ali',
    deviceHost: 'LAB-PC-04',
    fileName: 'main.cpp',
    savedAt: '2026-11-29T10:15:30.000Z',
    exportedAt: '2026-11-29T10:20:00.000Z',
    exportType: 'png',
    codeSha256: 'abc123def456'
}

describe('Hidden Export Authorship Watermark Engine', () => {
    it('round-trips payload through opaque RGBA pixel LSB steganography', () => {
        // 120x120 opaque image = 14,400 pixels = 5,400 bytes capacity
        const rgba = new Uint8ClampedArray(120 * 120 * 4)
        for (let i = 0; i < rgba.length; i += 4) {
            rgba[i] = 24
            rgba[i + 1] = 26
            rgba[i + 2] = 32
            rgba[i + 3] = 255
        }

        const ok = encodeWatermarkIntoRgba(rgba, samplePayload)
        expect(ok).toBe(true)

        // Alpha channel must remain untouched
        for (let i = 3; i < rgba.length; i += 4) {
            expect(rgba[i]).toBe(255)
        }

        const decoded = extractWatermarkFromRgba(rgba)
        expect(decoded).toEqual(samplePayload)
    })

    it('rejects LSB payload if pixel data is tampered with (CRC32 check)', () => {
        const rgba = new Uint8ClampedArray(100 * 100 * 4).fill(255)
        encodeWatermarkIntoRgba(rgba, samplePayload)

        // Flip 1 bit inside payload region (byte offset ~16 pixels in)
        rgba[60] ^= 1

        const decoded = extractWatermarkFromRgba(rgba)
        expect(decoded).toBeNull()
    })

    it('injects and extracts lossless PNG tEXt chunk before IEND', () => {
        // Minimal valid PNG header + IHDR + IEND
        const minimalPng = new Uint8Array([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
            0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 0x90, 0x77, 0x53, 0xde,
            0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
        ])

        const token = encodeTraceToken(samplePayload)
        const modifiedPng = injectPngTextChunk(minimalPng, PNG_WATERMARK_KEY, token)

        expect(modifiedPng.length).toBeGreaterThan(minimalPng.length)
        const extracted = extractPngTextChunk(modifiedPng, PNG_WATERMARK_KEY)
        expect(extracted).toBe(token)

        const parsed = decodeTraceTokenFromText(extracted!)
        expect(parsed).toEqual(samplePayload)
    })

    it('embeds and extracts CCW1 trace metadata inside PDF incremental update', () => {
        const samplePdfStr =
            '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n' +
            'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \n' +
            'trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n46\n%%EOF\n'
        const pdfBytes = new TextEncoder().encode(samplePdfStr)
        const pdfPayload: ExportWatermarkPayload = { ...samplePayload, exportType: 'pdf' }

        const updatedPdf = embedWatermarkInPdfBytes(pdfBytes, pdfPayload, 'Lab 01 Report')
        const decoded = extractWatermarkFromPdfBytes(updatedPdf)

        expect(decoded).toEqual(pdfPayload)
        const updatedStr = new TextDecoder('latin1').decode(updatedPdf)
        expect(updatedStr).toContain('/Author (Rabail Ali)')
        expect(updatedStr).toContain('/Prev 46')
    })

    it('computes deterministic SHA-256 hex digest for source code', async () => {
        const hash1 = await sha256Hex('int main() { return 0; }')
        const hash2 = await sha256Hex('int main() { return 0; }')
        const hash3 = await sha256Hex('int main() { return 1; }')

        expect(hash1).toHaveLength(64)
        expect(hash1).toBe(hash2)
        expect(hash1).not.toBe(hash3)
    })
})
