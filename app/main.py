"""FastAPI entrypoint for the image-to-3D character studio."""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from PIL import Image

from .imaging import build_cutout, build_depth, extract_palette, normalize_image

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = BASE_DIR.parent / "data" / "uploads"
DATA_DIR.mkdir(parents=True, exist_ok=True)

MAX_UPLOAD_BYTES = 25 * 1024 * 1024

app = FastAPI(title="Karakterin 3D", version="1.0.0")


class CutoutRequest(BaseModel):
    margin: float = Field(default=3.0, ge=0.0, le=18.0)
    feather: int = Field(default=2, ge=0, le=12)


def _paths(pid: str) -> dict[str, Path]:
    return {
        "original": DATA_DIR / f"{pid}_src.png",
        "cutout": DATA_DIR / f"{pid}_cut.png",
        "depth": DATA_DIR / f"{pid}_depth.png",
        "meta": DATA_DIR / f"{pid}.json",
    }


def _urls(pid: str, version: int) -> dict[str, str]:
    return {
        "original": f"/uploads/{pid}_src.png?v={version}",
        "cutout": f"/uploads/{pid}_cut.png?v={version}",
        "depth": f"/uploads/{pid}_depth.png?v={version}",
    }


def _process(pid: str, im: Image.Image, margin: float, feather: int) -> dict:
    paths = _paths(pid)
    cut, _mask, info = build_cutout(im, margin=margin, feather=feather)
    depth = build_depth(cut)
    palette = extract_palette(cut)
    cut.save(paths["cutout"], "PNG")
    depth.save(paths["depth"], "PNG")

    version = int(time.time() * 1000)
    meta = {
        "id": pid,
        "width": im.width,
        "height": im.height,
        "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "palette": palette,
        "cutout": info,
        "urls": _urls(pid, version),
    }
    paths["meta"].write_text(json.dumps(meta))
    return meta


def _load_meta(pid: str) -> dict:
    path = _paths(pid)["meta"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Proyek tidak ditemukan")
    return json.loads(path.read_text())


@app.post("/api/upload")
async def upload(file: UploadFile = File(...)) -> JSONResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="File kosong")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Ukuran gambar melebihi 25 MB")
    try:
        im = normalize_image(raw)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Format gambar tidak didukung") from exc

    pid = uuid.uuid4().hex[:12]
    paths = _paths(pid)
    im.save(paths["original"], "PNG")
    return JSONResponse(_process(pid, im, margin=3.0, feather=2))


@app.post("/api/{pid}/cutout")
async def recut(pid: str, payload: CutoutRequest) -> JSONResponse:
    meta = _load_meta(pid)
    path = _paths(pid)["original"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Gambar asli hilang")
    im = Image.open(path)
    meta = _process(pid, im, margin=payload.margin, feather=payload.feather)
    return JSONResponse(meta)


@app.get("/api/gallery")
def gallery(limit: int = 18) -> JSONResponse:
    items = []
    for meta_path in DATA_DIR.glob("*.json"):
        try:
            items.append(json.loads(meta_path.read_text()))
        except (json.JSONDecodeError, OSError):
            continue
    items.sort(key=lambda item: item.get("created", ""), reverse=True)
    return JSONResponse({"items": items[: max(1, min(limit, 60))]})


@app.delete("/api/{pid}")
def delete(pid: str) -> JSONResponse:
    removed = 0
    for path in _paths(pid).values():
        if path.exists():
            path.unlink()
            removed += 1
    if not removed:
        raise HTTPException(status_code=404, detail="Proyek tidak ditemukan")
    return JSONResponse({"ok": True})


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "service": "karakterin-3d"}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/uploads", StaticFiles(directory=DATA_DIR), name="uploads")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
