# Daymark fork: espeak-rs-sys 0.1.9

This directory is a source fork of the crates.io package `espeak-rs-sys` 0.1.9
(from https://github.com/thewh1teagle/piper-rs, crate VCS revision
`b574061c0755dcd88aa68e7b7992dedee5ae3a74`, path `crates/espeak-rs-sys`).

- Upstream crate archive SHA-256:
  `eeb333310ae915d57961a6bbc67f53ef7b313a9ee80d393d55c0f27f1b65c848`
- Vendored Rust wrapper license: MIT (see `LICENSE-MIT.txt`).
- Vendored `espeak-ng` C/C++ sources remain GPL-3.0-or-later; see
  `COPYING.GPL-3.0.txt`.

## Why the fork exists

Upstream `build.rs` assumes host == target. Cross-compiling from macOS to
`aarch64-linux-android` therefore failed three ways:

1. bindgen had no NDK sysroot/headers and stopped at `stdio.h`;
2. CMake was configured with `CMAKE_SYSTEM_NAME=Android` but no NDK
   toolchain/ABI, so it could not find a compiler;
3. host-only `cfg!(target_os = "macos")` branches emitted
   `cargo:rustc-link-lib=framework=Foundation`, which cargo rejects for an
   Android target, and Android never linked the NDK `libc++_shared`.

The vendored `build.rs` fixes all three without disabling espeak:

- derives target-only branches from `TARGET` instead of host `cfg!`;
- passes `--target`, `--sysroot` and NDK include paths to bindgen;
- hands CMake the NDK `android.toolchain.cmake` plus `ANDROID_ABI`,
  `ANDROID_PLATFORM` and `ANDROID_STL=c++_shared`;
- links `c++_shared` from the NDK sysroot;
- defines `N_PATH_HOME=1024` so espeak-ng's generated
  `PATH_ESPEAK_DATA` (a long cargo `OUT_DIR` path) does not trip NDK
  `_FORTIFY_SOURCE`;
- always reconfigures CMake so stale caches cannot hide new definitions.

The exact upstream-to-fork `build.rs` diff is committed as
`android/kokoro-poc/patches/espeak-rs-sys-0.1.9-android.patch`
(SHA-256 `3333687cf2f23c6be70c3c2d8d283033ee8dca383b82f103c6f4936bc1f38f75`).

Pruned from the crate to keep the vendor tree small: `phsource/`,
`dictsource/`, `tests/`, `espeak-ng-data/` (compiled English data is
committed separately under the Android voice module). CMake still needs
`vim/ftdetect` and `vim/syntax` for its install step, so those are retained.

Build inputs: NDK 29.0.14206865, Rust 1.98.1, CMake 4.4.5, target
`aarch64-linux-android`.