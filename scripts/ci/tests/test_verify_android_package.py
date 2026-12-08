#!/usr/bin/env python3
"""Tests for scripts/ci/verify_android_package.py.

Run with:  python3 -m unittest discover -s scripts/ci/tests -v

The bundle-manifest tests build their fixtures with an independent encoder for
the aapt2 `XmlNode` wire format, so the decoder is exercised against bytes it
did not produce itself. The real-world shape of that encoding was captured from
a release AAB built by AGP 8.13 (``base/manifest/AndroidManifest.xml``).
"""

import hashlib
import importlib.util
import json
import pathlib
import sys
import tempfile
import unittest
import zipfile

MODULE_PATH = pathlib.Path(__file__).resolve().parents[1] / "verify_android_package.py"
spec = importlib.util.spec_from_file_location("verify_android_package", MODULE_PATH)
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)
sys.modules["verify_android_package"] = verify

ANDROID_NS = "http://schemas.android.com/apk/res/android"
# A minimal but structurally valid 64-bit little-endian AArch64 ELF header:
# the verifier reads e_ident, EI_CLASS, EI_DATA and e_machine (EM_AARCH64 = 0xB7).
ELF64_AARCH64 = b"\x7fELF\x02\x01\x01\x00" + b"\x00" * 10 + b"\xb7\x00"

SHERPA_AAR = "sherpa-onnx-1.13.8-daymark-cve-2026-108954.aar"
SHERPA_PIN = "8e1edb57a5ac1e779dd6b00a6267a2305e44e1ef1620095626e9c93e9497a398"


# --------------------------------------------------------------------------
# protobuf encoder used only by the tests
# --------------------------------------------------------------------------


def _varint(value):
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def _field(number, wire_type, payload):
    key = _varint((number << 3) | wire_type)
    if wire_type == 0:
        return key + _varint(payload)
    if wire_type == 2:
        return key + _varint(len(payload)) + payload
    raise AssertionError("unsupported test wire type")


def _string(number, text):
    return _field(number, 2, text.encode())


def attribute(name, value, namespace=ANDROID_NS, compiled=None):
    body = b""
    if namespace is not None:
        body += _string(1, namespace)
    body += _string(2, name)
    if value is not None:
        body += _string(3, value)
    if compiled is not None:
        # Item { Primitive { uint32 int_decimal_value = 4 } } at field 6.
        body += _field(6, 2, _field(4, 0, compiled))
    return _field(4, 2, body)


def element(name, attributes=(), children=()):
    body = _string(3, name)
    for attr in attributes:
        body += attr
    for child in children:
        body += _field(5, 2, _field(1, 2, child))
    return body


def bundle_manifest(name="2.5.0", code=4, attributes=None):
    if attributes is None:
        attributes = [
            attribute("versionCode", str(code)),
            attribute("versionName", name),
            attribute("package", "io.github.sami_gor.daymark", namespace=None),
        ]
    root = element("manifest", attributes, [element("application")])
    return _field(1, 2, root)


# --------------------------------------------------------------------------
# filesystem fixtures
# --------------------------------------------------------------------------


def make_zip(path, entries):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as archive:
        for name, data in entries.items():
            archive.writestr(name, data)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


class AndroidProject:
    """Minimal on-disk Android project layout used by the commands."""

    def __init__(self, root: pathlib.Path, version_name="2.5.0", version_code="4"):
        self.root = root
        self.version_name = version_name
        self.version_code = version_code

    def build(self, kokoro=True, sherpa=True, apk_version=None, aab_version=None):
        root = self.root
        root.mkdir(parents=True, exist_ok=True)
        (root / "version.properties").write_text(
            "# canonical\n"
            f"VERSION_NAME={self.version_name}\n"
            f"VERSION_CODE={self.version_code}\n"
        )
        (root / "app" / "build" / "outputs" / "apk" / "debug").mkdir(parents=True, exist_ok=True)
        (root / "app" / "build" / "outputs" / "bundle" / "debug").mkdir(parents=True, exist_ok=True)

        apk_name, apk_code = apk_version or (self.version_name, int(self.version_code))
        apk_path = root / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
        entries = {}
        entries["lib/arm64-v8a/libsherpa-onnx-jni.so"] = b"\x7fELF sherpa"
        if kokoro:
            entries["assets/kokoro/model_quantized.onnx"] = b"model-bytes"
            entries["assets/kokoro/bm_fable.bin"] = b"fable-bytes"
            # OD-3 payload: the two arm64 native libraries are part of the
            # required set, so the fixture packages them too.
            entries["lib/arm64-v8a/libkokoro_jni.so"] = b"\x7fELF kokoro"
            entries["lib/arm64-v8a/libc++_shared.so"] = b"\x7fELF c++"
        make_zip(apk_path, entries)
        (apk_path.parent / "output-metadata.json").write_text(
            json.dumps(
                {
                    "version": 3,
                    "elements": [
                        {
                            "type": "SINGLE",
                            "filters": [],
                            "outputFile": "app-debug.apk",
                            "versionCode": apk_code,
                            "versionName": apk_name,
                        }
                    ],
                }
            )
        )

        aab_name, aab_code = aab_version or (self.version_name, int(self.version_code))
        aab_entries = {
            "base/manifest/AndroidManifest.xml": bundle_manifest(aab_name, aab_code),
            "base/lib/arm64-v8a/libsherpa-onnx-jni.so": b"\x7fELF sherpa",
        }
        if kokoro:
            aab_entries["base/assets/kokoro/model_quantized.onnx"] = b"model-bytes"
            aab_entries["base/assets/kokoro/bm_fable.bin"] = b"fable-bytes"
            aab_entries["base/lib/arm64-v8a/libkokoro_jni.so"] = b"\x7fELF kokoro"
            aab_entries["base/lib/arm64-v8a/libc++_shared.so"] = b"\x7fELF c++"
        make_zip(root / "app" / "build" / "outputs" / "bundle" / "debug" / "app-debug.aab", aab_entries)

        (root / "gradle").mkdir(exist_ok=True)
        (root / "gradle" / "sherpa-aar-integrity.gradle").write_text(
            f"def packagedAarName = '{SHERPA_AAR}'\next.ext.sherpaAarPackagedName = packagedAarName\n"
        )
        (root / "daymark-voice").mkdir(exist_ok=True)
        # The gated requirement is the module's own pin file (OD-3: model +
        # English voice + the two native libraries), not the staged
        # SHA256SUMS, which also lists the optional French/Spanish voices.
        staged_assets = root / "daymark-voice" / "src" / "main" / "assets" / "kokoro"
        staged_natives = root / "daymark-voice" / "src" / "main" / "jniLibs" / "arm64-v8a"
        if kokoro:
            staged_assets.mkdir(parents=True, exist_ok=True)
            staged_natives.mkdir(parents=True, exist_ok=True)
            (staged_assets / "model_quantized.onnx").write_bytes(b"model-bytes")
            (staged_assets / "bm_fable.bin").write_bytes(b"fable-bytes")
            (staged_natives / "libkokoro_jni.so").write_bytes(ELF64_AARCH64 + b" kokoro")
            (staged_natives / "libc++_shared.so").write_bytes(ELF64_AARCH64 + b" c++")
        kokoro_digest = hashlib.sha256(ELF64_AARCH64 + b" kokoro").hexdigest()
        cxx_digest = hashlib.sha256(ELF64_AARCH64 + b" c++").hexdigest()
        # The pin files always exist: "never staged" is a different failure from
        # "the release gate is undefined", and the tests cover the former. Two
        # files, mirroring the real module: the downloads (model + English
        # voice) are byte-pinned, the build outputs (the two .so) record their
        # reference digest but are only required to be present and to be a real
        # AArch64 ELF.
        asset_lines = [
            hashlib.sha256(b"model-bytes").hexdigest() + "  src/main/assets/kokoro/model_quantized.onnx",
            hashlib.sha256(b"fable-bytes").hexdigest() + "  src/main/assets/kokoro/bm_fable.bin",
        ]
        native_lines = [
            "# reference build digests; presence + ELF is the requirement",
            kokoro_digest + "  src/main/jniLibs/arm64-v8a/libkokoro_jni.so",
            cxx_digest + "  src/main/jniLibs/arm64-v8a/libc++_shared.so",
        ]
        (root / "daymark-voice" / "kokoro-assets.sha256").write_text(
            "# test fixture\n" + "\n".join(asset_lines) + "\n"
        )
        (root / "daymark-voice" / "kokoro-natives.sha256").write_text(
            "\n".join(native_lines) + "\n"
        )
        (root / "daymark-voice" / "build.gradle").write_text(
            'dependencies {\n    implementation files("libs/${sherpaAarPackagedName}")\n}\n'
        )
        aar = root / "daymark-voice" / "libs" / SHERPA_AAR
        if sherpa:
            make_zip(aar, {"jni/arm64-v8a/libsherpa-onnx-jni.so": b"\x7fELF sherpa"})
        digest = sha256(aar.read_bytes()) if aar.is_file() else "0" * 64
        (root / "daymark-voice" / "sherpa-aar.sha256").write_text(
            f"# pin\n{digest}  {SHERPA_AAR}\n"
        )

        kokoro_dir = root / "daymark-voice" / "src" / "main" / "assets" / "kokoro"
        if kokoro:
            kokoro_dir.mkdir(parents=True, exist_ok=True)
            (kokoro_dir / "model_quantized.onnx").write_bytes(b"model-bytes")
            (kokoro_dir / "bm_fable.bin").write_bytes(b"fable-bytes")
            (kokoro_dir / "SHA256SUMS").write_text(
                f"{sha256(b'model-bytes')}  model_quantized.onnx\n"
                f"{sha256(b'fable-bytes')}  bm_fable.bin\n"
            )

        (root / "build.gradle").write_text(
            "buildscript { dependencies { classpath 'com.android.tools.build:gradle:8.13.0' } }\n"
        )
        (root / "variables.gradle").write_text(
            "ext {\n    minSdkVersion = '29'\n    compileSdkVersion = '36'\n"
            "    targetSdkVersion = '36'\n    ndkVersion = '29.0.14206865'\n}\n"
        )
        (root / "parakeet-assets").mkdir(exist_ok=True)
        (root / "parakeet-assets" / "build.gradle").write_text(
            'def modelSha256 = [\n'
            '    "encoder.int8.onnx": "' + "a" * 64 + '",\n'
            '    "tokens.txt": "' + "b" * 64 + '",\n'
            "]\n"
        )
        public = root / "app" / "src" / "main" / "assets" / "public"
        public.mkdir(parents=True, exist_ok=True)
        (public / "index.html").write_text("<html></html>")
        merged = root / "app" / "build" / "intermediates" / "merged_manifests" / "debug"
        merged.mkdir(parents=True, exist_ok=True)
        (merged / "AndroidManifest.xml").write_text(
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            f'android:versionName="{self.version_name}" android:versionCode="{self.version_code}"/>'
        )
        return self


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = pathlib.Path(self._tmp.name) / "android"
        self.project = AndroidProject(self.root)


class BundleManifestTests(unittest.TestCase):
    def _write(self, payload):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = pathlib.Path(tmp.name) / "app.aab"
        make_zip(path, {"base/manifest/AndroidManifest.xml": payload})
        return path

    def test_reads_version_identity(self):
        identity = verify.read_bundle_identity(self._write(bundle_manifest("2.5.0", 4)))
        self.assertEqual(identity["versionName"], "2.5.0")
        self.assertEqual(identity["versionCode"], 4)
        self.assertEqual(identity["package"], "io.github.sami_gor.daymark")

    def test_rejects_version_only_mentioned_elsewhere(self):
        # The version string appears in an unrelated attribute value: substring
        # matching on the raw manifest used to accept this.
        payload = bundle_manifest(
            attributes=[
                attribute("versionName", "0.0.1"),
                attribute("someOtherAttribute", "2.5.0", namespace=None),
                attribute("versionCode", "3"),
            ]
        )
        identity = verify.read_bundle_identity(self._write(payload))
        self.assertEqual(identity["versionName"], "0.0.1")

    def test_rejects_foreign_namespace(self):
        payload = bundle_manifest(
            attributes=[
                attribute("versionName", "2.5.0", namespace="https://example.invalid/ns"),
                attribute("versionCode", "4"),
            ]
        )
        with self.assertRaises(verify.VerificationError) as caught:
            verify.read_bundle_identity(self._write(payload))
        self.assertIn("namespace", str(caught.exception))

    def test_rejects_unresolvable_reference(self):
        payload = bundle_manifest(
            attributes=[attribute("versionName", None), attribute("versionCode", "4")]
        )
        with self.assertRaises(verify.VerificationError) as caught:
            verify.read_bundle_identity(self._write(payload))
        self.assertIn("resource reference", str(caught.exception))

    def test_reads_compiled_version_code(self):
        payload = bundle_manifest(
            attributes=[
                attribute("versionCode", None, compiled=4),
                attribute("versionName", "2.5.0"),
            ]
        )
        identity = verify.read_bundle_identity(self._write(payload))
        self.assertEqual(identity["versionCode"], 4)

    def test_requires_manifest_entry(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = pathlib.Path(tmp.name) / "app.aab"
        make_zip(path, {"base/other.txt": b"x"})
        with self.assertRaises(verify.VerificationError):
            verify.read_bundle_identity(path)


class IdentityTests(Base):
    def test_accepts_matching_artifacts(self):
        self.project.build()
        report = verify.verify_identity(self.root)
        self.assertEqual(report["expected"], {"versionName": "2.5.0", "versionCode": 4})
        self.assertEqual(len(report["apk"]), 1)
        self.assertEqual(len(report["aab"]), 1)

    def test_rejects_apk_drift(self):
        self.project.build(apk_version=("2.4.0", 4))
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_identity(self.root)
        self.assertIn("APK version mismatch", str(caught.exception))

    def test_rejects_aab_drift(self):
        self.project.build(aab_version=("2.5.0", 3))
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_identity(self.root)
        self.assertIn("AAB version mismatch", str(caught.exception))


class SherpaTests(Base):
    def test_preflight_accepts_pinned_aar(self):
        self.project.build()
        report = verify.verify_sherpa(self.root, preflight_only=True)
        self.assertEqual(report["aar"], SHERPA_AAR)
        self.assertEqual(report["sha256"], sha256((self.root / "daymark-voice" / "libs" / SHERPA_AAR).read_bytes()))

    def test_fails_when_aar_missing(self):
        self.project.build(sherpa=False)
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_sherpa(self.root, preflight_only=True)
        self.assertIn("fetch-sherpa-onnx.sh", str(caught.exception))

    def test_fails_on_digest_mismatch(self):
        self.project.build()
        (self.root / "daymark-voice" / "sherpa-aar.sha256").write_text(
            f"{'f' * 64}  {SHERPA_AAR}\n"
        )
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_sherpa(self.root, preflight_only=True)
        self.assertIn("does not match the pin", str(caught.exception))

    def test_fails_when_module_wiring_is_gone(self):
        self.project.build()
        (self.root / "daymark-voice" / "build.gradle").write_text("dependencies {}\n")
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_sherpa(self.root, preflight_only=True)
        self.assertIn("does not consume", str(caught.exception))

    def test_fails_when_runtime_not_packaged(self):
        self.project.build()
        aab = self.root / "app" / "build" / "outputs" / "bundle" / "debug" / "app-debug.aab"
        with zipfile.ZipFile(aab) as archive:
            entries = {name: archive.read(name) for name in archive.namelist()}
        entries.pop("base/lib/arm64-v8a/libsherpa-onnx-jni.so")
        make_zip(aab, entries)
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_sherpa(self.root, preflight_only=False)
        self.assertIn("libsherpa-onnx-jni.so", str(caught.exception))


class KokoroTests(Base):
    def test_accepts_packaged_assets(self):
        self.project.build()
        report = verify.verify_kokoro(self.root)
        self.assertEqual(len(report["assets"]), 2)

    def test_fails_when_assets_were_not_staged(self):
        self.project.build(kokoro=False)
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_kokoro(self.root)
        self.assertIn("fetch-kokoro-assets.sh", str(caught.exception))

    def test_fails_when_assets_not_packaged(self):
        self.project.build()
        aab = self.root / "app" / "build" / "outputs" / "bundle" / "debug" / "app-debug.aab"
        with zipfile.ZipFile(aab) as archive:
            entries = {name: archive.read(name) for name in archive.namelist()}
        entries.pop("base/assets/kokoro/bm_fable.bin")
        make_zip(aab, entries)
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_kokoro(self.root)
        self.assertIn("base/assets/kokoro/bm_fable.bin", str(caught.exception))

    def test_fails_on_asset_digest_mismatch(self):
        self.project.build()
        apk = self.root / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
        with zipfile.ZipFile(apk) as archive:
            entries = {name: archive.read(name) for name in archive.namelist()}
        entries["assets/kokoro/model_quantized.onnx"] = b"tampered"
        make_zip(apk, entries)
        with self.assertRaises(verify.VerificationError) as caught:
            verify.verify_kokoro(self.root)
        self.assertIn("sha256", str(caught.exception))


class StageTests(Base):
    def test_stage_writes_provenance_and_sums(self):
        self.project.build()
        out = self.root.parent / "staged"
        args = type(
            "Args",
            (),
            {
                "gradle_tasks": ":app:assembleDebug :app:bundleDebug",
                "commit_sha": "a" * 40,
                "tree_sha": "b" * 40,
                "identity": None,
                "sherpa": None,
                "kokoro": None,
                "staged": None,
            },
        )()
        provenance = verify.stage(self.root, out, args)

        self.assertEqual(provenance["schema"], verify.SCHEMA_ID)
        self.assertEqual(provenance["source"]["commit_sha"], "a" * 40)
        self.assertEqual(provenance["source"]["commit_tree_sha"], "b" * 40)
        self.assertEqual(provenance["toolchain"]["android_gradle_plugin"], "8.13.0")
        self.assertEqual(provenance["toolchain"]["ndk_version"], "29.0.14206865")
        self.assertEqual(
            sorted(p.name for p in out.iterdir()),
            ["ARTIFACTS.json", "BUILD-PROVENANCE.txt", "SHA256SUMS",
             "app-debug.aab", "app-debug.apk", "debug-output-metadata.json",
             "merged-manifest-debug.xml", "provenance.json"],
        )
        for item in json.loads((out / "ARTIFACTS.json").read_text()):
            self.assertEqual(sha256((out / item["file"]).read_bytes()), item["sha256"])
        sums = (out / "SHA256SUMS").read_text().splitlines()
        self.assertTrue(any(line.endswith("  app-debug.apk") for line in sums))
        self.assertTrue(any(line.endswith("  provenance.json") for line in sums))


if __name__ == "__main__":
    unittest.main()
