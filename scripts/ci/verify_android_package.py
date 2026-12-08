#!/usr/bin/env python3
"""Verify Daymark Android build outputs and emit artifact provenance.

This is the single implementation behind the release gates that used to live as
inline YAML (and, in the case of the sherpa-onnx preflight, as a `grep` that
matched nothing). It is committed to the tree that is being verified, so the
evidence it produces is tied to the tooling that produced it.

Subcommands
-----------
identity
    Assert that the built APK and the built AAB both declare the version in
    ``artifacts/weather-app/android/version.properties``.

    APK: AGP's ``output-metadata.json`` is parsed as JSON and *both*
    ``versionName`` and ``versionCode`` are compared exactly.

    AAB: AGP emits no ``output-metadata.json`` for bundles, so
    ``base/manifest/AndroidManifest.xml`` is read out of the zip and decoded as
    the aapt2 protobuf ``XmlNode`` message it is. The ``<manifest>`` element's
    ``android:versionName`` / ``android:versionCode`` attributes are extracted
    structurally (namespace checked, literal values required). Substring
    matching is never used: a bundle whose manifest merely *contains* the
    version string in some other attribute does not pass.

sherpa
    Assert the sherpa-onnx runtime that ``daymark-voice`` declares is the file
    on disk, that its SHA-256 matches the committed pin, and - unless
    ``--preflight-only`` - that its native payload is actually inside the built
    APK and AAB.

kokoro
    Assert the payload pinned by ``daymark-voice/kokoro-assets.sha256`` is
    inside the built APK and AAB: the two arm64 native libraries present in
    their ABI directory, and the model and English voice (``bm_fable.bin``)
    byte-exact. French/Spanish voices are optional in V2.5.0 (OD-3) and are
    never required. Fails closed when a pinned file is unstaged or an artifact
    lacks it, so neither "the assets were never fetched" nor "no artifact was
    produced" can pass as "the assets are packaged".

stage
    Copy the verified APK/AAB plus their manifests into ``--out-dir``, write
    ``SHA256SUMS``, ``ARTIFACTS.json``, ``provenance.json`` and
    ``BUILD-PROVENANCE.txt``. The directory is what the workflow uploads as a
    build artifact.

Exit status is 1 (with a ``::error::`` annotation on GitHub Actions) for every
verification failure; nothing is downgraded to a notice.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import zipfile

ANDROID_NS = "http://schemas.android.com/apk/res/android"
SCHEMA_ID = "daymark.build-provenance/v1"


class VerificationError(Exception):
    """Raised for every fail-closed verification failure."""


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------


def log(message: str) -> None:
    print(message, flush=True)


def fail(message: str) -> None:
    raise VerificationError(message)


def sha256_file(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_tree(root: pathlib.Path) -> dict:
    """Hash a directory as a sorted `sha256  relpath` listing."""
    if not root.is_dir():
        return {"path": str(root), "exists": False}
    lines = []
    total = 0
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        size = path.stat().st_size
        total += size
        lines.append(f"{sha256_file(path)}  {path.relative_to(root).as_posix()}")
    digest = sha256_bytes("\n".join(lines).encode() + b"\n") if lines else sha256_bytes(b"")
    return {
        "path": str(root),
        "exists": True,
        "file_count": len(lines),
        "total_bytes": total,
        "tree_sha256": digest,
    }


def relative(path: pathlib.Path, base: pathlib.Path) -> str:
    """Path relative to base, falling back to the file name (symlinked roots)."""
    for candidate_base in (base, base.resolve()):
        try:
            return str(path.resolve().relative_to(candidate_base))
        except ValueError:
            continue
    return path.name


def run_json_or_text(argv, cwd=None) -> str:
    try:
        completed = subprocess.run(
            argv, cwd=cwd, capture_output=True, text=True, timeout=180
        )
    except (OSError, subprocess.SubprocessError) as exc:  # pragma: no cover
        return f"<unavailable: {exc}>"
    output = (completed.stdout or "") + (completed.stderr or "")
    return output.strip()


def read_properties(path: pathlib.Path) -> dict:
    if not path.is_file():
        fail(f"{path} is missing; the Android version identity is undeclared")
    values = {}
    for line in path.read_text().splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        values[key.strip()] = value.strip()
    return values


# --------------------------------------------------------------------------
# protobuf (aapt2 manifest) decoding
#
# `base/manifest/AndroidManifest.xml` inside an AAB is not XML. It is a
# serialized `aapt.pb.XmlNode`:
#
#   XmlNode  { Source source = 1; oneof node { XmlElement element = 2; ... } }
#   XmlElem  { ...; string name = 3; repeated XmlAttribute attribute = 4;
#              repeated XmlNode child = 5; }
#   XmlAttr  { string namespace_uri = 1; string name = 2; string value = 3;
#              uint32 resource_id = 5; Item compiled_item = 6; }
#
# The decoder below is deliberately schema-light: elements and attributes are
# located by their decoded string names, never by substring search over the raw
# bytes, and a value that is only present as a compiled resource reference is
# rejected rather than guessed. That keeps it correct across AGP versions
# without vendoring the full descriptor.
# --------------------------------------------------------------------------

MAX_DEPTH = 6


def _read_varint(buffer: bytes, index: int) -> tuple:
    result = 0
    shift = 0
    while True:
        if index >= len(buffer):
            raise VerificationError("truncated varint in bundle manifest")
        byte = buffer[index]
        index += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return result, index
        shift += 7
        if shift > 63:
            raise VerificationError("over-long varint in bundle manifest")


def _fields(buffer: bytes) -> list:
    """Decode one protobuf message into [(field_number, wire_type, value)]."""
    message = []
    index = 0
    while index < len(buffer):
        key, index = _read_varint(buffer, index)
        field_number, wire_type = key >> 3, key & 0x7
        if field_number == 0:
            raise VerificationError("field number 0 in bundle manifest")
        if wire_type == 0:
            value, index = _read_varint(buffer, index)
        elif wire_type == 1:
            value = buffer[index:index + 8]
            index += 8
        elif wire_type == 2:
            length, index = _read_varint(buffer, index)
            value = buffer[index:index + length]
            index += length
        elif wire_type == 5:
            value = buffer[index:index + 4]
            index += 4
        else:
            raise VerificationError(f"unsupported wire type {wire_type} in bundle manifest")
        if index > len(buffer):
            raise VerificationError("truncated message in bundle manifest")
        message.append((field_number, wire_type, value))
    return message


def _submessage(buffer: bytes):
    """Best-effort decode of a length-delimited field; None when it is not one."""
    try:
        return _fields(buffer)
    except VerificationError:
        return None


def _strings(message: list) -> list:
    out = []
    for _field, wire_type, value in message:
        if wire_type != 2:
            continue
        try:
            text = value.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if text and text.isprintable():
            out.append(text)
    return out


def _find_manifest_element(message: list, depth: int = 0):
    """Return the decoded `<manifest>` element message, or None."""
    if depth > MAX_DEPTH:
        return None
    for _field, wire_type, value in message:
        if wire_type != 2:
            continue
        nested = _submessage(value)
        if nested is None:
            continue
        strings = _strings(nested)
        if "manifest" in strings and (
            _find_attribute(nested, "versionName") is not None
            or _find_attribute(nested, "versionCode") is not None
        ):
            return nested
        found = _find_manifest_element(nested, depth + 1)
        if found is not None:
            return found
    return None


def _find_attribute(element: list, name: str):
    for _field, wire_type, value in element:
        if wire_type != 2:
            continue
        nested = _submessage(value)
        if nested is None:
            continue
        if name in _strings(nested):
            return nested
    return None


def _attribute_value(attribute: list, name: str, manifest: str) -> str:
    strings = _strings(attribute)
    namespaces = [s for s in strings if s.startswith("http://") or s.startswith("https://")]
    for namespace in namespaces:
        if namespace != ANDROID_NS:
            fail(
                f"{manifest}: attribute {name!r} is declared in namespace "
                f"{namespace!r}, not the android namespace; refusing to treat it "
                "as the version identity"
            )
    candidates = [s for s in strings if s != name and s not in namespaces]
    if len(candidates) == 1:
        return candidates[0]
    if len(candidates) > 1:
        fail(f"{manifest}: attribute {name!r} has ambiguous value {candidates!r}")
    # No literal value: the attribute is a compiled reference/primitive. Only a
    # primitive integer (versionCode) can be read without resolving resources.pb.
    primitives = []
    for _field, wire_type, value in attribute:
        if wire_type != 2:
            continue
        nested = _submessage(value)
        if nested is None:
            continue
        for _f, w, v in nested:
            # android attribute ids live in 0x0101xxxx; anything else in the
            # 32-bit range is a candidate literal.
            if w == 0 and 0 < v < 0xFFFFFF and not (0x01010000 <= v <= 0x01020000):
                primitives.append(v)
    if len(primitives) == 1:
        return str(primitives[0])
    fail(
        f"{manifest}: attribute {name!r} has no literal value in the bundle "
        "manifest (it is a resource reference); the version identity cannot be "
        "resolved from the bundle alone, so it is rejected instead of guessed"
    )
    return ""  # unreachable


def read_bundle_identity(aab: pathlib.Path) -> dict:
    with zipfile.ZipFile(aab) as archive:
        entries = [i for i in archive.infolist() if i.filename == "base/manifest/AndroidManifest.xml"]
        if not entries:
            fail(f"{aab}: no base/manifest/AndroidManifest.xml entry")
        if len(entries) > 1:
            fail(f"{aab}: duplicate base/manifest/AndroidManifest.xml entries")
        data = archive.read("base/manifest/AndroidManifest.xml")

    message = _fields(data)
    element = _find_manifest_element(message)
    if element is None:
        fail(f"{aab}: no <manifest> element with version attributes found in base manifest")

    identity = {"manifest_sha256": sha256_bytes(data)}
    for name in ("versionName", "versionCode"):
        attribute = _find_attribute(element, name)
        if attribute is None:
            fail(f"{aab}: base manifest <manifest> element has no android:{name}")
        identity[name] = _attribute_value(attribute, name, str(aab))

    package_attribute = _find_attribute(element, "package")
    if package_attribute is not None:
        try:
            identity["package"] = _attribute_value(package_attribute, "package", str(aab))
        except VerificationError:
            identity["package"] = None

    if not identity["versionCode"].isdigit():
        fail(f"{aab}: versionCode {identity['versionCode']!r} is not an integer")
    identity["versionCode"] = int(identity["versionCode"])
    return identity


# --------------------------------------------------------------------------
# artifact discovery
# --------------------------------------------------------------------------


def find_apks(android_dir: pathlib.Path) -> list:
    outputs = android_dir / "app" / "build" / "outputs"
    results = []
    for meta_path in sorted(outputs.rglob("output-metadata.json")):
        try:
            metadata = json.loads(meta_path.read_text())
        except (OSError, ValueError) as exc:
            fail(f"unreadable {meta_path}: {exc}")
        for element in metadata.get("elements", []):
            output_file = element.get("outputFile", "")
            if pathlib.Path(output_file).suffix.lower() != ".apk":
                continue
            apk_path = (meta_path.parent / output_file).resolve()
            results.append({"metadata": meta_path, "element": element, "path": apk_path})
    if not results:
        fail("no APK with version metadata found under app/build/outputs")
    return results


def find_aabs(android_dir: pathlib.Path) -> list:
    outputs = android_dir / "app" / "build" / "outputs"
    aabs = sorted(p for p in outputs.rglob("*.aab") if p.is_file())
    if not aabs:
        fail("no .aab artifact found under app/build/outputs")
    return aabs


# --------------------------------------------------------------------------
# identity
# --------------------------------------------------------------------------


def verify_identity(android_dir: pathlib.Path) -> dict:
    properties = read_properties(android_dir / "version.properties")
    want_name = properties.get("VERSION_NAME", "")
    raw_code = properties.get("VERSION_CODE", "")
    if not want_name or not raw_code.isdigit() or int(raw_code) < 1:
        fail("version.properties is missing VERSION_NAME/VERSION_CODE")

    want_code = int(raw_code)
    report = {"expected": {"versionName": want_name, "versionCode": want_code}, "apk": [], "aab": []}

    for found in find_apks(android_dir):
        element = found["element"]
        got_name = element.get("versionName")
        got_code = element.get("versionCode")
        path = found["path"]
        if not path.is_file():
            fail(f"{found['metadata']} lists {path.name} but it does not exist")
        log(
            f"{relative(path, android_dir)} [APK] versionName={got_name} "
            f"versionCode={got_code} sha256={sha256_file(path)}"
        )
        if got_name != want_name or got_code is None or int(got_code) != want_code:
            fail(
                f"APK version mismatch in {found['metadata']}: expected "
                f"{want_name}/{want_code}, got {got_name}/{got_code}"
            )
        report["apk"].append(
            {
                "file": path.name,
                "versionName": got_name,
                "versionCode": int(got_code),
                "sha256": sha256_file(path),
                "size_bytes": path.stat().st_size,
            }
        )

    for aab in find_aabs(android_dir):
        identity = read_bundle_identity(aab)
        log(
            f"{relative(aab, android_dir)} [AAB] versionName={identity['versionName']} "
            f"versionCode={identity['versionCode']} manifest_sha256={identity['manifest_sha256']}"
        )
        if identity["versionName"] != want_name or identity["versionCode"] != want_code:
            fail(
                f"AAB version mismatch in {aab}: expected {want_name}/{want_code}, "
                f"got {identity['versionName']}/{identity['versionCode']}"
            )
        report["aab"].append(
            {
                "file": aab.name,
                "versionName": identity["versionName"],
                "versionCode": identity["versionCode"],
                "package": identity.get("package"),
                "manifest_sha256": identity["manifest_sha256"],
                "sha256": sha256_file(aab),
                "size_bytes": aab.stat().st_size,
            }
        )

    log(f"artifact version identity OK for APK and AAB: {want_name}/{want_code}")
    report["result"] = "ok"
    return report


# --------------------------------------------------------------------------
# sherpa-onnx runtime
# --------------------------------------------------------------------------


def sherpa_packaged_aar_name(android_dir: pathlib.Path) -> str:
    module = android_dir / "daymark-voice"
    if not module.is_dir():
        fail(
            f"{module} does not exist; the DaymarkVoice module (and its pinned "
            "sherpa-onnx runtime) is part of every release package"
        )
    integrity = android_dir / "gradle" / "sherpa-aar-integrity.gradle"
    build_script = module / "build.gradle"
    if not integrity.is_file():
        fail(f"{integrity} is missing; the AAR integrity gate cannot be located")
    match = re.search(r"packagedAarName\s*=\s*'([^']+)'", integrity.read_text())
    if not match:
        fail(f"{integrity} does not declare packagedAarName")
    name = match.group(1)
    if not build_script.is_file():
        fail(f"{build_script} is missing")
    if 'libs/${sherpaAarPackagedName}' not in build_script.read_text():
        fail(
            f"{build_script} does not consume files(\"libs/${{sherpaAarPackagedName}}\"); "
            "the packaged runtime cannot be tied to the verified AAR"
        )
    return name


def read_pin(pin_file: pathlib.Path) -> tuple:
    if not pin_file.is_file():
        fail(f"{pin_file} is missing")
    entries = []
    for line in pin_file.read_text().splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split()
        if len(parts) != 2 or not re.fullmatch(r"[0-9a-f]{64}", parts[0]):
            fail(f"{pin_file}: malformed sha256sum line: {line!r}")
        entries.append((parts[0], parts[1].lstrip("*")))
    if len(entries) != 1:
        fail(f"{pin_file} must pin exactly one artifact, found {len(entries)}")
    return entries[0]


def verify_sherpa(android_dir: pathlib.Path, preflight_only: bool) -> dict:
    name = sherpa_packaged_aar_name(android_dir)
    pin_digest, pin_name = read_pin(android_dir / "daymark-voice" / "sherpa-aar.sha256")
    if pin_name != name:
        fail(f"the pin names {pin_name} but the module packages {name}")
    aar = android_dir / "daymark-voice" / "libs" / name
    if not aar.is_file():
        fail(
            f"{aar} is missing; the module declares files(\"libs/{name}\") but no "
            "AAR is installed. Run android/kokoro-poc/scripts/fetch-sherpa-onnx.sh "
            "before Gradle."
        )
    digest = sha256_file(aar)
    if digest != pin_digest:
        fail(f"{aar} digest {digest} does not match the pin {pin_digest}")
    with zipfile.ZipFile(aar) as archive:
        native = [
            n for n in archive.namelist()
            if n.endswith("libsherpa-onnx-jni.so")
        ]
    if not native:
        fail(f"{aar} contains no libsherpa-onnx-jni.so; the runtime payload is incomplete")
    log(f"sherpa-onnx AAR OK: {name} sha256={digest} native={native[0]}")

    report = {
        "aar": name,
        "sha256": digest,
        "pin_sha256": pin_digest,
        "native_entries": native,
        "packaged": None,
    }
    if preflight_only:
        return report

    for apk in find_apks(android_dir):
        with zipfile.ZipFile(apk["path"]) as archive:
            present = [n for n in archive.namelist() if n.endswith("lib/arm64-v8a/libsherpa-onnx-jni.so")]
        if not present:
            fail(f"{apk['path']} does not contain lib/arm64-v8a/libsherpa-onnx-jni.so")
        log(f"{apk['path'].name} packages {present[0]}")
    for aab in find_aabs(android_dir):
        with zipfile.ZipFile(aab) as archive:
            present = [n for n in archive.namelist() if n.endswith("base/lib/arm64-v8a/libsherpa-onnx-jni.so")]
        if not present:
            fail(f"{aab} does not contain base/lib/arm64-v8a/libsherpa-onnx-jni.so")
        log(f"{aab.name} packages {present[0]}")
    report["packaged"] = True
    return report


# --------------------------------------------------------------------------
# Kokoro runtime assets
# --------------------------------------------------------------------------


def _read_pin_file(path: pathlib.Path) -> list:
    """Parse a sha256sum(1) pin file into [{path, name, sha256}] entries."""
    entries = []
    for line in path.read_text().splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split()
        if len(parts) != 2 or not re.fullmatch(r"[0-9a-f]{64}", parts[0]):
            fail(f"{path}: malformed sha256sum line: {line!r}")
        entries.append({"path": parts[1].lstrip("*"), "sha256": parts[0]})
    if not entries:
        fail(f"{path} lists no assets; refusing to verify an empty package")
    return entries


def kokoro_requirements(android_dir: pathlib.Path) -> dict:
    """Resolve the REQUIRED Kokoro payload from the module's own pin files.

    Two files, because the two halves are different kinds of thing:

    * ``kokoro-assets.sha256`` - the model and the English voice. These are
      downloads from a pinned Hugging Face revision, so their bytes are
      required to match exactly.
    * ``kokoro-natives.sha256`` - libkokoro_jni.so and libc++_shared.so. These
      are BUILD OUTPUTS of android/kokoro-poc; the file records the digest of
      the reference build for provenance, and the requirement here is presence
      (plus the AArch64 ELF check the Gradle gate and this verifier perform on
      the staged file). A byte pin would fail a correct build on another host:
      exact-SHA run 48150554619 produced a different libc++_shared.so from the
      same pinned NDK revision.

    French and Spanish voices live in ``kokoro-assets-optional.sha256`` and are
    deliberately not required, because V2.5.0 is English-only (OD-3). The
    staged ``assets/kokoro/SHA256SUMS`` is a staging record, not the
    requirement: it lists every file that happens to be on disk, so using it
    would make an OD-3-correct build fail.
    """
    module = android_dir / "daymark-voice"
    assets_pin = module / "kokoro-assets.sha256"
    natives_pin = module / "kokoro-natives.sha256"
    for pin in (assets_pin, natives_pin):
        if not pin.is_file():
            fail(f"no Kokoro pin file at {pin}; the release gate is undefined")

    assets, natives = [], []
    for entry in _read_pin_file(assets_pin):
        rel = entry["path"]
        if not rel.startswith("src/main/assets/kokoro/"):
            fail(
                f"{assets_pin}: {rel} is not an asset; native libraries are pinned in "
                f"{natives_pin.name} (presence-checked, not byte-checked)"
            )
        name = rel.rsplit("/", 1)[1]
        if not (module / rel).is_file():
            fail(
                f"{rel} is pinned but not staged: run "
                "android/kokoro-poc/scripts/fetch-kokoro-assets.sh before building"
            )
        assets.append({"name": name, "sha256": entry["sha256"]})

    for entry in _read_pin_file(natives_pin):
        rel = entry["path"]
        if not rel.startswith("src/main/jniLibs/"):
            fail(f"{natives_pin}: {rel} is not under src/main/jniLibs/")
        name = rel.rsplit("/", 1)[1]
        staged = module / rel
        if not staged.is_file():
            fail(
                f"{rel} is pinned but not staged: build the Kokoro JNI with "
                "android/kokoro-poc/scripts/build-kokoro-android.sh before building"
            )
        if staged.stat().st_size == 0:
            fail(f"{rel} is empty")
        with open(staged, "rb") as handle:
            header = handle.read(20)
        if len(header) < 20 or header[:4] != b"\x7fELF" or header[4] != 2 or header[5] != 1:
            fail(f"{rel} is not a 64-bit little-endian ELF shared object")
        if int.from_bytes(header[18:20], "little") != 0xB7:
            fail(f"{rel} is not an AArch64 ELF (e_machine != EM_AARCH64)")
        natives.append(
            {
                "name": name,
                "abi_dir": rel.split("src/main/jniLibs/")[1].rsplit("/", 1)[0],
                "reference_sha256": entry["sha256"],
                "staged_sha256": sha256_file(staged),
            }
        )

    if not assets or not natives:
        fail(f"{module} must pin at least one asset and one native library")
    return {"assets": assets, "natives": natives}


def verify_kokoro(android_dir: pathlib.Path) -> dict:
    requirements = kokoro_requirements(android_dir)
    expected = {item["name"]: item["sha256"] for item in requirements["assets"]}

    apks = find_apks(android_dir)
    aabs = find_aabs(android_dir)
    for apk in apks:
        with zipfile.ZipFile(apk["path"]) as archive:
            entries = set(archive.namelist())
            for name, digest in expected.items():
                entry = f"assets/kokoro/{name}"
                if entry not in entries:
                    fail(
                        f"{apk['path'].name} is missing {entry}; the Kokoro asset "
                        "is staged but not packaged (check the daymark-voice module's "
                        "src/main/assets/kokoro packaging)"
                    )
                actual = sha256_bytes(archive.read(entry))
                if actual != digest:
                    fail(f"{apk['path'].name}!{entry} sha256 {actual} != expected {digest}")
            for native in requirements["natives"]:
                entry = f"lib/{native['abi_dir']}/{native['name']}"
                if entry not in entries:
                    fail(
                        f"{apk['path'].name} is missing {entry}; the build would "
                        "install and then crash in KokoroLocalTtsEngine's static initialiser"
                    )
        log(f"{apk['path'].name}: {len(expected)} Kokoro assets + "
            f"{len(requirements['natives'])} native libraries verified")

    for aab in aabs:
        with zipfile.ZipFile(aab) as archive:
            entries = set(archive.namelist())
            for name, digest in expected.items():
                entry = f"base/assets/kokoro/{name}"
                if entry not in entries:
                    fail(
                        f"{aab.name} is missing {entry}; the Kokoro asset is staged "
                        "but not packaged into the bundle"
                    )
                actual = sha256_bytes(archive.read(entry))
                if actual != digest:
                    fail(f"{aab.name}!{entry} sha256 {actual} != expected {digest}")
            for native in requirements["natives"]:
                entry = f"base/lib/{native['abi_dir']}/{native['name']}"
                if entry not in entries:
                    fail(
                        f"{aab.name} is missing {entry}; the bundle would install "
                        "and then crash in KokoroLocalTtsEngine's static initialiser"
                    )
        log(f"{aab.name}: {len(expected)} Kokoro assets + "
            f"{len(requirements['natives'])} native libraries verified")

    if not apks and not aabs:
        fail("no APK or AAB found: Kokoro packaging cannot be verified")

    return {
        "assets": requirements["assets"],
        "natives": requirements["natives"],
        "apks": [apk["path"].name for apk in apks],
        "aabs": [aab.name for aab in aabs],
    }


# --------------------------------------------------------------------------
# staging + provenance
# --------------------------------------------------------------------------


def parse_gradle_scalar(text: str, key: str):
    match = re.search(rf"^\s*{key}\s*=\s*'([^']+)'", text, re.MULTILINE)
    return match.group(1) if match else None


def build_provenance(android_dir: pathlib.Path, out_dir: pathlib.Path, args) -> dict:
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    commit_sha = args.commit_sha or os.environ.get("GITHUB_SHA", "")
    if not commit_sha:
        fail("no commit SHA: pass --commit-sha or set GITHUB_SHA")
    tree_sha = args.tree_sha or run_json_or_text(["git", "rev-parse", "HEAD^{tree}"]).strip()
    javac = run_json_or_text(["java", "-version"])
    gradle_version = run_json_or_text(["./gradlew", "--version"], cwd=android_dir)
    gradle_line = next(
        (line.strip() for line in gradle_version.splitlines() if line.strip().startswith("Gradle ")),
        None,
    )
    root_build = (android_dir / "build.gradle").read_text()
    variables = (android_dir / "variables.gradle").read_text()
    agp_match = re.search(r"com\.android\.tools\.build:gradle:([0-9][0-9.]*)", root_build)
    ndk_version = parse_gradle_scalar(variables, "ndkVersion")
    ndk_candidates = []
    for base in (os.environ.get("ANDROID_NDK_HOME"), os.environ.get("ANDROID_NDK_ROOT")):
        if base:
            ndk_candidates.append(base)
    for base in (os.environ.get("ANDROID_SDK_ROOT"), os.environ.get("ANDROID_HOME")):
        if base and ndk_version:
            ndk_candidates.append(os.path.join(base, "ndk", ndk_version))
    ndk_path = next((p for p in ndk_candidates if p and pathlib.Path(p).is_dir()), None)

    parakeet_pins = dict(
        re.findall(
            r'"([^"]+\.(?:onnx|txt))"\s*:\s*"([0-9a-f]{64})"',
            (android_dir / "parakeet-assets" / "build.gradle").read_text(),
        )
    )

    return {
        "schema": SCHEMA_ID,
        "generated_at": datetime.datetime.now(datetime.timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z"),
        "generator": "scripts/ci/verify_android_package.py",
        "source": {
            "repository": repository,
            "commit_sha": commit_sha,
            "commit_tree_sha": tree_sha,
            "ref": os.environ.get("GITHUB_REF"),
            "workflow_ref": os.environ.get("GITHUB_WORKFLOW_REF"),
            "workflow_sha": os.environ.get("GITHUB_WORKFLOW_SHA"),
            "run_id": os.environ.get("GITHUB_RUN_ID"),
            "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "event_name": os.environ.get("GITHUB_EVENT_NAME"),
            "actor": os.environ.get("GITHUB_ACTOR"),
            "job": os.environ.get("GITHUB_JOB"),
        },
        "build": {
            "gradle_tasks": args.gradle_tasks,
            "working_directory": str(android_dir),
            "runner_os": os.environ.get("RUNNER_OS"),
            "runner_image": os.environ.get("ImageOS"),
            "runner_image_version": os.environ.get("ImageVersion"),
        },
        "toolchain": {
            "java": javac,
            "gradle": gradle_line,
            "android_gradle_plugin": agp_match.group(1) if agp_match else None,
            "ndk_version": ndk_version,
            "ndk_path": ndk_path,
            "compile_sdk": parse_gradle_scalar(variables, "compileSdkVersion"),
            "min_sdk": parse_gradle_scalar(variables, "minSdkVersion"),
            "target_sdk": parse_gradle_scalar(variables, "targetSdkVersion"),
        },
        "inputs": {
            "version_properties_sha256": sha256_file(android_dir / "version.properties"),
            "version_properties": read_properties(android_dir / "version.properties"),
            "sherpa_aar": {
                "file": args.sherpa["aar"],
                "sha256": args.sherpa["sha256"],
                "pin_file_sha256": sha256_file(android_dir / "daymark-voice" / "sherpa-aar.sha256"),
            },
            "kokoro_assets": args.kokoro["assets"],
            "parakeet_pinned_digests": parakeet_pins,
            "web_assets_sha256": sha256_tree(android_dir / "app" / "src" / "main" / "assets" / "public"),
            "kokoro_assets_tree_sha256": sha256_tree(
                android_dir / "daymark-voice" / "src" / "main" / "assets" / "kokoro"
            ),
        },
        "outputs": args.staged,
        "verification": {
            "artifact_identity": args.identity,
            "sherpa_packaged": args.sherpa,
            "kokoro_packaged": args.kokoro,
        },
    }


def render_provenance_text(provenance: dict) -> str:
    lines = [
        "Daymark Android build provenance",
        f"schema: {provenance['schema']}",
        f"generated_at: {provenance['generated_at']}",
        "",
        "source",
        *[f"  {k}: {v}" for k, v in provenance["source"].items()],
        "",
        "build",
        *[f"  {k}: {v}" for k, v in provenance["build"].items()],
        "",
        "toolchain",
        *[
            f"  {k}: {v}"
            for k, v in provenance["toolchain"].items()
            if k != "java"
        ],
        f"  java: {(provenance['toolchain']['java'] or '').splitlines()[0] if provenance['toolchain']['java'] else None}",
        "",
        "outputs",
    ]
    for output in provenance["outputs"]:
        lines.append(
            f"  {output['role']}: {output['file']} size={output['size_bytes']} "
            f"sha256={output['sha256']}"
        )
    lines += ["", "verification"]
    lines.append(
        "  identity: "
        f"{provenance['verification']['artifact_identity']['expected']}"
    )
    lines.append(
        f"  sherpa_aar: {provenance['verification']['sherpa_packaged']['aar']} "
        f"sha256={provenance['verification']['sherpa_packaged']['sha256']}"
    )
    lines.append(
        f"  kokoro_assets: {len(provenance['verification']['kokoro_packaged']['assets'])} verified"
    )
    return "\n".join(lines) + "\n"


def stage(android_dir: pathlib.Path, out_dir: pathlib.Path, args) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    identity = verify_identity(android_dir)
    sherpa = verify_sherpa(android_dir, preflight_only=False)
    kokoro = verify_kokoro(android_dir)

    staged = []
    for apk in find_apks(android_dir):
        destination = out_dir / apk["path"].name
        shutil.copy2(apk["path"], destination)
        staged.append(
            {
                "role": "apk",
                "file": destination.name,
                "source": str(apk["path"]),
                "size_bytes": destination.stat().st_size,
                "sha256": sha256_file(destination),
            }
        )
    for aab in find_aabs(android_dir):
        destination = out_dir / aab.name
        shutil.copy2(aab, destination)
        staged.append(
            {
                "role": "aab",
                "file": destination.name,
                "source": str(aab),
                "size_bytes": destination.stat().st_size,
                "sha256": sha256_file(destination),
            }
        )
    for metadata in sorted((android_dir / "app" / "build" / "outputs").rglob("*.json")):
        if metadata.name != "output-metadata.json":
            continue
        destination = out_dir / f"{metadata.parent.name}-{metadata.name}"
        shutil.copy2(metadata, destination)
        staged.append(
            {
                "role": "artifact-metadata",
                "file": destination.name,
                "source": str(metadata),
                "size_bytes": destination.stat().st_size,
                "sha256": sha256_file(destination),
            }
        )
    # The merged text manifests AGP fed to aapt2, kept next to the binaries so
    # a reviewer can read the packaging inputs without unpacking the bundle.
    for manifest in sorted(
        (android_dir / "app" / "build" / "intermediates" / "merged_manifests").rglob(
            "AndroidManifest.xml"
        )
    ):
        variant = manifest.parent.relative_to(
            android_dir / "app" / "build" / "intermediates" / "merged_manifests"
        ).as_posix().replace("/", "-")
        destination = out_dir / f"merged-manifest-{variant}.xml"
        shutil.copy2(manifest, destination)
        staged.append(
            {
                "role": "merged-manifest",
                "file": destination.name,
                "source": str(manifest),
                "size_bytes": destination.stat().st_size,
                "sha256": sha256_file(destination),
            }
        )

    args.identity = identity
    args.sherpa = sherpa
    args.kokoro = kokoro
    args.staged = staged
    provenance = build_provenance(android_dir, out_dir, args)

    (out_dir / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
    (out_dir / "BUILD-PROVENANCE.txt").write_text(render_provenance_text(provenance))
    sums = "".join(
        f"{sha256_file(item)}  {item.name}\n"
        for item in sorted(out_dir.iterdir(), key=lambda path: path.name)
        if item.is_file()
    )
    (out_dir / "SHA256SUMS").write_text(sums)
    (out_dir / "ARTIFACTS.json").write_text(json.dumps(staged, indent=2) + "\n")

    log(f"staged {len(staged)} artifact(s) in {out_dir}")
    log((out_dir / "SHA256SUMS").read_text().rstrip())
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write("### Verified Android artifacts\n")
            handle.write(f"- commit: `{provenance['source']['commit_sha']}`\n")
            handle.write(f"- tree: `{provenance['source']['commit_tree_sha']}`\n")
            for item in staged:
                handle.write(f"- {item['role']}: `{item['file']}` sha256 `{item['sha256']}`\n")
            handle.write(
                "- version identity: "
                f"{identity['expected']['versionName']}/{identity['expected']['versionCode']}\n"
            )
    return provenance


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["identity", "sherpa", "kokoro", "stage"])
    parser.add_argument("--android-dir", required=True, type=pathlib.Path)
    parser.add_argument("--out-dir", type=pathlib.Path)
    parser.add_argument("--preflight-only", action="store_true")
    parser.add_argument("--gradle-tasks", default="")
    parser.add_argument("--commit-sha", default="")
    parser.add_argument("--tree-sha", default="")
    parser.add_argument("--json", type=pathlib.Path)
    args = parser.parse_args(argv)

    android_dir = args.android_dir.resolve()
    try:
        if args.command == "identity":
            report = verify_identity(android_dir)
        elif args.command == "sherpa":
            report = verify_sherpa(android_dir, preflight_only=args.preflight_only)
        elif args.command == "kokoro":
            report = verify_kokoro(android_dir)
        else:
            if args.out_dir is None:
                parser.error("stage requires --out-dir")
            report = stage(android_dir, args.out_dir.resolve(), args)
        if args.json and args.command != "stage":
            args.json.write_text(json.dumps(report, indent=2) + "\n")
    except VerificationError as exc:
        message = str(exc)
        print(f"::error::{message}", file=sys.stderr)
        print(message, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
