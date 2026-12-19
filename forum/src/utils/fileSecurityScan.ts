import JSZip from 'jszip';

export type FileScanStatus = 'clean' | 'warning' | 'blocked';

export interface FileScanResult {
  status: FileScanStatus;
  findings: string[];
  sha256?: string;
  scannedBytes: number;
  scannedAt: number;
  durationMs: number;
}

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'scr', 'pif', 'com', 'bat', 'cmd', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'ps1', 'ps1xml', 'psc1', 'msi', 'msp', 'mst', 'hta', 'cpl', 'reg', 'inf', 'lnk',
  'dll', 'sys', 'drv', 'ocx', 'scf',
]);

// Extensions allowed when user explicitly uploads source code in workspace (warned instead of blocked in chat)
const CODE_EXTENSIONS_ALLOW_WARN = new Set(['js', 'mjs', 'cjs', 'ps1', 'bat', 'cmd', 'sh']);

const BENIGN_DISGUISE_EXTENSIONS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico', 'heic',
  'mp3', 'wav', 'ogg', 'm4a', 'flac', 'mp4', 'webm', 'mov', 'mkv', 'avi',
  'txt', 'csv', 'tsv', 'md', 'json', 'docx', 'xlsx', 'pptx', 'odt', 'rtf',
]);

function getExtension(name: string): string {
  const clean = (name.split(/[/\\]/).pop() || name).trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1) : '';
}

function hasDoubleExtensionSpoof(name: string): string | null {
  const clean = (name.split(/[/\\]/).pop() || name).trim().toLowerCase();
  const parts = clean.split('.').filter(Boolean);
  if (parts.length < 3) return null;
  const last = parts[parts.length - 1];
  const prev = parts[parts.length - 2];
  if (BLOCKED_EXTENSIONS.has(last) && BENIGN_DISGUISE_EXTENSIONS.has(prev)) {
    return `.${prev}.${last}`;
  }
  return null;
}

function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || haystack.length < needle.length) return false;
  const first = needle[0];
  const limit = haystack.length - needle.length;
  for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    let match = true;
    for (let j = 1; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function bytesToHex(buffer: ArrayBuffer): string {
  const arr = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function detectBinaryMagic(bytes: Uint8Array): string | null {
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return 'windows-pe'; // MZ executable / DLL
  }
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
    return 'linux-elf'; // ELF binary
  }
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfa && (bytes[3] === 0xce || bytes[3] === 0xcf)) ||
      (bytes[0] === 0xcf && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) ||
      (bytes[0] === 0xce && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe))
  ) {
    return 'macos-macho';
  }
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) {
    return 'shell-script'; // #!
  }
  return null;
}

/**
 * Non-blocking client-side file virus & safety scanner.
 * Scans in small slices with event-loop yields so large files never lag the UI.
 */
export async function scanFileForThreats(
  file: Blob,
  fileName: string,
  options?: {
    context?: 'chat' | 'workspace';
    onProgress?: (pct: number) => void;
    signal?: AbortSignal;
  }
): Promise<FileScanResult> {
  const startMs = performance.now();
  const findings: string[] = [];
  let severity: FileScanStatus = 'clean';

  const escalate = (next: FileScanStatus, message: string) => {
    findings.push(message);
    if (next === 'blocked') {
      severity = 'blocked';
    } else if (next === 'warning' && severity === 'clean') {
      severity = 'warning';
    }
  };

  const ext = getExtension(fileName);
  const context = options?.context || 'chat';
  const onProgress = options?.onProgress;
  const signal = options?.signal;

  onProgress?.(10);

  // 1. Double-extension spoofing (e.g., report.pdf.exe)
  const spoofExt = hasDoubleExtensionSpoof(fileName);
  if (spoofExt) {
    escalate('blocked', `Suspicious double extension detected (${spoofExt})`);
  }

  // 2. Dangerous executable extension check
  if (BLOCKED_EXTENSIONS.has(ext)) {
    if (context === 'workspace' && CODE_EXTENSIONS_ALLOW_WARN.has(ext)) {
      escalate('warning', `Executable script file (.${ext}) — review before running locally`);
    } else {
      escalate('blocked', `Executable or unsafe file type (.${ext}) is blocked for safety`);
    }
  }

  // 3. Read file header (first 64KB) for magic-byte spoofing & quick heuristics
  const headerSize = Math.min(file.size, 65536);
  const headerBytes = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
  const eicarBytes = new TextEncoder().encode(EICAR_SIGNATURE);

  onProgress?.(25);

  if (containsBytes(headerBytes, eicarBytes)) {
    escalate('blocked', 'Malware test signature (EICAR) detected');
  }

  const magicKind = detectBinaryMagic(headerBytes);
  if (magicKind) {
    if (BENIGN_DISGUISE_EXTENSIONS.has(ext)) {
      escalate('blocked', `File header indicates an executable (${magicKind}) disguised as .${ext || 'file'}`);
    } else if (magicKind === 'windows-pe' || magicKind === 'linux-elf' || magicKind === 'macos-macho') {
      if (context === 'chat') {
        escalate('blocked', `Binary executable detected (${magicKind})`);
      } else {
        escalate('warning', `Binary executable file (${magicKind}) — do not run untrusted binaries`);
      }
    }
  }

  // 4. Sliding signature scan across file (capped fast sampling for giant >120MB media)
  const SLICE_SIZE = 512 * 1024;
  const maxScanBytes = Math.min(file.size, 64 * 1024 * 1024);
  let scannedBytes = headerSize;
  const tailOverlap = new Uint8Array(eicarBytes.length);

  if (file.size > headerSize) {
    let offset = headerSize;
    while (offset < maxScanBytes) {
      if (signal?.aborted) break;
      const end = Math.min(maxScanBytes, offset + SLICE_SIZE);
      const chunk = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      if (containsBytes(chunk, eicarBytes)) {
        escalate('blocked', 'Malware test signature (EICAR) detected inside file');
        break;
      }
      // Check boundary overlap so signatures split across slices cannot slip through
      if (offset > headerSize && chunk.length > 0) {
        const joined = new Uint8Array(tailOverlap.length + Math.min(chunk.length, eicarBytes.length));
        joined.set(tailOverlap, 0);
        joined.set(chunk.subarray(0, Math.min(chunk.length, eicarBytes.length)), tailOverlap.length);
        if (containsBytes(joined, eicarBytes)) {
          escalate('blocked', 'Malware test signature (EICAR) detected across chunk boundary');
          break;
        }
      }
      if (chunk.length >= tailOverlap.length) {
        tailOverlap.set(chunk.subarray(chunk.length - tailOverlap.length));
      }
      scannedBytes = end;
      offset = end;
      onProgress?.(25 + Math.round((offset / maxScanBytes) * 45));
      await yieldTick();
    }
  }

  onProgress?.(72);

  // 5. Format-specific deep heuristics (PDF, SVG/HTML, ZIP/Office macros & zip-slip)
  if (ext === 'pdf' && headerBytes.length > 0) {
    const sampleLen = Math.min(file.size, 2 * 1024 * 1024);
    const pdfText = new TextDecoder('latin1').decode(await file.slice(0, sampleLen).arrayBuffer());
    if (/\/JavaScript\b|\/JS\b/i.test(pdfText)) {
      escalate('warning', 'PDF contains embedded JavaScript actions');
    }
    if (/\/Launch\b/i.test(pdfText)) {
      escalate('blocked', 'PDF attempts to launch an external program (/Launch action)');
    }
    if (/\/OpenAction\b/i.test(pdfText) && /\/URI\b|\/JavaScript\b|\/EmbeddedFile\b/i.test(pdfText)) {
      escalate('warning', 'PDF executes an automatic action when opened');
    }
  } else if (ext === 'svg' || ext === 'html' || ext === 'htm' || ext === 'xhtml') {
    const sampleLen = Math.min(file.size, 512 * 1024);
    const markup = new TextDecoder('utf-8', { fatal: false }).decode(await file.slice(0, sampleLen).arrayBuffer());
    if (/<script[\s>]/i.test(markup)) {
      escalate(
        context === 'chat' && ext === 'svg' ? 'blocked' : 'warning',
        `Embedded <script> tag detected inside .${ext} file`
      );
    }
    if (/\bon(?:error|load|click|mouseover|focus)\s*=/i.test(markup)) {
      escalate('warning', `Inline event handler script found in .${ext} file`);
    }
    if (/javascript\s*:/i.test(markup)) {
      escalate('warning', `Suspicious javascript: link found in .${ext} file`);
    }
  } else if (
    ['zip', 'docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm', 'odt', 'ods', 'odp', 'jar'].includes(ext) &&
    file.size <= 35 * 1024 * 1024
  ) {
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      let totalUncompressed = 0;
      let hasMacro = false;
      let hasPathTraversal = false;
      let dangerousEntry: string | null = null;
      let entryCount = 0;

      zip.forEach((entryPath, entry) => {
        entryCount++;
        if (entryPath.includes('../') || entryPath.includes('..\\') || entryPath.startsWith('/')) {
          hasPathTraversal = true;
        }
        const lower = entryPath.toLowerCase();
        if (lower.endsWith('vbaproject.bin') || lower.includes('/macros/') || lower.endsWith('vbadata.xml')) {
          hasMacro = true;
        }
        const entryExt = getExtension(entryPath);
        if (!entry.dir && BLOCKED_EXTENSIONS.has(entryExt) && !CODE_EXTENSIONS_ALLOW_WARN.has(entryExt)) {
          dangerousEntry = entryPath;
        }
        const rawUncomp = Number((entry as any)._data?.uncompressedSize || 0);
        if (Number.isFinite(rawUncomp) && rawUncomp > 0) {
          totalUncompressed += rawUncomp;
        }
      });

      if (hasPathTraversal) {
        escalate('blocked', 'Archive contains unsafe path traversal entries (Zip-Slip)');
      }
      if (dangerousEntry) {
        escalate('warning', `Archive contains an executable file (${dangerousEntry})`);
      }
      if (hasMacro) {
        escalate('warning', 'Office document contains embedded macros (VBA project)');
      }
      if (file.size > 0 && totalUncompressed > 50 * 1024 * 1024 && totalUncompressed / file.size > 120) {
        escalate('blocked', 'Archive has an abnormal compression ratio (possible decompression bomb)');
      }
      if (entryCount > 15000) {
        escalate('warning', `Archive contains an unusually large number of files (${entryCount})`);
      }
    } catch {
      // Encrypted or non-standard ZIP — note gently without crashing
      if (ext === 'zip') {
        escalate('warning', 'Encrypted or unreadable archive could not be fully inspected');
      }
    }
  }

  onProgress?.(88);

  // 6. Compute SHA-256 fingerprint for files <= 40MB
  let sha256: string | undefined;
  if (
    typeof crypto !== 'undefined' &&
    crypto.subtle &&
    file.size <= 40 * 1024 * 1024 &&
    !signal?.aborted
  ) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      sha256 = bytesToHex(digest);
    } catch {
      // skip hash if WebCrypto unavailable
    }
  }

  onProgress?.(100);

  return {
    status: severity,
    findings,
    sha256,
    scannedBytes,
    scannedAt: Date.now(),
    durationMs: Math.round(performance.now() - startMs),
  };
}
