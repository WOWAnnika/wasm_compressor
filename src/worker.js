/// [WASM] + [Browser JS] + [Pure JS] — Web Worker that orchestrates compression.
///
/// The worker receives commands from the main thread (app.js), runs all three
/// compression paths in parallel, measures timing, and returns the results.
///
/// Memory safety note: wasm-bindgen shares WASM memory with JS as a single
/// ArrayBuffer. When Rust returns a Vec<u8>, JS gets a Uint8Array pointing
/// into that shared buffer. If WASM grows its memory later, the old view
/// becomes invalid. That is why we call `.slice(8)` to make an explicit copy
/// of the RGBA data after decoding.

/// [WASM] — Import the compiled Rust/WASM module (auto-generated glue).
import init, {
    compress_data,
    decompress_data,
    compress_data_lossy,
    compress_data_png,
    compress_rgba_to_jpeg,
    compress_rgba_to_png,
    analyze_dng,
    decode_dng_to_rgba
} from '../pkg/wasm_compressor.js';

/// [Browser JS] + [Pure JS] — Import JS-based compression functions.
import {
    js_compress_lossless,
    js_compress_lossy,
    js_compress_png,
    purejs_compress_lossless,
    purejs_compress_lossy,
    purejs_compress_png
} from './js_compressor.js';

let wasmInitialized = false;

/**
 * Ensure the WASM module is loaded exactly once.
 */
async function ensureInit() {
    if (!wasmInitialized) {
        try {
            await init();
            wasmInitialized = true;
        } catch (err) {
            throw new Error(`WASM initialization failed: ${err.message}`);
        }
    }
}

/**
 * Calculate mean, standard deviation, min and max from an array of timings.
 */
function calcStats(times) {
    const n = times.length;
    const mean = times.reduce((a, b) => a + b, 0) / n;
    // When n=1 there is no variance
    const stdDev = n > 1
        ? Math.sqrt(times.reduce((sum, t) => sum + (t - mean) ** 2, 0) / (n - 1))
        : 0;
    const min = Math.min(...times);
    const max = Math.max(...times);
    return { mean, stdDev, min, max, runs: times };
}

/**
 * Attach timing statistics to a base result object.
 */
function wrapResult(base, stats) {
    return {
        ...base,
        timeMs: stats.mean,
        stats: {
            stdDev: stats.stdDev,
            min: stats.min,
            max: stats.max,
            runs: stats.runs
        }
    };
}

// ---------------------------------------------------------------------------
// Main message handler
// ---------------------------------------------------------------------------

self.onmessage = async (event) => {
    const { id, type, data, quality, includePureJs, repeatCount } = event.data;
    const repeats = Math.max(1, repeatCount || 1);

    try {
        await ensureInit();
        const fileData = new Uint8Array(data);

        if (type === 'compress_lossless') {
            const brotliQuality = event.data.brotliQuality || 6;
            console.log(`[Worker] [${id}] Starter lossless (${repeats} gentagelser)...`);
            console.log(`[Worker] [${id}] Original: ${fileData.length} bytes`);

            const wasmTimes = [];
            let wasmCompressed = null;
            const pjTimes = [];
            let pjCompressed = null;
            const bjTimes = [];
            let bjCompressed = null;

            for (let i = 0; i < repeats; i++) {
                // [WASM] Brotli compression
                let start = performance.now();
                wasmCompressed = compress_data(fileData, brotliQuality);
                wasmTimes.push(performance.now() - start);

                // [Pure JS] Pako deflate
                if (includePureJs) {
                    start = performance.now();
                    pjCompressed = await purejs_compress_lossless(fileData);
                    pjTimes.push(performance.now() - start);
                }

                // [Browser JS] Native gzip
                start = performance.now();
                bjCompressed = await js_compress_lossless(fileData);
                bjTimes.push(performance.now() - start);

                if (repeats > 1) {
                    self.postMessage({ id, type: 'progress', current: i + 1, total: repeats });
                }
            }

            // Verify decompression (only from last run)
            const decompressedData = decompress_data(wasmCompressed);
            console.log(`[Worker] [${id}] Dekomprimeret: ${decompressedData.length} B, identisk=${decompressedData.length === fileData.length}`);

            const wasmStats = calcStats(wasmTimes);
            const bjStats = calcStats(bjTimes);

            const result = {
                id,
                type: 'compress_lossless',
                success: true,
                originalSize: fileData.length,
                wasm: wrapResult({
                    compressedSize: wasmCompressed.length,
                    compressedData: wasmCompressed
                }, wasmStats),
                pureJs: includePureJs ? wrapResult({
                    compressedSize: pjCompressed.length,
                    compressedData: pjCompressed
                }, calcStats(pjTimes)) : null,
                browserJs: wrapResult({
                    compressedSize: bjCompressed.length,
                    compressedData: bjCompressed
                }, bjStats)
            };

            console.log(`[Worker] [${id}] Færdig: WASM gns. ${Math.round(wasmStats.mean)} ms ± ${Math.round(wasmStats.stdDev)} ms`);
            self.postMessage(result);
        }
        else if (type === 'compress_lossy') {
            console.log(`[Worker] [${id}] Starter JPEG (${repeats} gentagelser)...`);

            // [WASM] Analyse DNG structure for debugging
            const analysis = analyze_dng(fileData);
            console.log(`[Worker] [${id}] DNG Analyse:\n` + analysis);

            // [WASM] Decode DNG to RGBA (once)
            const decodeStart = performance.now();
            const decoded = decode_dng_to_rgba(fileData);
            const decodeEnd = performance.now();
            const decodeTimeMs = decodeEnd - decodeStart;
            const width = new DataView(decoded.buffer, decoded.byteOffset).getUint32(0, true);
            const height = new DataView(decoded.buffer, decoded.byteOffset).getUint32(4, true);
            // IMPORTANT: Copy RGBA out of WASM memory. See header comment for why.
            const rgba = new Uint8Array(decoded.slice(8));
            console.log(`[Worker] [${id}] Dekodet til ${width}x${height} RGBA (${rgba.length} bytes) på ${Math.round(decodeTimeMs)} ms`);

            const wasmTimes = [];
            let wasmCompressed = null;
            const pjTimes = [];
            let pjCompressed = null;
            const bjTimes = [];
            let bjCompressed = null;

            for (let i = 0; i < repeats; i++) {
                // [WASM] JPEG via image crate
                let start = performance.now();
                wasmCompressed = compress_rgba_to_jpeg(rgba, width, height, quality);
                wasmTimes.push(performance.now() - start);

                // [Pure JS] JPEG via jpeg-js
                if (includePureJs) {
                    start = performance.now();
                    pjCompressed = await purejs_compress_lossy(rgba, width, height, quality);
                    pjTimes.push(performance.now() - start);
                }

                // [Browser JS] JPEG via OffscreenCanvas
                start = performance.now();
                bjCompressed = await js_compress_lossy(rgba, width, height, quality);
                bjTimes.push(performance.now() - start);

                if (repeats > 1) {
                    self.postMessage({ id, type: 'progress', current: i + 1, total: repeats });
                }
            }

            const wasmStats = calcStats(wasmTimes);
            const bjStats = calcStats(bjTimes);

            const result = {
                id,
                type: 'compress_lossy',
                success: true,
                originalSize: fileData.length,
                decodeTimeMs: decodeTimeMs,
                decodedRgbaSize: rgba.length,
                wasm: wrapResult({
                    compressedSize: wasmCompressed.length,
                    compressedData: wasmCompressed
                }, wasmStats),
                pureJs: includePureJs ? wrapResult({
                    compressedSize: pjCompressed.length,
                    compressedData: pjCompressed
                }, calcStats(pjTimes)) : null,
                browserJs: wrapResult({
                    compressedSize: bjCompressed.length,
                    compressedData: bjCompressed
                }, bjStats)
            };

            console.log(`[Worker] [${id}] Færdig: WASM gns. ${Math.round(wasmStats.mean)} ms ± ${Math.round(wasmStats.stdDev)} ms`);
            self.postMessage(result);
        }
        else if (type === 'compress_png') {
            console.log(`[Worker] [${id}] Starter PNG (${repeats} gentagelser)...`);

            // [WASM] Analyse DNG structure for debugging
            const analysis = analyze_dng(fileData);
            console.log(`[Worker] [${id}] DNG Analyse:\n` + analysis);

            // [WASM] Decode DNG to RGBA (once)
            const decodeStart = performance.now();
            const decoded = decode_dng_to_rgba(fileData);
            const decodeEnd = performance.now();
            const decodeTimeMs = decodeEnd - decodeStart;
            const width = new DataView(decoded.buffer, decoded.byteOffset).getUint32(0, true);
            const height = new DataView(decoded.buffer, decoded.byteOffset).getUint32(4, true);
            // IMPORTANT: Copy RGBA out of WASM memory. See header comment for why.
            const rgba = new Uint8Array(decoded.slice(8));
            console.log(`[Worker] [${id}] Dekodet til ${width}x${height} RGBA (${rgba.length} bytes) på ${Math.round(decodeTimeMs)} ms`);

            const wasmTimes = [];
            let wasmCompressed = null;
            const pjTimes = [];
            let pjCompressed = null;
            const bjTimes = [];
            let bjCompressed = null;

            for (let i = 0; i < repeats; i++) {
                // [WASM] PNG via image crate
                let start = performance.now();
                wasmCompressed = compress_rgba_to_png(rgba, width, height);
                wasmTimes.push(performance.now() - start);

                // [Pure JS] PNG via hand-rolled encoder + pako
                if (includePureJs) {
                    start = performance.now();
                    pjCompressed = await purejs_compress_png(rgba, width, height);
                    pjTimes.push(performance.now() - start);
                }

                // [Browser JS] PNG via OffscreenCanvas
                start = performance.now();
                bjCompressed = await js_compress_png(rgba, width, height);
                bjTimes.push(performance.now() - start);

                if (repeats > 1) {
                    self.postMessage({ id, type: 'progress', current: i + 1, total: repeats });
                }
            }

            const wasmStats = calcStats(wasmTimes);
            const bjStats = calcStats(bjTimes);

            const result = {
                id,
                type: 'compress_png',
                success: true,
                originalSize: fileData.length,
                decodeTimeMs: decodeTimeMs,
                decodedRgbaSize: rgba.length,
                wasm: wrapResult({
                    compressedSize: wasmCompressed.length,
                    compressedData: wasmCompressed
                }, wasmStats),
                pureJs: includePureJs ? wrapResult({
                    compressedSize: pjCompressed.length,
                    compressedData: pjCompressed
                }, calcStats(pjTimes)) : null,
                browserJs: wrapResult({
                    compressedSize: bjCompressed.length,
                    compressedData: bjCompressed
                }, bjStats)
            };

            console.log(`[Worker] [${id}] Færdig: WASM gns. ${Math.round(wasmStats.mean)} ms ± ${Math.round(wasmStats.stdDev)} ms`);
            self.postMessage(result);
        }
        else {
            self.postMessage({ id, type, success: false, error: `Ukendt kommando: ${type}` });
        }

    } catch (error) {
        console.error('[Worker] Fejl:', error);
        self.postMessage({ id, type, success: false, error: error.message });
    }
};
