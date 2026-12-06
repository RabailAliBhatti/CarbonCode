/**
 * Academic Lab Report HTML Generator for CarbonCode PDF Export
 * Generates clean, print-ready A4 HTML with syntax-highlighted source code,
 * student metadata, execution output, and invisible CCW1 authorship watermark.
 */

export interface LabReportMetadata {
    studentName: string
    rollNumber: string
    courseName: string
    labTitle: string
    instructorName: string
    objective: string
    dateStr: string
}

export interface LabReportFileEntry {
    fileName: string
    language: string
    content: string
    sampleInput?: string
    outputText?: string
    outputError?: string
    executionTimeMs?: number
}

export interface LabReportOptions {
    metadata: LabReportMetadata
    files: LabReportFileEntry[]
    includeOutput: boolean
    outputText?: string
    outputError?: string
    executionTimeMs?: number
}

export function escapeHtml(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

const PRINT_KEYWORDS = new Set([
    'int', 'float', 'double', 'char', 'bool', 'void', 'return', 'if', 'else', 'for', 'while', 'do',
    'switch', 'case', 'default', 'break', 'continue', 'class', 'struct', 'public', 'private', 'protected',
    'using', 'namespace', 'std', 'include', 'define', 'const', 'static', 'new', 'delete', 'true', 'false',
    'nullptr', 'NULL', 'import', 'from', 'def', 'elif', 'try', 'except', 'finally', 'with', 'as', 'pass',
    'lambda', 'None', 'True', 'False', 'package', 'extends', 'implements', 'interface', 'System', 'out',
    'println', 'String', 'auto', 'template', 'typename', 'virtual', 'override'
])

const PRINT_TYPES = new Set([
    'string', 'vector', 'map', 'set', 'cout', 'cin', 'endl', 'printf', 'scanf', 'main', 'ArrayList',
    'Scanner', 'print', 'len', 'range', 'list', 'dict', 'int32_t', 'size_t'
])

function highlightLineForPrint(line: string, language: string): string {
    if (!line) return '&nbsp;'
    const trimmed = line.trimStart()

    // Line comments
    if ((language === 'python' && trimmed.startsWith('#')) || trimmed.startsWith('//')) {
        return `<span class="tok-comment">${escapeHtml(line)}</span>`
    }
    // C/C++ preprocessor
    if ((language === 'cpp' || language === 'c') && trimmed.startsWith('#')) {
        return `<span class="tok-preproc">${escapeHtml(line)}</span>`
    }

    let html = ''
    let i = 0
    while (i < line.length) {
        if (line[i] === '"' || line[i] === "'") {
            const quote = line[i]
            let j = i + 1
            while (j < line.length && line[j] !== quote) {
                if (line[j] === '\\' && j + 1 < line.length) j += 2
                else j++
            }
            if (j < line.length) j++
            html += `<span class="tok-str">${escapeHtml(line.slice(i, j))}</span>`
            i = j
            continue
        }

        if (line[i] === '/' && line[i + 1] === '/') {
            html += `<span class="tok-comment">${escapeHtml(line.slice(i))}</span>`
            break
        }

        if (language === 'python' && line[i] === '#') {
            html += `<span class="tok-comment">${escapeHtml(line.slice(i))}</span>`
            break
        }

        if (/[0-9]/.test(line[i]) && (i === 0 || !/[a-zA-Z_]/.test(line[i - 1]))) {
            let j = i
            while (j < line.length && /[0-9.xXa-fA-F]/.test(line[j])) j++
            html += `<span class="tok-num">${escapeHtml(line.slice(i, j))}</span>`
            i = j
            continue
        }

        if (/[a-zA-Z_]/.test(line[i])) {
            let j = i
            while (j < line.length && /[a-zA-Z0-9_]/.test(line[j])) j++
            const word = line.slice(i, j)
            if (PRINT_KEYWORDS.has(word)) {
                html += `<span class="tok-kw">${escapeHtml(word)}</span>`
            } else if (PRINT_TYPES.has(word)) {
                html += `<span class="tok-type">${escapeHtml(word)}</span>`
            } else if (j < line.length && line[j] === '(') {
                html += `<span class="tok-fn">${escapeHtml(word)}</span>`
            } else {
                html += escapeHtml(word)
            }
            i = j
            continue
        }

        html += escapeHtml(line[i])
        i++
    }

    return html
}

function renderOutputBlock(
    heading: string,
    outputText: string,
    outputError: string,
    executionTimeMs?: number,
    sampleInput?: string,
    nested = false
): string {
    const combinedOutput = [outputText.trimEnd(), outputError.trimEnd()].filter(Boolean).join('\n')
    const trimmedInput = (sampleInput || '').replace(/\r\n/g, '\n').trimEnd()

    return `
        <section class="output-section${nested ? ' output-section-nested' : ''}">
            <div class="section-heading">
                <span>${escapeHtml(heading)}</span>
                ${executionTimeMs !== undefined ? `<span class="exec-time">Runtime: ${executionTimeMs} ms</span>` : ''}
            </div>
            ${trimmedInput ? `
            <div class="stdin-bar">
                <span class="stdin-label">Input (stdin):</span>
                <pre class="stdin-box">${escapeHtml(trimmedInput)}</pre>
            </div>` : ''}
            <pre class="output-box">${combinedOutput ? escapeHtml(combinedOutput) : '(No program output recorded)'}</pre>
        </section>`
}

export function buildLabReportHtml(options: LabReportOptions): string {
    const { metadata, files, includeOutput, outputText = '', outputError = '', executionTimeMs } = options

    const usesPerFileOutputs = files.some(
        (f) => f.outputText !== undefined || f.outputError !== undefined || f.sampleInput !== undefined
    )

    const isHeaderOrDoc = (file: LabReportFileEntry) =>
        /\.(h|hpp|hh|hxx|txt|md|json|csv)$/i.test(file.fileName) || file.language === 'plaintext'

    const filesHtml = files.map((file) => {
        const lines = file.content.split('\n')
        const rowsHtml = lines
            .map((line, idx) => {
                return `<tr><td class="ln">${idx + 1}</td><td class="code">${highlightLineForPrint(line, file.language)}</td></tr>`
            })
            .join('')

        const hasOwnOutput = Boolean(
            (file.outputText && file.outputText.trimEnd()) ||
            (file.outputError && file.outputError.trimEnd()) ||
            (file.sampleInput && file.sampleInput.trimEnd())
        )
        const shouldRenderPerFileOutput =
            includeOutput && usesPerFileOutputs && (hasOwnOutput || !isHeaderOrDoc(file))

        const fileOutputHtml = shouldRenderPerFileOutput
            ? renderOutputBlock(
                files.length > 1 ? `Execution Output — ${file.fileName}` : 'Execution Output',
                file.outputText || '',
                file.outputError || '',
                file.executionTimeMs,
                file.sampleInput,
                true
            )
            : ''

        return `
        <div class="file-group">
            <section class="file-section">
                <div class="file-header">
                    <span class="file-name">${escapeHtml(file.fileName)}</span>
                    <span class="file-lang">${escapeHtml(file.language.toUpperCase())} &middot; ${lines.length} lines</span>
                </div>
                <table class="code-table" cellspacing="0" cellpadding="0">
                    <tbody>${rowsHtml}</tbody>
                </table>
            </section>
            ${fileOutputHtml}
        </div>`
    }).join('')

    const outputSectionHtml = includeOutput && !usesPerFileOutputs
        ? renderOutputBlock('Execution Output', outputText, outputError, executionTimeMs)
        : ''

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(metadata.labTitle || 'Lab Submission')} - ${escapeHtml(metadata.studentName || 'Student')}</title>
<meta name="author" content="${escapeHtml(metadata.studentName || '')}" />
<style>
  @page {
    size: A4;
    margin: 14mm 14mm 16mm 14mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
    color: #1e293b;
    background: #ffffff;
    margin: 0;
    padding: 0;
    font-size: 11px;
    line-height: 1.5;
  }
  .report-header {
    border: 1.5px solid #cbd5e1;
    border-top: 4px solid #2563eb;
    border-radius: 6px;
    padding: 14px 16px;
    margin-bottom: 16px;
    background: #f8fafc;
  }
  .report-title-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 10px;
    border-bottom: 1px solid #e2e8f0;
    padding-bottom: 8px;
  }
  .lab-title {
    font-size: 16px;
    font-weight: 700;
    color: #0f172a;
    margin: 0;
  }
  .course-subtitle {
    font-size: 11px;
    font-weight: 600;
    color: #2563eb;
    margin-top: 2px;
  }
  .badge {
    font-size: 10px;
    font-weight: 600;
    color: #475569;
    background: #e2e8f0;
    padding: 3px 8px;
    border-radius: 999px;
  }
  .meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 16px;
    font-size: 11px;
  }
  .meta-label {
    font-weight: 600;
    color: #475569;
  }
  .objective-box {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px dashed #cbd5e1;
    font-size: 11px;
    color: #334155;
  }
  .file-group {
    margin-bottom: 14px;
  }
  .file-section {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    margin-bottom: 8px;
    overflow: hidden;
  }
  .file-header {
    background: #f1f5f9;
    border-bottom: 1px solid #cbd5e1;
    padding: 6px 12px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .file-name {
    font-family: 'Consolas', 'Cascadia Code', monospace;
    font-weight: 700;
    font-size: 11px;
    color: #0f172a;
  }
  .file-lang {
    font-size: 10px;
    font-weight: 600;
    color: #64748b;
  }
  .code-table {
    width: 100%;
    border-collapse: collapse;
    font-family: 'Consolas', 'Cascadia Code', 'Courier New', monospace;
    font-size: 10px;
    line-height: 1.45;
  }
  .code-table tr { page-break-inside: avoid; }
  .code-table td.ln {
    width: 34px;
    text-align: right;
    padding: 0 8px 0 6px;
    color: #94a3b8;
    background: #f8fafc;
    border-right: 1px solid #e2e8f0;
    user-select: none;
    vertical-align: top;
  }
  .code-table td.code {
    padding: 0 10px;
    white-space: pre-wrap;
    word-break: break-word;
    color: #0f172a;
  }
  .tok-kw { color: #1d4ed8; font-weight: 600; }
  .tok-type { color: #0f766e; }
  .tok-fn { color: #7c3aed; }
  .tok-str { color: #b91c1c; }
  .tok-num { color: #0369a1; }
  .tok-comment { color: #15803d; font-style: italic; }
  .tok-preproc { color: #9333ea; }
  .output-section {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    overflow: hidden;
    page-break-inside: avoid;
  }
  .output-section-nested {
    margin-bottom: 12px;
  }
  .stdin-bar {
    background: #172554;
    border-bottom: 1px solid #1e3a8a;
    padding: 6px 12px;
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .stdin-label {
    font-size: 9.5px;
    font-weight: 700;
    color: #93c5fd;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    flex-shrink: 0;
  }
  .stdin-box {
    margin: 0;
    color: #e0f2fe;
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 10px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .section-heading {
    background: #1e293b;
    color: #f8fafc;
    padding: 6px 12px;
    font-weight: 600;
    font-size: 11px;
    display: flex;
    justify-content: space-between;
  }
  .exec-time {
    font-family: monospace;
    color: #93c5fd;
    font-weight: 400;
  }
  .output-box {
    margin: 0;
    padding: 10px 12px;
    background: #0f172a;
    color: #e2e8f0;
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 10px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .footer-note {
    margin-top: 14px;
    text-align: center;
    font-size: 9px;
    color: #94a3b8;
  }
</style>
</head>
<body>
  <header class="report-header">
    <div class="report-title-row">
      <div>
        <h1 class="lab-title">${escapeHtml(metadata.labTitle || 'Lab Assignment Submission')}</h1>
        ${metadata.courseName ? `<div class="course-subtitle">${escapeHtml(metadata.courseName)}</div>` : ''}
      </div>
      <span class="badge">${escapeHtml(metadata.dateStr)}</span>
    </div>
    <div class="meta-grid">
      <div><span class="meta-label">Student Name:</span> ${escapeHtml(metadata.studentName || '—')}</div>
      <div><span class="meta-label">Roll / ID No:</span> ${escapeHtml(metadata.rollNumber || '—')}</div>
      ${metadata.instructorName ? `<div><span class="meta-label">Instructor:</span> ${escapeHtml(metadata.instructorName)}</div>` : ''}
      <div><span class="meta-label">Files Included:</span> ${files.length}</div>
    </div>
    ${metadata.objective ? `<div class="objective-box"><span class="meta-label">Objective:</span> ${escapeHtml(metadata.objective)}</div>` : ''}
  </header>

  ${filesHtml}
  ${outputSectionHtml}

  <div class="footer-note">Generated with CarbonCode IDE</div>
</body>
</html>`
}
