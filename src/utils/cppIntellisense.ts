export interface CppVariableInfo {
    name: string
    type: string
}

export interface CppMemberItem {
    name: string
    snippet: string
    detail: string
    documentation: string
    kind: 'method' | 'property'
}

const STRING_TYPE_REGEX = /^(?:std::)?(?:u8|u16|u32|w)?string(?:_view)?$/i
const STREAM_TYPE_REGEX = /^(?:std::)?(?:i|o|io)?(?:f|string)?stream$/i
const VECTOR_TYPE_REGEX = /^(?:std::)?vector\s*<(.+)>$/i

const STD_VECTOR_MEMBERS: CppMemberItem[] = [
    { name: 'push_back', snippet: 'push_back(${1:val})', detail: 'void push_back(const T& val)', documentation: 'Appends an element to the end of the vector.', kind: 'method' },
    { name: 'pop_back', snippet: 'pop_back()', detail: 'void pop_back()', documentation: 'Removes the last element of the vector.', kind: 'method' },
    { name: 'size', snippet: 'size()', detail: 'size_t size() const', documentation: 'Returns the number of elements in the vector.', kind: 'method' },
    { name: 'empty', snippet: 'empty()', detail: 'bool empty() const', documentation: 'Returns true if the vector has no elements.', kind: 'method' },
    { name: 'clear', snippet: 'clear()', detail: 'void clear()', documentation: 'Removes all elements from the vector.', kind: 'method' },
    { name: 'front', snippet: 'front()', detail: 'T& front()', documentation: 'Returns a reference to the first element.', kind: 'method' },
    { name: 'back', snippet: 'back()', detail: 'T& back()', documentation: 'Returns a reference to the last element.', kind: 'method' },
    { name: 'at', snippet: 'at(${1:index})', detail: 'T& at(size_t index)', documentation: 'Returns element at index with bounds checking.', kind: 'method' },
    { name: 'resize', snippet: 'resize(${1:n})', detail: 'void resize(size_t n)', documentation: 'Resizes the vector to contain n elements.', kind: 'method' },
    { name: 'reserve', snippet: 'reserve(${1:n})', detail: 'void reserve(size_t n)', documentation: 'Requests that the vector capacity be at least enough to contain n elements.', kind: 'method' },
    { name: 'begin', snippet: 'begin()', detail: 'iterator begin()', documentation: 'Returns an iterator to the first element.', kind: 'method' },
    { name: 'end', snippet: 'end()', detail: 'iterator end()', documentation: 'Returns an iterator past the last element.', kind: 'method' },
    { name: 'emplace_back', snippet: 'emplace_back(${1:args})', detail: 'void emplace_back(Args&&... args)', documentation: 'Constructs an element in-place at the end of the vector.', kind: 'method' }
]

const STD_STRING_MEMBERS: CppMemberItem[] = [
    { name: 'length', snippet: 'length()', detail: 'size_t length() const', documentation: 'Returns the number of characters in the string.', kind: 'method' },
    { name: 'size', snippet: 'size()', detail: 'size_t size() const', documentation: 'Returns the length of the string in bytes/characters.', kind: 'method' },
    { name: 'empty', snippet: 'empty()', detail: 'bool empty() const', documentation: 'Returns true if the string has length 0.', kind: 'method' },
    { name: 'substr', snippet: 'substr(${1:pos}, ${2:len})', detail: 'string substr(size_t pos, size_t len)', documentation: 'Returns a newly constructed substring starting at pos.', kind: 'method' },
    { name: 'find', snippet: 'find(${1:str})', detail: 'size_t find(const string& str, size_t pos = 0)', documentation: 'Searches for the first occurrence of str (returns string::npos if not found).', kind: 'method' },
    { name: 'rfind', snippet: 'rfind(${1:str})', detail: 'size_t rfind(const string& str)', documentation: 'Searches for the last occurrence of str.', kind: 'method' },
    { name: 'at', snippet: 'at(${1:index})', detail: 'char& at(size_t index)', documentation: 'Returns character at index with bounds checking.', kind: 'method' },
    { name: 'front', snippet: 'front()', detail: 'char& front()', documentation: 'Returns reference to the first character.', kind: 'method' },
    { name: 'back', snippet: 'back()', detail: 'char& back()', documentation: 'Returns reference to the last character.', kind: 'method' },
    { name: 'append', snippet: 'append(${1:str})', detail: 'string& append(const string& str)', documentation: 'Appends characters to the end of the string.', kind: 'method' },
    { name: 'push_back', snippet: 'push_back(${1:ch})', detail: 'void push_back(char c)', documentation: 'Appends a single character to the end.', kind: 'method' },
    { name: 'pop_back', snippet: 'pop_back()', detail: 'void pop_back()', documentation: 'Erases the last character of the string.', kind: 'method' },
    { name: 'insert', snippet: 'insert(${1:pos}, ${2:str})', detail: 'string& insert(size_t pos, const string& str)', documentation: 'Inserts str into the string at position pos.', kind: 'method' },
    { name: 'erase', snippet: 'erase(${1:pos}, ${2:len})', detail: 'string& erase(size_t pos, size_t len)', documentation: 'Erases len characters starting at pos.', kind: 'method' },
    { name: 'replace', snippet: 'replace(${1:pos}, ${2:len}, ${3:str})', detail: 'string& replace(size_t pos, size_t len, const string& str)', documentation: 'Replaces part of the string with str.', kind: 'method' },
    { name: 'clear', snippet: 'clear()', detail: 'void clear()', documentation: 'Erases all contents of the string.', kind: 'method' },
    { name: 'compare', snippet: 'compare(${1:str})', detail: 'int compare(const string& str) const', documentation: 'Compares two strings lexicographically.', kind: 'method' },
    { name: 'c_str', snippet: 'c_str()', detail: 'const char* c_str() const', documentation: 'Returns a null-terminated C-style character pointer.', kind: 'method' },
    { name: 'data', snippet: 'data()', detail: 'const char* data() const', documentation: 'Returns pointer to the underlying character buffer.', kind: 'method' }
]

const STD_STREAM_MEMBERS: CppMemberItem[] = [
    { name: 'ignore', snippet: 'ignore(${1:1000}, ${2:\'\\n\'})', detail: 'istream& ignore(streamsize count = 1, int delim = EOF)', documentation: 'Discards characters from the input stream.', kind: 'method' },
    { name: 'getline', snippet: 'getline(${1:buf}, ${2:size})', detail: 'istream& getline(char* s, streamsize count)', documentation: 'Extracts characters up to newline.', kind: 'method' },
    { name: 'get', snippet: 'get()', detail: 'int get()', documentation: 'Reads the next single character from the stream.', kind: 'method' },
    { name: 'peek', snippet: 'peek()', detail: 'int peek()', documentation: 'Reads the next character without extracting it.', kind: 'method' },
    { name: 'clear', snippet: 'clear()', detail: 'void clear()', documentation: 'Resets stream error state flags.', kind: 'method' },
    { name: 'good', snippet: 'good()', detail: 'bool good() const', documentation: 'Returns true if no stream error flags are set.', kind: 'method' },
    { name: 'eof', snippet: 'eof()', detail: 'bool eof() const', documentation: 'Returns true if end-of-file was reached.', kind: 'method' },
    { name: 'fail', snippet: 'fail()', detail: 'bool fail() const', documentation: 'Returns true if an input/formatting error occurred.', kind: 'method' },
    { name: 'bad', snippet: 'bad()', detail: 'bool bad() const', documentation: 'Returns true if a fatal stream I/O error occurred.', kind: 'method' },
    { name: 'is_open', snippet: 'is_open()', detail: 'bool is_open() const', documentation: 'Checks whether the file stream is currently open.', kind: 'method' },
    { name: 'open', snippet: 'open("${1:file.txt}")', detail: 'void open(const char* filename)', documentation: 'Opens a file and associates it with the stream.', kind: 'method' },
    { name: 'close', snippet: 'close()', detail: 'void close()', documentation: 'Closes the associated file.', kind: 'method' },
    { name: 'flush', snippet: 'flush()', detail: 'ostream& flush()', documentation: 'Synchronizes the output buffer.', kind: 'method' }
]

/**
 * Parses C/C++ source code to extract declared variables, parameters, and loop variables,
 * including `string`, `std::string`, comma-separated declarations, and constructor initializers.
 */
export function extractCppVariables(content: string): CppVariableInfo[] {
    const vars = new Map<string, CppVariableInfo>()

    const cleanContent = content
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*/g, '')
        .replace(/^\s*#.*$/gm, '')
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

    const ALLOWED_TYPE_KEYWORDS = new Set([
        'int', 'double', 'float', 'char', 'bool', 'long', 'short', 'unsigned', 'signed', 'auto', 'size_t'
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

    // 3. Statement-by-statement local/global declaration scanner
    // Splits statements cleanly on ';' while resetting at block '{' / '}' (preserving brace initializers like s{"a"} or = {...})
    const statements: string[] = []
    let buf = ''
    let parenDepth = 0
    let initBraceDepth = 0

    for (let i = 0; i < cleanContent.length; i++) {
        const ch = cleanContent[i]
        if (ch === '(') {
            parenDepth++
            buf += ch
        } else if (ch === ')') {
            parenDepth = Math.max(0, parenDepth - 1)
            buf += ch
        } else if (ch === '{') {
            if (initBraceDepth > 0) {
                initBraceDepth++
                buf += ch
            } else {
                const trimmed = buf.trimEnd()
                const lastCh = trimmed[trimmed.length - 1] || ''
                // Brace initializer if preceded by '=' or identifier/']' (not ')' or keyword like else/do/struct/namespace)
                const isDeclTypeBlock = /\b(?:class|struct|union|enum|namespace|try|else|do)\s*$/.test(trimmed)
                const isBraceInit = parenDepth === 0 && !isDeclTypeBlock && (lastCh === '=' || /[A-Za-z0-9_\]]/.test(lastCh)) && trimmed.length > 0 && !/\)\s*$/.test(trimmed)
                if (isBraceInit) {
                    initBraceDepth = 1
                    buf += ch
                } else {
                    buf = ''
                    parenDepth = 0
                }
            }
        } else if (ch === '}') {
            if (initBraceDepth > 0) {
                initBraceDepth--
                buf += ch
            } else {
                buf = ''
                parenDepth = 0
            }
        } else if (ch === ';' && parenDepth === 0 && initBraceDepth === 0) {
            if (buf.trim()) statements.push(buf.trim())
            buf = ''
        } else {
            buf += ch
        }
    }

    const declPrefixRegex = /^(?:(?:const|constexpr|static|mutable|extern|inline)\s+)*([A-Za-z_][A-Za-z0-9_:<>]*(?:\s+(?:int|long|double|char))?)\s+(.+)$/

    for (const stmt of statements) {
        if (stmt.includes('<<') || stmt.includes('>>')) continue
        const match = stmt.match(declPrefixRegex)
        if (!match) continue

        const rawType = match[1].trim()
        const baseTypeWord = rawType.split(/\s+/)[0]
        if (CPP_KEYWORDS.has(baseTypeWord) && !ALLOWED_TYPE_KEYWORDS.has(baseTypeWord)) {
            continue
        }

        const decls = match[2]
        let depth = 0
        let current = ''
        const pushDecl = (chunk: string) => {
            const trimmed = chunk.trim()
            if (!trimmed) return
            const varNameMatch = trimmed.match(/^([*&]*\s*)([A-Za-z_][A-Za-z0-9_]*)(?:\s*(?:=|\(|\{|\[|$))/)
            if (varNameMatch && !CPP_KEYWORDS.has(varNameMatch[2])) {
                vars.set(varNameMatch[2], { name: varNameMatch[2], type: rawType })
            }
        }

        for (let i = 0; i < decls.length; i++) {
            const ch = decls[i]
            if (ch === '(' || ch === '{' || ch === '<' || ch === '[') depth++
            else if (ch === ')' || ch === '}' || ch === '>' || ch === ']') depth = Math.max(0, depth - 1)
            else if (ch === ',' && depth === 0) {
                pushDecl(current)
                current = ''
                continue
            }
            current += ch
        }
        pushDecl(current)
    }

    return Array.from(vars.values())
}

/**
 * Extracts member fields and methods from C/C++ `struct` and `class` definitions.
 */
export function extractCppStructMembers(content: string): Map<string, CppMemberItem[]> {
    const structs = new Map<string, CppMemberItem[]>()

    const cleanContent = content
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*/g, '')
        .replace(/^\s*#.*$/gm, '')
        .replace(/"(?:\\.|[^"\\])*"/g, '""')
        .replace(/'(?:\\.|[^'\\])*'/g, "''")

    const SKIP_KEYWORDS = new Set([
        'public', 'private', 'protected', 'return', 'if', 'else', 'for', 'while',
        'switch', 'case', 'default', 'break', 'continue', 'typedef', 'using', 'friend', 'virtual', 'explicit'
    ])

    const headerRegex = /\b(?:struct|class)\s+([A-Za-z_][A-Za-z0-9_]*)[^{;]*\{/g
    let match: RegExpExecArray | null

    while ((match = headerRegex.exec(cleanContent)) !== null) {
        const typeName = match[1]
        let braceDepth = 1
        let i = headerRegex.lastIndex
        const bodyStart = i

        while (i < cleanContent.length && braceDepth > 0) {
            if (cleanContent[i] === '{') braceDepth++
            else if (cleanContent[i] === '}') braceDepth--
            i++
        }

        if (braceDepth !== 0) continue
        const body = cleanContent.slice(bodyStart, i - 1)
        const members = new Map<string, CppMemberItem>()

        // Walk top-level statements inside the struct/class body (skipping method bodies)
        let depth = 0
        let stmt = ''
        const processStmt = (raw: string, isMethodBody: boolean) => {
            const trimmed = raw
                .replace(/\b(?:public|private|protected)\s*:/g, '')
                .trim()
            if (!trimmed) return

            // Method declaration or definition: e.g. `void display(int x)` or `int getBalance() const`
            const methodMatch = trimmed.match(/^(?:(?:virtual|static|inline|const|constexpr)\s+)*([A-Za-z_][A-Za-z0-9_:<>]*[*&\s]+)+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/)
            if (methodMatch && !SKIP_KEYWORDS.has(methodMatch[2]) && methodMatch[2] !== typeName) {
                const methodName = methodMatch[2]
                const hasParams = methodMatch[3].trim().length > 0 && methodMatch[3].trim() !== 'void'
                members.set(methodName, {
                    name: methodName,
                    snippet: hasParams ? `${methodName}(\${1})` : `${methodName}()`,
                    detail: `${trimmed.replace(/\s+/g, ' ')}`,
                    documentation: `Member method of ${typeName}.`,
                    kind: 'method'
                })
                return
            }

            if (isMethodBody) return

            // Field declaration(s): e.g. `int id`, `string name`, `double x, y`
            const fieldMatch = trimmed.match(/^(?:(?:const|constexpr|static|mutable)\s+)*([A-Za-z_][A-Za-z0-9_:<>]*(?:\s+(?:int|long|double|char))?)\s+(.+)$/)
            if (!fieldMatch) return
            const fieldType = fieldMatch[1].trim()
            if (SKIP_KEYWORDS.has(fieldType)) return

            const parts = fieldMatch[2].split(',')
            for (const part of parts) {
                const nameMatch = part.trim().match(/^([*&]*\s*)([A-Za-z_][A-Za-z0-9_]*)(?:\s*(?:=|\{|\[|$))/)
                if (nameMatch && !SKIP_KEYWORDS.has(nameMatch[2])) {
                    const fieldName = nameMatch[2]
                    members.set(fieldName, {
                        name: fieldName,
                        snippet: fieldName,
                        detail: `${fieldType} ${fieldName}`,
                        documentation: `Member field of ${typeName}.`,
                        kind: 'property'
                    })
                }
            }
        }

        for (let j = 0; j < body.length; j++) {
            const ch = body[j]
            if (ch === '{') {
                if (depth === 0 && stmt.trim()) {
                    processStmt(stmt, true)
                    stmt = ''
                }
                depth++
            } else if (ch === '}') {
                depth = Math.max(0, depth - 1)
                if (depth === 0) stmt = ''
            } else if (ch === ';' && depth === 0) {
                processStmt(stmt, false)
                stmt = ''
            } else if (depth === 0) {
                stmt += ch
            }
        }

        if (members.size > 0) {
            structs.set(typeName, Array.from(members.values()))
        }
    }

    return structs
}

/**
 * Returns member completions when typing `<var>.`, `<arr>[i].`, or `<ptr>->`
 * for known C++ string, stream, vector, or user-defined struct/class variables.
 */
export function getCppMemberSuggestions(
    identifier: string,
    declaredVars: CppVariableInfo[],
    content?: string,
    isSubscripted = false
): CppMemberItem[] {
    if (['cin', 'cout', 'cerr', 'clog', 'wcin', 'wcout'].includes(identifier)) {
        return STD_STREAM_MEMBERS
    }
    const found = declaredVars.find((v) => v.name === identifier)
    if (!found) return []

    let cleanType = found.type.replace(/^(?:struct|class)\s+/, '').replace(/[*&\s]/g, '')

    const vectorMatch = cleanType.match(VECTOR_TYPE_REGEX)
    if (vectorMatch) {
        if (!isSubscripted) {
            return STD_VECTOR_MEMBERS
        }
        // Unwrap element type when indexing into vector<T>, e.g. `customers[i].`
        cleanType = vectorMatch[1].replace(/^(?:struct|class)\s+/, '').replace(/[*&\s]/g, '')
    }

    if (STRING_TYPE_REGEX.test(cleanType)) {
        return STD_STRING_MEMBERS
    }
    if (STREAM_TYPE_REGEX.test(cleanType)) {
        return STD_STREAM_MEMBERS
    }
    if (content) {
        const structs = extractCppStructMembers(content)
        const structMembers = structs.get(cleanType)
        if (structMembers && structMembers.length > 0) {
            return structMembers
        }
    }
    return []
}
