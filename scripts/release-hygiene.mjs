import { createHash } from 'node:crypto'
import { existsSync, createReadStream, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(process.cwd())
const PRUNE = process.argv.includes('--prune')

function fail(message) {
    console.error(`[release-hygiene] ERROR: ${message}`)
    process.exitCode = 1
}

function sha512Base64(filePath) {
    return new Promise((resolveHash, rejectHash) => {
        const hash = createHash('sha512')
        const stream = createReadStream(filePath)
        stream.on('data', (chunk) => hash.update(chunk))
        stream.on('end', () => resolveHash(hash.digest('base64')))
        stream.on('error', rejectHash)
    })
}

async function main() {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    const version = pkg.version
    if (!version) {
        fail('package.json is missing "version".')
        return
    }
    console.log(`[release-hygiene] Checking release artifacts for v${version}...`)

    // 1. Check SettingsModal fallback version
    const settingsModalPath = join(ROOT, 'src', 'components', 'SettingsModal.tsx')
    const settingsText = readFileSync(settingsModalPath, 'utf8')
    const modalMatch = settingsText.match(/currentVersion:\s*'([^']+)'/)
    if (!modalMatch || modalMatch[1] !== version) {
        fail(`SettingsModal.tsx currentVersion (${modalMatch?.[1] ?? 'missing'}) does not match package.json (${version}).`)
    }

    // 2. Check RELEASE_NOTES_v<version>.md
    const releaseNotesPath = join(ROOT, `RELEASE_NOTES_v${version}.md`)
    if (!existsSync(releaseNotesPath) || readFileSync(releaseNotesPath, 'utf8').trim().length === 0) {
        fail(`Missing or empty RELEASE_NOTES_v${version}.md.`)
    }

    const releaseDir = join(ROOT, 'release')
    if (!existsSync(releaseDir)) {
        fail('release/ directory does not exist.')
        return
    }

    // Optional --prune before or during check
    if (PRUNE) {
        let removedCount = 0
        let reclaimedBytes = 0
        for (const entry of readdirSync(releaseDir)) {
            const isLegacyArtifact = entry.endsWith('.exe') || entry.endsWith('.blockmap')
            if (isLegacyArtifact && !entry.includes(version)) {
                const targetPath = join(releaseDir, entry)
                const size = statSync(targetPath).size
                unlinkSync(targetPath)
                removedCount++
                reclaimedBytes += size
                console.log(`[release-hygiene] Pruned stale artifact: ${entry} (${(size / (1024 * 1024)).toFixed(1)} MB)`)
            }
        }
        console.log(`[release-hygiene] Prune complete: ${removedCount} file(s), ${(reclaimedBytes / (1024 * 1024)).toFixed(1)} MB reclaimed.`)
    }

    // 3. Check latest.yml metadata
    const latestYmlPath = join(releaseDir, 'latest.yml')
    if (!existsSync(latestYmlPath)) {
        fail('release/latest.yml is missing.')
        return
    }
    const ymlText = readFileSync(latestYmlPath, 'utf8')
    const ymlVersion = ymlText.match(/^version:\s*([^\r\n]+)/m)?.[1]?.trim()
    const ymlPath = ymlText.match(/^path:\s*([^\r\n]+)/m)?.[1]?.trim()
    const ymlSha512 = ymlText.match(/^sha512:\s*([^\r\n]+)/m)?.[1]?.trim()
    const ymlSize = Number(ymlText.match(/^\s*size:\s*(\d+)/m)?.[1] ?? 0)

    if (ymlVersion !== version) {
        fail(`release/latest.yml version (${ymlVersion}) does not match package.json (${version}).`)
    }

    const expectedExe = `CarbonCode-Setup-${version}.exe`
    const expectedBlockmap = `${expectedExe}.blockmap`
    if (ymlPath !== expectedExe) {
        fail(`release/latest.yml path (${ymlPath}) expected to be ${expectedExe}.`)
    }

    const exePath = join(releaseDir, expectedExe)
    const blockmapPath = join(releaseDir, expectedBlockmap)
    if (!existsSync(exePath)) {
        fail(`Missing installer: release/${expectedExe}`)
        return
    }
    if (!existsSync(blockmapPath)) {
        fail(`Missing blockmap: release/${expectedBlockmap}`)
        return
    }

    const actualSize = statSync(exePath).size
    if (ymlSize !== actualSize) {
        fail(`Size mismatch for ${expectedExe}: latest.yml=${ymlSize}, disk=${actualSize}.`)
    }

    const actualSha512 = await sha512Base64(exePath)
    if (ymlSha512 !== actualSha512) {
        fail(`SHA-512 mismatch for ${expectedExe}: latest.yml=${ymlSha512}, disk=${actualSha512}.`)
    }

    // Ensure no stale installers/blockmaps remain when checking
    const leftover = readdirSync(releaseDir).filter(
        (entry) => (entry.endsWith('.exe') || entry.endsWith('.blockmap')) && !entry.includes(version)
    )
    if (leftover.length > 0) {
        fail(`Found ${leftover.length} stale artifact(s) in release/: ${leftover.join(', ')}. Run "npm run release:prune".`)
    }

    if (!process.exitCode) {
        console.log(`[release-hygiene] OK: v${version} verified (${expectedExe}, ${(actualSize / (1024 * 1024)).toFixed(1)} MB, sha512 match).`)
    }
}

await main()
