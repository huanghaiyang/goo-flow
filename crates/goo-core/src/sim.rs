//! GOOFLOW simulation core: soft-body goo network (XPBD) + network flow + CPU goo fluid.
//!
//! Soft body model
//! ---------------
//! * Each goo/anchor is a point mass. Distances between attached goos are compliant XPBD
//!   distance constraints (Macklin et al. 2016), solved with 4 substeps x `solver_iters`.
//! * Every built goo additionally carries a 2x2 corotational deformation gradient `F`,
//!   recovered by local shape matching against its rest covariance (Müller et al. 2005).
//!   The renderer deforms the blob by `F`, so goos visibly shear/stretch under load.
//! * Free goos carry a damped squash-and-stretch oscillator that is kicked by contacts.
//! * Tethers carry two damped lateral bending modes (fundamental arch + S-curve), driven by
//!   chord inertia, gravity hang / compression buckling and packet flow.
//! * Tethers accumulate heat under sustained tension and snap; orphaned goos become free.
//! * When the structure touches the pipe and a path exists from the source anchor, free
//!   goos are captured and sent as flow packets along the shortest tether path.

use crate::fluid::{Blower, Fluid};
use crate::geom::{push_out_terrain, Circle, Seg};
use crate::math::{hash01, v2, V2};
use std::collections::VecDeque;
use wasm_bindgen::prelude::*;

pub const MAX_NODES: usize = 640;

pub const STATE_FREE: u8 = 0;
pub const STATE_HELD: u8 = 1;
pub const STATE_BUILT: u8 = 2;
pub const STATE_ANCHOR: u8 = 3;
pub const STATE_TRANSIT: u8 = 4;
pub const STATE_SAVED: u8 = 5;
pub const STATE_LOST: u8 = 6;

pub const VAR_NORMAL: u8 = 0;
pub const VAR_FLOATY: u8 = 1;
pub const VAR_ANCHOR: u8 = 2;
pub const VAR_SOURCE: u8 = 3;

// Event codes shared with the renderer / audio layer.
pub const EV_BUILD: f32 = 1.0;
pub const EV_BREAK: f32 = 2.0;
pub const EV_COLLECT: f32 = 3.0;
pub const EV_LOST: f32 = 4.0;
pub const EV_CONNECTED: f32 = 5.0;
pub const EV_DISCONNECTED: f32 = 6.0;
pub const EV_CONTACT: f32 = 7.0;
pub const EV_PACKET_FAIL: f32 = 8.0;
pub const EV_UNDO: f32 = 10.0;
pub const EV_DROP: f32 = 11.0;

const TWO_PI: f32 = std::f32::consts::TAU;

#[derive(Clone, Copy, Debug)]
struct Node {
    pos: V2,
    prev: V2,
    vel: V2,
    home: V2,
    inv_mass: f32,
    mass: f32,
    radius: f32,
    state: u8,
    variant: u8,
    seed: u32,
    phase: f32,
    squash: f32,
    squash_v: f32,
    impact: f32,
    f: [f32; 4],      // deformation gradient columns: [c0x, c0y, c1x, c1y]
    rest_cov: [f32; 3], // symmetric 2x2: [c00, c01, c11]
    stress: f32,
    build_order: u32,
    // Built-goo gel "gulp": a damped isotropic swell driven by passing flow packets and
    // landing impacts, so a truss visibly swallows the goo streaming through it.
    jiggle: f32,
    jiggle_v: f32,
}

#[derive(Clone, Copy, Debug)]
struct Link {
    a: usize,
    b: usize,
    rest: f32,
    dir_rest: V2,
    compliance: f32,
    lambda: f32,
    alive: bool,
    stress: f32,
    strain: f32,
    heat: f32,
    flow: f32,
    age: f32,
    phase: f32,
    // Viscoelastic secondary motion of the strand:
    //  - mode 1 (`bend`): the middle lags behind when its chord accelerates sideways and hangs
    //    slightly under gravity (slack strands also buckle into a soft arch);
    //  - mode 2 (`bend2`): an antisymmetric S-curve (sin 2πu) excited when the two ends slide
    //    past each other across the strand.
    bend: f32,
    bend_v: f32,
    bend2: f32,
    bend2_v: f32,
    prev_mid_vx: f32,
    prev_mid_vy: f32,
    prev_end_dv: f32,
}

/// A warm-air column. Free and built goo inside the ellipse get a smooth upward accel
/// (`strength` at the core, fading to zero at the rim) plus a faint turbulent sway.
#[derive(Clone, Copy, Debug)]
struct Updraft {
    pos: V2,
    rx: f32,
    ry: f32,
    strength: f32,
    phase: f32,
}

/// A moving anchor. kind 0 swings about `pivot` (base_off = anchor - pivot, amp in radians);
/// kind 1 glides back and forth between `from` and `to` with a cosine ease.
#[derive(Clone, Copy, Debug)]
struct Mover {
    node: usize,
    kind: u8,
    pivot: V2,
    base_off: V2,
    amp: f32,
    from: V2,
    to: V2,
    period: f32,
    phase: f32,
}

#[derive(Clone, Debug)]
struct Packet {
    active: bool,
    /// The captured free goo that will be saved (or returned home on failure).
    goo: usize,
    nodes: Vec<usize>,
    edges: Vec<usize>,
    seg: usize,
    t: f32,
    speed: f32,
    distance: f32,
    total: f32,
    variant: u8,
    seed: u32,
    radius: f32,
    phase: f32,
}


#[wasm_bindgen]
pub struct GooWorld {
    nodes: Vec<Node>,
    links: Vec<Link>,
    build_stack: Vec<usize>,
    next_order: u32,
    next_seed: u32,
    rng_state: u32,

    segs: Vec<Seg>,
    circles: Vec<Circle>,
    bounds_min: V2,
    bounds_max: V2,

    gravity: f32,
    build_range: f32,
    min_sep: f32,
    default_compliance: f32,
    solver_iters: usize,
    link_damp: f32,
    break_heat: f32,

    held: Option<usize>,
    held_target: V2,
    preview: Vec<u32>,
    blower: Blower,

    // Goal / pipe
    pipe: V2,
    pipe_r: f32,
    required: i32,
    source_anchor: Option<usize>,
    spawn_point: V2,
    collected: i32,
    flow_path_nodes: Vec<usize>,
    flow_path_edges: Vec<usize>,
    flow_timer: f32,
    emit_interval: f32,
    packet_speed: f32,
    packets: Vec<Packet>,
    pipe_contact: bool,
    pipe_connected: bool,
    prev_contact: bool,
    prev_connected: bool,

    // Wind
    wind_dir: V2,
    wind_base: f32,
    wind_gust: f32,
    wind_period: f32,

    // Hazard
    hazard_enabled: bool,
    hazard_y: f32,

    // Special mechanics: warm-air columns and moving anchors
    updrafts: Vec<Updraft>,
    movers: Vec<Mover>,

    // Bookkeeping
    time: f32,
    broken_links: u32,
    lost_count: u32,

    fluid: Fluid,

    // Views for JS (read directly out of wasm linear memory)
    node_view: Vec<f32>,
    link_view: Vec<f32>,
    flow_view: Vec<f32>,
    fluid_view: Vec<f32>,
    updraft_view: Vec<f32>,
    events: Vec<f32>,
}

#[wasm_bindgen]
impl GooWorld {
    #[wasm_bindgen(constructor)]
    pub fn new() -> GooWorld {
        let mut w = GooWorld {
            nodes: Vec::with_capacity(128),
            links: Vec::with_capacity(256),
            build_stack: Vec::new(),
            next_order: 1,
            next_seed: 1,
            rng_state: 0x9e37_79b9,
            segs: Vec::with_capacity(96),
            circles: Vec::with_capacity(24),
            bounds_min: v2(-12.0, -6.75),
            bounds_max: v2(12.0, 6.75),
            gravity: 15.5,
            build_range: 3.25,
            min_sep: 0.92,
            default_compliance: 0.0075,
            solver_iters: 8,
            link_damp: 0.11,
            break_heat: 0.85,
            held: None,
            held_target: v2(0.0, 0.0),
            preview: Vec::new(),
            blower: Blower {
                active: false,
                pos: v2(0.0, 0.0),
                radius: 3.2,
                strength: 30.0,
            },
            pipe: v2(0.0, 0.0),
            pipe_r: 1.25,
            required: 1,
            source_anchor: None,
            spawn_point: v2(0.0, 0.0),
            collected: 0,
            flow_path_nodes: Vec::new(),
            flow_path_edges: Vec::new(),
            flow_timer: 0.25,
            emit_interval: 0.34,
            packet_speed: 3.7,
            packets: Vec::with_capacity(16),
            pipe_contact: false,
            pipe_connected: false,
            prev_contact: false,
            prev_connected: false,
            wind_dir: v2(1.0, 0.0),
            wind_base: 0.0,
            wind_gust: 0.0,
            wind_period: 4.0,
            hazard_enabled: false,
            hazard_y: -6.25,
            updrafts: Vec::new(),
            movers: Vec::new(),
            time: 0.0,
            broken_links: 0,
            lost_count: 0,
            fluid: Fluid::new(),
            node_view: Vec::new(),
            link_view: Vec::new(),
            flow_view: Vec::new(),
            fluid_view: Vec::new(),
            updraft_view: Vec::new(),
            events: Vec::new(),
        };
        w.reset(-12.0, -6.75, 12.0, 6.75);
        w
    }

    /// Clear the whole level state. Bounds are inclusive world coordinates.
    pub fn reset(&mut self, min_x: f32, min_y: f32, max_x: f32, max_y: f32) {
        self.nodes.clear();
        self.links.clear();
        self.build_stack.clear();
        self.packets.clear();
        self.next_order = 1;
        self.next_seed = 1;
        self.rng_state = 0x9e37_79b9;
        self.segs.clear();
        self.circles.clear();
        self.bounds_min = v2(min_x, min_y);
        self.bounds_max = v2(max_x, max_y);
        self.held = None;
        self.preview.clear();
        self.blower.active = false;
        self.pipe = v2(0.0, 0.0);
        self.pipe_r = 1.25;
        self.required = 1;
        self.source_anchor = None;
        self.spawn_point = v2(min_x + 2.0, min_y + 2.0);
        self.collected = 0;
        self.flow_path_nodes.clear();
        self.flow_path_edges.clear();
        self.flow_timer = 0.25;
        self.emit_interval = 0.34;
        self.packet_speed = 3.7;
        self.pipe_contact = false;
        self.pipe_connected = false;
        self.prev_contact = false;
        self.prev_connected = false;
        self.wind_dir = v2(1.0, 0.0);
        self.wind_base = 0.0;
        self.wind_gust = 0.0;
        self.wind_period = 4.0;
        self.hazard_enabled = false;
        self.hazard_y = min_y + 0.5;
        self.updrafts.clear();
        self.movers.clear();
        self.updraft_view.clear();
        self.time = 0.0;
        self.broken_links = 0;
        self.lost_count = 0;
        self.fluid.clear();
        self.node_view.clear();
        self.link_view.clear();
        self.flow_view.clear();
        self.fluid_view.clear();
        self.events.clear();
        // defaults reset too
        self.gravity = 15.5;
        self.build_range = 3.25;
        self.min_sep = 0.92;
        self.default_compliance = 0.0075;
        self.solver_iters = 8;
        self.link_damp = 0.11;
        self.break_heat = 0.85;
    }

    pub fn set_gravity(&mut self, g: f32) {
        self.gravity = g;
    }

    pub fn set_build_range(&mut self, range: f32, min_sep: f32) {
        self.build_range = range.max(1.0);
        self.min_sep = min_sep.max(0.3);
    }

    pub fn set_compliance(&mut self, c: f32) {
        self.default_compliance = c.max(0.0002);
    }

    pub fn set_packet_speed(&mut self, speed: f32, interval: f32) {
        self.packet_speed = speed.max(0.8);
        self.emit_interval = interval.max(0.08);
    }

    pub fn set_spawn_point(&mut self, x: f32, y: f32) {
        self.spawn_point = v2(x, y);
    }

    pub fn set_goal(&mut self, px: f32, py: f32, pr: f32, source_anchor: i32, required: i32) {
        self.pipe = v2(px, py);
        self.pipe_r = pr.max(0.5);
        self.source_anchor = if source_anchor >= 0 {
            Some(source_anchor as usize)
        } else {
            None
        };
        self.required = required.max(0);
        self.collected = 0;
        self.prev_contact = false;
        self.prev_connected = false;
        self.pipe_contact = false;
        self.pipe_connected = false;
        self.flow_path_nodes.clear();
        self.flow_path_edges.clear();
    }

    pub fn set_wind(&mut self, dir_x: f32, dir_y: f32, base: f32, gust: f32, period: f32) {
        self.wind_dir = v2(dir_x, dir_y).normalized();
        self.wind_base = base;
        self.wind_gust = gust;
        self.wind_period = period.max(0.5);
    }

    pub fn set_hazard(&mut self, y: f32, enabled: bool) {
        self.hazard_y = y;
        self.hazard_enabled = enabled;
    }

    /// Register a warm-air column (ellipse centred at x,y with radii rx,ry). `strength` is the
    /// upward acceleration at its core for a free goo; built goo receive 72% (lightening a span
    /// without tearing it out of the hands of gravity).
    pub fn add_updraft(&mut self, x: f32, y: f32, rx: f32, ry: f32, strength: f32) {
        let phase = self.updrafts.len() as f32 * 1.7;
        self.updrafts.push(Updraft {
            pos: v2(x, y),
            rx: rx.max(0.3),
            ry: ry.max(0.3),
            strength,
            phase,
        });
    }

    /// Turn anchor `anchor_idx` into a pendulum: it swings about (pivot_x, pivot_y) with the
    /// current anchor offset as radius, angular amplitude `amp` radians, `period` seconds.
    pub fn set_anchor_swing(
        &mut self,
        anchor_idx: i32,
        pivot_x: f32,
        pivot_y: f32,
        amp: f32,
        period: f32,
        phase: f32,
    ) {
        let idx = anchor_idx.max(0) as usize;
        let Some(nd) = self.nodes.get(idx).copied() else {
            return;
        };
        if nd.state != STATE_ANCHOR {
            return;
        }
        let pivot = v2(pivot_x, pivot_y);
        self.movers.retain(|m| m.node != idx);
        self.movers.push(Mover {
            node: idx,
            kind: 0,
            pivot,
            base_off: nd.pos - pivot,
            amp,
            from: nd.pos,
            to: nd.pos,
            period: period.max(0.5),
            phase,
        });
    }

    /// Turn anchor `anchor_idx` into an elevator / glider between two points (cosine ease).
    pub fn set_anchor_patrol(
        &mut self,
        anchor_idx: i32,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        period: f32,
        phase: f32,
    ) {
        let idx = anchor_idx.max(0) as usize;
        let Some(nd) = self.nodes.get(idx).copied() else {
            return;
        };
        if nd.state != STATE_ANCHOR {
            return;
        }
        self.movers.retain(|m| m.node != idx);
        self.movers.push(Mover {
            node: idx,
            kind: 1,
            pivot: nd.pos,
            base_off: v2(0.0, 0.0),
            amp: 0.0,
            from: v2(x0, y0),
            to: v2(x1, y1),
            period: period.max(0.5),
            phase,
        });
    }

    pub fn add_terrain_segment(
        &mut self,
        ax: f32,
        ay: f32,
        bx: f32,
        by: f32,
        friction: f32,
        radius: f32,
    ) -> u32 {
        self.segs.push(Seg {
            a: v2(ax, ay),
            b: v2(bx, by),
            friction: friction.clamp(0.0, 1.0),
            radius: radius.max(0.0),
        });
        (self.segs.len() - 1) as u32
    }

    pub fn add_terrain_circle(&mut self, cx: f32, cy: f32, r: f32, friction: f32) {
        self.circles.push(Circle {
            c: v2(cx, cy),
            r: r.max(0.01),
            friction: friction.clamp(0.0, 1.0),
        });
    }

    /// Static attach point. `is_source` decorates it as the goo inlet marker.
    pub fn add_anchor(&mut self, x: f32, y: f32, is_source: bool) -> i32 {
        if self.nodes.len() >= MAX_NODES {
            return -1;
        }
        let seed = self.next_seed;
        self.next_seed += 1;
        let idx = self.nodes.len();
        self.nodes.push(Node {
            pos: v2(x, y),
            prev: v2(x, y),
            vel: v2(0.0, 0.0),
            home: v2(x, y),
            inv_mass: 0.0,
            mass: 0.0,
            radius: 0.60,
            state: STATE_ANCHOR,
            variant: if is_source { VAR_SOURCE } else { VAR_ANCHOR },
            seed,
            phase: hash01(seed.wrapping_mul(7919)) * TWO_PI,
            squash: 0.0,
            squash_v: 0.0,
            impact: 0.0,
            f: [1.0, 0.0, 0.0, 1.0],
            rest_cov: [0.0; 3],
            stress: 0.0,
            build_order: 0,
            jiggle: 0.0,
            jiggle_v: 0.0,
        });
        idx as i32
    }

    /// Add a free goo. variant: 0 = normal, 1 = floaty (buoyant, lighter).
    pub fn add_free(&mut self, x: f32, y: f32, variant: u32) -> i32 {
        if self.nodes.len() >= MAX_NODES {
            return -1;
        }
        let seed = self.next_seed;
        self.next_seed += 1;
        let floaty = variant == 1;
        let (mass, radius) = if floaty { (0.55, 0.47) } else { (1.0, 0.42) };
        let idx = self.nodes.len();
        self.nodes.push(Node {
            pos: v2(x, y),
            prev: v2(x, y),
            vel: v2(0.0, 0.0),
            home: v2(x, y),
            inv_mass: 1.0 / mass,
            mass,
            radius,
            state: STATE_FREE,
            variant: if floaty { VAR_FLOATY } else { VAR_NORMAL },
            seed,
            phase: hash01(seed.wrapping_mul(7919)) * TWO_PI,
            squash: (hash01(seed.wrapping_mul(104_729)) - 0.5) * 0.08,
            squash_v: 0.0,
            impact: 0.0,
            f: [1.0, 0.0, 0.0, 1.0],
            rest_cov: [0.0; 3],
            stress: 0.0,
            build_order: 0,
            jiggle: 0.0,
            jiggle_v: 0.0,
        });
        idx as i32
    }

    // ---------------------------------------------------------------- fluid API

    pub fn spawn_pool(
        &mut self,
        min_x: f32,
        max_x: f32,
        floor_y: f32,
        rows: u32,
        spacing: f32,
        vis_radius: f32,
    ) -> u32 {
        self.fluid
            .spawn_pool_grid(min_x, max_x, floor_y, rows as usize, spacing.max(0.15), vis_radius)
            as u32
    }

    pub fn spawn_fluid(&mut self, x: f32, y: f32, vx: f32, vy: f32, radius: f32) -> bool {
        self.fluid.spawn(x, y, vx, vy, radius)
    }

    pub fn finalize_fluid(&mut self) {
        self.fluid.finalize_rest_density();
    }

    pub fn clear_fluid(&mut self) {
        self.fluid.clear();
    }

    pub fn fluid_count(&self) -> u32 {
        self.fluid.len() as u32
    }

    /// Spawn a ring of goo droplets. Used when tethers snap or the pipe coughs.
    pub fn splash_fluid(&mut self, x: f32, y: f32, count: u32, speed: f32) -> u32 {
        let mut made = 0;
        for k in 0..count {
            let a = (k as f32 / count.max(1) as f32) * TWO_PI + self.rand() * 1.2;
            let s = speed * (0.35 + 0.65 * self.rand());
            let vx = a.cos() * s;
            let vy = a.sin() * s + speed * 0.25;
            let vr = 0.25 + self.rand() * 0.05;
            if self.fluid.spawn(x, y, vx, vy, vr) {
                made += 1;
            } else {
                break;
            }
        }
        made
    }

    /// Clear all fluid and refill the pool using the last pool description. JS calls this on reset.
    pub fn clear_fluid_below(&mut self, kill_y: f32) {
        self.fluid.cull_below(kill_y);
    }

    // ---------------------------------------------------------------- simulation

    /// Advance the whole simulation by `dt` seconds (call at a fixed 60 Hz).
    pub fn step(&mut self, dt: f32) {
        let dt = dt.clamp(1.0 / 240.0, 1.0 / 30.0);
        self.time += dt;
        // Moving anchors (pendulums / patrol glides) are kinematic: they carry whatever
        // structure is attached to them and inject momentum through their own velocity.
        self.update_movers(dt);

        // The held goo follows the pointer exactly, while retaining pointer velocity for
        // natural squash-and-stretch and for throwing when released without candidates.
        if let Some(id) = self.held {
            if let Some(nd) = self.nodes.get(id).copied() {
                if nd.state == STATE_HELD {
                    let target = self.clamp_target(self.held_target);
                    let mut n = nd;
                    n.vel = ((target - n.pos) * (1.0 / dt) * 0.7).clamp_len(22.0);
                    n.prev = n.pos;
                    n.pos = target;
                    self.nodes[id] = n;
                }
            }
        }

        let sub = 4usize;
        let h = dt / sub as f32;
        for _ in 0..sub {
            self.substep(h);
        }

        self.post_frame(dt);

        // Fluid: 2 substeps at 120 Hz.
        let f_blower = Blower {
            active: self.blower.active,
            pos: self.blower.pos,
            radius: self.blower.radius + 0.2,
            strength: 42.0,
        };
        let f_dt = dt;
        // Copy blower + terrain interaction; self.fluid is borrowed mutably while other
        // fields are read immutably, which Rust allows field by field.
        self.fluid.step(
            f_dt,
            2,
            self.gravity * 1.03,
            &self.segs,
            &self.circles,
            self.bounds_min,
            self.bounds_max,
            f_blower,
        );
        let kill_y = if self.hazard_enabled {
            self.hazard_y
        } else {
            self.bounds_min.y - 2.0
        };
        self.fluid.cull_below(kill_y);

        self.build_views();
    }

    fn rand(&mut self) -> f32 {
        // xorshift32
        let mut x = self.rng_state;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng_state = x;
        (x & 0x00ff_ffff) as f32 / 16_777_216.0
    }

    fn clamp_target(&self, p: V2) -> V2 {
        v2(
            p.x.clamp(self.bounds_min.x + 0.25, self.bounds_max.x - 0.25),
            p.y.clamp(self.bounds_min.y + 0.4, self.bounds_max.y - 0.35),
        )
    }

    fn wind_current(&self, time: f32) -> V2 {
        let phase = time * TWO_PI / self.wind_period;
        let g = ((phase.sin() * 0.5 + 0.5)).powf(1.6);
        let mag = self.wind_base + self.wind_gust * g;
        self.wind_dir * mag
    }

    fn update_movers(&mut self, dt: f32) {
        let time = self.time;
        let inv_dt = 1.0 / dt.max(1e-4);
        for m in &self.movers {
            if m.node >= self.nodes.len() {
                continue;
            }
            let nd = self.nodes[m.node];
            if nd.state != STATE_ANCHOR {
                continue;
            }
            let old = nd.pos;
            let p = if m.kind == 0 {
                let ang = m.amp * (time * TWO_PI / m.period + m.phase).sin();
                let (s, c) = ang.sin_cos();
                m.pivot + v2(m.base_off.x * c - m.base_off.y * s, m.base_off.x * s + m.base_off.y * c)
            } else {
                let k = 0.5 - 0.5 * (time * TWO_PI / m.period + m.phase).cos();
                m.from + (m.to - m.from) * k
            };
            let mut nd = nd;
            nd.pos = p;
            nd.prev = old;
            nd.vel = (p - old) * inv_dt;
            nd.home = p;
            self.nodes[m.node] = nd;
        }
    }

    fn substep(&mut self, h: f32) {
        let n = self.nodes.len();
        let time = self.time;
        let g = self.gravity;
        let wind = self.wind_current(time);
        let has_wind = wind.len2() > 1e-8;
        // Horizontal span of the loose normal goos' home slots ("the inlet"). Goos that stray
        // beyond this span are steered back toward it.
        let mut inlet_min = f32::INFINITY;
        let mut inlet_max = f32::NEG_INFINITY;
        for nd in &self.nodes {
            if nd.state == STATE_FREE && nd.variant != VAR_FLOATY {
                inlet_min = inlet_min.min(nd.home.x);
                inlet_max = inlet_max.max(nd.home.x);
            }
        }
        let has_inlet = inlet_min <= inlet_max;

        // 1. External forces + drift.
        for i in 0..n {
            let mut nd = self.nodes[i];
            nd.impact = 0.0;
            // Goo that reaches the pipe mouth is clamped by suction: it behaves like a movable anchor
            // until released, which lets bridges lock onto the pipe instead of swinging away.
            if nd.state == STATE_BUILT && (nd.pos - self.pipe).len() <= self.pipe_r {
                nd.vel = v2(0.0, 0.0);
                nd.prev = nd.pos;
                self.nodes[i] = nd;
                continue;
            }
            if nd.state == STATE_FREE || nd.state == STATE_BUILT {
                let floaty = nd.variant == VAR_FLOATY;
                let mut acc = v2(0.0, -g);
                if floaty {
                    // Buoyant blobs cancel gravity and add enough lift to carry one normal goo.
                    acc.y += g * 3.0;
                }
                if has_wind {
                    let f = if nd.state == STATE_BUILT { 0.50 } else { 1.0 }
                        * if floaty { 1.35 } else { 1.0 };
                    acc += wind * f;
                }
                // Warm-air columns: core-weighted lift that also nudges sideways a little.
                for up in &self.updrafts {
                    let ux = (nd.pos.x - up.pos.x) / up.rx;
                    let uy = (nd.pos.y - up.pos.y) / up.ry;
                    let r2 = ux * ux + uy * uy;
                    if r2 < 1.0 {
                        let f = (1.0 - r2) * (1.0 - r2);
                        let gain = if nd.state == STATE_BUILT { 0.72 } else { 1.0 }
                            * if floaty { 1.12 } else { 1.0 };
                        acc.y += up.strength * gain * f;
                        acc.x += (time * 1.9 + nd.phase * 2.3 + up.phase).sin()
                            * up.strength
                            * 0.075
                            * gain
                            * f;
                    }
                }
                if nd.state == STATE_FREE {
                    if floaty {
                        acc.x += (time * 0.85 + nd.phase * 2.2).sin() * 1.1;
                        // Soft cloud ceiling / side walls keep loose floaties hovering in view.
                        let top = self.bounds_max.y - 1.15;
                        if nd.pos.y > top {
                            let over = ((nd.pos.y - top) / 0.9).clamp(0.0, 1.4);
                            acc.y -= g * 2.6 * over;
                        }
                        let right = self.bounds_max.x - 1.0;
                        if nd.pos.x > right {
                            acc.x -= (nd.pos.x - right) * 16.0;
                        }
                        let left = self.bounds_min.x + 1.0;
                        if nd.pos.x < left {
                            acc.x += (left - nd.pos.x) * 16.0;
                        }
                    } else {
                        acc.x += (time * 2.0 + nd.phase * 3.7).sin() * 1.7;
                        // tiny periodic hop so sitting goos feel alive
                        acc.y -= (time * 1.25 + nd.phase * 5.1).sin().max(0.0) * 0.7;
                    }
                    if !floaty && has_inlet {
                        // Horizontal-only leash to the inlet span: free-falling goos still land on
                        // whatever is below them, while a goo that rolls off the basin rim is
                        // steered back so it never sails across the gap or litters the scene.
                        let target_x = if nd.pos.x > inlet_max + 0.9 {
                            Some(inlet_max - 0.3)
                        } else if nd.pos.x < inlet_min - 0.9 {
                            Some(inlet_min + 0.3)
                        } else {
                            None
                        };
                        if let Some(tx) = target_x {
                            let dx = tx - nd.pos.x;
                            let want_vx = dx.signum() * (dx.abs() * 3.5).clamp(3.6, 7.0);
                            let steer = 1.0 - (-9.0 * h).exp();
                            nd.vel.x += (want_vx - nd.vel.x) * steer;
                        }
                    }
                }
                if self.blower.active {
                    let d = nd.pos - self.blower.pos;
                    let dist = d.len();
                    if dist < self.blower.radius && dist > 1e-4 {
                        let f = 1.0 - dist / self.blower.radius;
                        acc += d * (self.blower.strength * f / dist);
                    }
                }
                let mut vel = nd.vel + acc * h;
                let drag = if nd.state == STATE_BUILT {
                    0.9
                } else if floaty {
                    4.2
                } else {
                    0.34
                };
                vel *= (-drag * h).exp();
                vel = vel.clamp_len(if floaty && nd.state == STATE_FREE { 4.5 } else { 26.0 });
                nd.prev = nd.pos;
                nd.pos += vel * h;
                nd.vel = vel;
                self.nodes[i] = nd;
            }
        }

        // 2. XPBD solve: reset multipliers for this substep.
        for l in self.links.iter_mut() {
            if l.alive {
                l.lambda = 0.0;
                l.age += h;
            }
        }
        let iters = self.solver_iters;
        for _ in 0..iters {
            self.solve_links(h);
            self.solve_contacts();
        }

        // 3. Kick squash-and-stretch oscillators from contact impulses.
        for i in 0..n {
            let mut nd = self.nodes[i];
            if nd.state == STATE_FREE && nd.impact > 0.0015 {
                nd.squash_v = (nd.squash_v + nd.impact * 95.0).clamp(-1.5, 1.5);
            } else if nd.state == STATE_BUILT && nd.impact > 0.002 {
                // Built goo also gulps when something bumps into it.
                nd.jiggle_v = (nd.jiggle_v + nd.impact * 34.0).clamp(-2.2, 2.2);
            }
            self.nodes[i] = nd;
        }

        // 4. Recover velocities from positions (implicit Euler XPBD style).
        for i in 0..n {
            let mut nd = self.nodes[i];
            if nd.state == STATE_FREE || nd.state == STATE_BUILT {
                let drag = if nd.state == STATE_BUILT { 0.35 } else { 0.10 };
                let mut v = (nd.pos - nd.prev) * (1.0 / h);
                v *= (-drag * h).exp();
                nd.vel = v.clamp_len(26.0);
                self.nodes[i] = nd;
            }
        }

        // 5. Velocity-level link damping (kills jelly ringing without freezing motion).
        let damp = self.link_damp;
        let links_len = self.links.len();
        for li in 0..links_len {
            let l = self.links[li];
            if !l.alive {
                continue;
            }
            let a = self.nodes[l.a];
            let b = self.nodes[l.b];
            let wa = self.eff_inv_mass(&a);
            let wb = self.eff_inv_mass(&b);
            if wa + wb <= 0.0 {
                continue;
            }
            let nrm = (b.pos - a.pos).normalized();
            let vrel = (b.vel - a.vel).dot(nrm);
            let j = -vrel * damp / (wa + wb);
            let mut na = a;
            let mut nb = b;
            na.vel -= nrm * (j * wa);
            nb.vel += nrm * (j * wb);
            self.nodes[l.a] = na;
            self.nodes[l.b] = nb;
        }

        // 6. Tension bookkeeping + snap when overheated.
        let mut broken = false;
        let heat_limit = self.break_heat;
        for li in 0..links_len {
            let mut l = self.links[li];
            if !l.alive {
                continue;
            }
            let a = self.nodes[l.a];
            let b = self.nodes[l.b];
            let len = (b.pos - a.pos).len().max(1e-4);
            let strain = (len - l.rest) / l.rest;
            l.strain = strain;
            l.stress = strain.max(0.0).clamp(0.0, 1.6);
            if strain > 0.46 {
                l.heat += (strain - 0.46) * 2.3 * h;
            } else {
                l.heat = (l.heat - 0.8 * h).max(0.0);
            }
            if strain > 1.65 || l.heat >= heat_limit {
                l.alive = false;
                l.heat = 1.0;
                self.links[li] = l;
                self.broken_links += 1;
                let mid = (a.pos + b.pos) * 0.5;
                self.push_event(EV_BREAK, mid.x, mid.y, strain);
                broken = true;
                continue;
            }
            self.links[li] = l;
        }
        if broken {
            self.cleanup_orphans();
            self.recompute_rest_cov();
        }
    }

    /// Effective inverse mass used by the constraint solver. Anchors are infinite mass, and built goo
    /// docked inside the pipe mouth is held by suction (pinned) so bridges can lock onto the pipe.
    fn eff_inv_mass(&self, nd: &Node) -> f32 {
        if nd.state == STATE_BUILT && (nd.pos - self.pipe).len() <= self.pipe_r {
            0.0
        } else {
            nd.inv_mass
        }
    }

    fn solve_links(&mut self, h: f32) {
        let inv_h2 = 1.0 / (h * h);
        let links_len = self.links.len();
        for li in 0..links_len {
            let mut l = self.links[li];
            if !l.alive {
                continue;
            }
            let mut na = self.nodes[l.a];
            let mut nb = self.nodes[l.b];
            let wa = self.eff_inv_mass(&na);
            let wb = self.eff_inv_mass(&nb);
            let wsum = wa + wb;
            if wsum <= 0.0 {
                continue;
            }
            let d = nb.pos - na.pos;
            let len = d.len().max(1e-5);
            let c = len - l.rest;
            let alpha_t = l.compliance * inv_h2;
            let dl = (-c - alpha_t * l.lambda) / (wsum + alpha_t);
            l.lambda += dl;
            let corr = d * (dl / len);
            // XPBD position update: pa -= wa * dlambda * n, pb += wb * dlambda * n.
            // (dl already contains the 1 / (wa + wb + alpha_tilde) factor.)
            na.pos -= corr * wa;
            nb.pos += corr * wb;
            self.nodes[l.a] = na;
            self.nodes[l.b] = nb;
            self.links[li] = l;
        }
    }

    fn solve_contacts(&mut self) {
        let n = self.nodes.len();
        // Terrain + bounds (PBD projection, with rolling friction).
        for i in 0..n {
            let mut nd = self.nodes[i];
            if nd.state != STATE_FREE && nd.state != STATE_BUILT {
                continue;
            }
            if nd.state == STATE_BUILT && (nd.pos - self.pipe).len() <= self.pipe_r {
                continue;
            }
            let mut p = nd.pos;
            if let Some(c) = push_out_terrain(
                &mut p,
                nd.radius,
                &self.segs,
                &self.circles,
                self.bounds_min,
                self.bounds_max,
                true,
            ) {
                // Tangential displacement damping (friction). The factor is scaled for 240 Hz.
                let step_disp = p - nd.prev;
                let vn = step_disp.dot(c.normal);
                let tang = step_disp - c.normal * vn;
                let k = if nd.state == STATE_FREE { 0.04 } else { 0.14 };
                p -= tang * (c.friction * k).min(0.5);
                nd.impact = nd.impact.max(c.penetration);
            }
            nd.pos = p;
            self.nodes[i] = nd;
        }

        // Soft node-node contacts.
        for i in 0..n {
            let a = self.nodes[i];
            if a.state != STATE_FREE && a.state != STATE_BUILT {
                continue;
            }
            for j in (i + 1)..n {
                let b = self.nodes[j];
                if b.state != STATE_FREE && b.state != STATE_BUILT {
                    continue;
                }
                let d = b.pos - a.pos;
                let min_d = (a.radius + b.radius) * 0.92;
                let l2 = d.len2();
                if l2 >= min_d * min_d {
                    continue;
                }
                let l = l2.sqrt();
                let nrm = if l > 1e-5 { d * (1.0 / l) } else { v2(1.0, 0.0) };
                let pen = min_d - l;
                let wa = self.eff_inv_mass(&a);
                let wb = self.eff_inv_mass(&b);
                let ws = wa + wb;
                if ws <= 0.0 {
                    continue;
                }
                let mut na = self.nodes[i];
                let mut nb = self.nodes[j];
                let corr_i = nrm * (pen * wa / ws);
                let corr_j = nrm * (pen * wb / ws);
                na.pos -= corr_i;
                nb.pos += corr_j;
                let imp = pen * 0.5;
                if na.state == STATE_FREE {
                    na.impact = na.impact.max(imp);
                }
                if nb.state == STATE_FREE {
                    nb.impact = nb.impact.max(imp);
                }
                self.nodes[i] = na;
                self.nodes[j] = nb;
            }
        }
    }

    fn cleanup_orphans(&mut self) {
        let mut has = vec![false; self.nodes.len()];
        for l in &self.links {
            if l.alive {
                has[l.a] = true;
                has[l.b] = true;
            }
        }
        for i in 0..self.nodes.len() {
            if self.nodes[i].state == STATE_BUILT && !has[i] {
                let mut nd = self.nodes[i];
                nd.state = STATE_FREE;
                nd.build_order = 0;
                nd.squash = 0.0;
                nd.squash_v = 0.0;
                nd.vel = nd.vel * 0.6;
                self.nodes[i] = nd;
            }
        }
    }

    fn recompute_rest_cov(&mut self) {
        for nd in self.nodes.iter_mut() {
            nd.rest_cov = [0.0; 3];
        }
        for l in &self.links {
            if !l.alive {
                continue;
            }
            let rx = l.dir_rest.x * l.rest * 0.5;
            let ry = l.dir_rest.y * l.rest * 0.5;
            let c00 = rx * rx;
            let c01 = rx * ry;
            let c11 = ry * ry;
            self.nodes[l.a].rest_cov[0] += c00;
            self.nodes[l.a].rest_cov[1] += c01;
            self.nodes[l.a].rest_cov[2] += c11;
            self.nodes[l.b].rest_cov[0] += c00;
            self.nodes[l.b].rest_cov[1] += c01;
            self.nodes[l.b].rest_cov[2] += c11;
        }
    }

    // ---------------------------------------------------------------- input / building

    /// Grab the nearest free goo (normal or floaty) within pick_radius. Returns raw id or -1.
    pub fn start_hold(&mut self, x: f32, y: f32, pick_radius: f32) -> i32 {
        if self.held.is_some() {
            return -1;
        }
        let p = v2(x, y);
        let mut best: Option<(f32, usize)> = None;
        for (i, nd) in self.nodes.iter().enumerate() {
            if nd.state != STATE_FREE {
                continue;
            }
            let d = (nd.pos - p).len();
            // Slightly prefer normal goos if both are equally close.
            let score = d + if nd.variant == VAR_FLOATY { 0.15 } else { 0.0 };
            if d <= pick_radius && best.map_or(true, |(bd, _)| score < bd) {
                best = Some((score, i));
            }
        }
        if let Some((_, i)) = best {
            let mut nd = self.nodes[i];
            nd.state = STATE_HELD;
            nd.vel = v2(0.0, 0.0);
            nd.prev = nd.pos;
            nd.squash = 0.0;
            nd.squash_v = 0.0;
            self.nodes[i] = nd;
            self.held = Some(i);
            self.held_target = nd.pos;
            self.preview.clear();
            i as i32
        } else {
            -1
        }
    }

    pub fn set_held_target(&mut self, x: f32, y: f32) {
        if self.held.is_some() {
            self.held_target = v2(x, y);
            self.refresh_preview();
        }
    }

    /// Build the held goo into the structure. Returns the number of struts created (0 = dropped).
    pub fn commit_held(&mut self) -> u32 {
        let id = match self.held.take() {
            Some(i) => i,
            None => return 0,
        };
        let mut nd = self.nodes[id];
        if nd.state != STATE_HELD {
            self.preview.clear();
            return 0;
        }
        let target = self.clamp_target(self.held_target);
        let vel = ((target - nd.pos) * 60.0 * 0.7).clamp_len(22.0);
        nd.pos = target;
        nd.prev = target;
        nd.vel = vel;
        let cands = self.compute_candidates(target, id);
        if cands.is_empty() {
            nd.state = STATE_FREE;
            nd.vel = vel * 0.85;
            nd.prev = nd.pos - nd.vel * (1.0 / 60.0);
            self.nodes[id] = nd;
            self.push_event(EV_DROP, target.x, target.y, 0.0);
            self.preview.clear();
            return 0;
        }
        nd.state = STATE_BUILT;
        nd.build_order = self.next_order;
        self.next_order += 1;
        nd.squash = 0.0;
        nd.squash_v = 0.0;
        self.nodes[id] = nd;
        self.build_stack.push(id);

        let mut created = 0;
        for c in &cands {
            self.add_link(id, *c);
            created += 1;
        }
        self.recompute_rest_cov();
        self.flow_timer = self.flow_timer.min(0.22);
        self.push_event(EV_BUILD, target.x, target.y, created as f32);
        self.preview.clear();
        self.refresh_goal();
        created
    }

    /// Release the held goo without connecting it (it drops at its current position).
    pub fn cancel_hold(&mut self) {
        if let Some(id) = self.held.take() {
            let mut nd = self.nodes[id];
            if nd.state == STATE_HELD {
                let target = self.clamp_target(self.held_target);
                nd.vel = ((target - nd.pos) * 30.0).clamp_len(10.0);
                nd.pos = target;
                nd.prev = target - nd.vel * (1.0 / 60.0);
                nd.state = STATE_FREE;
                self.nodes[id] = nd;
                self.push_event(EV_DROP, nd.pos.x, nd.pos.y, 0.0);
            }
        }
        self.preview.clear();
    }

    fn compute_candidates(&self, pos: V2, exclude: usize) -> Vec<usize> {
        let mut list: Vec<(f32, usize)> = Vec::new();
        for (i, nd) in self.nodes.iter().enumerate() {
            if i == exclude {
                continue;
            }
            if nd.state != STATE_BUILT && nd.state != STATE_ANCHOR {
                continue;
            }
            let d = (nd.pos - pos).len();
            if d <= self.build_range && d >= self.min_sep {
                list.push((d, i));
            }
        }
        list.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        list.into_iter().take(2).map(|(_, i)| i).collect()
    }

    fn add_link(&mut self, a: usize, b: usize) {
        let pa = self.nodes[a].pos;
        let pb = self.nodes[b].pos;
        let d = pb - pa;
        let len = d.len().max(0.2);
        let seed = self.next_seed;
        self.next_seed += 1;
        // Use the compliance of the built goo (anchor links use the default too).
        let comp = self.default_compliance;
        self.links.push(Link {
            a,
            b,
            rest: len,
            dir_rest: d * (1.0 / len),
            compliance: comp,
            lambda: 0.0,
            alive: true,
            stress: 0.0,
            strain: 0.0,
            heat: 0.0,
            flow: 0.0,
            age: 0.0,
            phase: hash01(seed.wrapping_mul(15_485_863)) * TWO_PI,
            bend: 0.0,
            bend_v: 0.0,
            bend2: 0.0,
            bend2_v: 0.0,
            prev_mid_vx: 0.5 * (self.nodes[a].vel.x + self.nodes[b].vel.x),
            prev_mid_vy: 0.5 * (self.nodes[a].vel.y + self.nodes[b].vel.y),
            prev_end_dv: ((self.nodes[a].vel.x - self.nodes[b].vel.x) * (-d.y)
                + (self.nodes[a].vel.y - self.nodes[b].vel.y) * d.x)
                / len,
        });
    }

    pub fn undo(&mut self) -> bool {
        if self.held.is_some() {
            self.cancel_hold();
        }
        while let Some(id) = self.build_stack.pop() {
            let nd = self.nodes[id];
            if nd.state != STATE_BUILT {
                continue;
            }
            for l in self.links.iter_mut() {
                if l.alive && (l.a == id || l.b == id) {
                    l.alive = false;
                }
            }
            let mut gone = self.nodes[id];
            gone.build_order = 0;
            self.nodes[id] = gone;
            self.cleanup_orphans();
            let mut back = self.nodes[id];
            if back.state == STATE_FREE {
                self.return_home(id, 4.0);
                back = self.nodes[id];
            }
            self.recompute_rest_cov();
            self.push_event(EV_UNDO, back.pos.x, back.pos.y, id as f32);
            self.flow_timer = self.flow_timer.min(0.25);
            self.refresh_goal();
            return true;
        }
        false
    }

    fn return_home(&mut self, id: usize, boost: f32) {
        let rx = (self.rand() - 0.5) * 0.8;
        let ry = self.rand() * 0.45;
        let mut nd = self.nodes[id];
        let jx = (hash01(nd.seed.wrapping_mul(31)) - 0.5) * 0.9;
        let p = v2(nd.home.x + jx + rx, nd.home.y + ry);
        nd.pos = p;
        nd.prev = p;
        nd.vel = v2(rx * boost, -boost * 0.4);
        nd.state = STATE_FREE;
        nd.build_order = 0;
        nd.squash = 0.0;
        nd.squash_v = 0.4;
        nd.inv_mass = 1.0 / nd.mass;
        nd.stress = 0.0;
        self.nodes[id] = nd;
    }

    pub fn set_blower(&mut self, active: bool, x: f32, y: f32) {
        self.blower.active = active;
        self.blower.pos = v2(x, y);
    }

    // ---------------------------------------------------------------- pipe / flow

    fn find_path(&self, start: usize, target: usize) -> Option<(Vec<usize>, Vec<usize>)> {
        if start == target || start >= self.nodes.len() || target >= self.nodes.len() {
            return None;
        }
        let n = self.nodes.len();
        let mut parent = vec![usize::MAX; n];
        let mut parent_edge = vec![usize::MAX; n];
        let mut seen = vec![false; n];
        let mut q = VecDeque::new();
        seen[start] = true;
        q.push_back(start);
        while let Some(u) = q.pop_front() {
            if u == target {
                break;
            }
            for (li, l) in self.links.iter().enumerate() {
                if !l.alive {
                    continue;
                }
                let v = if l.a == u {
                    l.b
                } else if l.b == u {
                    l.a
                } else {
                    continue;
                };
                if !seen[v] {
                    seen[v] = true;
                    parent[v] = u;
                    parent_edge[v] = li;
                    q.push_back(v);
                }
            }
        }
        if !seen[target] {
            return None;
        }
        let mut nodes = vec![target];
        let mut edges = Vec::new();
        let mut cur = target;
        while cur != start {
            let e = parent_edge[cur];
            edges.push(e);
            cur = parent[cur];
            nodes.push(cur);
        }
        nodes.reverse();
        edges.reverse();
        Some((nodes, edges))
    }

    fn refresh_goal(&mut self) {
        let mut contact = false;
        let mut connected = false;
        let mut best_path: Option<(Vec<usize>, Vec<usize>)> = None;
        let mut targets: Vec<(f32, usize)> = Vec::new();
        for (i, nd) in self.nodes.iter().enumerate() {
            if nd.state == STATE_BUILT {
                let d = (nd.pos - self.pipe).len();
                if d <= self.pipe_r {
                    targets.push((d, i));
                }
            }
        }
        if !targets.is_empty() {
            contact = true;
            targets.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            if let Some(src) = self.source_anchor {
                if src < self.nodes.len() && self.nodes[src].state == STATE_ANCHOR {
                    for (_, t) in &targets {
                        if let Some(path) = self.find_path(src, *t) {
                            best_path = Some(path);
                            connected = true;
                            break;
                        }
                    }
                }
            }
        }

        let was_contact = self.prev_contact;
        let was_connected = self.prev_connected;
        self.pipe_contact = contact;
        self.pipe_connected = connected;
        self.prev_contact = contact;
        self.prev_connected = connected;
        if connected {
            if let Some((nodes, edges)) = best_path {
                self.flow_path_nodes = nodes;
                self.flow_path_edges = edges;
            }
            if !was_connected {
                self.flow_timer = self.flow_timer.min(0.26);
                self.push_event(EV_CONNECTED, self.pipe.x, self.pipe.y, 1.0);
            }
        } else {
            self.flow_path_nodes.clear();
            self.flow_path_edges.clear();
            if was_connected {
                self.push_event(EV_DISCONNECTED, self.pipe.x, self.pipe.y, 0.0);
            } else if contact && !was_contact {
                self.push_event(EV_CONTACT, self.pipe.x, self.pipe.y, 0.0);
            }
        }
    }

    fn emit_packet(&mut self) -> bool {
        if self.flow_path_edges.is_empty() || self.flow_path_nodes.len() < 2 {
            return false;
        }
        let src_pos = self
            .source_anchor
            .and_then(|s| self.nodes.get(s))
            .map(|n| n.pos)
            .unwrap_or(self.pipe);
        // Prefer normal free goos closest to the inlet anchor, then floaties.
        let mut normal: Option<(f32, usize)> = None;
        let mut floaty: Option<(f32, usize)> = None;
        for (i, nd) in self.nodes.iter().enumerate() {
            if nd.state != STATE_FREE {
                continue;
            }
            let d = (nd.pos - src_pos).len();
            if nd.variant == VAR_FLOATY {
                if floaty.map_or(true, |(bd, _)| d < bd) {
                    floaty = Some((d, i));
                }
            } else if normal.map_or(true, |(bd, _)| d < bd) {
                normal = Some((d, i));
            }
        }
        let (_, goo) = match normal.or(floaty) {
            Some(x) => x,
            None => return false,
        };
        let edges_path = self.flow_path_edges.clone();
        // Normalise orientation: nodes_path must correspond to the edges path from source.
        // BFS built them in order, so edges[i] joins nodes_path[i] and nodes_path[i+1].
        // Guard against stale paths right before emission.
        for (k, &ei) in edges_path.iter().enumerate() {
            if ei >= self.links.len() || !self.links[ei].alive {
                return false;
            }
            let l = self.links[ei];
            if !((l.a == self.flow_path_nodes[k] && l.b == self.flow_path_nodes[k + 1])
                || (l.b == self.flow_path_nodes[k] && l.a == self.flow_path_nodes[k + 1]))
            {
                return false;
            }
        }
        let mut total = 0.0;
        for &ei in &edges_path {
            let l = self.links[ei];
            total += (self.nodes[l.b].pos - self.nodes[l.a].pos).len().max(0.05);
        }
        let g = self.nodes[goo];
        let mut nd = g;
        nd.state = STATE_TRANSIT;
        nd.vel = v2(0.0, 0.0);
        nd.prev = nd.pos;
        self.nodes[goo] = nd;
        let seed = self.next_seed;
        self.next_seed += 1;
        let pkt = Packet {
            active: true,
            goo,
            nodes: self.flow_path_nodes.clone(),
            edges: edges_path,
            seg: 0,
            t: 0.0,
            speed: self.packet_speed,
            distance: 0.0,
            total: total.max(0.05),
            variant: g.variant,
            seed,
            radius: if g.variant == VAR_FLOATY { 0.39 } else { 0.35 },
            phase: hash01(seed.wrapping_mul(7_919)) * TWO_PI,
        };
        // Reuse inactive slot if possible.
        if let Some(slot) = self.packets.iter_mut().find(|p| !p.active) {
            *slot = pkt;
        } else if self.packets.len() < 24 {
            self.packets.push(pkt);
        } else {
            // No free slot: roll back.
            nd.state = STATE_FREE;
            self.nodes[goo] = nd;
            return false;
        }
        true
    }

    fn fail_packet(&mut self, idx: usize) {
        if !self.packets[idx].active {
            return;
        }
        let goo = self.packets[idx].goo;
        self.packets[idx].active = false;
        self.return_home(goo, 2.0);
        let p = self.nodes[goo].pos;
        self.push_event(EV_PACKET_FAIL, p.x, p.y, 0.0);
    }

    fn update_packets(&mut self, dt: f32) {
        // Decay flow highlight on every link.
        let decay = (-dt * 2.7).exp();
        for l in self.links.iter_mut() {
            l.flow *= decay;
        }

        // Emission. Never emit more goos than the level still needs (in-flight packets count).
        let in_flight = self.packets.iter().filter(|p| p.active).count() as i32;
        if self.pipe_connected && self.collected + in_flight < self.required {
            self.flow_timer -= dt;
            if self.flow_timer <= 0.0 {
                if self.emit_packet() {
                    self.flow_timer = self.emit_interval;
                } else {
                    self.flow_timer = 0.12;
                }
            }
        } else if self.flow_timer < 0.0 {
            self.flow_timer = 0.0;
        }

        let pcopy = self.pipe;
        let pr = self.pipe_r;
        let pk_len = self.packets.len();
        for pi in 0..pk_len {
            if !self.packets[pi].active {
                continue;
            }
            let mut remaining = self.packets[pi].speed * dt;
            let mut guard = 0;
            let mut failed = false;
            let mut arrived = false;
            loop {
                guard += 1;
                if guard > 16 {
                    break;
                }
                let seg = self.packets[pi].seg;
                let edge_idx = match self.packets[pi].edges.get(seg) {
                    Some(&e) if e < self.links.len() => e,
                    _ => {
                        failed = true;
                        break;
                    }
                };
                let l = self.links[edge_idx];
                if !l.alive {
                    failed = true;
                    break;
                }
                let na = self.nodes[l.a].pos;
                let nb = self.nodes[l.b].pos;
                let len = (nb - na).len().max(0.05);
                let advance = remaining / len;
                let t = self.packets[pi].t + advance;
                if t >= 1.0 {
                    remaining = (t - 1.0) * len;
                    self.packets[pi].distance += (1.0 - self.packets[pi].t) * len;
                    self.packets[pi].seg += 1;
                    self.packets[pi].t = 0.0;
                    if self.packets[pi].seg >= self.packets[pi].edges.len() {
                        arrived = true;
                        break;
                    }
                } else {
                    self.packets[pi].t = t;
                    self.packets[pi].distance += remaining;
                    self.links[edge_idx].flow = 1.0;
                    break;
                }
            }
            if failed {
                self.fail_packet(pi);
                continue;
            }
            if arrived {
                let final_node = *self.packets[pi].nodes.last().unwrap_or(&usize::MAX);
                let valid = final_node < self.nodes.len()
                    && self.nodes[final_node].state == STATE_BUILT
                    && (self.nodes[final_node].pos - pcopy).len() <= pr * 1.75;
                if valid {
                    let goo = self.packets[pi].goo;
                    let mut nd = self.nodes[goo];
                    nd.state = STATE_SAVED;
                    nd.pos = pcopy;
                    nd.prev = pcopy;
                    nd.vel = v2(0.0, 0.0);
                    nd.stress = 0.0;
                    self.nodes[goo] = nd;
                    self.collected += 1;
                    self.packets[pi].active = false;
                    let c = self.collected;
                    self.push_event(EV_COLLECT, pcopy.x, pcopy.y, c as f32);
                } else {
                    self.fail_packet(pi);
                }
                continue;
            }
            // Mark the edge we are currently riding.
            if let Some(&e) = self.packets[pi].edges.get(self.packets[pi].seg) {
                if e < self.links.len() {
                    self.links[e].flow = 1.0;
                }
            }
        }
    }

    fn packet_position(&self, p: &Packet) -> V2 {
        let seg = p.seg.min(p.edges.len().saturating_sub(1));
        let e = match p.edges.get(seg) {
            Some(&e) if e < self.links.len() => e,
            _ => return self.pipe,
        };
        let l = self.links[e];
        // Interpolate along the *path* direction (nodes[seg] -> nodes[seg + 1]). The stored
        // link order (l.a, l.b) is arbitrary — a freshly built goo is always stored as l.a —
        // so using it directly made beads crawl backwards along every strand.
        let (from, to) = match (p.nodes.get(seg), p.nodes.get(seg + 1)) {
            (Some(&n0), Some(&n1)) if n0 < self.nodes.len() && n1 < self.nodes.len() => (n0, n1),
            _ => (l.a, l.b),
        };
        let a = self.nodes[from].pos;
        let b = self.nodes[to].pos;
        let t = p.t.clamp(0.0, 1.0);
        let d = (b - a).normalized();
        let nrm = d.perp();
        let t_ease = t * t * (3.0 - 2.0 * t) * 0.25 + t * 0.75;
        let wiggle = (t * std::f32::consts::PI).sin()
            * 0.13
            * (p.phase + self.time * 6.5 + p.distance * 1.7).sin();
        a.lerp(b, t_ease) + nrm * wiggle
    }

    fn post_frame(&mut self, dt: f32) {
        let n = self.nodes.len();
        // Hazard zone.
        if self.hazard_enabled {
            let hy = self.hazard_y;
            let mut hit_built = Vec::new();
            for i in 0..n {
                let nd = self.nodes[i];
                if nd.state == STATE_BUILT && nd.pos.y < hy {
                    hit_built.push(i);
                } else if nd.state == STATE_FREE && nd.pos.y < hy {
                    self.return_home(i, 3.0);
                }
            }
            if !hit_built.is_empty() {
                for &i in &hit_built {
                    let mut nd = self.nodes[i];
                    let p = nd.pos;
                    nd.state = STATE_LOST;
                    nd.stress = 0.0;
                    self.nodes[i] = nd;
                    for l in self.links.iter_mut() {
                        if l.alive && (l.a == i || l.b == i) {
                            l.alive = false;
                        }
                    }
                    self.lost_count += 1;
                    let _ = self.splash_fluid(p.x, p.y.min(hy + 0.2), 5, 2.2);
                    self.push_event(EV_LOST, p.x, p.y, 0.0);
                }
                self.cleanup_orphans();
                self.recompute_rest_cov();
            }
        }

        self.refresh_goal();
        self.update_packets(dt);
        self.refresh_preview();
        self.update_link_wobble(dt);
        self.update_shapes(dt);
        // Node stress for display: max incident tension.
        for nd in self.nodes.iter_mut() {
            nd.stress = 0.0;
        }
        for l in &self.links {
            if !l.alive {
                continue;
            }
            let s = l.stress.clamp(0.0, 1.0);
            if s > self.nodes[l.a].stress {
                self.nodes[l.a].stress = s;
            }
            if s > self.nodes[l.b].stress {
                self.nodes[l.b].stress = s;
            }
        }
    }

    /// Viscoelastic strand wobble: two lateral bending modes per alive link.
    /// Mode 1 (sin πu): the middle of a strand lags behind when its chord accelerates sideways
    /// (inertia), hangs a little under gravity when slack (less under tension) and bows into a
    /// soft arch when compressed (buckling). Mode 2 (sin 2πu): an antisymmetric S-curve excited
    /// when the two ends slide past each other across the strand. Both are damped oscillators,
    /// so built fibres sway and ring down like soft gel instead of rigid sticks.
    fn update_link_wobble(&mut self, dt: f32) {
        let time = self.time;
        let wind = self.wind_current(time);
        let wmag = wind.len();
        let nodes = &self.nodes;
        for l in self.links.iter_mut() {
            if !l.alive {
                l.bend = 0.0;
                l.bend_v = 0.0;
                l.bend2 = 0.0;
                l.bend2_v = 0.0;
                l.prev_end_dv = 0.0;
                continue;
            }
            let a = &nodes[l.a];
            let b = &nodes[l.b];
            let dx = b.pos.x - a.pos.x;
            let dy = b.pos.y - a.pos.y;
            let len = (dx * dx + dy * dy).sqrt().max(0.05);
            let nx = -dy / len;
            let ny = dx / len;
            let mid_vx = 0.5 * (a.vel.x + b.vel.x);
            let mid_vy = 0.5 * (a.vel.y + b.vel.y);
            let dvn = (mid_vx - l.prev_mid_vx) * nx + (mid_vy - l.prev_mid_vy) * ny;
            l.prev_mid_vx = mid_vx;
            l.prev_mid_vy = mid_vy;
            // Inertial lag of the strand's middle behind its accelerating chord.
            l.bend_v -= dvn.clamp(-6.0, 6.0) * 0.95;
            // Gravity hang: sags when slack, straightens under tension. Compressed strands
            // buckle sideways into a soft arch (side chosen deterministically from phase).
            let tension = if l.strain > 0.0 { l.strain } else { l.stress * 0.6 };
            let sag = 0.075 * l.rest / (1.0 + 6.5 * tension.clamp(0.0, 1.5));
            let buck_sign = if (l.phase * 5.3).sin() >= 0.0 { 1.0 } else { -1.0 };
            let buck = 0.14 * l.rest * (-l.strain).clamp(0.0, 0.35) * buck_sign;
            // Steady wind pressure bows the strand toward the wind's normal component.
            let wn = wind.x * nx + wind.y * ny;
            let wind_bow = (wn * 0.022 * l.rest).clamp(-0.11 * l.rest, 0.11 * l.rest);
            let b_eq = -sag * ny + buck + wind_bow;
            let k = 195.0;
            let c = 6.2;
            l.bend_v += (k * (b_eq - l.bend) - c * l.bend_v) * dt;
            l.bend = (l.bend + l.bend_v * dt).clamp(-0.30 * l.rest, 0.30 * l.rest);
            // A passing packet nudges the strand so flowing fibres shimmer with small ripples.
            if l.flow > 0.04 {
                l.bend_v += (time * 11.0 + l.phase * 1.7).sin() * l.flow * 1.8 * dt;
            }
            // Gust flutter: two incommensurate frequencies keep every fibre shimmering
            // slightly differently; strength scales with wind speed. Both modes participate.
            if wmag > 0.02 {
                let flutter = (time * 6.1 + l.phase * 1.9).sin() * 0.62
                    + (time * 10.7 + l.phase * 3.1).sin() * 0.38;
                l.bend_v += flutter * wmag * 1.55 * dt;
                l.bend2_v += (time * 7.9 + l.phase * 2.3).sin() * wmag * 0.62 * dt;
            }
            // Second, antisymmetric mode: ends sliding past each other in the normal direction.
            let van = a.vel.x * nx + a.vel.y * ny;
            let vbn = b.vel.x * nx + b.vel.y * ny;
            let end_dv = van - vbn;
            let ddv = (end_dv - l.prev_end_dv).clamp(-8.0, 8.0);
            l.prev_end_dv = end_dv;
            l.bend2_v -= ddv * 0.62;
            if l.flow > 0.04 {
                l.bend2_v += (time * 9.0 + l.phase * 2.3).sin() * l.flow * 1.5 * dt;
            }
            let k2 = 420.0;
            let c2 = 7.6;
            l.bend2_v += (-k2 * l.bend2 - c2 * l.bend2_v) * dt;
            l.bend2 = (l.bend2 + l.bend2_v * dt).clamp(-0.16 * l.rest, 0.16 * l.rest);
        }
    }

    fn update_shapes(&mut self, dt: f32) {
        let n = self.nodes.len();
        let time = self.time;
        let mut s = vec![[0.0f32; 4]; n];
        let mut flow_load = vec![0.0f32; n];
        for l in &self.links {
            if !l.alive {
                continue;
            }
            let pa = self.nodes[l.a].pos;
            let pb = self.nodes[l.b].pos;
            let c = (pb - pa) * 0.5;
            let r = l.dir_rest * (l.rest * 0.5);
            // S += c * r^T ; identical outer product for both endpoints.
            let o = [c.x * r.x, c.x * r.y, c.y * r.x, c.y * r.y];
            if self.nodes[l.a].state == STATE_BUILT {
                for k in 0..4 {
                    s[l.a][k] += o[k];
                }
                if l.flow > 0.001 {
                    flow_load[l.a] += l.flow;
                }
            }
            if self.nodes[l.b].state == STATE_BUILT {
                for k in 0..4 {
                    s[l.b][k] += o[k];
                }
                if l.flow > 0.001 {
                    flow_load[l.b] += l.flow;
                }
            }
        }

        for i in 0..n {
            let mut nd = self.nodes[i];
            if nd.state != STATE_BUILT {
                nd.jiggle *= (-8.0 * dt).exp();
                nd.jiggle_v = 0.0;
            }
            match nd.state {
                STATE_BUILT => {
                    let cov = nd.rest_cov;
                    let cov_tr = cov[0] + cov[2];
                    let cov_det = cov[0] * cov[2] - cov[1] * cov[1];
                    // 1 = isotropic neighbourhood (both axes observable), 0 = collinear (weak axis unobservable).
                    let iso = if cov_tr > 1e-6 {
                        (4.0 * cov_det / (cov_tr * cov_tr)).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    let reg = 0.05 + 0.14 * (0.5 * cov_tr);
                    let c00 = cov[0] + reg;
                    let c01 = cov[1];
                    let c11 = cov[2] + reg;
                    let det = (c00 * c11 - c01 * c01).max(1e-5);
                    let i00 = c11 / det;
                    let i01 = -c01 / det;
                    let i11 = c00 / det;
                    let sm = s[i];
                    // A = S * C^-1, blended toward identity for stability.
                    let w = 0.9;
                    let a00 = 1.0 + (sm[0] * i00 + sm[1] * i01 - 1.0) * w;
                    let a01 = (sm[0] * i01 + sm[1] * i11) * w;
                    let a10 = (sm[2] * i00 + sm[3] * i01) * w;
                    let a11 = 1.0 + (sm[2] * i01 + sm[3] * i11 - 1.0) * w;
                    let det_a = a00 * a11 - a01 * a10;
                    // Gel gulp oscillator: packets streaming through the truss and bumps make
                    // built goo swell and settle like jelly (damped, clamped isotropic).
                    nd.jiggle_v += (150.0 * (0.085 * flow_load[i] - nd.jiggle) - 9.5 * nd.jiggle_v) * dt;
                    nd.jiggle = (nd.jiggle + nd.jiggle_v * dt).clamp(-0.05, 0.10);
                    let breathe = 1.0 + 0.014 * (time * 3.1 + nd.phase).sin() + nd.jiggle;
                    if det_a > 1e-3 {
                        // Polar decomposition A = R(theta) * U with U symmetric.
                        let theta = (a10 - a01).atan2(a00 + a11);
                        let (st, ct) = theta.sin_cos();
                        let u00 = ct * a00 + st * a10;
                        let u11 = -st * a01 + ct * a11;
                        let u01 = 0.5 * ((ct * a01 + st * a11) + (-st * a00 + ct * a10));
                        // Eigen-decomposition U = V * diag(l1, l2) * V^T (l1 >= l2).
                        let mid = 0.5 * (u00 + u11);
                        let rad = (0.25 * (u00 - u11) * (u00 - u11) + u01 * u01).sqrt();
                        let l1 = mid + rad;
                        let l2 = mid - rad;
                        // Jelly band on true singular values: bulges and stretches like a droplet,
                        // never collapses into a flat sheet.
                        let s1 = l1.clamp(0.85, 1.15);
                        let s2_raw = l2.clamp(0.85, 1.15);
                        // The weak axis of a chain / single-link goo is unobservable in the rest
                        // covariance; replace its collapsed component with a volume-preserving puff.
                        let s2_puff = (1.0 - 0.42 * (s1 - 1.0)).clamp(0.94, 1.02);
                        let mut s1 = s1;
                        let mut s2 = s2_raw + (s2_puff - s2_raw) * (1.0 - iso) * 0.92;
                        // Hard aspect guard: neither principal stretch may outgrow the other by > 1.24x.
                        if s1 > s2 * 1.24 {
                            s2 = s1 / 1.24;
                        } else if s2 > s1 * 1.24 {
                            s1 = s2 / 1.24;
                        }
                        s1 = (s1 * breathe).clamp(0.84, 1.17);
                        s2 = (s2 * breathe).clamp(0.84, 1.17);
                        if s1 > s2 * 1.24 {
                            s2 = s1 / 1.24;
                        } else if s2 > s1 * 1.24 {
                            s1 = s2 / 1.24;
                        }
                        // Rebuild the symmetric stretch V * diag(s1, s2) * V^T, then F = R * stretch.
                        let phi = 0.5 * (2.0 * u01).atan2(u00 - u11);
                        let (sp, cp) = phi.sin_cos();
                        let m00 = cp * cp * s1 + sp * sp * s2;
                        let m01 = cp * sp * (s1 - s2);
                        let m11 = sp * sp * s1 + cp * cp * s2;
                        nd.f = [
                            ct * m00 - st * m01,
                            st * m00 + ct * m01,
                            ct * m01 - st * m11,
                            st * m01 + ct * m11,
                        ];
                    } else {
                        nd.f = [breathe, 0.0, 0.0, breathe];
                    }
                }
                STATE_FREE | STATE_HELD => {
                    // Damped squash-and-stretch oscillator (jelly, not pancake).
                    let kv = if nd.variant == VAR_FLOATY { 80.0 } else { 132.0 };
                    let cv = if nd.variant == VAR_FLOATY { 10.0 } else { 12.5 };
                    nd.squash_v += (-kv * nd.squash - cv * nd.squash_v) * dt;
                    nd.squash = (nd.squash + nd.squash_v * dt).clamp(-0.15, 0.17);

                    let speed = nd.vel.len();
                    let floaty = nd.variant == VAR_FLOATY;
                    let breathe = if floaty {
                        0.05 * (time * 2.4 + nd.phase).sin()
                    } else {
                        0.032 * (time * 2.6 + nd.phase).sin()
                            + 0.015 * (time * 1.3 + nd.phase * 1.7).sin()
                    };
                    let (mut sx, mut sy, theta) = if nd.state == STATE_HELD {
                        let stretch = (speed * 0.016).clamp(0.0, 0.15);
                        let th = if speed > 0.8 {
                            nd.vel.y.atan2(nd.vel.x)
                        } else {
                            0.0
                        };
                        (1.0 + stretch, 1.0 - 0.70 * stretch, th)
                    } else {
                        let stretch = if floaty {
                            0.0
                        } else {
                            (speed * 0.011).clamp(0.0, 0.13)
                        };
                        let th = if speed > 1.6 && !floaty {
                            nd.vel.y.atan2(nd.vel.x)
                        } else {
                            0.08 * (time * 1.8 + nd.phase).sin() * if floaty { 2.2 } else { 1.0 }
                        };
                        (
                            1.0 + nd.squash + breathe + stretch,
                            1.0 - 0.78 * nd.squash - 0.85 * breathe - 0.80 * stretch,
                            th,
                        )
                    };
                    // Plumpness guard: a blob may wobble / stretch like a drop, never flatten into a disc.
                    sx = sx.clamp(0.83, 1.17);
                    sy = sy.clamp(0.83, 1.17);
                    if sx > sy * 1.26 {
                        sy = sx / 1.26;
                    } else if sy > sx * 1.26 {
                        sx = sy / 1.26;
                    }
                    let (sn, cs) = theta.sin_cos();
                    // F = R(theta) * diag(sx, sy)
                    nd.f = [cs * sx, sn * sx, -sn * sy, cs * sy];
                }
                STATE_ANCHOR => {
                    let p = 1.0 + 0.04 * (time * 1.7 + nd.phase).sin();
                    nd.f = [p, 0.0, 0.0, p];
                }
                _ => {
                    nd.f = [1.0, 0.0, 0.0, 1.0];
                }
            }
            self.nodes[i] = nd;
        }
    }

    // ---------------------------------------------------------------- views

    fn push_event(&mut self, code: f32, x: f32, y: f32, value: f32) {
        if self.events.len() > 4 * 128 {
            self.events.drain(0..4 * 32);
        }
        self.events.push(code);
        self.events.push(x);
        self.events.push(y);
        self.events.push(value);
    }

    fn build_views(&mut self) {
        // Nodes: 16 floats each.
        self.node_view.clear();
        self.node_view.reserve(self.nodes.len() * 16);
        for nd in &self.nodes {
            self.node_view.push(nd.pos.x);
            self.node_view.push(nd.pos.y);
            self.node_view.push(nd.vel.x);
            self.node_view.push(nd.vel.y);
            self.node_view.push(nd.radius);
            self.node_view.push(nd.state as f32);
            self.node_view.push(nd.variant as f32);
            self.node_view.push(nd.seed as f32);
            self.node_view.push(nd.f[0]);
            self.node_view.push(nd.f[1]);
            self.node_view.push(nd.f[2]);
            self.node_view.push(nd.f[3]);
            self.node_view.push(nd.stress);
            self.node_view.push(nd.squash);
            self.node_view.push(nd.impact);
            self.node_view.push(nd.phase);
        }

        // Links: 16 floats each, living links only.
        self.link_view.clear();
        self.link_view.reserve(self.links.len() * 16);
        for l in &self.links {
            if !l.alive {
                continue;
            }
            let a = self.nodes[l.a].pos;
            let b = self.nodes[l.b].pos;
            let len = (b - a).len();
            self.link_view.push(a.x);
            self.link_view.push(a.y);
            self.link_view.push(b.x);
            self.link_view.push(b.y);
            self.link_view.push(l.rest);
            self.link_view.push(len);
            self.link_view.push(l.stress.clamp(0.0, 1.0));
            self.link_view.push(l.strain);
            self.link_view.push((l.heat / self.break_heat).clamp(0.0, 1.0));
            self.link_view.push(l.flow.clamp(0.0, 1.0));
            self.link_view.push(l.age);
            self.link_view.push(l.bend);
            self.link_view.push(l.phase);
            self.link_view.push(l.a as f32);
            self.link_view.push(l.b as f32);
            // Slot 15 carries the second bending mode (formerly λ, which JS never consumed).
            self.link_view.push(l.bend2);
        }

        // Flow packets: 8 floats each (active ones only).
        self.flow_view.clear();
        for p in &self.packets {
            if !p.active {
                continue;
            }
            let pos = self.packet_position(p);
            let prog = (p.distance / p.total.max(0.05)).clamp(0.0, 1.0);
            self.flow_view.push(pos.x);
            self.flow_view.push(pos.y);
            self.flow_view.push(p.radius);
            self.flow_view.push(p.variant as f32);
            self.flow_view.push(p.seed as f32);
            self.flow_view.push(prog);
            self.flow_view.push((p.speed / 4.0).clamp(0.0, 1.0));
            self.flow_view.push(p.phase);
        }

        // Warm-air columns: 6 floats each [x, y, rx, ry, strength, phase].
        self.updraft_view.clear();
        for up in &self.updrafts {
            self.updraft_view.push(up.pos.x);
            self.updraft_view.push(up.pos.y);
            self.updraft_view.push(up.rx);
            self.updraft_view.push(up.ry);
            self.updraft_view.push(up.strength);
            self.updraft_view.push(up.phase);
        }

        self.fluid.build_view(&mut self.fluid_view);
    }

    // ---------------------------------------------------------------- JS-facing raw buffers

    pub fn nodes_ptr(&self) -> *const f32 {
        self.node_view.as_ptr()
    }

    pub fn node_count(&self) -> u32 {
        self.nodes.len() as u32
    }

    pub fn links_ptr(&self) -> *const f32 {
        self.link_view.as_ptr()
    }

    pub fn link_count(&self) -> u32 {
        (self.link_view.len() / 16) as u32
    }

    pub fn flows_ptr(&self) -> *const f32 {
        self.flow_view.as_ptr()
    }

    pub fn flows_count(&self) -> u32 {
        (self.flow_view.len() / 8) as u32
    }

    pub fn events_ptr(&self) -> *const f32 {
        self.events.as_ptr()
    }

    pub fn events_count(&self) -> u32 {
        (self.events.len() / 4) as u32
    }

    pub fn clear_events(&mut self) {
        self.events.clear();
    }

    pub fn preview_ptr(&self) -> *const u32 {
        self.preview.as_ptr()
    }

    pub fn preview_count(&self) -> u32 {
        self.preview.len() as u32
    }

    pub fn held_id(&self) -> i32 {
        self.held.map(|i| i as i32).unwrap_or(-1)
    }

    pub fn held_target(&self) -> Vec<f32> {
        vec![self.held_target.x, self.held_target.y]
    }

    pub fn fluid_ptr(&self) -> *const f32 {
        self.fluid_view.as_ptr()
    }

    pub fn fluid_len(&self) -> u32 {
        (self.fluid_view.len() / 4) as u32
    }

    pub fn updrafts_ptr(&self) -> *const f32 {
        self.updraft_view.as_ptr()
    }

    pub fn updrafts_count(&self) -> u32 {
        self.updrafts.len() as u32
    }

    pub fn time(&self) -> f32 {
        self.time
    }

    pub fn is_complete(&self) -> bool {
        self.collected >= self.required && self.required > 0
    }

    /// Update the candidate preview for the currently held goo. Called from step; also
    /// usable right after programmatic target changes.
    pub fn refresh_preview(&mut self) {
        self.preview.clear();
        if let Some(id) = self.held {
            let nd = self.nodes[id];
            if nd.state == STATE_HELD {
                let target = self.clamp_target(self.held_target);
                for c in self.compute_candidates(target, id) {
                    self.preview.push(c as u32);
                }
            }
        }
    }

    pub fn stats_json(&self) -> String {
        let mut free = 0u32;
        let mut free_floaty = 0u32;
        let mut built = 0u32;
        let mut transit = 0u32;
        let mut lost = 0u32;
        for nd in &self.nodes {
            match nd.state {
                STATE_FREE => {
                    free += 1;
                    if nd.variant == VAR_FLOATY {
                        free_floaty += 1;
                    }
                }
                STATE_BUILT => built += 1,
                STATE_LOST => lost += 1,
                _ => {}
            }
        }
        for p in &self.packets {
            if p.active {
                transit += 1;
            }
        }
        let mut max_stress = 0.0f32;
        let mut sum_stress = 0.0f32;
        let mut alive_links = 0u32;
        for l in &self.links {
            if l.alive {
                alive_links += 1;
                let s = l.stress.clamp(0.0, 1.0);
                max_stress = max_stress.max(s);
                sum_stress += s;
            }
        }
        let avg_stress = if alive_links > 0 {
            sum_stress / alive_links as f32
        } else {
            0.0
        };
        let held = if self.held.is_some() { 1 } else { 0 };
        let complete = if self.is_complete() { 1 } else { 0 };
        let cursor = if self.held.is_some() {
            let p = self.held_target;
            (p.x, p.y)
        } else {
            (0.0, 0.0)
        };
        format!(
            "{{\"collected\":{},\"required\":{},\"free\":{},\"free_floaty\":{},\"built\":{},\"transit\":{},\"lost\":{},\"links\":{},\"pipe_contact\":{},\"pipe_connected\":{},\"max_stress\":{:.3},\"avg_stress\":{:.3},\"broken\":{},\"lost_total\":{},\"fluid\":{},\"held\":{},\"complete\":{},\"time\":{:.2},\"cursor\":[{:.2},{:.2}],\"counts\":[{},{},{}]}}",
            self.collected,
            self.required,
            free,
            free_floaty,
            built,
            transit,
            lost,
            alive_links,
            if self.pipe_contact { 1 } else { 0 },
            if self.pipe_connected { 1 } else { 0 },
            max_stress,
            avg_stress,
            self.broken_links,
            self.lost_count,
            self.fluid.len(),
            held,
            complete,
            self.time,
            cursor.0,
            cursor.1,
            self.collected,
            transit,
            free
        )
    }
}

impl Default for GooWorld {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_floor(w: &mut GooWorld) {
        w.reset(-12.0, -6.75, 12.0, 6.75);
        w.add_terrain_segment(-13.0, -1.0, 13.0, -1.0, 0.8, 0.03);
        w.set_gravity(15.5);
    }

    fn pick_build(w: &mut GooWorld, id: i32, x: f32, y: f32) -> u32 {
        w.refresh_preview();
        let got = w.start_hold(x, y, 0.7);
        assert_eq!(got, id, "start_hold should pick the goo just placed at ({x},{y})");
        w.set_held_target(x, y);
        let created = w.commit_held();
        created
    }

    /// Singular values of a column-major deformation gradient [f00, f10, f01, f11].
    fn svals(f: [f32; 4]) -> (f32, f32) {
        let (a, c, b, d) = (f[0], f[1], f[2], f[3]);
        let tr = a * a + b * b + c * c + d * d;
        let det = a * d - b * c;
        let disc = (tr * tr - 4.0 * det * det).max(0.0).sqrt();
        (((tr + disc) * 0.5).sqrt(), ((tr - disc) * 0.5).sqrt())
    }

    #[test]
    fn free_goo_lands_on_floor_without_nan() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        let a = w.add_free(0.0, 2.0, 0);
        for _ in 0..180 {
            w.step(1.0 / 60.0);
        }
        let nd = w.nodes[a as usize];
        assert!(nd.pos.x.is_finite() && nd.pos.y.is_finite());
        // floor at -1.0, radius 0.42 => resting y around -0.55
        assert!(nd.pos.y > -0.75 && nd.pos.y < -0.35, "y={}", nd.pos.y);
        assert!(nd.vel.len() < 2.0, "should settle, v={}", nd.vel.len());
    }

    #[test]
    fn stray_free_goo_drifts_back_to_its_home() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        let g = w.add_free(-6.0, -0.55, 0) as usize;
        // Simulate the goo having rolled/slid 8 units to the right of its inlet.
        w.nodes[g].pos = v2(2.0, -0.55);
        w.nodes[g].prev = v2(2.0, -0.55);
        w.nodes[g].vel = v2(0.0, 0.0);
        for _ in 0..600 {
            w.step(1.0 / 60.0);
        }
        let nd = w.nodes[g];
        assert!(nd.pos.x.is_finite() && nd.pos.y.is_finite());
        assert_eq!(nd.state, STATE_FREE);
        assert!(
            (nd.pos.x - (-6.0)).abs() < 1.3,
            "stray goo should drift back to its inlet, x={}",
            nd.pos.x
        );
        assert!(nd.vel.x.abs() < 0.6, "stray goo should settle at its inlet, vx={}", nd.vel.x);
        assert!(nd.pos.y > -0.75 && nd.pos.y < -0.35, "y={}", nd.pos.y);
    }

    #[test]
    fn truss_bridge_stands_under_weight() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        w.add_anchor(8.0, 1.0, false);
        // Triangulated truss: bottom chord 0 - g1 - g2 - g3 - 8, top chord g1 - g4 - g3
        let g1 = w.add_free(2.0, 1.0, 0);
        assert!(pick_build(&mut w, g1, 2.0, 1.0) >= 1);
        let g2 = w.add_free(4.0, 1.0, 0);
        let _ = pick_build(&mut w, g2, 4.0, 1.0);
        let g3 = w.add_free(6.0, 1.0, 0);
        let _ = pick_build(&mut w, g3, 6.0, 1.0);
        let g4 = w.add_free(4.0, 2.6, 0);
        let c4 = pick_build(&mut w, g4, 4.0, 2.6);
        assert_eq!(c4, 2, "top node should attach to two lower nodes");
        // Hang a weight below the middle using a strut to both g2 and g4.
        let wgt = w.add_free(4.0, -0.8, 0);
        w.set_build_range(3.8, 0.92);
        let cw = pick_build(&mut w, wgt, 4.0, -0.8);
        assert_eq!(cw, 2);
        let mut worst_sag: f32 = 0.0;
        for _ in 0..360 {
            w.step(1.0 / 60.0);
            let n2 = w.nodes[g2 as usize];
            assert!(n2.pos.x.is_finite(), "bridge exploded");
            worst_sag = worst_sag.max(1.0 - n2.pos.y);
        }
        let alive = w.links.iter().filter(|l| l.alive).count();
        let total = w.links.len();
        assert_eq!(alive, total, "truss links broke unexpectedly ({alive}/{total})");
        assert!(worst_sag > 0.005, "bridge should wobble visibly, sag={worst_sag}");
        assert!(worst_sag < 2.8, "bridge sagged too far: {worst_sag}");
        let n2 = w.nodes[g2 as usize];
        assert!((n2.pos.x - 4.0).abs() < 2.0 && n2.pos.y > -1.5, "truss drifted: {:?}", n2.pos);
        let _ = g1;
    }

    #[test]
    fn jelly_shapes_stay_plump_under_load_and_impact() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        w.add_anchor(3.0, 0.8, false);
        let bridge = w.add_free(2.35, 2.0, 0) as usize;
        assert_eq!(pick_build(&mut w, bridge as i32, 2.35, 2.0), 2);
        // A goo dropped from high up to trigger a hard landing squash.
        let drop_id = w.add_free(7.0, 5.0, 0) as usize;
        let mut max_bend = 0.0f32;
        for _ in 0..240 {
            w.step(1.0 / 60.0);
            for &i in &[bridge, drop_id] {
                let nd = w.nodes[i];
                let (smax, smin) = svals(nd.f);
                assert!(smax.is_finite() && smin.is_finite());
                assert!(smin > 0.78, "node {i} collapsed into a sheet: svals=({smax},{smin})");
                assert!(smax < 1.22, "node {i} over-stretched: svals=({smax},{smin})");
                assert!(smax / smin < 1.34, "node {i} too flat: svals=({smax},{smin})");
            }
            for l in &w.links {
                if l.alive {
                    max_bend = max_bend.max(l.bend.abs());
                }
            }
        }
        assert!(max_bend > 0.002, "strands should bow under load, max bend={max_bend}");
    }

    #[test]
    fn link_wobble_responds_to_motion_and_rings_down() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        w.add_anchor(3.0, 1.0, false);
        let g = w.add_free(1.5, 2.2, 0) as usize;
        assert_eq!(pick_build(&mut w, g as i32, 1.5, 2.2), 2);
        for _ in 0..90 {
            w.step(1.0 / 60.0);
        }
        let mut peak = 0.0f32;
        for k in 0..60 {
            if k == 0 {
                // Kick the bridge sideways: the two strands must bow.
                w.nodes[g].pos.x += 0.35;
                w.nodes[g].prev = w.nodes[g].pos;
                w.nodes[g].vel = v2(6.0, 0.0);
            }
            w.step(1.0 / 60.0);
            for l in &w.links {
                if l.alive {
                    peak = peak.max(l.bend.abs());
                    assert!(l.bend.is_finite() && l.bend_v.is_finite());
                    assert!(l.bend.abs() <= 0.30 * l.rest + 1e-4, "bend out of bounds: {}", l.bend);
                }
            }
        }
        assert!(peak > 0.012, "strand should bow when kicked, peak={peak}");
        // Let the bridge calm down, then check that a pure bending oscillation rings down.
        for _ in 0..180 {
            w.step(1.0 / 60.0);
        }
        for l in w.links.iter_mut() {
            if l.alive {
                l.bend = 0.0;
                l.bend_v = 7.0;
            }
        }
        let mut ring_peak = 0.0f32;
        for _ in 0..120 {
            w.step(1.0 / 60.0);
            for l in &w.links {
                if l.alive {
                    ring_peak = ring_peak.max(l.bend.abs());
                }
            }
        }
        let tail: f32 = w.links.iter().filter(|l| l.alive).map(|l| l.bend.abs()).fold(0.0, f32::max);
        assert!(ring_peak > 0.05, "bending mode should be visible, ring_peak={ring_peak}");
        assert!(
            tail < ring_peak * 0.4,
            "wobble should ring down: ring_peak={ring_peak} tail={tail}"
        );
    }

    #[test]
    fn link_second_bend_mode_rings_down() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        w.add_anchor(3.0, 1.0, false);
        let g = w.add_free(1.5, 2.2, 0) as usize;
        assert_eq!(pick_build(&mut w, g as i32, 1.5, 2.2), 2);
        for _ in 0..90 {
            w.step(1.0 / 60.0);
        }
        // Yank only the middle goo downward: the anchored ends stay put, shearing the strands.
        w.nodes[g].pos.y -= 0.4;
        w.nodes[g].prev = w.nodes[g].pos;
        w.nodes[g].vel = v2(0.0, -6.0);
        let mut shear_peak = 0.0f32;
        for _ in 0..48 {
            w.step(1.0 / 60.0);
            for l in &w.links {
                if l.alive {
                    shear_peak = shear_peak.max(l.bend2.abs());
                    assert!(l.bend2.is_finite() && l.bend2_v.is_finite());
                    assert!(l.bend2.abs() <= 0.16 * l.rest + 1e-4, "bend2 out of bounds: {}", l.bend2);
                }
            }
        }
        assert!(shear_peak > 0.01, "end shear should excite the S-curve mode, peak={shear_peak}");
        // Calm down, then verify the mode itself is a decaying oscillator.
        for _ in 0..240 {
            w.step(1.0 / 60.0);
        }
        for l in w.links.iter_mut() {
            if l.alive {
                l.bend2 = 0.0;
                l.bend2_v = 6.0;
            }
        }
        let mut ring_peak = 0.0f32;
        for _ in 0..120 {
            w.step(1.0 / 60.0);
            for l in &w.links {
                if l.alive {
                    ring_peak = ring_peak.max(l.bend2.abs());
                }
            }
        }
        let tail = w.links.iter().filter(|l| l.alive).map(|l| l.bend2.abs()).fold(0.0, f32::max);
        assert!(ring_peak > 0.02, "S-curve mode should ring, ring_peak={ring_peak}");
        assert!(
            tail < ring_peak * 0.4,
            "S-curve should die out: ring_peak={ring_peak} tail={tail}"
        );
    }

    #[test]
    fn sustained_tension_snaps_tether_and_orphan_becomes_free() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        let g = w.add_free(2.0, 1.0, 0) as usize;
        let c = pick_build(&mut w, g as i32, 2.0, 1.0);
        assert_eq!(c, 1);
        assert_eq!(w.nodes[g].state, STATE_BUILT);
        let mut broke = false;
        for _ in 0..240 {
            let nd = &mut w.nodes[g];
            nd.pos = v2(5.5, 1.0); // 2.75x rest length => instant snap
            nd.prev = nd.pos;
            nd.vel = v2(0.0, 0.0);
            w.step(1.0 / 60.0);
            if w.links.iter().all(|l| !l.alive) {
                broke = true;
                break;
            }
        }
        assert!(broke, "tether should snap");
        assert_eq!(w.nodes[g].state, STATE_FREE, "orphan should become free");
    }

    #[test]
    fn bridge_to_pipe_triggers_flow_and_collects_goo() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        let src = w.add_anchor(0.0, 1.0, true);
        let _b = w.add_anchor(3.0, 0.8, false);
        let g = w.add_free(2.35, 2.0, 0);
        let c = pick_build(&mut w, g, 2.35, 2.0);
        assert_eq!(c, 2, "single goo should lock onto both anchors");
        // Spare goos waiting on the floor, away from the structure.
        for k in 0..5 {
            w.add_free(-4.0 + k as f32 * 0.9, -0.5, 0);
        }
        w.set_goal(3.2, 2.0, 1.3, src, 3);
        w.set_spawn_point(-3.0, -0.2);
        w.set_packet_speed(6.0, 0.12);
        let mut connected = false;
        let mut collected = 0;
        for _ in 0..900 {
            w.step(1.0 / 60.0);
            if w.pipe_connected {
                connected = true;
            }
            collected = w.collected;
            if collected >= 3 {
                break;
            }
        }
        assert!(connected, "structure should connect source to pipe");
        assert!(collected >= 3, "expected 3 collected, got {collected}");
        let json = w.stats_json();
        assert!(json.contains("\"collected\":3"));
    }

    #[test]
    fn flow_packets_travel_from_source_toward_pipe() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        let src = w.add_anchor(0.0, 1.0, true);
        let _b = w.add_anchor(3.0, 0.8, false);
        let g = w.add_free(2.35, 2.0, 0) as usize;
        assert_eq!(pick_build(&mut w, g as i32, 2.35, 2.0), 2);
        for k in 0..5 {
            w.add_free(-4.0 + k as f32 * 0.9, -0.5, 0);
        }
        w.set_goal(3.2, 2.0, 1.3, src, 3);
        w.set_spawn_point(-3.0, -0.2);
        w.set_packet_speed(6.0, 0.12);
        // The links are stored as (new goo, support) — i.e. reversed relative to the BFS path
        // src -> g — so sample the rendered packet position projected onto that chord.
        let mut tracked: Option<u32> = None;
        let mut first_proj: Option<f32> = None;
        let mut last_proj = 0.0f32;
        let mut prev_proj = f32::NEG_INFINITY;
        let mut monotonic = true;
        for _ in 0..240 {
            w.step(1.0 / 60.0);
            let pi = match tracked {
                Some(seed) => match w.packets.iter().position(|p| p.active && p.seed == seed) {
                    Some(i) => i,
                    None => break, // tracked packet has been collected
                },
                None => match w.packets.iter().position(|p| p.active) {
                    Some(i) => {
                        tracked = Some(w.packets[i].seed);
                        i
                    }
                    None => continue,
                },
            };
            let a = w.nodes[src as usize].pos;
            let b = w.nodes[g].pos;
            let ab = b - a;
            let len = ab.len().max(1e-4);
            let dir = ab * (1.0 / len);
            let pos = w.packet_position(&w.packets[pi]);
            let proj = (pos - a).dot(dir) / len;
            if first_proj.is_none() {
                first_proj = Some(proj);
            }
            if proj < prev_proj - 0.02 {
                monotonic = false;
            }
            prev_proj = proj;
            last_proj = proj;
        }
        let first = first_proj.expect("a flow packet should be emitted");
        assert!(first < 0.35, "packet should start at the source anchor, first_proj={first}");
        assert!(last_proj > 0.75, "packet should reach the pipe end, last_proj={last_proj}");
        assert!(
            last_proj > first + 0.5,
            "flow must move toward the pipe: {first} -> {last_proj}"
        );
        assert!(monotonic, "flow progress along the path should not run backwards");
    }

    #[test]
    fn undo_restores_last_built_goo_to_home() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        let id = w.add_free(2.0, 1.0, 0) as usize;
        let _ = pick_build(&mut w, id as i32, 2.0, 1.0);
        assert_eq!(w.nodes[id].state, STATE_BUILT);
        assert!(w.undo());
        assert_eq!(w.nodes[id].state, STATE_FREE);
        let d = (w.nodes[id].pos - w.nodes[id].home).len();
        assert!(d < 2.0, "undo should send goo back near home, d={d}");
    }

    #[test]
    fn floaty_free_is_buoyant_and_gentle() {
        let mut w = GooWorld::new();
        w.reset(-12.0, -6.75, 12.0, 6.75);
        let f = w.add_free(0.0, -2.0, 1);
        for _ in 0..240 {
            w.step(1.0 / 60.0);
        }
        let nd = w.nodes[f as usize];
        assert!(nd.pos.y.is_finite());
        assert!(nd.pos.y > 4.0, "floaty should rise to ceiling, y={}", nd.pos.y);
    }

    #[test]
    fn fluid_pool_visible_in_view() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_terrain_segment(-3.0, 1.0, -2.5, -1.0, 0.8, 0.05);
        w.add_terrain_segment(2.5, -1.0, 3.0, 1.0, 0.8, 0.05);
        let n = w.spawn_pool(-2.2, 2.2, -0.95, 4, 0.3, 0.34);
        assert!(n > 30);
        w.finalize_fluid();
        for _ in 0..120 {
            w.step(1.0 / 60.0);
        }
        assert!(w.fluid_len() > 20);
        assert!(w.fluid_ptr() as usize != 0);
    }

    #[test]
    fn wind_bows_and_flutters_links() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_anchor(0.0, 1.0, true);
        w.add_anchor(3.0, 1.0, false);
        let g = w.add_free(1.5, 0.4, 0) as usize;
        assert_eq!(pick_build(&mut w, g as i32, 1.5, 0.4), 2);
        for _ in 0..120 {
            w.step(1.0 / 60.0);
        }
        // World-space upward bow of both strands (bend is signed along each link's own
        // normal, and the two normals point opposite ways, so project onto +y).
        let uplift = |w: &GooWorld| -> f32 {
            w.links
                .iter()
                .filter(|l| l.alive)
                .map(|l| {
                    let a = w.nodes[l.a].pos;
                    let b = w.nodes[l.b].pos;
                    let len = (b - a).len().max(1e-4);
                    l.bend * (b.x - a.x) / len
                })
                .sum::<f32>()
                / 2.0
        };
        let alive0 = w.links.iter().filter(|l| l.alive).count();
        assert_eq!(alive0, 2, "bridge links should survive settling");
        // Calm air: the strands settle hanging slightly downward (negative uplift).
        let calm = uplift(&w);
        assert!(calm < -0.02, "gravity should sag the strands, calm={calm}");
        // A steady wind blowing straight up bows both strands up and keeps them fluttering.
        w.set_wind(0.0, 1.0, 4.4, 0.0, 6.0);
        let mut lo = f32::INFINITY;
        let mut hi = f32::NEG_INFINITY;
        let mut sum = 0.0f32;
        let mut cnt = 0.0f32;
        for _ in 0..150 {
            w.step(1.0 / 60.0);
            for l in &w.links {
                if l.alive {
                    assert!(l.bend.is_finite() && l.bend_v.is_finite());
                    assert!(l.bend.abs() <= 0.30 * l.rest + 1e-4);
                }
            }
            let u = uplift(&w);
            lo = lo.min(u);
            hi = hi.max(u);
            sum += u;
            cnt += 1.0;
        }
        let mean = sum / cnt;
        assert!(mean > calm + 0.03, "wind should bow strands up: calm={calm} mean={mean}");
        assert!(mean > 0.02, "steady wind bow should be clearly visible, mean={mean}");
        assert!(hi - lo > 0.002, "steady wind should still flutter, span={}", hi - lo);
    }

    #[test]
    fn flowing_packets_make_built_goo_jiggle() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        let src = w.add_anchor(0.0, 1.0, true);
        let _b = w.add_anchor(3.0, 0.8, false);
        let g = w.add_free(2.35, 2.0, 0) as usize;
        assert_eq!(pick_build(&mut w, g as i32, 2.35, 2.0), 2);
        for k in 0..5 {
            w.add_free(-4.0 + k as f32 * 0.9, -0.5, 0);
        }
        w.set_goal(3.2, 2.0, 1.3, src, 3);
        w.set_spawn_point(-3.0, -0.2);
        w.set_packet_speed(6.0, 0.12);
        let mut max_jiggle = 0.0f32;
        for _ in 0..600 {
            w.step(1.0 / 60.0);
            max_jiggle = max_jiggle.max(w.nodes[g].jiggle.abs());
            assert!(w.nodes[g].jiggle.is_finite());
        }
        assert!(max_jiggle > 0.004, "flow should make built goo gulp, max={max_jiggle}");
        assert!(max_jiggle < 0.12, "gulp should stay clamped, max={max_jiggle}");
    }

    #[test]
    fn updraft_lifts_free_goo_and_lightens_built_span() {
        // Free goo hovering inside a strong column rises.
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        w.add_updraft(0.0, 0.0, 2.5, 3.0, 26.0);
        let g = w.add_free(0.2, 0.0, 0) as usize;
        let y0 = w.nodes[g].pos.y;
        for _ in 0..48 {
            w.step(1.0 / 60.0);
        }
        let nd = w.nodes[g];
        assert!(nd.pos.y.is_finite());
        assert!(nd.pos.y > y0 + 0.8, "updraft should carry free goo upward, y={}", nd.pos.y);
        assert_eq!(w.updrafts_count(), 1);
        assert!(!w.updrafts_ptr().is_null());

        // Lightened span: a built goo hanging in a V between two high anchors is lifted once
        // the column's pull on built goo beats gravity.
        let mut w2 = GooWorld::new();
        setup_floor(&mut w2);
        // Park the default pipe far away so the suction pin does not hold the test node.
        w2.set_goal(11.0, 5.5, 0.5, -1, 99);
        w2.add_anchor(-1.5, 2.0, true);
        w2.add_anchor(1.5, 2.0, false);
        let n1 = w2.add_free(0.0, 1.1, 0) as usize;
        assert_eq!(pick_build(&mut w2, n1 as i32, 0.0, 1.1), 2);
        for _ in 0..150 {
            w2.step(1.0 / 60.0);
        }
        let plain = w2.nodes[n1].pos.y;
        w2.add_updraft(0.0, 1.2, 2.4, 3.0, 30.0);
        for _ in 0..180 {
            w2.step(1.0 / 60.0);
        }
        let lifted = w2.nodes[n1].pos.y;
        assert!(
            lifted > plain + 0.15,
            "updraft should lift built goo: plain={plain} lifted={lifted}"
        );
        assert!(w2.nodes[n1].pos.x.is_finite() && w2.nodes[n1].pos.y.is_finite());
    }

    #[test]
    fn swinging_anchor_carries_built_goo() {
        let mut w = GooWorld::new();
        setup_floor(&mut w);
        let _a = w.add_anchor(0.0, 1.5, true);
        let b = w.add_anchor(3.0, 1.5, false) as usize;
        w.set_anchor_swing(b as i32, 3.0, 3.0, 0.35, 3.0, 0.0);
        let g = w.add_free(1.5, 2.2, 0) as usize;
        assert_eq!(pick_build(&mut w, g as i32, 1.5, 2.2), 2);
        let mut min_x = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut survive = true;
        for _ in 0..240 {
            w.step(1.0 / 60.0);
            let bx = w.nodes[b].pos.x;
            assert!(bx.is_finite() && w.nodes[g].pos.x.is_finite());
            min_x = min_x.min(bx);
            max_x = max_x.max(bx);
            if !w.links.iter().any(|l| l.alive && (l.a == b || l.b == b)) {
                survive = false;
            }
        }
        assert!(survive, "links to the pendulum anchor should survive a gentle swing");
        assert!(max_x - min_x > 0.4, "anchor should swing, range={}", max_x - min_x);
        let d = (w.nodes[g].pos - w.nodes[b].pos).len();
        assert!(d < 2.4, "attached goo should follow the anchor, d={d}");

        // Patrol elevator: anchor glides between two points and reaches both.
        let mut w2 = GooWorld::new();
        setup_floor(&mut w2);
        let a2 = w2.add_anchor(0.0, 0.5, false) as usize;
        w2.set_anchor_patrol(a2 as i32, 0.0, 0.2, 0.0, 1.8, 2.0, 0.0);
        let mut ylo = f32::INFINITY;
        let mut yhi = f32::NEG_INFINITY;
        for _ in 0..180 {
            w2.step(1.0 / 60.0);
            let y = w2.nodes[a2].pos.y;
            ylo = ylo.min(y);
            yhi = yhi.max(y);
        }
        assert!(yhi - ylo > 1.2, "patrol anchor should traverse its path, range={}", yhi - ylo);
    }
}
