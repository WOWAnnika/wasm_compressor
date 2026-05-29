/// [Pure Rust] — Custom error type for the compressor.
///
/// This enum collects all failure modes that can occur inside the Rust code.
/// It maps to `JsValue` so WASM-exposed functions can return descriptive
/// JavaScript exceptions instead of panicking.
use std::fmt;
use wasm_bindgen::JsValue;

#[derive(Debug)]
pub enum CompressorError {
    /// Wrapped `std::io::Error` (e.g. from `Write::write_all`).
    Io(std::io::Error),
    /// Wrapped `image::ImageError` (decode/encode failures).
    Image(image::ImageError),
    /// Generic decompression failure with a human-readable message.
    Decompress(String),
    /// RGBA buffer dimensions do not match the provided width/height.
    InvalidDimensions,
    /// A read would go past the end of the file buffer.
    OutOfBounds,
    /// A required TIFF tag was missing.
    MissingTag(&'static str),
    /// StripOffsets and StripByteCounts counts differ.
    StripMismatch { offsets: usize, counts: usize },
}

impl fmt::Display for CompressorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CompressorError::Io(inner) => write!(f, "I/O fejl: {}", inner),
            CompressorError::Image(inner) => write!(f, "Billede-fejl: {}", inner),
            CompressorError::Decompress(s) => write!(f, "Dekomprimeringsfejl: {}", s),
            CompressorError::InvalidDimensions => {
                write!(f, "Ugyldige dimensioner")
            }
            CompressorError::OutOfBounds => write!(f, "Læste forbi filens ende"),
            CompressorError::MissingTag(tag) => write!(f, "Mangler obligatorisk TIFF-tag: {}", tag),
            CompressorError::StripMismatch { offsets, counts } => {
                write!(f, "Strip mismatch: {} offsets men {} byte counts", offsets, counts)
            }
        }
    }
}

impl From<std::io::Error> for CompressorError {
    fn from(e: std::io::Error) -> Self {
        CompressorError::Io(e)
    }
}

impl From<image::ImageError> for CompressorError {
    fn from(e: image::ImageError) -> Self {
        CompressorError::Image(e)
    }
}

impl From<CompressorError> for JsValue {
    fn from(e: CompressorError) -> Self {
        let msg = match e {
            CompressorError::Io(inner) => format!("I/O fejl: {}", inner),
            CompressorError::Image(inner) => format!("Billede-fejl: {}", inner),
            CompressorError::Decompress(s) => format!("Dekomprimeringsfejl: {}", s),
            CompressorError::InvalidDimensions => {
                "Ugyldige dimensioner — bufferstørrelse stemmer ikke overens med bredde×højde".to_string()
            }
            CompressorError::OutOfBounds => "Læste forbi filens ende".to_string(),
            CompressorError::MissingTag(tag) => format!("Mangler obligatorisk TIFF-tag: {}", tag),
            CompressorError::StripMismatch { offsets, counts } => {
                format!("Strip mismatch: {} offsets men {} byte counts", offsets, counts)
            }
        };
        JsValue::from_str(&msg)
    }
}
