/// [Pure Rust] — TIFF / DNG IFD parsing and subimage decoding.
///
/// TIFF = Tagged Image File Format, a flexible container that can hold multiple
/// images (resolutions), each described by an IFD (Image File Directory).
/// DNG = Digital Negative, Adobe's raw format; in practice a TIFF with extra tags.
///
/// Uses the `byteorder` crate for portable endian handling and the `image`
/// crate for actual raster decode (JPEG-in-TIFF, LZW, deflate, etc.).
use byteorder::{BigEndian, ByteOrder, LittleEndian};
use image::GenericImageView;

use crate::error::CompressorError;

// ---------------------------------------------------------------------------
// IFD helpers
// ---------------------------------------------------------------------------

/// Parse a single 12-byte IFD entry.
///
/// An IFD (Image File Directory) is a "folder" inside a TIFF file that
/// describes one image via a list of 12-byte entries. Each entry has:
///   Tag    → what property (e.g. width, compression)
///   Type   → data type (SHORT=3, LONG=4)
///   Count  → how many values
///   Value  → the value itself (if ≤4 bytes) or an offset to the data
///
/// Returns (tag, type_id, count, value_offset).
fn parse_ifd_entry(data: &[u8], entry_offset: usize, little_endian: bool) -> (u16, u16, u32, u32) {
    let tag = read_u16(data, entry_offset, little_endian);
    let type_id = read_u16(data, entry_offset + 2, little_endian);
    let count = read_u32(data, entry_offset + 4, little_endian);
    let value_offset = read_u32(data, entry_offset + 8, little_endian);
    (tag, type_id, count, value_offset)
}

/// Safely read the number of entries in an IFD.
fn get_ifd_num_entries(data: &[u8], offset: u64, little_endian: bool) -> Option<u16> {
    if (offset + 2) as usize > data.len() {
        return None;
    }
    Some(read_u16(data, offset as usize, little_endian))
}

// ---------------------------------------------------------------------------
// SubIFD discovery
// ---------------------------------------------------------------------------

/// Find all SubIFD offsets linked from a given IFD (tag 330).
fn find_subifd_offsets(data: &[u8], ifd_offset: u64, little_endian: bool) -> Vec<u64> {
    let mut offsets = Vec::new();
    let Some(num_entries) = get_ifd_num_entries(data, ifd_offset, little_endian) else {
        return offsets;
    };

    for i in 0..num_entries {
        let entry_offset = (ifd_offset + 2 + (i as u64) * 12) as usize;
        if entry_offset + 12 > data.len() {
            break;
        }
        let (tag, type_id, count, value_offset) = parse_ifd_entry(data, entry_offset, little_endian);

        if tag == 330 {
            // SubIFDs
            if type_id == 4 {
                // LONG
                if count == 1 {
                    offsets.push(value_offset as u64);
                } else {
                    for j in 0..count {
                        let off = value_offset as u64 + (j as u64) * 4;
                        if (off + 4) as usize <= data.len() {
                            let suboff = read_u32(data, off as usize, little_endian);
                            offsets.push(suboff as u64);
                        }
                    }
                }
            }
        }
    }
    offsets
}

// ---------------------------------------------------------------------------
// IFD metadata extraction
// ---------------------------------------------------------------------------

/// Extract width, height, compression and photometric interpretation from an IFD.
fn get_ifd_info(data: &[u8], offset: u64, little_endian: bool) -> Option<(u32, u32, u16, u16)> {
    let num_entries = get_ifd_num_entries(data, offset, little_endian)?;

    let mut width = None;
    let mut height = None;
    let mut compression = None;
    let mut photo = None;

    for i in 0..num_entries {
        let entry_offset = (offset + 2 + (i as u64) * 12) as usize;
        if entry_offset + 12 > data.len() {
            break;
        }
        let (tag, type_id, _count, value_offset) = parse_ifd_entry(data, entry_offset, little_endian);

        let actual_value = if type_id == 3 {
            value_offset & 0xFFFF
        } else if type_id == 4 {
            value_offset
        } else {
            continue;
        };

        match tag {
            256 => width = Some(actual_value),
            257 => height = Some(actual_value),
            259 => compression = Some(actual_value as u16),
            262 => photo = Some(actual_value as u16),
            _ => {}
        }
    }

    match (width, height, compression, photo) {
        (Some(w), Some(h), Some(c), Some(p)) => Some((w, h, c, p)),
        _ => None,
    }
}

/// Recursively walk all IFDs and SubIFDs, collecting metadata for every image.
fn find_all_subimages(data: &[u8]) -> Result<Vec<(u64, u32, u32, u16, u16)>, CompressorError> {
    let mut images = Vec::new();

    if data.len() < 8 {
        return Ok(images);
    }

    let little_endian = data[0..2] == [0x49, 0x49];
    let magic = read_u16(data, 2, little_endian);
    if magic != 42 {
        return Ok(images);
    }

    let ifd_offset = read_u32(data, 4, little_endian) as u64;

    let mut current_ifd = ifd_offset;
    while current_ifd != 0 {
        if let Some((w, h, c, p)) = get_ifd_info(data, current_ifd, little_endian) {
            images.push((current_ifd, w, h, c, p));
        }

        let subifds = find_subifd_offsets(data, current_ifd, little_endian);
        for suboff in subifds {
            if let Some((w, h, c, p)) = get_ifd_info(data, suboff, little_endian) {
                images.push((suboff, w, h, c, p));
            }
        }

        let Some(num_entries) = get_ifd_num_entries(data, current_ifd, little_endian) else {
            break;
        };
        let next_offset_pos = (current_ifd + 2 + (num_entries as u64) * 12) as usize;
        if next_offset_pos + 4 > data.len() {
            break;
        }
        current_ifd = read_u32(data, next_offset_pos, little_endian) as u64;
    }

    Ok(images)
}

// ---------------------------------------------------------------------------
// Human-readable names
// ---------------------------------------------------------------------------

fn photo_interp_name(photo: u16) -> &'static str {
    match photo {
        1 => "Gray/BlackIsZero",
        2 => "RGB",
        3 => "Palette",
        4 => "TransparencyMask",
        5 => "CMYK",
        6 => "YCbCr",
        8 => "CIELab",
        32803 => "CFA (Bayer)",
        34892 => "LinearRaw",
        _ => "Unknown",
    }
}

fn compression_name(comp: u16) -> &'static str {
    match comp {
        1 => "None",
        2 => "CCITT RLE",
        3 => "Fax3",
        4 => "Fax4",
        5 => "LZW",
        6 => "JPEG old",
        7 => "JPEG",
        8 => "Deflate (Adobe)",
        32946 => "Deflate",
        52546 => "JPEG XL / Proprietary",
        _ => "Unknown",
    }
}

// ---------------------------------------------------------------------------
// Tag reading helpers
// ---------------------------------------------------------------------------

/// Read the values of a specific TIFF tag from an IFD.
/// Returns `None` if the tag is absent or uses an unsupported type.
fn read_ifd_tag_value(data: &[u8], ifd_offset: u64, little_endian: bool, target_tag: u16) -> Option<Vec<u32>> {
    let num_entries = get_ifd_num_entries(data, ifd_offset, little_endian)?;

    for i in 0..num_entries {
        let entry_offset = (ifd_offset + 2 + (i as u64) * 12) as usize;
        if entry_offset + 12 > data.len() {
            break;
        }
        let (tag, type_id, count, value_offset) = parse_ifd_entry(data, entry_offset, little_endian);

        if tag == target_tag {
            let mut values = Vec::new();
            if type_id == 3 {
                // SHORT
                if count == 1 {
                    values.push((value_offset & 0xFFFF) as u32);
                } else {
                    let offset = value_offset as u64;
                    for j in 0..count {
                        let off = offset + (j as u64) * 2;
                        if (off + 2) as usize <= data.len() {
                            values.push(read_u16(data, off as usize, little_endian) as u32);
                        }
                    }
                }
            } else if type_id == 4 {
                // LONG
                if count == 1 {
                    values.push(value_offset);
                } else {
                    let offset = value_offset as u64;
                    for j in 0..count {
                        let off = offset + (j as u64) * 4;
                        if (off + 4) as usize <= data.len() {
                            values.push(read_u32(data, off as usize, little_endian));
                        }
                    }
                }
            }
            return Some(values);
        }
    }
    None
}

// ---------------------------------------------------------------------------
// JPEG extraction from TIFF strips
// ---------------------------------------------------------------------------

/// Extract raw JPEG bytes from a subIFD that uses compression=7 (JPEG).
/// DNG/TIFF stores JPEG-compressed data in strips; we concatenate all strips.
fn extract_jpeg_from_ifd(data: &[u8], ifd_offset: u64, little_endian: bool) -> Result<Vec<u8>, CompressorError> {
    let strip_offsets = read_ifd_tag_value(data, ifd_offset, little_endian, 273)
        .ok_or(CompressorError::MissingTag("StripOffsets (273)"))?;
    let strip_byte_counts = read_ifd_tag_value(data, ifd_offset, little_endian, 279)
        .ok_or(CompressorError::MissingTag("StripByteCounts (279)"))?;

    if strip_offsets.len() != strip_byte_counts.len() {
        return Err(CompressorError::StripMismatch {
            offsets: strip_offsets.len(),
            counts: strip_byte_counts.len(),
        });
    }

    let mut jpeg_bytes = Vec::new();
    for (offset, count) in strip_offsets.iter().zip(strip_byte_counts.iter()) {
        let start = *offset as usize;
        let end = start + (*count as usize);
        if end > data.len() {
            return Err(CompressorError::OutOfBounds);
        }
        jpeg_bytes.extend_from_slice(&data[start..end]);
    }

    Ok(jpeg_bytes)
}

// ---------------------------------------------------------------------------
// Decode helpers
// ---------------------------------------------------------------------------

/// Try to decode a specific subimage by rewriting the TIFF header to point at it.
fn try_decode_subimage(data: &[u8], offset: u64, little_endian: bool) -> Result<image::DynamicImage, CompressorError> {
    let mut modified = data.to_vec();
    let offset_bytes = if little_endian {
        (offset as u32).to_le_bytes()
    } else {
        (offset as u32).to_be_bytes()
    };
    modified[4..8].copy_from_slice(&offset_bytes);

    image::load_from_memory(&modified)
        .or_else(|_| image::load_from_memory_with_format(&modified, image::ImageFormat::Tiff))
        .map_err(CompressorError::from)
}

/// Decode the largest decodable subimage from a DNG/TIFF file.
///
/// Preference order:
/// 1. JPEG-compressed subimages (compression=7) via raw JPEG extraction.
/// 2. Other decodable compressions via TIFF header rewriting.
pub fn decode_largest_subimage(data: &[u8]) -> Result<image::DynamicImage, CompressorError> {
    let little_endian = data.len() >= 2 && data[0..2] == [0x49, 0x49];
    let images = find_all_subimages(data)?;

    if images.is_empty() {
        return Err(CompressorError::Decompress("No subimages found".to_string()));
    }

    let mut sorted = images;
    sorted.sort_by(|a, b| {
        let area_a = (a.1 as u64) * (a.2 as u64);
        let area_b = (b.1 as u64) * (b.2 as u64);
        area_b.cmp(&area_a)
    });

    for (offset, _width, _height, compression, photo) in &sorted {
        let decodable_photo = matches!(*photo, 1 | 2 | 6);
        let decodable_compression = matches!(*compression, 1 | 5 | 7 | 8 | 32946);

        if !decodable_photo || !decodable_compression {
            continue;
        }

        // JPEG-compressed: extract raw JPEG bytes and decode standalone
        if *compression == 7 {
            if let Ok(jpeg_bytes) = extract_jpeg_from_ifd(data, *offset, little_endian) {
                if let Ok(img) = image::load_from_memory_with_format(&jpeg_bytes, image::ImageFormat::Jpeg) {
                    return Ok(img);
                }
            }
        }

        // Fallback: rewrite TIFF header and let the `image` crate decode
        if let Ok(img) = try_decode_subimage(data, *offset, little_endian) {
            return Ok(img);
        }
    }

    Err(CompressorError::Decompress("Could not decode any subimage".to_string()))
}

// ---------------------------------------------------------------------------
// Analyse / debug logging
// ---------------------------------------------------------------------------

/// Analyse a DNG/TIFF file and return detailed debug info as a string.
pub fn analyze_dng(data: &[u8]) -> Result<String, CompressorError> {
    let mut log = String::new();
    log.push_str("=== DNG/TIFF ANALYSE START ===\n");

    if data.len() < 8 {
        log.push_str("FEJL: Filen er for kort til at være en gyldig TIFF\n");
        return Ok(log);
    }

    let little_endian = data[0..2] == [0x49, 0x49];
    log.push_str(&format!(
        "Byte order: {}\n",
        if little_endian {
            "Little-endian"
        } else {
            "Big-endian"
        }
    ));
    log.push_str(&format!(
        "File size: {} bytes ({} MB)\n",
        data.len(),
        data.len() / 1024 / 1024
    ));

    let images = find_all_subimages(data)?;
    log.push_str(&format!("\nFandt {} subimages total:\n", images.len()));

    for (i, (offset, width, height, compression, photo)) in images.iter().enumerate() {
        let area = (*width as u64) * (*height as u64);
        let decodable_photo = matches!(*photo, 1 | 2 | 6);
        let decodable_compression = matches!(*compression, 1 | 5 | 7 | 8 | 32946);
        let can_try = decodable_photo && decodable_compression;

        log.push_str(&format!(
            "\n[Subimage {}] offset={}, {}x{} (area={}), compression={} ({}), photo={} ({}), decodable={}\n",
            i,
            offset,
            width,
            height,
            area,
            compression,
            compression_name(*compression),
            photo,
            photo_interp_name(*photo),
            can_try
        ));
    }

    // Attempt to decode each subimage and log results
    log.push_str("\n=== DECODE-FORSØG ===\n");

    let mut sorted = images;
    sorted.sort_by(|a, b| {
        let area_a = (a.1 as u64) * (a.2 as u64);
        let area_b = (b.1 as u64) * (b.2 as u64);
        area_b.cmp(&area_a)
    });

    for (offset, width, height, compression, photo) in &sorted {
        let decodable_photo = matches!(*photo, 1 | 2 | 6);
        let decodable_compression = matches!(*compression, 1 | 5 | 7 | 8 | 32946);

        if !decodable_photo || !decodable_compression {
            log.push_str(&format!(
                "SKIPPER {}x{} @ offset {} — ikke-decodable (photo={}, compression={})\n",
                width, height, offset, photo, compression
            ));
            continue;
        }

        log.push_str(&format!("PRØVER {}x{} @ offset {}... ", width, height, offset));

        let mut jpeg_extracted = false;
        if *compression == 7 {
            match extract_jpeg_from_ifd(data, *offset, little_endian) {
                Ok(jpeg_bytes) => {
                    log.push_str(&format!("JPEG extracted ({} bytes)... ", jpeg_bytes.len()));
                    match image::load_from_memory_with_format(&jpeg_bytes, image::ImageFormat::Jpeg) {
                        Ok(img) => {
                            let (w, h) = img.dimensions();
                            if w == *width && h == *height {
                                log.push_str(&format!(
                                    "JPEG DECODE SUCCESS! {}x{} (matcher forventet)\n",
                                    w, h
                                ));
                            } else {
                                log.push_str(&format!(
                                    "JPEG DECODE SUCCESS! {}x{} (forventede {}x{})\n",
                                    w, h, width, height
                                ));
                            }
                            jpeg_extracted = true;
                        }
                        Err(e) => {
                            log.push_str(&format!("JPEG decode fejlede: {}, prøver TIFF-hack... ", e));
                        }
                    }
                }
                Err(e) => {
                    log.push_str(&format!("JPEG extraction fejlede: {}, prøver TIFF-hack... ", e));
                }
            }
        }

        if !jpeg_extracted {
            match try_decode_subimage(data, *offset, little_endian) {
                Ok(img) => {
                    let (w, h) = img.dimensions();
                    if w == *width && h == *height {
                        log.push_str(&format!(
                            "TIFF-HACK SUCCESS! Dekodet {}x{} (matcher forventet)\n",
                            w, h
                        ));
                    } else {
                        log.push_str(&format!(
                            "TIFF-HACK PARTIEL SUCCESS! Dekodet {}x{} (forventede {}x{})\n",
                            w, h, width, height
                        ));
                    }
                }
                Err(e) => {
                    log.push_str(&format!("FEJLEDE: {}\n", e));
                }
            }
        }
    }

    // Fallback test on original file
    log.push_str("\n=== FALLBACK-TEST ===\n");
    log.push_str("PRØVER image::load_from_memory på ORIGINAL fil... ");
    match image::load_from_memory(data)
        .or_else(|_| image::load_from_memory_with_format(data, image::ImageFormat::Tiff))
    {
        Ok(img) => {
            let (w, h) = img.dimensions();
            log.push_str(&format!("SUCCESS! Fallback gav {}x{}\n", w, h));
        }
        Err(e) => {
            log.push_str(&format!("FEJLEDE: {}\n", e));
        }
    }

    log.push_str("\n=== ANALYSE SLUT ===");
    Ok(log)
}

// ---------------------------------------------------------------------------
// Safe endian helpers
// ---------------------------------------------------------------------------

fn read_u16(data: &[u8], offset: usize, little_endian: bool) -> u16 {
    if little_endian {
        LittleEndian::read_u16(&data[offset..])
    } else {
        BigEndian::read_u16(&data[offset..])
    }
}

fn read_u32(data: &[u8], offset: usize, little_endian: bool) -> u32 {
    if little_endian {
        LittleEndian::read_u32(&data[offset..])
    } else {
        BigEndian::read_u32(&data[offset..])
    }
}
