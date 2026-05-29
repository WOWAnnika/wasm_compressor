/// [Pure Rust] — Image encoding (JPEG / PNG) and RGBA decoding helpers.
///
/// This module handles the final step of the pipeline: converting decoded
/// image data (DynamicImage or raw RGBA bytes) into compressed formats.
///
/// Uses the `image` crate for raster operations. `DynamicImage` is an enum
/// that wraps various image formats (Rgba8, Rgb8, L8, etc.).
use image::{DynamicImage, ExtendedColorType, GenericImageView, ImageEncoder, RgbaImage};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use std::io::Cursor;

use crate::dng::decode_largest_subimage;
use crate::error::CompressorError;

/// Lossy JPEG compression from a DNG/TIFF file with user-controlled quality (1-100).
///
/// Pipeline:
/// 1. Decode the largest subimage from the DNG/TIFF (or fall back to direct load).
/// 2. Convert to RGB8 (JPEG does not support alpha).
/// 3. Encode via `JpegEncoder` from the `image` crate.
pub fn compress_data_lossy(data: &[u8], quality: u8) -> Result<Vec<u8>, CompressorError> {
    let img = decode_largest_subimage(data)
        .or_else(|_| {
            image::load_from_memory(data)
                .or_else(|_| image::load_from_memory_with_format(data, image::ImageFormat::Tiff))
                .map_err(CompressorError::from)
        })?;

    let (width, height) = img.dimensions();
    let rgb = img.to_rgb8();

    let mut buf = Vec::new();
    let mut cursor = Cursor::new(&mut buf);
    let encoder = JpegEncoder::new_with_quality(&mut cursor, quality);
    encoder
        .write_image(&rgb, width, height, ExtendedColorType::Rgb8)
        .map_err(CompressorError::from)?;

    Ok(buf)
}

/// PNG compression in full resolution (visually lossless, but not a raw file).
pub fn compress_data_png(data: &[u8]) -> Result<Vec<u8>, CompressorError> {
    let img = decode_largest_subimage(data)
        .or_else(|_| {
            image::load_from_memory(data)
                .or_else(|_| image::load_from_memory_with_format(data, image::ImageFormat::Tiff))
                .map_err(CompressorError::from)
        })?;

    let (width, height) = img.dimensions();
    let rgba = img.to_rgba8();

    let mut buf = Vec::new();
    let mut cursor = Cursor::new(&mut buf);
    let encoder = PngEncoder::new(&mut cursor);
    encoder
        .write_image(&rgba, width, height, ExtendedColorType::Rgba8)
        .map_err(CompressorError::from)?;

    Ok(buf)
}

/// Lossy JPEG compression from already-decoded RGBA data (no DNG decoding).
pub fn compress_rgba_to_jpeg(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
) -> Result<Vec<u8>, CompressorError> {
    let img = RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or(CompressorError::InvalidDimensions)?;

    // JPEG does not support alpha — convert to RGB8.
    let rgb = DynamicImage::ImageRgba8(img).to_rgb8();

    let mut buf = Vec::new();
    let mut cursor = Cursor::new(&mut buf);
    let encoder = JpegEncoder::new_with_quality(&mut cursor, quality);
    encoder
        .write_image(&rgb, width, height, ExtendedColorType::Rgb8)
        .map_err(CompressorError::from)?;

    Ok(buf)
}

/// PNG compression from already-decoded RGBA data (no DNG decoding).
pub fn compress_rgba_to_png(
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Result<Vec<u8>, CompressorError> {
    // Validate dimensions by attempting to construct an RgbaImage.
    let img = RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or(CompressorError::InvalidDimensions)?;

    let mut buf = Vec::new();
    let mut cursor = Cursor::new(&mut buf);
    let encoder = PngEncoder::new(&mut cursor);
    encoder
        .write_image(img.as_raw(), width, height, ExtendedColorType::Rgba8)
        .map_err(CompressorError::from)?;

    Ok(buf)
}

/// Decode DNG/TIFF to raw RGBA bytes.
///
/// Pipeline:
/// 1. Decode the largest subimage (typically a JPEG preview inside the DNG).
/// 2. Convert to RGBA8 (4 bytes per pixel: Red, Green, Blue, Alpha).
/// 3. Prepend width and height as little-endian u32 values.
///
/// Returns `Vec<u8>` where the first 8 bytes are `[width: u32le, height: u32le]`
/// and the remainder is RGBA pixel data.
///
/// Why RGBA? It is the common denominator format that all our encoders
/// (WASM JPEG, WASM PNG, Browser JS Canvas, Pure JS jpeg-js) accept.
pub fn decode_dng_to_rgba(data: &[u8]) -> Result<Vec<u8>, CompressorError> {
    let img = decode_largest_subimage(data)
        .or_else(|_| {
            image::load_from_memory(data)
                .or_else(|_| image::load_from_memory_with_format(data, image::ImageFormat::Tiff))
                .map_err(CompressorError::from)
        })?;

    let (width, height) = img.dimensions();
    let rgba = img.to_rgba8();

    let mut result = Vec::with_capacity(8 + rgba.len());
    result.extend_from_slice(&(width as u32).to_le_bytes());
    result.extend_from_slice(&(height as u32).to_le_bytes());
    result.extend_from_slice(&rgba);
    Ok(result)
}
