//! Static 2D collision primitives shared by the soft-body network and the fluid.

use crate::math::{closest_on_segment, v2, V2};

#[derive(Clone, Copy, Debug)]
pub struct Seg {
    pub a: V2,
    pub b: V2,
    pub friction: f32,
    pub radius: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct Circle {
    pub c: V2,
    pub r: f32,
    pub friction: f32,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Contact {
    pub normal: V2,
    pub penetration: f32,
    pub friction: f32,
}

/// Push a disc out of every terrain segment/circle and the outer bounds.
/// Returns the deepest non-bound contact (if any) for friction and impact effects.
pub fn push_out_terrain(
    p: &mut V2,
    radius: f32,
    segs: &[Seg],
    circles: &[Circle],
    bounds_min: V2,
    bounds_max: V2,
    use_bounds: bool,
) -> Option<Contact> {
    let mut best: Option<Contact> = None;
    let mut consider = |normal: V2, pen: f32, friction: f32| {
        if pen > 0.0 {
            match &mut best {
                Some(b) if b.penetration >= pen => {}
                _ => {
                    best = Some(Contact {
                        normal,
                        penetration: pen,
                        friction,
                    })
                }
            }
        }
    };

    for s in segs {
        let (q, _) = closest_on_segment(*p, s.a, s.b);
        let d = *p - q;
        let min_d = radius + s.radius;
        let l2 = d.len2();
        if l2 < min_d * min_d {
            let l = l2.sqrt();
            let n;
            let pen;
            if l > 1e-6 {
                n = d * (1.0 / l);
                pen = min_d - l;
                *p += n * pen;
            } else {
                // Degenerate: pick the segment's left normal.
                let ab = s.b - s.a;
                n = v2(-ab.y, ab.x).normalized();
                pen = min_d;
                *p += n * pen;
            }
            consider(n, pen, s.friction);
        }
    }

    for c in circles {
        let d = *p - c.c;
        let min_d = radius + c.r;
        let l2 = d.len2();
        if l2 < min_d * min_d {
            let l = l2.sqrt();
            let n = if l > 1e-6 { d * (1.0 / l) } else { v2(0.0, 1.0) };
            let pen = min_d - l;
            *p = c.c + n * min_d;
            consider(n, pen, c.friction);
        }
    }

    if use_bounds {
        if p.x < bounds_min.x + radius {
            let pen = bounds_min.x + radius - p.x;
            p.x = bounds_min.x + radius;
            consider(v2(1.0, 0.0), pen, 0.1);
        }
        if p.x > bounds_max.x - radius {
            let pen = p.x - (bounds_max.x - radius);
            p.x = bounds_max.x - radius;
            consider(v2(-1.0, 0.0), pen, 0.1);
        }
        if p.y > bounds_max.y - radius {
            let pen = p.y - (bounds_max.y - radius);
            p.y = bounds_max.y - radius;
            consider(v2(0.0, -1.0), pen, 0.1);
        }
    }

    best
}