export class GooWorld {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        GooWorldFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_gooworld_free(ptr, 0);
    }
    /**
     * Static attach point. `is_source` decorates it as the goo inlet marker.
     * @param {number} x
     * @param {number} y
     * @param {boolean} is_source
     * @returns {number}
     */
    add_anchor(x, y, is_source) {
        const ret = wasm.gooworld_add_anchor(this.__wbg_ptr, x, y, is_source);
        return ret;
    }
    /**
     * Add a free goo. variant: 0 = normal, 1 = floaty (buoyant, lighter).
     * @param {number} x
     * @param {number} y
     * @param {number} variant
     * @returns {number}
     */
    add_free(x, y, variant) {
        const ret = wasm.gooworld_add_free(this.__wbg_ptr, x, y, variant);
        return ret;
    }
    /**
     * @param {number} cx
     * @param {number} cy
     * @param {number} r
     * @param {number} friction
     */
    add_terrain_circle(cx, cy, r, friction) {
        wasm.gooworld_add_terrain_circle(this.__wbg_ptr, cx, cy, r, friction);
    }
    /**
     * @param {number} ax
     * @param {number} ay
     * @param {number} bx
     * @param {number} by
     * @param {number} friction
     * @param {number} radius
     * @returns {number}
     */
    add_terrain_segment(ax, ay, bx, by, friction, radius) {
        const ret = wasm.gooworld_add_terrain_segment(this.__wbg_ptr, ax, ay, bx, by, friction, radius);
        return ret >>> 0;
    }
    /**
     * Register a warm-air column (ellipse centred at x,y with radii rx,ry). `strength` is the
     * upward acceleration at its core for a free goo; built goo receive 72% (lightening a span
     * without tearing it out of the hands of gravity).
     * @param {number} x
     * @param {number} y
     * @param {number} rx
     * @param {number} ry
     * @param {number} strength
     */
    add_updraft(x, y, rx, ry, strength) {
        wasm.gooworld_add_updraft(this.__wbg_ptr, x, y, rx, ry, strength);
    }
    /**
     * Release the held goo without connecting it (it drops at its current position).
     */
    cancel_hold() {
        wasm.gooworld_cancel_hold(this.__wbg_ptr);
    }
    clear_events() {
        wasm.gooworld_clear_events(this.__wbg_ptr);
    }
    clear_fluid() {
        wasm.gooworld_clear_fluid(this.__wbg_ptr);
    }
    /**
     * Clear all fluid and refill the pool using the last pool description. JS calls this on reset.
     * @param {number} kill_y
     */
    clear_fluid_below(kill_y) {
        wasm.gooworld_clear_fluid_below(this.__wbg_ptr, kill_y);
    }
    /**
     * Build the held goo into the structure. Returns the number of struts created (0 = dropped).
     * @returns {number}
     */
    commit_held() {
        const ret = wasm.gooworld_commit_held(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    events_count() {
        const ret = wasm.gooworld_events_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    events_ptr() {
        const ret = wasm.gooworld_events_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    finalize_fluid() {
        wasm.gooworld_finalize_fluid(this.__wbg_ptr);
    }
    /**
     * @returns {number}
     */
    flows_count() {
        const ret = wasm.gooworld_flows_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    flows_ptr() {
        const ret = wasm.gooworld_flows_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    fluid_count() {
        const ret = wasm.gooworld_fluid_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    fluid_len() {
        const ret = wasm.gooworld_fluid_len(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    fluid_ptr() {
        const ret = wasm.gooworld_fluid_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    held_id() {
        const ret = wasm.gooworld_held_id(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {Float32Array}
     */
    held_target() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.gooworld_held_target(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @returns {boolean}
     */
    is_complete() {
        const ret = wasm.gooworld_is_complete(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @returns {number}
     */
    link_count() {
        const ret = wasm.gooworld_link_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    links_ptr() {
        const ret = wasm.gooworld_links_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    constructor() {
        const ret = wasm.gooworld_new();
        this.__wbg_ptr = ret;
        GooWorldFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @returns {number}
     */
    node_count() {
        const ret = wasm.gooworld_node_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    nodes_ptr() {
        const ret = wasm.gooworld_nodes_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    preview_count() {
        const ret = wasm.gooworld_preview_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    preview_ptr() {
        const ret = wasm.gooworld_preview_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Update the candidate preview for the currently held goo. Called from step; also
     * usable right after programmatic target changes.
     */
    refresh_preview() {
        wasm.gooworld_refresh_preview(this.__wbg_ptr);
    }
    /**
     * Clear the whole level state. Bounds are inclusive world coordinates.
     * @param {number} min_x
     * @param {number} min_y
     * @param {number} max_x
     * @param {number} max_y
     */
    reset(min_x, min_y, max_x, max_y) {
        wasm.gooworld_reset(this.__wbg_ptr, min_x, min_y, max_x, max_y);
    }
    /**
     * Turn anchor `anchor_idx` into an elevator / glider between two points (cosine ease).
     * @param {number} anchor_idx
     * @param {number} x0
     * @param {number} y0
     * @param {number} x1
     * @param {number} y1
     * @param {number} period
     * @param {number} phase
     */
    set_anchor_patrol(anchor_idx, x0, y0, x1, y1, period, phase) {
        wasm.gooworld_set_anchor_patrol(this.__wbg_ptr, anchor_idx, x0, y0, x1, y1, period, phase);
    }
    /**
     * Turn anchor `anchor_idx` into a pendulum: it swings about (pivot_x, pivot_y) with the
     * current anchor offset as radius, angular amplitude `amp` radians, `period` seconds.
     * @param {number} anchor_idx
     * @param {number} pivot_x
     * @param {number} pivot_y
     * @param {number} amp
     * @param {number} period
     * @param {number} phase
     */
    set_anchor_swing(anchor_idx, pivot_x, pivot_y, amp, period, phase) {
        wasm.gooworld_set_anchor_swing(this.__wbg_ptr, anchor_idx, pivot_x, pivot_y, amp, period, phase);
    }
    /**
     * @param {boolean} active
     * @param {number} x
     * @param {number} y
     */
    set_blower(active, x, y) {
        wasm.gooworld_set_blower(this.__wbg_ptr, active, x, y);
    }
    /**
     * @param {number} range
     * @param {number} min_sep
     */
    set_build_range(range, min_sep) {
        wasm.gooworld_set_build_range(this.__wbg_ptr, range, min_sep);
    }
    /**
     * @param {number} c
     */
    set_compliance(c) {
        wasm.gooworld_set_compliance(this.__wbg_ptr, c);
    }
    /**
     * @param {number} px
     * @param {number} py
     * @param {number} pr
     * @param {number} source_anchor
     * @param {number} required
     */
    set_goal(px, py, pr, source_anchor, required) {
        wasm.gooworld_set_goal(this.__wbg_ptr, px, py, pr, source_anchor, required);
    }
    /**
     * @param {number} g
     */
    set_gravity(g) {
        wasm.gooworld_set_gravity(this.__wbg_ptr, g);
    }
    /**
     * @param {number} y
     * @param {boolean} enabled
     */
    set_hazard(y, enabled) {
        wasm.gooworld_set_hazard(this.__wbg_ptr, y, enabled);
    }
    /**
     * @param {number} x
     * @param {number} y
     */
    set_held_target(x, y) {
        wasm.gooworld_set_held_target(this.__wbg_ptr, x, y);
    }
    /**
     * @param {number} speed
     * @param {number} interval
     */
    set_packet_speed(speed, interval) {
        wasm.gooworld_set_packet_speed(this.__wbg_ptr, speed, interval);
    }
    /**
     * @param {number} x
     * @param {number} y
     */
    set_spawn_point(x, y) {
        wasm.gooworld_set_spawn_point(this.__wbg_ptr, x, y);
    }
    /**
     * @param {number} dir_x
     * @param {number} dir_y
     * @param {number} base
     * @param {number} gust
     * @param {number} period
     */
    set_wind(dir_x, dir_y, base, gust, period) {
        wasm.gooworld_set_wind(this.__wbg_ptr, dir_x, dir_y, base, gust, period);
    }
    /**
     * @param {number} x
     * @param {number} y
     * @param {number} vx
     * @param {number} vy
     * @param {number} radius
     * @returns {boolean}
     */
    spawn_fluid(x, y, vx, vy, radius) {
        const ret = wasm.gooworld_spawn_fluid(this.__wbg_ptr, x, y, vx, vy, radius);
        return ret !== 0;
    }
    /**
     * @param {number} min_x
     * @param {number} max_x
     * @param {number} floor_y
     * @param {number} rows
     * @param {number} spacing
     * @param {number} vis_radius
     * @returns {number}
     */
    spawn_pool(min_x, max_x, floor_y, rows, spacing, vis_radius) {
        const ret = wasm.gooworld_spawn_pool(this.__wbg_ptr, min_x, max_x, floor_y, rows, spacing, vis_radius);
        return ret >>> 0;
    }
    /**
     * Spawn a ring of goo droplets. Used when tethers snap or the pipe coughs.
     * @param {number} x
     * @param {number} y
     * @param {number} count
     * @param {number} speed
     * @returns {number}
     */
    splash_fluid(x, y, count, speed) {
        const ret = wasm.gooworld_splash_fluid(this.__wbg_ptr, x, y, count, speed);
        return ret >>> 0;
    }
    /**
     * Grab the nearest free goo (normal or floaty) within pick_radius. Returns raw id or -1.
     * @param {number} x
     * @param {number} y
     * @param {number} pick_radius
     * @returns {number}
     */
    start_hold(x, y, pick_radius) {
        const ret = wasm.gooworld_start_hold(this.__wbg_ptr, x, y, pick_radius);
        return ret;
    }
    /**
     * @returns {string}
     */
    stats_json() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.gooworld_stats_json(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Advance the whole simulation by `dt` seconds (call at a fixed 60 Hz).
     * @param {number} dt
     */
    step(dt) {
        wasm.gooworld_step(this.__wbg_ptr, dt);
    }
    /**
     * @returns {number}
     */
    time() {
        const ret = wasm.gooworld_time(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {boolean}
     */
    undo() {
        const ret = wasm.gooworld_undo(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @returns {number}
     */
    updrafts_count() {
        const ret = wasm.gooworld_updrafts_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    updrafts_ptr() {
        const ret = wasm.gooworld_updrafts_ptr(this.__wbg_ptr);
        return ret >>> 0;
    }
}
if (Symbol.dispose) GooWorld.prototype[Symbol.dispose] = GooWorld.prototype.free;
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./goo_core_bg.js": import0,
    };
}

const GooWorldFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_gooworld_free(ptr, 1));

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('goo_core_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
