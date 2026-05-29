/// [Browser JS] — Shared UI helpers and formatting utilities.
/// Pure JavaScript; no browser-specific APIs beyond standard built-ins.

/**
 * Convert a byte count to a human-readable string.
 */
export function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

/**
 * Compute a compression ratio string, e.g. "45.3%".
 */
export function formatRatio(original, compressed) {
    if (original === 0) return '0%';
    return ((1 - (compressed / original)) * 100).toFixed(1) + '%';
}

/**
 * Generate a pseudo-unique ID for a file row.
 */
export function nextId() {
    return 'file_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
}

/**
 * Create a Blob URL from binary data and a MIME type.
 * Returns the URL string.
 */
export function createBlobUrl(data, mimeType) {
    const blob = new Blob([data], { type: mimeType });
    return URL.createObjectURL(blob);
}

/**
 * Revoke a previously created Blob URL to free memory.
 */
export function revokeBlobUrl(url) {
    if (url) URL.revokeObjectURL(url);
}
