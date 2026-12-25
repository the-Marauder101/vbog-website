"""Fetch the free PP-OCRv6 small models and pack them the way PaddleOCR.js wants.

The models (Apache-2.0) ship inside the `rapidocr` package on PyPI, so one download
gets both. Run once:  python3 tools/get_reader_models.py
Output: web/public/assets/reader/v1/det.tar and rec.tar, served by our own site. After that nothing
is fetched from anyone else.
"""
import hashlib, io, json, pathlib, shutil, subprocess, sys, tarfile, tempfile, zipfile

VERSION = "3.10.1"
SHA256 = {
    "det": "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
    "rec": "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884",
}
OUT = pathlib.Path(__file__).resolve().parent.parent / "web" / "public" / "assets" / "reader" / "v1"


def characters(onnx: bytes) -> list[str]:
    """Read the `character` entry from the ONNX metadata (field 14: key=1, value=2)."""
    def varint(buf, i):
        shift = value = 0
        while True:
            b = buf[i]; i += 1
            value |= (b & 127) << shift
            if b < 128:
                return value, i
            shift += 7

    def fields(buf):
        i = 0
        while i < len(buf):
            tag, i = varint(buf, i)
            kind = tag & 7
            if kind == 2:
                n, i = varint(buf, i)
                yield tag >> 3, buf[i:i + n]
                i += n
            elif kind == 0:
                _, i = varint(buf, i)
            else:
                i += 4 if kind == 5 else 8

    for number, body in fields(onnx):
        if number == 14:
            entry = dict(fields(body))
            if entry.get(1) == b"character":
                return entry[2].decode("utf-8").splitlines()
    raise SystemExit("no character list in the recognition model")


def pack(name: str, model_name: str, onnx: bytes, config: dict) -> None:
    config = {"Global": {"model_name": model_name}, **config}
    with tarfile.open(OUT / f"{name}.tar", "w", format=tarfile.USTAR_FORMAT) as tar:
        for filename, data in (
            ("inference.yml", json.dumps(config, ensure_ascii=False).encode("utf-8")),
            ("inference.onnx", onnx),
        ):
            info = tarfile.TarInfo(filename)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))


OUT.mkdir(parents=True, exist_ok=True)
# The WebAssembly runtime, from the installed npm package (run `npm install` in web/ first).
(OUT / "ort").mkdir(exist_ok=True)
for f in ("ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"):
    shutil.copy(OUT.parents[3] / "node_modules" / "onnxruntime-web" / "dist" / f, OUT / "ort" / f)
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run([sys.executable, "-m", "pip", "download", "-q", "--no-deps",
                    f"rapidocr=={VERSION}", "-d", tmp], check=True)
    wheel = zipfile.ZipFile(next(pathlib.Path(tmp).glob("*.whl")))
    onnx = {k: wheel.read(f"rapidocr/models/PP-OCRv6_{k}_small.onnx") for k in SHA256}

for kind, data in onnx.items():
    if hashlib.sha256(data).hexdigest() != SHA256[kind]:
        raise SystemExit(f"{kind} model does not match its published checksum")

pack("det", "PP-OCRv6_small_det", onnx["det"], {
    "PreProcess": {"transform_ops": [
        {"DetResizeForTest": {"resize_long": 1920, "limit_type": "max", "max_side_limit": 1920}},
        {"NormalizeImage": {"mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225], "scale": "1./255."}},
    ]},
    "PostProcess": {"thresh": 0.3, "box_thresh": 0.5, "max_candidates": 1000, "unclip_ratio": 1.6},
})
pack("rec", "PP-OCRv6_small_rec", onnx["rec"], {
    "PreProcess": {"transform_ops": [{"RecResizeImg": {"image_shape": [3, 48, 320]}}]},
    "PostProcess": {"character_dict": characters(onnx["rec"])},
})
for f in OUT.glob("*.tar"):
    print(f.name, round(f.stat().st_size / 1e6, 1), "MB")
