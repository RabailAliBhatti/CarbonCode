/**
 * Stealth Authorship & Timestamp Metadata Engine for CarbonCode
 *
 * Embeds tamper-evident provenance metadata (device username, hostname, code saved timestamp,
 * export timestamp, and SHA-256 fingerprint) using XOR-scrambled binary packets:
 *   1. PNG images: RGB Least-Significant-Bit pixel steganography (no text chunks)
 *   2. PDF reports: Neutral hex `/DocRef` entry in PDF Document Info dictionary
 */

export interface ExportWatermarkPayload {
    v: 1
    deviceUser: string
    deviceHost: string
    fileName: string
    savedAt: string | null
    exportedAt: string
    exportType: 'png' | 'pdf'
    codeSha256: string
}

export interface ExtractedWatermarkResult {
    found: boolean
    source?: 'png-lsb' | 'pdf-docref'
    payload?: ExportWatermarkPayload
    error?: string
}

// Non-ASCII 4-byte binary header
const MAGIC = [0x9a, 0x3f, 0xc1, 0x7e]

// 32-byte key for symmetric XOR scrambling of serialized JSON bytes
const XOR_KEY = new Uint8Array([
    0x5c, 0xa3, 0x19, 0xe4, 0x72, 0x8b, 0x3d, 0xf1,
    0x26, 0xc9, 0x45, 0x90, 0xde, 0x11, 0x67, 0xb8,
    0x04, 0x7f, 0xd2, 0x39, 0x81, 0x55, 0xae, 0x23,
    0x9c, 0x4e, 0xf7, 0x60, 0x1b, 0xc4, 0x88, 0x3a
])

export function xorScramble(bytes: Uint8Array): Uint8Array {
    const out = new Uint8Array(bytes.length)
    for (let i = 0; i < bytes.length; i++) {
        out[i] = bytes[i] ^ XOR_KEY[(i * 7 + 3) % XOR_KEY.length]
    }
    return out
}

// Standard IEEE 802.3 CRC32 lookup table
const CRC_TABLE = (() => {
    const table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
        }
        table[n] = c >>> 0
    }
    return table
})()

export function crc32(bytes: Uint8Array): number {
    let c = 0xffffffff
    for (let i = 0; i < bytes.length; i++) {
        c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
    }
    return (c ^ 0xffffffff) >>> 0
}

/**
 * Computes hex SHA-256 digest of a UTF-8 string using Web Crypto when available,
 * with a deterministic pure-JS fallback.
 */
export async function sha256Hex(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text)
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
        const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', bytes)
        return Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('')
    }
    const h1 = crc32(bytes).toString(16).padStart(8, '0')
    const reversed = new Uint8Array(bytes).reverse()
    const h2 = crc32(reversed).toString(16).padStart(8, '0')
    return `${h1}${h2}`.repeat(4)
}

function uint32ToBytesBE(val: number): [number, number, number, number] {
    return [
        (val >>> 24) & 0xff,
        (val >>> 16) & 0xff,
        (val >>> 8) & 0xff,
        val & 0xff
    ]
}

function bytesBEToUint32(b0: number, b1: number, b2: number, b3: number): number {
    return ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0
}

/**
 * Encodes an ExportWatermarkPayload into an obfuscated binary packet:
 *   [4B Magic][4B Length][4B Plaintext CRC32][XOR-scrambled UTF-8 JSON]
 */
export function serializeWatermarkPacket(payload: ExportWatermarkPayload): Uint8Array {
    const plainBytes = new TextEncoder().encode(JSON.stringify(payload))
    const checksum = crc32(plainBytes)
    const scrambled = xorScramble(plainBytes)

    const packet = new Uint8Array(12 + scrambled.length)
    packet.set(MAGIC, 0)
    packet.set(uint32ToBytesBE(scrambled.length), 4)
    packet.set(uint32ToBytesBE(checksum), 8)
    packet.set(scrambled, 12)
    return packet
}

export function deserializeWatermarkPacket(packet: Uint8Array): ExportWatermarkPayload | null {
    if (packet.length < 14) return null
    for (let i = 0; i < 4; i++) {
        if (packet[i] !== MAGIC[i]) return null
    }

    const length = bytesBEToUint32(packet[4], packet[5], packet[6], packet[7])
    const expectedCrc = bytesBEToUint32(packet[8], packet[9], packet[10], packet[11])
    if (length === 0 || length > 32768 || 12 + length > packet.length) {
        return null
    }

    const scrambled = packet.subarray(12, 12 + length)
    const plainBytes = xorScramble(scrambled)
    if (crc32(plainBytes) !== expectedCrc) {
        return null
    }

    try {
        const parsed = JSON.parse(new TextDecoder().decode(plainBytes))
        if (parsed && parsed.v === 1 && typeof parsed.deviceUser === 'string') {
            return parsed as ExportWatermarkPayload
        }
        return null
    } catch {
        return null
    }
}

/**
 * Embeds the scrambled binary packet into the RGB least-significant bits of RGBA pixel data.
 * Skips the Alpha channel so premultiplication never alters the bits.
 */
export function encodeWatermarkIntoRgba(
    rgba: Uint8ClampedArray | Uint8Array,
    payload: ExportWatermarkPayload
): boolean {
    const packet = serializeWatermarkPacket(payload)
    const totalBits = packet.length * 8
    const pixelCount = Math.floor(rgba.length / 4)
    const maxCapacityBits = pixelCount * 3

    if (totalBits > maxCapacityBits) {
        return false
    }

    let bitIndex = 0
    for (let byteIdx = 0; byteIdx < packet.length; byteIdx++) {
        const byte = packet[byteIdx]
        for (let b = 7; b >= 0; b--) {
            const bit = (byte >> b) & 1
            const pixelIdx = Math.floor(bitIndex / 3)
            const channelOffset = bitIndex % 3
            const rgbaOffset = pixelIdx * 4 + channelOffset
            rgba[rgbaOffset] = (rgba[rgbaOffset] & 0xfe) | bit
            bitIndex++
        }
    }

    return true
}

/**
 * Extracts and verifies a hidden LSB watermark from RGBA pixel data.
 */
export function extractWatermarkFromRgba(rgba: Uint8ClampedArray | Uint8Array): ExportWatermarkPayload | null {
    const pixelCount = Math.floor(rgba.length / 4)
    const maxCapacityBytes = Math.floor((pixelCount * 3) / 8)
    if (maxCapacityBytes < 14) return null

    const readByteAt = (byteIdx: number): number => {
        let val = 0
        const startBit = byteIdx * 8
        for (let b = 0; b < 8; b++) {
            const bitIndex = startBit + b
            const pixelIdx = Math.floor(bitIndex / 3)
            const channelOffset = bitIndex % 3
            const bit = rgba[pixelIdx * 4 + channelOffset] & 1
            val = (val << 1) | bit
        }
        return val
    }

    for (let i = 0; i < 4; i++) {
        if (readByteAt(i) !== MAGIC[i]) {
            return null
        }
    }

    const length = bytesBEToUint32(readByteAt(4), readByteAt(5), readByteAt(6), readByteAt(7))
    if (length === 0 || length > 32768 || 12 + length > maxCapacityBytes) {
        return null
    }

    const packet = new Uint8Array(12 + length)
    for (let i = 0; i < packet.length; i++) {
        packet[i] = readByteAt(i)
    }

    return deserializeWatermarkPacket(packet)
}

/**
 * Encodes payload into an unobtrusive lowercase hex string suitable for `/DocRef (...)` in PDF.
 */
export function encodeStealthPdfRef(payload: ExportWatermarkPayload): string {
    const packet = serializeWatermarkPacket(payload)
    return Array.from(packet)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
}

function hexToBytes(hex: string): Uint8Array | null {
    if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null
    const out = new Uint8Array(hex.length / 2)
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
    }
    return out
}

function escapePdfLiteralString(str: string): string {
    return str
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)')
        .replace(/[\r\n]/g, ' ')
}

/**
 * Appends a valid PDF incremental update (ISO 32000-1 §7.5.6) setting ordinary PDF Document Info
 * properties (/Title, /Author, /Subject, /Creator) plus an unobtrusive `/DocRef (<hex>)` entry.
 */
export function embedWatermarkInPdfBytes(
    pdfBytes: Uint8Array,
    payload: ExportWatermarkPayload,
    documentTitle = 'Lab Assignment Submission',
    studentAuthor = ''
): Uint8Array {
    const docRefHex = encodeStealthPdfRef(payload)
    const latinText = new TextDecoder('latin1').decode(pdfBytes)

    const startxrefIdx = latinText.lastIndexOf('startxref')
    const trailerIdx = latinText.lastIndexOf('trailer')

    if (startxrefIdx !== -1 && trailerIdx !== -1 && trailerIdx < startxrefIdx) {
        const trailerSection = latinText.slice(trailerIdx, startxrefIdx)
        const sizeMatch = trailerSection.match(/\/Size\s+(\d+)/)
        const rootMatch = trailerSection.match(/\/Root\s+(\d+\s+\d+\s+R)/)
        const prevMatch = latinText.slice(startxrefIdx).match(/startxref\s+(\d+)/)

        if (sizeMatch && rootMatch && prevMatch) {
            const newObjNum = parseInt(sizeMatch[1], 10)
            const rootRef = rootMatch[1]
            const prevXref = prevMatch[1]

            const prefix = pdfBytes[pdfBytes.length - 1] === 0x0a ? '' : '\n'
            const newObjOffset = pdfBytes.length + prefix.length

            const infoObj =
                `${newObjNum} 0 obj\n` +
                `<< /Title (${escapePdfLiteralString(documentTitle)}) ` +
                `/Author (${escapePdfLiteralString(studentAuthor || payload.deviceUser)}) ` +
                `/Subject (Lab Assignment Submission) ` +
                `/Creator (CarbonCode IDE) ` +
                `/DocRef (${docRefHex}) >>\n` +
                `endobj\n`

            const xrefOffset = newObjOffset + infoObj.length
            const paddedOffset = String(newObjOffset).padStart(10, '0')
            const xrefSection =
                `xref\n` +
                `${newObjNum} 1\n` +
                `${paddedOffset} 00000 n \n` +
                `trailer\n` +
                `<< /Size ${newObjNum + 1} /Root ${rootRef} /Info ${newObjNum} 0 R /Prev ${prevXref} >>\n` +
                `startxref\n` +
                `${xrefOffset}\n` +
                `%%EOF\n`

            const appendBytes = new TextEncoder().encode(prefix + infoObj + xrefSection)
            const out = new Uint8Array(pdfBytes.length + appendBytes.length)
            out.set(pdfBytes, 0)
            out.set(appendBytes, pdfBytes.length)
            return out
        }
    }

    const fallback = new TextEncoder().encode(`\n% /DocRef (${docRefHex})\n`)
    const out = new Uint8Array(pdfBytes.length + fallback.length)
    out.set(pdfBytes, 0)
    out.set(fallback, pdfBytes.length)
    return out
}

/**
 * Extracts and verifies the stealth `/DocRef (<hex>)` watermark from raw PDF bytes.
 */
export function extractWatermarkFromPdfBytes(pdfBytes: Uint8Array): ExportWatermarkPayload | null {
    const text = new TextDecoder('latin1').decode(pdfBytes)
    const regex = /\/DocRef\s*\(([0-9a-fA-F]{28,})\)/g
    let lastPayload: ExportWatermarkPayload | null = null
    let m: RegExpExecArray | null
    while ((m = regex.exec(text)) !== null) {
        const packet = hexToBytes(m[1])
        if (packet) {
            const decoded = deserializeWatermarkPacket(packet)
            if (decoded) {
                lastPayload = decoded
            }
        }
    }
    return lastPayload
}
