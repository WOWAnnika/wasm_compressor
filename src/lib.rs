/// [WASM] — Public API exposed to JavaScript via `wasm-bindgen`.
///
/// This crate is compiled to WebAssembly with `wasm-pack`.
/// It bridges the Rust compression / encoding logic to the browser.
///
/// Used crates:
/// * `wasm-bindgen` — FFI bridge between Rust and JS.
/// * `brotli`       — Brotli compression/decompression.
/// * `byteorder`    — Portable little-/big-endian parsing.
/// * `image`        — Image decode/encode (TIFF, JPEG, PNG).
///
/// DNG pipeline (used in lossy / PNG modes):
/// 1. `analyze_dng(data)`     → scans TIFF IFDs and logs debug info.
/// 2. `decode_dng_to_rgba(data)` → finds the largest decodable subimage
///    (typically a JPEG preview inside the DNG) and returns it as RGBA bytes.
/// 3. `compress_rgba_to_jpeg/png(rgba, w, h, q)` → re-encodes RGBA to the
///    target format using the `image` crate.
use wasm_bindgen::prelude::*;

mod compression;
mod dng;
mod encode;
mod error;

use compression::{compress_data as rust_compress, decompress_data as rust_decompress};
use dng::analyze_dng as rust_analyze;
use encode::{
    compress_data_lossy as rust_lossy, compress_data_png as rust_png,
    compress_rgba_to_jpeg as rust_rgba_jpeg, compress_rgba_to_png as rust_rgba_png,
    decode_dng_to_rgba as rust_decode_rgba,
};

/// Lossless Brotli compression (bit-for-bit identical after decompression).
///
/// `quality`: 1-11 (1 = fastest, 11 = best compression).
#[wasm_bindgen]
pub fn compress_data(data: &[u8], quality: u32) -> Vec<u8> {
    // In-memory Vec writes are effectively infallible, so we unwrap to keep
    // the simple return signature that JS expects.
    rust_compress(data, quality).unwrap()
}

/// Lossless Brotli decompression.
#[wasm_bindgen]
pub fn decompress_data(data: &[u8]) -> Result<Vec<u8>, JsValue> {
    rust_decompress(data).map_err(|e| e.into())
}

/// Analyse a DNG/TIFF file and return detailed debug info as a string.
#[wasm_bindgen]
pub fn analyze_dng(data: &[u8]) -> String {
    match rust_analyze(data) {
        Ok(log) => log,
        Err(e) => format!("Analyse fejlede: {}", e),
    }
}

/// Lossy JPEG compression with user-controlled quality (1-100).
#[wasm_bindgen]
pub fn compress_data_lossy(data: &[u8], quality: u8) -> Result<Vec<u8>, JsValue> {
    rust_lossy(data, quality).map_err(|e| e.into())
}

/// PNG compression in full resolution.
#[wasm_bindgen]
pub fn compress_data_png(data: &[u8]) -> Result<Vec<u8>, JsValue> {
    rust_png(data).map_err(|e| e.into())
}

/// Lossy JPEG compression from already-decoded RGBA data.
#[wasm_bindgen]
pub fn compress_rgba_to_jpeg(rgba: &[u8], width: u32, height: u32, quality: u8) -> Result<Vec<u8>, JsValue> {
    rust_rgba_jpeg(rgba, width, height, quality).map_err(|e| e.into())
}

/// PNG compression from already-decoded RGBA data.
#[wasm_bindgen]
pub fn compress_rgba_to_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, JsValue> {
    rust_rgba_png(rgba, width, height).map_err(|e| e.into())
}

/// Decode DNG/TIFF to raw RGBA bytes.
///
/// First 8 bytes: `[width: u32le, height: u32le]`. Remainder is RGBA data.
#[wasm_bindgen]
pub fn decode_dng_to_rgba(data: &[u8]) -> Result<Vec<u8>, JsValue> {
    rust_decode_rgba(data).map_err(|e| e.into())
}
