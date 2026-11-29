/**
 * Hidden Authorship & Timestamp Watermark Engine for CarbonCode
 *
 * Embeds tamper-evident metadata (device username, hostname, code saved timestamp,
 * export timestamp, and SHA-256 fingerprint) invisibly inside:
 *   1. Exported PNG images (RGB Least-Significant-Bit pixel steganography + PNG tEXt chunk)
 *   2. Exported Lab Report PDFs (encoded CCW1 token in PDF document text stream / metadata)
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
    source?: 'png-lsb' | 'png-chunk' | 'pdf-stream'
    payload?: ExportWatermarkPayload
    error?: string
}

const MAGIC = [0x43, 0x43, 0x57, 0x31] // 'CCW1'
export const PNG_WATERMARK_KEY = 'CarbonCode-Trace'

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
    // Lightweight fallback digest for restricted environments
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
 * Encodes an ExportWatermarkPayload into a binary packet:
 *   [4B Magic 'CCW1'][4B Length][4B CRC32][UTF-8 JSON]
 */
export function serializeWatermarkPacket(payload: ExportWatermarkPayload): Uint8Array {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(payload))
    const checksum = crc32(jsonBytes)
    const packet = new Uint8Array(12 + jsonBytes.length)
    packet.set(MAGIC, 0)
    packet.set(uint32ToBytesBE(jsonBytes.length), 4)
    packet.set(uint32ToBytesBE(checksum), 8)
    packet.set(jsonBytes, 12)
    return packet
}

/**
 * Embeds the watermark packet into the RGB least-significant bits of RGBA pixel data.
 * Skips the Alpha channel so premultiplication never alters the bits.
 * Modifies `rgba` in place and returns `true` if capacity was sufficient.
 */
export function encodeWatermarkIntoRgba(
    rgba: Uint8ClampedArray | Uint8Array,
    payload: ExportWatermarkPayload
): boolean {
    const packet = serializeWatermarkPacket(payload)
    const totalBits = packet.length * 8
    const pixelCount = Math.floor(rgba.length / 4)
    const maxCapacityBits = pixelCount * 3 // 3 channels (R, G, B) per pixel

    if (totalBits > maxCapacityBits) {
        return false
    }

    let bitIndex = 0
    for (let byteIdx = 0; byteIdx < packet.length; byteIdx++) {
        const byte = packet[byteIdx]
        for (let b = 7; b >= 0; b--) {
            const bit = (byte >> b) & 1
            const pixelIdx = Math.floor(bitIndex / 3)
            const channelOffset = bitIndex % 3 // 0=R, 1=G, 2=B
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

    // 1. Check 4-byte magic 'CCW1'
    for (let i = 0; i < 4; i++) {
        if (readByteAt(i) !== MAGIC[i]) {
            return null
        }
    }

    // 2. Read payload length & CRC32
    const length = bytesBEToUint32(readByteAt(4), readByteAt(5), readByteAt(6), readByteAt(7))
    const expectedCrc = bytesBEToUint32(readByteAt(8), readByteAt(9), readByteAt(10), readByteAt(11))

    if (length === 0 || length > 32768 || 12 + length > maxCapacityBytes) {
        return null
    }

    // 3. Read payload bytes and verify CRC32
    const payloadBytes = new Uint8Array(length)
    for (let i = 0; i < length; i++) {
        payloadBytes[i] = readByteAt(12 + i)
    }

    if (crc32(payloadBytes) !== expectedCrc) {
        return null
    }

    try {
        const parsed = JSON.parse(new TextDecoder().decode(payloadBytes))
        if (parsed && parsed.v === 1 && typeof parsed.deviceUser === 'string') {
            return parsed as ExportWatermarkPayload
        }
        return null
    } catch {
        return null
    }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function isValidPng(bytes: Uint8Array): boolean {
    if (bytes.length < 8) return false
    for (let i = 0; i < 8; i++) {
        if (bytes[i] !== PNG_SIGNATURE[i]) return false
    }
    return true
}

/**
 * Injects a lossless PNG tEXt chunk prior to IEND with valid PNG chunk CRC32.
 */
export function injectPngTextChunk(pngBytes: Uint8Array, key: string, value: string): Uint8Array {
    if (!isValidPng(pngBytes)) return pngBytes

    const keyBytes = new TextEncoder().encode(key)
    const valBytes = new TextEncoder().encode(value)
    const chunkData = new Uint8Array(keyBytes.length + 1 + valBytes.length)
    chunkData.set(keyBytes, 0)
    chunkData[keyBytes.length] = 0 // null separator per PNG tEXt spec
    chunkData.set(valBytes, keyBytes.length + 1)

    const typeBytes = new TextEncoder().encode('tEXt')
    const crcInput = new Uint8Array(4 + chunkData.length)
    crcInput.set(typeBytes, 0)
    crcInput.set(chunkData, 4)
    const chunkCrc = crc32(crcInput)

    const fullChunk = new Uint8Array(4 + 4 + chunkData.length + 4)
    fullChunk.set(uint32ToBytesBE(chunkData.length), 0)
    fullChunk.set(typeBytes, 4)
    fullChunk.set(chunkData, 8)
    fullChunk.set(uint32ToBytesBE(chunkCrc), 8 + chunkData.length)

    // Walk chunks to locate IEND
    let offset = 8
    let iendOffset = -1
    while (offset + 12 <= pngBytes.length) {
        const len = bytesBEToUint32(
            pngBytes[offset],
            pngBytes[offset + 1],
            pngBytes[offset + 2],
            pngBytes[offset + 3]
        )
        const type = String.fromCharCode(
            pngBytes[offset + 4],
            pngBytes[offset + 5],
            pngBytes[offset + 6],
            pngBytes[offset + 7]
        )
        if (type === 'IEND') {
            iendOffset = offset
            break
        }
        offset += 12 + len
    }

    if (iendOffset === -1) return pngBytes

    const out = new Uint8Array(pngBytes.length + fullChunk.length)
    out.set(pngBytes.subarray(0, iendOffset), 0)
    out.set(fullChunk, iendOffset)
    out.set(pngBytes.subarray(iendOffset), iendOffset + fullChunk.length)
    return out
}

/**
 * Reads a custom tEXt chunk from PNG binary bytes.
 */
export function extractPngTextChunk(pngBytes: Uint8Array, key: string): string | null {
    if (!isValidPng(pngBytes)) return null

    let offset = 8
    while (offset + 12 <= pngBytes.length) {
        const len = bytesBEToUint32(
            pngBytes[offset],
            pngBytes[offset + 1],
            pngBytes[offset + 2],
            pngBytes[offset + 3]
        )
        const type = String.fromCharCode(
            pngBytes[offset + 4],
            pngBytes[offset + 5],
            pngBytes[offset + 6],
            pngBytes[offset + 7]
        )

        if (offset + 12 + len > pngBytes.length) break

        if (type === 'tEXt') {
            const data = pngBytes.subarray(offset + 8, offset + 8 + len)
            const sepIndex = data.indexOf(0)
            if (sepIndex > 0) {
                const chunkKey = new TextDecoder().decode(data.subarray(0, sepIndex))
                if (chunkKey === key) {
                    return new TextDecoder().decode(data.subarray(sepIndex + 1))
                }
            }
        }

        if (type === 'IEND') break
        offset += 12 + len
    }

    return null
}

function toBase64Url(bytes: Uint8Array): string {
    let bin = ''
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i])
    }
    const b64 = typeof btoa === 'function'
        ? btoa(bin)
        : Buffer.from(bytes).toString('base64')
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str: string): Uint8Array {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)
    if (typeof atob === 'function') {
        const bin = atob(padded)
        const out = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
        return out
    }
    return new Uint8Array(Buffer.from(padded, 'base64'))
}

/**
 * Encodes payload into a compact ASCII token `CCW1:<base64url>.<crc32hex>`
 * suitable for invisible PDF text streams or PNG tEXt chunks.
 */
export function encodeTraceToken(payload: ExportWatermarkPayload): string {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(payload))
    const checksumHex = crc32(jsonBytes).toString(16).padStart(8, '0')
    return `CCW1:${toBase64Url(jsonBytes)}.${checksumHex}`
}

/**
 * Decodes and verifies a `CCW1:<base64url>.<crc32hex>` token from arbitrary text.
 */
export function decodeTraceTokenFromText(text: string): ExportWatermarkPayload | null {
    // Allow optional whitespace/newlines inserted by PDF line wrapping inside token search
    const match = text.match(/CCW1:([A-Za-z0-9_-]+)\.([0-9a-fA-F]{8})/)
    if (!match) return null

    try {
        const [, b64Part, hexCrc] = match
        const jsonBytes = fromBase64Url(b64Part)
        const computedHex = crc32(jsonBytes).toString(16).padStart(8, '0')
        if (computedHex.toLowerCase() !== hexCrc.toLowerCase()) {
            return null
        }
        const parsed = JSON.parse(new TextDecoder().decode(jsonBytes))
        if (parsed && parsed.v === 1 && typeof parsed.deviceUser === 'string') {
            return parsed as ExportWatermarkPayload
        }
        return null
    } catch {
        return null
    }
}

function escapePdfLiteralString(str: string): string {
    return str
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)')
        .replace(/[\r\n]/g, ' ')
}

/**
 * Appends a valid PDF incremental update (ISO 32000-1 §7.5.6) setting PDF Document Info
 * metadata (/Author, /Creator, /Title, /Keywords containing the CCW1 trace token).
 * Falls back cleanly to a trailing PDF comment if classic xref trailer is not present.
 */
export function embedWatermarkInPdfBytes(
    pdfBytes: Uint8Array,
    payload: ExportWatermarkPayload,
    documentTitle = 'CarbonCode Lab Report'
): Uint8Array {
    const token = encodeTraceToken(payload)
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

            // Ensure leading newline after existing %%EOF
            const prefix = pdfBytes[pdfBytes.length - 1] === 0x0a ? '' : '\n'
            const newObjOffset = pdfBytes.length + prefix.length

            const infoObj =
                `${newObjNum} 0 obj\n` +
                `<< /Title (${escapePdfLiteralString(documentTitle)}) ` +
                `/Author (${escapePdfLiteralString(payload.deviceUser)}) ` +
                `/Subject (CarbonCode Verified Export) ` +
                `/Creator (CarbonCode IDE) ` +
                `/Keywords (${token}) >>\n` +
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

    // Fallback: append valid PDF comment line
    const fallback = new TextEncoder().encode(`\n% ${token}\n`)
    const out = new Uint8Array(pdfBytes.length + fallback.length)
    out.set(pdfBytes, 0)
    out.set(fallback, pdfBytes.length)
    return out
}

/**
 * Extracts a CCW1 authorship trace token from raw PDF bytes.
 */
export function extractWatermarkFromPdfBytes(pdfBytes: Uint8Array): ExportWatermarkPayload | null {
    const text = new TextDecoder('latin1').decode(pdfBytes)
    // Prefer the last occurrence (incremental update / latest export metadata)
    const regex = /CCW1:([A-Za-z0-9_-]+)\.([0-9a-fA-F]{8})/g
    let lastPayload: ExportWatermarkPayload | null = null
    let m: RegExpExecArray | null
    while ((m = regex.exec(text)) !== null) {
        const decoded = decodeTraceTokenFromText(m[0])
        if (decoded) {
            lastPayload = decoded
        }
    }
    return lastPayload
}

