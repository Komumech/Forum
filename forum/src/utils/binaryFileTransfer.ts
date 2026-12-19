/**
 * High-speed raw binary chunk framing for LiveKit DataChannels.
 * Eliminates base64 (+33% overhead), btoa/atob CPU stalls, and JSON wrapper bloat.
 *
 * Frame layout:
 *   [0]       magic byte 0 = 0x4B ('K')
 *   [1]       magic byte 1 = 0x46 ('F')
 *   [2]       fileId byte length (u8, max 64)
 *   [3..3+L]  fileId (UTF-8)
 *   [3+L..7+L] chunkIndex (uint32 big-endian)
 *   [7+L..]   raw binary chunk bytes
 */

const MAGIC_0 = 0x4b; // 'K'
const MAGIC_1 = 0x46; // 'F'
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// Safe under SCTP 64KB packet limit across browsers while giving 3x+ throughput vs 16KB base64
export const BINARY_CHUNK_SIZE = 44 * 1024;

export function isBinaryFileChunk(payload: Uint8Array): boolean {
  return payload.byteLength >= 8 && payload[0] === MAGIC_0 && payload[1] === MAGIC_1;
}

export function encodeBinaryFileChunk(
  fileId: string,
  chunkIndex: number,
  chunkBytes: Uint8Array
): Uint8Array {
  const idBytes = textEncoder.encode(fileId.slice(0, 64));
  const headerLen = 3 + idBytes.byteLength + 4;
  const packet = new Uint8Array(headerLen + chunkBytes.byteLength);
  packet[0] = MAGIC_0;
  packet[1] = MAGIC_1;
  packet[2] = idBytes.byteLength;
  packet.set(idBytes, 3);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  view.setUint32(3 + idBytes.byteLength, chunkIndex >>> 0, false);
  packet.set(chunkBytes, headerLen);
  return packet;
}

export function decodeBinaryFileChunk(
  payload: Uint8Array
): { fileId: string; chunkIndex: number; data: Uint8Array } | null {
  if (!isBinaryFileChunk(payload)) return null;
  const idLen = payload[2];
  const headerLen = 3 + idLen + 4;
  if (idLen === 0 || payload.byteLength < headerLen) return null;
  const fileId = textDecoder.decode(payload.subarray(3, 3 + idLen));
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const chunkIndex = view.getUint32(3 + idLen, false);
  // Copy into a standalone buffer slice so LiveKit can reuse its internal receive buffer safely
  const data = payload.slice(headerLen);
  return { fileId, chunkIndex, data };
}

export function formatTransferSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}
