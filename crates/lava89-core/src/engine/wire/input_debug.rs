//! Keeps browser command payloads out of diagnostics.

use super::input_types::Input;
use std::fmt;

impl fmt::Debug for Input {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Input [redacted]")
    }
}
