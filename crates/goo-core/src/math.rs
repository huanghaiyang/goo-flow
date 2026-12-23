//! Tiny 2D vector helpers. Everything is f32, because the hot loop runs in wasm32.

use std::ops::{Add, AddAssign, Mul, MulAssign, Neg, Sub, SubAssign};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V2 {
    pub x: f32,
    pub y: f32,
}

#[inline]
pub const fn v2(x: f32, y: f32) -> V2 {
    V2 { x, y }
}

impl V2 {
    #[inline]
    pub fn dot(self, o: V2) -> f32 {
        self.x * o.x + self.y * o.y
    }

    #[inline]
    pub fn len2(self) -> f32 {
        self.dot(self)
    }

    #[inline]
    pub fn len(self) -> f32 {
        self.len2().sqrt()
    }

    #[inline]
    pub fn perp(self) -> V2 {
        v2(-self.y, self.x)
    }

    #[inline]
    pub fn normalized(self) -> V2 {
        let l = self.len();
        if l > 1e-8 {
            v2(self.x / l, self.y / l)
        } else {
            v2(0.0, 0.0)
        }
    }

    #[inline]
    pub fn lerp(self, o: V2, t: f32) -> V2 {
        v2(self.x + (o.x - self.x) * t, self.y + (o.y - self.y) * t)
    }

    #[inline]
    pub fn clamp_len(self, max_len: f32) -> V2 {
        let l2 = self.len2();
        if l2 > max_len * max_len && l2 > 1e-12 {
            let s = max_len / l2.sqrt();
            v2(self.x * s, self.y * s)
        } else {
            self
        }
    }
}

impl Add for V2 {
    type Output = V2;
    #[inline]
    fn add(self, o: V2) -> V2 {
        v2(self.x + o.x, self.y + o.y)
    }
}

impl AddAssign for V2 {
    #[inline]
    fn add_assign(&mut self, o: V2) {
        self.x += o.x;
        self.y += o.y;
    }
}

impl Sub for V2 {
    type Output = V2;
    #[inline]
    fn sub(self, o: V2) -> V2 {
        v2(self.x - o.x, self.y - o.y)
    }
}

impl SubAssign for V2 {
    #[inline]
    fn sub_assign(&mut self, o: V2) {
        self.x -= o.x;
        self.y -= o.y;
    }
}

impl Mul<f32> for V2 {
    type Output = V2;
    #[inline]
    fn mul(self, s: f32) -> V2 {
        v2(self.x * s, self.y * s)
    }
}

impl MulAssign<f32> for V2 {
    #[inline]
    fn mul_assign(&mut self, s: f32) {
        self.x *= s;
        self.y *= s;
    }
}

impl Neg for V2 {
    type Output = V2;
    #[inline]
    fn neg(self) -> V2 {
        v2(-self.x, -self.y)
    }
}

/// Closest point on segment ab to p, plus the parameter t in [0,1].
#[inline]
pub fn closest_on_segment(p: V2, a: V2, b: V2) -> (V2, f32) {
    let ab = b - a;
    let l2 = ab.len2();
    if l2 < 1e-10 {
        return (a, 0.0);
    }
    let t = ((p - a).dot(ab) / l2).clamp(0.0, 1.0);
    (a + ab * t, t)
}

/// Deterministic unit hash in [0,1) used for visual seeds and wriggle noise.
#[inline]
pub fn hash01(mut n: u32) -> f32 {
    n ^= n >> 16;
    n = n.wrapping_mul(0x7feb352d);
    n ^= n >> 15;
    n = n.wrapping_mul(0x846ca68b);
    n ^= n >> 16;
    (n & 0x00ff_ffff) as f32 / 16_777_216.0
}