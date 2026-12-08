//! Host for the air hockey core on wasm32. It supplies Roc's runtime
//! callbacks, forwards the hosted math functions to core_math_wasm imports,
//! and owns the binary64 exchange buffer the embedder reads and writes.

const std = @import("std");

const core_math = struct {
    extern "core_math" fn cm_add_f64(a: f64, b: f64) f64;
    extern "core_math" fn cm_sub_f64(a: f64, b: f64) f64;
    extern "core_math" fn cm_mul_f64(a: f64, b: f64) f64;
    extern "core_math" fn cm_div_f64(a: f64, b: f64) f64;
    extern "core_math" fn cr_hypot(x: f64, y: f64) f64;
    extern "core_math" fn cr_exp(x: f64) f64;
};

const embedder = struct {
    extern "env" fn air_report(kind: u32, ptr: [*]const u8, len: usize) void;
};

// Each forwarder only calls its import, so the host itself does no float
// arithmetic; the build checks the linked core for native f64 arithmetic.
export fn air_cm_add_f64(a: f64, b: f64) callconv(.c) f64 {
    return core_math.cm_add_f64(a, b);
}

export fn air_cm_sub_f64(a: f64, b: f64) callconv(.c) f64 {
    return core_math.cm_sub_f64(a, b);
}

export fn air_cm_mul_f64(a: f64, b: f64) callconv(.c) f64 {
    return core_math.cm_mul_f64(a, b);
}

export fn air_cm_div_f64(a: f64, b: f64) callconv(.c) f64 {
    return core_math.cm_div_f64(a, b);
}

export fn air_cr_hypot(x: f64, y: f64) callconv(.c) f64 {
    return core_math.cr_hypot(x, y);
}

export fn air_cr_exp(x: f64) callconv(.c) f64 {
    return core_math.cr_exp(x);
}

const io_len = 2048;
var io: [io_len]f64 = @splat(0);

export fn air_io_ptr() callconv(.c) [*]f64 {
    return &io;
}

export fn air_io_len() callconv(.c) u32 {
    return io_len;
}

export fn air_io_get(index: u64) callconv(.c) f64 {
    if (index >= io_len) @trap();
    return io[@intCast(index)];
}

export fn air_io_set(index: u64, value: f64) callconv(.c) void {
    if (index >= io_len) @trap();
    io[@intCast(index)] = value;
}

// The lockstep session lives in Roc's heap as an opaque box. Roc consumes
// the box it is given and returns the next one.
extern fn roc_session_new() callconv(.c) *anyopaque;
extern fn roc_session_event(session: *anyopaque, kind: u64) callconv(.c) *anyopaque;
extern fn roc_session_drop(session: *anyopaque) callconv(.c) void;
var session: ?*anyopaque = null;

/// Start a session from the parameters in the exchange buffer, replacing any
/// previous one.
export fn air_session_start() callconv(.c) void {
    if (session) |old| roc_session_drop(old);
    session = roc_session_new();
}

/// Apply one session event; its arguments and results use the buffer.
export fn air_session_event(kind: u32) callconv(.c) void {
    const current = session orelse @trap();
    session = roc_session_event(current, kind);
}

// Roc's deallocation callback gets no length, so every block records its
// length in a 16-byte header ahead of the pointer Roc receives. Sixteen bytes
// also satisfy every alignment Roc requests on wasm32.
const allocator = std.heap.wasm_allocator;
const header = 16;

fn block(ptr: *anyopaque) []align(16) u8 {
    const base: [*]align(16) u8 = @alignCast(@as([*]u8, @ptrCast(ptr)) - header);
    const len = std.mem.readInt(u32, base[0..4], .little);
    return base[0 .. len + header];
}

export fn roc_alloc(len: usize, alignment: usize) callconv(.c) *anyopaque {
    if (alignment > header) @trap();
    const memory = allocator.alignedAlloc(u8, .@"16", len + header) catch @trap();
    std.mem.writeInt(u32, memory[0..4], @intCast(len), .little);
    return memory.ptr + header;
}

export fn roc_dealloc(ptr: *anyopaque, alignment: usize) callconv(.c) void {
    _ = alignment;
    allocator.free(block(ptr));
}

export fn roc_realloc(ptr: *anyopaque, new_len: usize, alignment: usize) callconv(.c) *anyopaque {
    const old = block(ptr);
    const fresh: [*]u8 = @ptrCast(roc_alloc(new_len, alignment));
    const kept = @min(old.len - header, new_len);
    @memcpy(fresh[0..kept], old[header .. header + kept]);
    allocator.free(old);
    return fresh;
}

export fn roc_dbg(ptr: [*]const u8, len: usize) callconv(.c) void {
    embedder.air_report(0, ptr, len);
}

export fn roc_expect_failed(ptr: [*]const u8, len: usize) callconv(.c) void {
    embedder.air_report(1, ptr, len);
}

export fn roc_crashed(ptr: [*]const u8, len: usize) callconv(.c) void {
    embedder.air_report(2, ptr, len);
    @trap();
}
