import { describe, it, expect } from 'vitest'
import {
    embedWatermarkInPdfBytes,
    encodeStealthPdfRef,
    encodeWatermarkIntoRgba,
    ExportWatermarkPayload,
    extractWatermarkFromPdfBytes,
    extractWatermarkFromRgba,
    serializeWatermarkPacket,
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

describe('Stealth Authorship Watermark Engine', () => {
    it('scrambles JSON with XOR so no readable strings appear in binary packets', () => {
        const packet = serializeWatermarkPacket(samplePayload)
        const asLatin = new TextDecoder('latin1').decode(packet)
        expect(asLatin).not.toContain('deviceUser')
        expect(asLatin).not.toContain('Rabail Ali')
        expect(asLatin).not.toContain('CCW1')

        const docRef = encodeStealthPdfRef(samplePayload)
        expect(docRef).toMatch(/^[0-9a-f]+$/)
    })

    it('round-trips payload through opaque RGBA pixel LSB steganography', () => {
        const rgba = new Uint8ClampedArray(120 * 120 * 4)
        for (let i = 0; i < rgba.length; i += 4) {
            rgba[i] = 24
            rgba[i + 1] = 26
            rgba[i + 2] = 32
            rgba[i + 3] = 255
        }

        const ok = encodeWatermarkIntoRgba(rgba, samplePayload)
        expect(ok).toBe(true)

        for (let i = 3; i < rgba.length; i += 4) {
            expect(rgba[i]).toBe(255)
        }

        const decoded = extractWatermarkFromRgba(rgba)
        expect(decoded).toEqual(samplePayload)
    })

    it('rejects LSB payload if pixel data is tampered with (CRC32 check)', () => {
        const rgba = new Uint8ClampedArray(100 * 100 * 4).fill(255)
        encodeWatermarkIntoRgba(rgba, samplePayload)

        rgba[60] ^= 1

        const decoded = extractWatermarkFromRgba(rgba)
        expect(decoded).toBeNull()
    })

    it('embeds unobtrusive /DocRef hex metadata inside PDF without exposing keywords or verified markers', () => {
        const samplePdfStr =
            '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n' +
            'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \n' +
            'trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n46\n%%EOF\n'
        const pdfBytes = new TextEncoder().encode(samplePdfStr)
        const pdfPayload: ExportWatermarkPayload = { ...samplePayload, exportType: 'pdf' }

        const updatedPdf = embedWatermarkInPdfBytes(pdfBytes, pdfPayload, 'Lab 01 Report', 'Student Name')
        const decoded = extractWatermarkFromPdfBytes(updatedPdf)

        expect(decoded).toEqual(pdfPayload)
        const updatedStr = new TextDecoder('latin1').decode(updatedPdf)
        expect(updatedStr).toContain('/Subject (Lab Assignment Submission)')
        expect(updatedStr).toContain('/Author (Student Name)')
        expect(updatedStr).toContain('/DocRef (')
        expect(updatedStr).not.toContain('/Keywords')
        expect(updatedStr).not.toContain('Verified')
        expect(updatedStr).not.toContain('CCW1')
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
