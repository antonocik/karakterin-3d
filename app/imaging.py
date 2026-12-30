"""Image analysis helpers: background cutout, pseudo-depth and palette extraction."""

from __future__ import annotations

import io

import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage

MAX_SIZE = 1400
CUT_SIZE = 768
DEPTH_SIZE = 512
GRABCUT_SIZE = 320


def normalize_image(raw: bytes) -> Image.Image:
    """Decode, honor EXIF orientation, cap resolution and return an RGBA image."""
    im = Image.open(io.BytesIO(raw))
    im = ImageOps.exif_transpose(im)
    if im.mode not in ("RGBA", "RGB"):
        im = im.convert("RGBA")
    if max(im.size) > MAX_SIZE:
        im.thumbnail((MAX_SIZE, MAX_SIZE), Image.LANCZOS)
    return im


def _has_alpha(im: Image.Image) -> bool:
    if im.mode != "RGBA":
        return False
    alpha = np.asarray(im)[..., 3]
    return bool(alpha.min() < 200 and (alpha < 32).mean() > 0.01)


def _border_colors(arr: np.ndarray, k: int = 2) -> np.ndarray:
    h, w, _ = arr.shape
    pad = max(1, min(h, w) // 48)
    border = np.concatenate(
        [
            arr[:pad].reshape(-1, 3),
            arr[-pad:].reshape(-1, 3),
            arr[:, :pad].reshape(-1, 3),
            arr[:, -pad:].reshape(-1, 3),
        ]
    )
    keys = (border // 24).astype(np.int32)
    flat = keys[:, 0] * 10000 + keys[:, 1] * 100 + keys[:, 2]
    uniq, counts = np.unique(flat, return_counts=True)
    order = np.argsort(-counts)
    total = counts.sum()
    colors: list[np.ndarray] = []
    for idx in order[:8]:
        if counts[idx] / total < 0.04 and colors:
            continue
        sel = flat == uniq[idx]
        colors.append(border[sel].mean(axis=0))
        if len(colors) >= k:
            break
    return np.asarray(colors, dtype=np.float32)


def _color_distance(arr: np.ndarray, colors: np.ndarray) -> np.ndarray:
    dist = np.full(arr.shape[:2], 1e9, dtype=np.float32)
    for c in colors:
        diff = arr - c
        d = np.sqrt(
            0.30 * diff[..., 0] ** 2 + 0.59 * diff[..., 1] ** 2 + 0.11 * diff[..., 2] ** 2
        )
        dist = np.minimum(dist, d)
    return dist


def _background_mask(arr: np.ndarray, threshold: float) -> np.ndarray:
    """Flood the border through background-coloured pixels, stopping at strong edges.

    The edge barrier keeps light interior areas (skin, cream fabric) from being
    eaten when they happen to share the background colour.
    """
    similar = _color_distance(arr, _border_colors(arr)) < threshold
    gray = 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]
    gray = ndimage.gaussian_filter(gray, 0.6)
    grad = np.hypot(ndimage.sobel(gray, axis=1), ndimage.sobel(gray, axis=0)) / 4.0
    passable = similar & (grad < 40.0)

    labels, count = ndimage.label(passable)
    if count == 0:
        return np.zeros(arr.shape[:2], dtype=bool)
    edge_labels = np.unique(
        np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]])
    )
    edge_labels = edge_labels[edge_labels != 0]
    bg = np.isin(labels, edge_labels)

    # Close hairline leaks, then keep the enclosed background pockets as subject.
    bg = ndimage.binary_closing(bg, iterations=2)
    pockets = ~bg
    pocket_labels, pocket_count = ndimage.label(pockets)
    if pocket_count:
        sizes = ndimage.sum(pockets, pocket_labels, range(1, pocket_count + 1))
        tiny = [i + 1 for i, size in enumerate(sizes) if size < 0.00002 * pockets.size]
        if tiny:
            bg |= np.isin(pocket_labels, tiny)
    return bg


def _largest_components(mask: np.ndarray, min_ratio: float = 0.002) -> np.ndarray:
    labels, count = ndimage.label(mask)
    if count <= 1:
        return mask
    sizes = ndimage.sum(mask, labels, range(1, count + 1))
    keep = [i + 1 for i, size in enumerate(sizes) if size > min_ratio * mask.size]
    if not keep:
        return mask
    return np.isin(labels, keep)


def _grabcut_mask(rgb: np.ndarray, margin_ratio: float, iterations: int = 3) -> np.ndarray:
    """Graph-cut segmentation with a rectangular prior around the border."""
    import cv2

    h, w = rgb.shape[:2]
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    margin = int(min(h, w) * margin_ratio)
    mask = np.zeros((h, w), np.uint8)
    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    rect = (margin, margin, w - 2 * margin, h - 2 * margin)
    cv2.grabCut(bgr, mask, rect, bgd_model, fgd_model, iterations, cv2.GC_INIT_WITH_RECT)
    return np.isin(mask, [cv2.GC_FGD, cv2.GC_PR_FGD])


def build_cutout(
    im: Image.Image, margin: float = 3.0, feather: int = 2
) -> tuple[Image.Image, np.ndarray, dict]:
    """Return an RGBA cutout, its boolean mask and diagnostics."""
    small = im.copy()
    small.thumbnail((CUT_SIZE, CUT_SIZE), Image.LANCZOS)
    rgb = np.asarray(small.convert("RGB")).astype(np.float32)

    method = "alpha"
    if _has_alpha(im):
        alpha = np.asarray(small.convert("RGBA"))[..., 3].astype(np.float32) / 255.0
        mask = alpha > 0.5
        auto = False
    else:
        auto = True
        method = "grabcut"
        try:
            probe = small.copy()
            probe.thumbnail((GRABCUT_SIZE, GRABCUT_SIZE), Image.LANCZOS)
            probe_mask = _grabcut_mask(np.asarray(probe.convert("RGB")), margin / 100.0)
            upscaled = Image.fromarray((probe_mask * 255).astype(np.uint8)).resize(
                small.size, Image.LANCZOS
            )
            fg = np.asarray(upscaled) > 127
        except Exception:  # noqa: BLE001 - OpenCV may be missing or fail on odd input
            method = "color"
            fg = ~_background_mask(rgb, 26.0)

        fg = ndimage.binary_closing(fg, iterations=2)
        fg = ndimage.binary_opening(fg, iterations=1)
        mask = _largest_components(fg)
        # Trim the anti-aliased fringe that carries background colour.
        mask = ndimage.binary_erosion(mask, iterations=1)
        soft = ndimage.gaussian_filter(mask.astype(np.float32), max(feather, 0.5))
        alpha = np.clip((soft - 0.30) / 0.40, 0.0, 1.0)

    alpha = np.where(mask, np.maximum(alpha, 0.15), alpha)
    out = np.dstack([np.asarray(small.convert("RGB")), (alpha * 255).astype(np.uint8)])
    cut = Image.fromarray(out, "RGBA")

    info = {
        "auto": auto,
        "coverage": round(float(mask.mean()), 4),
        "margin": margin,
        "feather": feather,
        "method": method,
    }
    return cut, mask, info


def build_depth(im: Image.Image, size: int = DEPTH_SIZE) -> Image.Image:
    """Heuristic depth map: silhouette distance plus luminance detail."""
    small = im.copy()
    small.thumbnail((size, size), Image.LANCZOS)
    arr = np.asarray(small.convert("RGBA")).astype(np.float32)
    alpha = arr[..., 3] / 255.0
    mask = alpha > 0.35
    if not mask.any():
        return Image.new("L", small.size, 0)

    rgb = arr[..., :3] / 255.0
    gray = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    gray = ndimage.gaussian_filter(gray, 2.5)

    dist = ndimage.distance_transform_edt(mask)
    if dist.max() > 0:
        dist = dist / dist.max()

    depth = ndimage.gaussian_filter(0.70 * dist + 0.30 * gray, 2.0)
    inside = depth[mask]
    lo, hi = np.percentile(inside, 2), np.percentile(inside, 98)
    if hi - lo < 1e-4:
        hi = lo + 1e-4
    depth = np.clip((depth - lo) / (hi - lo), 0.0, 1.0) * alpha
    return Image.fromarray((depth * 255).astype(np.uint8), "L")


def extract_palette(im: Image.Image, colors: int = 6) -> list[dict]:
    arr = np.asarray(im.convert("RGBA"))
    mask = arr[..., 3] > 100
    if mask.sum() < 32:
        return []
    px = arr[mask][:, :3]
    if len(px) > 40000:
        px = px[:: max(1, len(px) // 40000)]
    strip = Image.fromarray(px.reshape(-1, 1, 3).astype(np.uint8), "RGB")
    quant = strip.quantize(colors=colors, method=Image.MEDIANCUT)
    pal = quant.getpalette()[: colors * 3]
    counts = np.bincount(np.asarray(quant).ravel(), minlength=colors).astype(float)
    total = counts.sum() or 1.0
    out = []
    for i in range(colors):
        if counts[i] <= 0:
            continue
        r, g, b = pal[i * 3 : i * 3 + 3]
        out.append(
            {"hex": "#%02x%02x%02x" % (r, g, b), "share": round(float(counts[i] / total), 3)}
        )
    out.sort(key=lambda item: -item["share"])
    return out
