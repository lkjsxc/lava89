//! The centre of a NIP-52 `g` geohash, for a map link.
const BASE32: &[u8] = b"0123456789bcdefghjkmnpqrstuvwxyz";

/// Latitude and longitude of the cell's centre, rounded to its precision.
pub fn center(hash: &str) -> Option<(f64, f64)> {
    let (mut lat, mut lon) = ((-90.0_f64, 90.0_f64), (-180.0_f64, 180.0_f64));
    let mut even = true;
    for c in hash.bytes() {
        let value = BASE32.iter().position(|b| *b == c)?;
        for bit in (0..5).rev() {
            let on = value >> bit & 1 == 1;
            let range = if even { &mut lon } else { &mut lat };
            let mid = (range.0 + range.1) / 2.0;
            if on {
                range.0 = mid;
            } else {
                range.1 = mid;
            }
            even = !even;
        }
    }
    let round = |v: f64| (v * 100_000.0).round() / 100_000.0;
    // A one- or two-letter cell is a region, not a place: no pin.
    (hash.len() >= 3).then(|| (round((lat.0 + lat.1) / 2.0), round((lon.0 + lon.1) / 2.0)))
}
