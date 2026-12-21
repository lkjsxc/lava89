//! Variable-time multiplication restricted to public signature verification inputs.
use k256::elliptic_curve::{BatchNormalize, bigint::U256, ops::Reduce, point::AffineCoordinates};
use k256::{
    AffinePoint, ProjectivePoint, Scalar,
    schnorr::{Signature, VerifyingKey},
};
use sha2::{Digest, Sha256};

pub(super) struct PublicComb(Box<[AffinePoint]>);

impl PublicComb {
    pub(super) const BYTES: usize = 256 * size_of::<AffinePoint>();

    pub(super) fn generator() -> Self {
        Self::new(ProjectivePoint::GENERATOR)
    }

    pub(super) fn for_author(key: VerifyingKey) -> Self {
        Self::new(-ProjectivePoint::from(*key.as_affine()))
    }

    fn new(base: ProjectivePoint) -> Self {
        // Entry i sums 2^(32*j) * base for the set bits j of i.
        let mut points = vec![ProjectivePoint::IDENTITY; 256];
        let mut tooth = base;
        for bit in 0..8 {
            let offset = 1 << bit;
            points[offset] = tooth;
            for index in 1..offset {
                points[offset + index] = points[index] + tooth;
            }
            if bit < 7 {
                for _ in 0..32 {
                    tooth = tooth.double();
                }
            }
        }
        Self(ProjectivePoint::batch_normalize(points.as_slice()).into_boxed_slice())
    }
    fn term(&self, bytes: &[u8], row: usize) -> &AffinePoint {
        let mut index = 0;
        for tooth in 0..8 {
            let byte = bytes[31 - 4 * tooth - row / 8];
            index |= usize::from((byte >> (row % 8)) & 1) << tooth;
        }
        &self.0[index]
    }
    pub(super) fn verify(
        &self,
        generator: &Self,
        pk: &[u8; 32],
        message: &[u8],
        signature: &Signature,
    ) -> bool {
        let signature = signature.to_bytes();
        let tag = Sha256::digest(b"BIP0340/challenge");
        let hash = Sha256::new()
            .chain_update(tag)
            .chain_update(tag)
            .chain_update(&signature[..32])
            .chain_update(pk)
            .chain_update(message)
            .finalize();
        let challenge = <Scalar as Reduce<U256>>::reduce_bytes(&hash).to_bytes();
        // This table uses -P, so the joint Horner loop computes sG - eP.
        let mut point = ProjectivePoint::IDENTITY;
        for row in (0..32).rev() {
            point = point.double();
            point += generator.term(&signature[32..], row);
            point += self.term(&challenge, row);
        }
        let result = point.to_affine();
        result != AffinePoint::IDENTITY
            && !bool::from(result.y_is_odd())
            && result.x()[..] == signature[..32]
    }
}
