/// [Pure Rust] — Lossless Brotli compression and decompression.
///
/// Brotli is a general-purpose lossless compression algorithm developed by
/// Google. It typically achieves better compression ratios than gzip/deflate
/// at the cost of slower encoding speed.
///
/// Uses the `brotli` crate (Rust implementation of the Brotli algorithm).
use std::io::{Read, Write};

use crate::error::CompressorError;

/// Lossless Brotli compression (bit-for-bit identical after decompression).
///
/// * `data`   — raw bytes to compress.
/// * `quality`— Brotli quality 1-11 (1 = fastest, 11 = best compression).
///
/// Internally uses `brotli::CompressorWriter` with a 4 MB window (lgwin=22).
/// The window size (lgwin=22 → 2^22 = 4 MB) determines how far back the
/// compressor looks for repeating patterns. Larger windows = better ratio
/// but more memory usage.
///
/// Clamps `quality` to the valid 1..11 range automatically.
pub fn compress_data(data: &[u8], quality: u32) -> Result<Vec<u8>, CompressorError> {
    let q = quality.clamp(1, 11);
    let mut compressed = Vec::new();
    {
        // 4096 byte buffer, quality q, 4 MB window
        let mut encoder = brotli::CompressorWriter::new(&mut compressed, 4096, q, 22);
        encoder.write_all(data)?;
        encoder.flush()?;
        // encoder is dropped here, ensuring all data is flushed
    }
    Ok(compressed)
}

/// Lossless Brotli decompression.
///
/// * `data` — compressed Brotli bytes.
pub fn decompress_data(data: &[u8]) -> Result<Vec<u8>, CompressorError> {
    let mut decoder = brotli::Decompressor::new(data, 4096);
    let mut buf = Vec::new();
    decoder
        .read_to_end(&mut buf)
        .map_err(|e| CompressorError::Decompress(e.to_string()))?;
    Ok(buf)
}
