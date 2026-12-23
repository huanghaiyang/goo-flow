//! CPU viscoelastic goo fluid.
//!
//! Implementation follows the double-density relaxation + radial viscosity scheme of
//! Clavet, Beaudoin & Poulin, "Particle-based Viscoelastic Fluid Simulation" (SCA 2005):
//!   * density     : W(r)   = (1 - q)^2
//!   * near density: Wn(r)  = (1 - q)^3
//!   * pressure    : P      = k * (density - rest_density)
//!   * near press. : Pn     = k_near * near_density
//!   * displacement: D      = dt^2 * [ 0.5(Pi+Pj) W'(r) + 0.5(Pni+Pnj) Wn'(r) ] r_hat
//! The result is a near-incompressible, strongly cohesive, free-surface goo that can
//! pile up, break into droplets, and splash — not an ideal gas.
//!
//! All forces run on the CPU inside wasm; JavaScript only reads the particle positions.

use crate::geom::{push_out_terrain, Circle, Seg};
use crate::math::{hash01, v2, V2};

pub const MAX_FLUID: usize = 512;

#[derive(Clone, Copy, Debug, Default)]
pub struct Particle {
    pub pos: V2,
    pub vel: V2,
    pub vis_radius: f32,
    pub seed: f32,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Blower {
    pub active: bool,
    pub pos: V2,
    pub radius: f32,
    pub strength: f32,
}

pub struct Fluid {
    pub particles: Vec<Particle>,
    /// Smoothing radius h of the double-density kernel.
    pub h: f32,
    /// Rest density calibrated from the initial pool packing.
    pub rest_density: f32,
    pub k: f32,
    pub k_near: f32,
    pub sigma: f32, // radial viscosity linear term
    pub beta: f32,  // radial viscosity quadratic term
    pub finalized: bool,
    density: Vec<f32>,
    near_density: Vec<f32>,
    pressure: Vec<f32>,
    near_pressure: Vec<f32>,
    prev: Vec<V2>,
}

impl Default for Fluid {
    fn default() -> Self {
        Self::new()
    }
}

impl Fluid {
    pub fn new() -> Self {
        Self {
            particles: Vec::with_capacity(MAX_FLUID),
            h: 0.66,
            rest_density: 3.2,
            k: 58.0,
            k_near: 26.0,
            sigma: 30.0,
            beta: 2.4,
            finalized: false,
            density: Vec::with_capacity(MAX_FLUID),
            near_density: Vec::with_capacity(MAX_FLUID),
            pressure: Vec::with_capacity(MAX_FLUID),
            near_pressure: Vec::with_capacity(MAX_FLUID),
            prev: Vec::with_capacity(MAX_FLUID),
        }
    }

    pub fn clear(&mut self) {
        self.particles.clear();
        self.finalized = false;
        self.rest_density = 3.2;
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.particles.len()
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.particles.is_empty()
    }

    pub fn spawn(&mut self, x: f32, y: f32, vx: f32, vy: f32, vis_radius: f32) -> bool {
        if self.particles.len() >= MAX_FLUID {
            return false;
        }
        let idx = self.particles.len() as u32 + 17;
        let seed = hash01(idx.wrapping_mul(2_654_435_761));
        self.particles.push(Particle {
            pos: v2(x, y),
            vel: v2(vx, vy),
            vis_radius,
            seed,
        });
        true
    }

    /// Recalibrate rest density to the current particle packing. Call once after the
    /// initial pool has been spawned (before the first simulation step).
    pub fn finalize_rest_density(&mut self) {
        let n = self.particles.len();
        if n < 6 {
            self.finalized = true;
            return;
        }
        let h = self.h;
        let mut dens = vec![0.0f32; n];
        for i in 0..n {
            let pi = self.particles[i].pos;
            let mut d = 0.0;
            for j in 0..n {
                if i == j {
                    continue;
                }
                let r = (self.particles[j].pos - pi).len();
                if r < h {
                    let q = 1.0 - r / h;
                    d += q * q;
                }
            }
            dens[i] = d;
        }
        dens.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        // Use the 45th percentile: slightly looser than the dense grid packing so the
        // pool relaxes outwards gently instead of pushing at the basin walls.
        let p45 = dens[(n * 45) / 100];
        let median = dens[n / 2];
        let mean: f32 = dens.iter().sum::<f32>() / n as f32;
        self.rest_density = (0.45 * mean + 0.35 * median + 0.20 * p45).max(0.8);
        self.finalized = true;
    }

    pub fn spawn_pool_grid(
        &mut self,
        min_x: f32,
        max_x: f32,
        floor_y: f32,
        rows: usize,
        spacing: f32,
        vis_radius: f32,
    ) -> usize {
        let cols = (((max_x - min_x) / spacing).floor() as usize).max(1);
        let mut count = 0;
        for r in 0..rows {
            let y = floor_y + spacing * (0.62 + r as f32 * 0.92);
            for c in 0..cols {
                let x = min_x + spacing * (0.5 + c as f32);
                if self.spawn(x, y, 0.0, 0.0, vis_radius) {
                    count += 1;
                }
            }
        }
        count
    }

    /// Advance the fluid by `dt` using `substeps` internal steps.
    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        dt: f32,
        substeps: usize,
        gravity: f32,
        segs: &[Seg],
        circles: &[Circle],
        bounds_min: V2,
        bounds_max: V2,
        blower: Blower,
    ) {
        let n = self.particles.len();
        if n == 0 {
            return;
        }
        if !self.finalized {
            self.finalize_rest_density();
        }
        let sub = substeps.max(1);
        let hdt = dt / sub as f32;
        for _ in 0..sub {
            self.substep(hdt, gravity, segs, circles, bounds_min, bounds_max, blower);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn substep(
        &mut self,
        dt: f32,
        gravity: f32,
        segs: &[Seg],
        circles: &[Circle],
        bounds_min: V2,
        bounds_max: V2,
        blower: Blower,
    ) {
        let n = self.particles.len();
        if n == 0 {
            return;
        }
        let h = self.h;
        let inv_h = 1.0 / h;
        let h2 = h * h;
        let dt2 = dt * dt;

        self.density.clear();
        self.density.resize(n, 0.0);
        self.near_density.clear();
        self.near_density.resize(n, 0.0);
        self.pressure.clear();
        self.pressure.resize(n, 0.0);
        self.near_pressure.clear();
        self.near_pressure.resize(n, 0.0);
        self.prev.clear();
        self.prev.reserve(n);

        // 1. External forces, viscosity pre-pass, drift.
        for i in 0..n {
            let mut v = self.particles[i].vel;
            v.y -= gravity * dt;
            if blower.active {
                let d = self.particles[i].pos - blower.pos;
                let l = d.len();
                if l < blower.radius && l > 1e-4 {
                    let f = 1.0 - l / blower.radius;
                    v += d * (blower.strength * f / l * dt);
                }
            }
            // Light air drag keeps high-speed splashes from ringing forever.
            v *= (-0.22 * dt).exp();
            v = v.clamp_len(18.0);
            let p = self.particles[i].pos + v * dt;
            self.prev.push(self.particles[i].pos);
            self.particles[i].pos = p;
            self.particles[i].vel = v;
        }

        // 2. Temporary collision projection so density is evaluated inside the world.
        for i in 0..n {
            let mut p = self.particles[i].pos;
            push_out_terrain(
                &mut p,
                0.10,
                segs,
                circles,
                bounds_min,
                bounds_max,
                true,
            );
            self.particles[i].pos = p;
        }

        // 3. Double density kernels.
        for i in 0..n {
            let pi = self.particles[i].pos;
            let mut d = 0.0;
            let mut dn = 0.0;
            // A particle's own contribution (q = 1) is included in Clavet's sum.
            for j in 0..n {
                let r = (self.particles[j].pos - pi).len();
                if r < h {
                    let q = 1.0 - r * inv_h;
                    let q2 = q * q;
                    d += q2;
                    dn += q2 * q;
                }
            }
            self.density[i] = d;
            self.near_density[i] = dn;
        }

        // 4. Equation of state. Negative pressure is clamped so isolated drops do not
        //    get sucked across the screen by artificial cohesion.
        let rest = self.rest_density;
        let k = self.k;
        let k_near = self.k_near;
        let max_pull = 26.0;
        for i in 0..n {
            self.pressure[i] = (k * (self.density[i] - rest)).max(-max_pull);
            self.near_pressure[i] = k_near * self.near_density[i];
        }

        // 5. Pair displacement (the actual pressure projection).
        for i in 0..n {
            let pi = self.particles[i].pos;
            for j in (i + 1)..n {
                let d = self.particles[j].pos - pi;
                let r2 = d.len2();
                if r2 < h2 && r2 > 1e-10 {
                    let r = r2.sqrt();
                    let q = 1.0 - r * inv_h;
                    let ax = (0.5 * (self.pressure[i] + self.pressure[j])) * q * h2;
                    let ay = (0.5 * (self.near_pressure[i] + self.near_pressure[j])) * q * q * h;
                    let rhat = d * (1.0 / r);
                    let scale = dt2 * h2 * 0.5; // calibrated so k=58 is stable at 120 Hz
                    let disp = rhat * ((ax + ay) * scale);
                    self.particles[i].pos -= disp;
                    self.particles[j].pos += disp;
                }
            }
        }

        // 6. Re-project after pressure and derive velocities from the corrected motion.
        for i in 0..n {
            let mut p = self.particles[i].pos;
            push_out_terrain(
                &mut p,
                0.10,
                segs,
                circles,
                bounds_min,
                bounds_max,
                true,
            );
            self.particles[i].pos = p;
            let v = (p - self.prev[i]) * (1.0 / dt);
            // Rolling / no-slip against terrain if we are touching something.
            let mut vel = v.clamp_len(20.0);
            if vel.len2() < 1e-8 {
                vel = v2(0.0, 0.0);
            }
            self.particles[i].vel = vel;
        }

        // 7. Radial viscosity impulses + a touch of XSPH velocity smoothing.
        let sigma = self.sigma;
        let beta = self.beta;
        let visc_dt = dt * (1.0 / h);
        for i in 0..n {
            let pi = self.particles[i].pos;
            let mut vi = self.particles[i].vel;
            for j in (i + 1)..n {
                let d = self.particles[j].pos - pi;
                let r2 = d.len2();
                if r2 < h2 && r2 > 1e-10 {
                    let r = r2.sqrt();
                    let rhat = d * (1.0 / r);
                    let q = 1.0 - r * inv_h;
                    let mut vj = self.particles[j].vel;
                    // Clavet radial viscosity: damp approaching pairs super-linearly.
                    let u = (vi - vj).dot(rhat);
                    if u > 0.0 {
                        let uu = u.min(6.0);
                        let imp = (1.0 - r * inv_h) * (sigma * uu + beta * uu * uu) * visc_dt * 0.5;
                        let corr = rhat * imp.min(u * 0.48);
                        vi -= corr;
                        vj += corr;
                    }
                    // Linear (XSPH-like) viscosity on the full relative velocity.
                    let rel = (vj - vi) * (q * 0.028);
                    vi += rel;
                    vj -= rel;
                    self.particles[j].vel = vj.clamp_len(20.0);
                }
            }
            self.particles[i].vel = vi.clamp_len(20.0);
        }
    }

    /// Drop fluid that fell out of the world or into the kill plane.
    pub fn cull_below(&mut self, kill_y: f32) {
        let mut i = 0;
        while i < self.particles.len() {
            if !self.particles[i].pos.x.is_finite()
                || !self.particles[i].pos.y.is_finite()
                || self.particles[i].pos.y < kill_y
            {
                self.particles.swap_remove(i);
            } else {
                i += 1;
            }
        }
    }

    pub fn build_view(&self, out: &mut Vec<f32>) {
        out.clear();
        out.reserve(self.particles.len() * 4);
        for p in &self.particles {
            out.push(p.pos.x);
            out.push(p.pos.y);
            out.push(p.vis_radius);
            out.push(p.seed);
        }
    }

    pub fn total_kinetic_energy(&self) -> f32 {
        self.particles
            .iter()
            .map(|p| 0.5 * p.vel.len2())
            .sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn basin() -> (Vec<Seg>, Vec<Circle>) {
        let segs = vec![
            Seg { a: v2(-3.2, 0.8), b: v2(-2.4, -1.5), friction: 0.6, radius: 0.05 },
            Seg { a: v2(-2.4, -1.5), b: v2(2.4, -1.5), friction: 0.6, radius: 0.05 },
            Seg { a: v2(2.4, -1.5), b: v2(3.2, 0.8), friction: 0.6, radius: 0.05 },
        ];
        (segs, vec![])
    }

    #[test]
    fn pool_relaxes_and_stays_in_basin() {
        let mut f = Fluid::new();
        let count = f.spawn_pool_grid(-1.9, 1.9, -1.45, 5, 0.32, 0.34);
        assert!(count > 50);
        f.finalize_rest_density();
        let (segs, circles) = basin();
        let b = Blower::default();
        for _ in 0..420 {
            f.step(1.0 / 60.0, 2, 16.0, &segs, &circles, v2(-4.0, -4.0), v2(4.0, 4.0), b);
        }
        let mut max_speed: f32 = 0.0;
        for p in &f.particles {
            assert!(p.pos.x.is_finite() && p.pos.y.is_finite(), "NaN particle");
            assert!(p.pos.x > -3.25 && p.pos.x < 3.25, "escaped x={}", p.pos.x);
            assert!(p.pos.y > -1.65, "sank through floor y={}", p.pos.y);
            assert!(p.pos.y < 2.2, "pool exploded upward y={}", p.pos.y);
            max_speed = max_speed.max(p.vel.len());
        }
        assert!(max_speed < 6.0, "fluid did not settle, max speed {max_speed}");
        let avg_y: f32 = f.particles.iter().map(|p| p.pos.y).sum::<f32>() / f.len() as f32;
        assert!(avg_y < -0.5, "pool should still fill the basin, avg_y={avg_y}");
    }

    #[test]
    fn drop_splashes_into_pool_without_nan() {
        let mut f = Fluid::new();
        f.spawn_pool_grid(-1.9, 1.9, -1.45, 4, 0.32, 0.34);
        f.finalize_rest_density();
        f.spawn(0.0, 3.0, 0.4, -1.0, 0.28);
        let (segs, circles) = basin();
        let b = Blower::default();
        for _ in 0..300 {
            f.step(1.0 / 60.0, 2, 16.0, &segs, &circles, v2(-4.0, -4.0), v2(4.0, 4.0), b);
        }
        let last = *f.particles.last().unwrap();
        assert!(last.pos.x.is_finite() && last.pos.y.is_finite());
        assert!(last.pos.y > -1.65, "drop should end up inside basin, y={}", last.pos.y);
    }

    #[test]
    fn blower_pushes_fluid() {
        let mut f = Fluid::new();
        f.spawn(0.0, 0.0, 0.0, 0.0, 0.3);
        f.particles[0].pos.y = 0.0;
        let blower = Blower { active: true, pos: v2(0.5, 0.0), radius: 3.0, strength: 80.0 };
        let (segs, circles) = basin();
        for _ in 0..30 {
            f.step(1.0 / 60.0, 2, 0.0, &segs, &circles, v2(-4.0, -4.0), v2(4.0, 4.0), blower);
        }
        assert!(f.particles[0].pos.x < -0.1, "blower should push particle away");
    }
}