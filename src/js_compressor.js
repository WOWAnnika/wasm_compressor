/// [Browser JS] — Compression functions using native browser APIs.
///
/// These functions call the browser's built-in implementations, which are
/// typically highly optimised C++ code running in the browser engine.
/// They will only run in a browser environment (main thread or worker).
///
/// Used APIs:
/// * `CompressionStream` — native DEFLATE/gzip via the Streams API.
/// * `OffscreenCanvas`   — GPU-accelerated 2D canvas outside the main thread.
/// * `Blob` / `Response` — standard fetch/stream helpers.

/**
 * Compress raw bytes losslessly using the browser's native `CompressionStream` (gzip).
 *
 * `CompressionStream('gzip')` uses the browser's native DEFLATE implementation
 * (usually zlib or equivalent). This is the fastest JS-based lossless option
 * but typically gives slightly worse ratios than Brotli.
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
export async function js_compress_lossless(data) {
    try {
        const stream = new Response(data).body.pipeThrough(new CompressionStream('gzip'));
        const compressed = await new Response(stream).arrayBuffer();
        return new Uint8Array(compressed);
    } catch (err) {
        throw new Error(`Browser JS lossless compression failed: ${err.message}`);
    }
}

/**
 * Encode RGBA data as JPEG using an OffscreenCanvas.
 *
 * Pipeline:
 * 1. Create an `OffscreenCanvas` (same as HTMLCanvasElement but usable in Workers).
 * 2. Draw the raw RGBA pixels via `putImageData()`.
 * 3. Export as JPEG blob via `convertToBlob({ type: 'image/jpeg', quality })`.
 *
 * The actual encoding happens inside the browser engine (usually Skia + libjpeg-turbo).
 * @param {Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {number} quality 0-100
 * @returns {Promise<Uint8Array>}
 */
export async function js_compress_lossy(rgba, width, height, quality) {
    try {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error('Could not get 2d context from OffscreenCanvas');
        }
        const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
        ctx.putImageData(imageData, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: quality / 100 });
        return new Uint8Array(await blob.arrayBuffer());
    } catch (err) {
        throw new Error(`Browser JS JPEG compression failed: ${err.message}`);
    }
}

/**
 * Encode RGBA data as PNG using an OffscreenCanvas.
 * @param {Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @returns {Promise<Uint8Array>}
 */
export async function js_compress_png(rgba, width, height) {
    try {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error('Could not get 2d context from OffscreenCanvas');
        }
        const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
        ctx.putImageData(imageData, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        return new Uint8Array(await blob.arrayBuffer());
    } catch (err) {
        throw new Error(`Browser JS PNG compression failed: ${err.message}`);
    }
}

// ---------------------------------------------------------------------------
// [Pure JS] — Compression functions using third-party libraries loaded via CDN.
//
/// These use `pako` (zlib/deflate) and `jpeg-js` loaded dynamically from
/// `https://esm.sh/`. They work in any JavaScript runtime that supports
/// dynamic `import()`, but do not rely on browser-specific APIs.
// ---------------------------------------------------------------------------

let pakoCache = null;
let jpegCache = null;

/**
 * Lazy-load the pako library (zlib/deflate in pure JS).
 */
async function getPako() {
    if (!pakoCache) {
        try {
            pakoCache = await import('https://esm.sh/pako@2.1.0');
        } catch (err) {
            throw new Error(`Failed to load pako library: ${err.message}`);
        }
    }
    return pakoCache;
}

/**
 * Lazy-load the jpeg-js library (pure-JS JPEG encoder).
 */
async function getJpeg() {
    if (!jpegCache) {
        try {
            jpegCache = await import('https://esm.sh/jpeg-js@0.4.4');
        } catch (err) {
            throw new Error(`Failed to load jpeg-js library: ${err.message}`);
        }
    }
    return jpegCache;
}

/**
 * Compress raw bytes losslessly using pako (zlib/deflate).
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
export async function purejs_compress_lossless(data) {
    const pako = await getPako();
    try {
        const compressed = pako.default.deflate(data);
        return compressed;
    } catch (err) {
        throw new Error(`Pure JS lossless compression failed: ${err.message}`);
    }
}

/**
 * Encode RGBA data as JPEG using jpeg-js.
 * @param {Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {number} quality 0-100
 * @returns {Promise<Uint8Array>}
 */
export async function purejs_compress_lossy(rgba, width, height, quality) {
    const jpeg = await getJpeg();
    try {
        const result = jpeg.encode({ data: rgba, width, height }, quality);
        return new Uint8Array(result.data);
    } catch (err) {
        throw new Error(`Pure JS JPEG compression failed: ${err.message}`);
    }
}

// ---------------------------------------------------------------------------
// [Pure JS] — Minimal PNG encoder (no external library).
// ---------------------------------------------------------------------------

// Precomputed CRC32 table for PNG chunks
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC32_TABLE[i] = c;
}

function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
        crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function writeUint32(buf, offset, value) {
    buf[offset] = (value >>> 24) & 0xFF;
    buf[offset + 1] = (value >>> 16) & 0xFF;
    buf[offset + 2] = (value >>> 8) & 0xFF;
    buf[offset + 3] = value & 0xFF;
}

function makePngChunk(type, data) {
    const typeBytes = new TextEncoder().encode(type);
    const chunk = new Uint8Array(4 + 4 + data.length + 4);
    writeUint32(chunk, 0, data.length);
    chunk.set(typeBytes, 4);
    chunk.set(data, 8);
    const crc = crc32(chunk.subarray(4, 8 + data.length));
    writeUint32(chunk, 8 + data.length, crc);
    return chunk;
}

/**
 * Encode RGBA data as PNG using a hand-rolled encoder + pako for DEFLATE.
 * @param {Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @returns {Promise<Uint8Array>}
 */
export async function purejs_compress_png(rgba, width, height) {
    const pako = await getPako();
    try {
        // PNG signature
        const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

        // IHDR chunk: width, height, bit depth, color type, compression, filter, interlace
        const ihdrData = new Uint8Array(13);
        writeUint32(ihdrData, 0, width);
        writeUint32(ihdrData, 4, height);
        ihdrData[8] = 8;   // bit depth
        ihdrData[9] = 6;   // color type: RGBA
        ihdrData[10] = 0;  // compression: deflate
        ihdrData[11] = 0;  // filter method: adaptive
        ihdrData[12] = 0;  // interlace: none
        const ihdrChunk = makePngChunk('IHDR', ihdrData);

        // Build raw image data with filter bytes (filter 0 = none per scanline)
        const rowSize = width * 4;
        const imgData = new Uint8Array(height * (rowSize + 1));
        for (let y = 0; y < height; y++) {
            imgData[y * (rowSize + 1)] = 0; // filter byte: no filtering
            const srcStart = y * rowSize;
            const dstStart = y * (rowSize + 1) + 1;
            imgData.set(rgba.subarray(srcStart, srcStart + rowSize), dstStart);
        }

        // Compress with pako
        const compressed = pako.default.deflate(imgData);

        // IDAT chunk
        const idatChunk = makePngChunk('IDAT', compressed);

        // IEND chunk
        const iendChunk = makePngChunk('IEND', new Uint8Array(0));

        // Combine everything
        const totalSize = signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length;
        const result = new Uint8Array(totalSize);
        let offset = 0;
        result.set(signature, offset); offset += signature.length;
        result.set(ihdrChunk, offset); offset += ihdrChunk.length;
        result.set(idatChunk, offset); offset += idatChunk.length;
        result.set(iendChunk, offset);

        return result;
    } catch (err) {
        throw new Error(`Pure JS PNG compression failed: ${err.message}`);
    }
}
