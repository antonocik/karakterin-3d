import * as THREE from "three";
import {
  alphaBounds,
  boxBlur,
  colorDistance,
  distanceTransform,
  dominantColor,
  gridSize,
  relativeLuminance,
  rgbToHex,
  samplePixels,
  saturation,
  shade,
} from "./pixels.js";

const WORLD_HEIGHT = 2;

function makeTexture(img) {
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function surfaceMaterial(texture, color) {
  return new THREE.MeshStandardMaterial({
    map: texture,
    color: color || 0xffffff,
    roughness: 0.66,
    metalness: 0.03,
    envMapIntensity: 0.75,
    alphaTest: 0.42,
    side: THREE.FrontSide,
  });
}

function solidMaterial(color, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.8,
    metalness: 0.02,
    envMapIntensity: 0.55,
    ...extra,
  });
}

/**
 * Turns the cutout silhouette into a closed "plush" volume: the silhouette is
 * inflated by its distance transform and mirrored on the back.
 */
export function buildPlush({ cutoutImg, depthImg, options = {}, baseColor = "#9aa4b8" }) {
  const quality = options.quality ?? 200;
  const inflate = options.inflate ?? 0.34;
  const thickness = options.thickness ?? 0.16;
  const detail = options.detail ?? 0.16;

  const { w, h, ratio } = gridSize(cutoutImg, quality);
  const cut = samplePixels(cutoutImg, w, h);
  const dep = depthImg ? samplePixels(depthImg, w, h) : null;
  const n = w * h;

  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) mask[i] = cut.data[i * 4 + 3] > 127 ? 1 : 0;

  const dist = distanceTransform(mask, w, h);
  const zFront = new Float32Array(n);
  const zBack = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!mask[i]) continue;
    const d = dist[i];
    const bulge = Math.pow(d, 0.62);
    const det = dep ? (dep.data[i * 4] / 255 - 0.5) * 2 : 0;
    zFront[i] = inflate * bulge + det * detail * (0.35 + 0.65 * d);
    zBack[i] = -thickness * Math.pow(d, 0.8);
  }
  boxBlur(zFront, w, h, 1);
  boxBlur(zBack, w, h, 1);

  const worldW = WORLD_HEIGHT * ratio;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const px = ((x + 0.5) / w - 0.5) * worldW;
      const py = (0.5 - (y + 0.5) / h) * WORLD_HEIGHT;
      const u = (x + 0.5) / w;
      const v = 1 - (y + 0.5) / h;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = zFront[i];
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;
      const j = i + n;
      positions[j * 3] = px;
      positions[j * 3 + 1] = py;
      positions[j * 3 + 2] = zBack[i];
      uvs[j * 2] = 1 - u;
      uvs[j * 2 + 1] = v;
    }
  }

  const frontIdx = [];
  const backIdx = [];
  for (let y = 0; y < h - 1; y += 1) {
    for (let x = 0; x < w - 1; x += 1) {
      const a = y * w + x;
      const b = a + 1;
      const c = a + w + 1;
      const d = a + w;
      if (!(mask[a] && mask[b] && mask[c] && mask[d])) continue;
      frontIdx.push(a, d, c, a, c, b);
      backIdx.push(a + n, c + n, d + n, a + n, b + n, c + n);
    }
  }

  const rimPos = [];
  const rimUv = [];
  const out = { left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };
  const pushTri = (p0, p1, p2, outward) => {
    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const az = p1[2] - p0[2];
    const bx = p2[0] - p0[0];
    const by = p2[1] - p0[1];
    const bz = p2[2] - p0[2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const flipped = nx * outward[0] + ny * outward[1] + nz * outward[2] < 0;
    const tri = flipped ? [p0, p2, p1] : [p0, p1, p2];
    for (const p of tri) {
      rimPos.push(p[0], p[1], p[2]);
      rimUv.push(0.5, 0.5);
    }
  };

  const vec = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const addRim = (i0, i1, outward) => {
    const f0 = vec(i0);
    const f1 = vec(i1);
    const b0 = vec(i0 + n);
    const b1 = vec(i1 + n);
    pushTri(f0, b0, b1, outward);
    pushTri(f0, b1, f1, outward);
  };

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (x === 0 || !mask[i - 1]) addRim(i, i + w, out.left);
      if (x === w - 1 || !mask[i + 1]) addRim(i + 1, i + 1 + w, out.right);
      if (y === 0 || !mask[i - w]) addRim(i, i + 1, out.top);
      if (y === h - 1 || !mask[i + w]) addRim(i + w, i + w + 1, out.bottom);
    }
  }

  const rimCount = rimPos.length / 3;
  const total = n * 2 + rimCount;
  const pos = new Float32Array(total * 3);
  pos.set(positions, 0);
  pos.set(rimPos, n * 2 * 3);
  const uv = new Float32Array(total * 2);
  uv.set(uvs, 0);
  uv.set(rimUv, n * 2 * 2);
  const index = new Uint32Array(frontIdx.length + backIdx.length + rimCount);
  index.set(frontIdx, 0);
  index.set(backIdx, frontIdx.length);
  for (let k = 0; k < rimCount; k += 1) index[frontIdx.length + backIdx.length + k] = n * 2 + k;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.addGroup(0, frontIdx.length, 0);
  geo.addGroup(frontIdx.length, backIdx.length, 1);
  geo.addGroup(frontIdx.length + backIdx.length, rimCount, 2);
  geo.computeVertexNormals();

  const texture = makeTexture(cutoutImg);
  const materials = [
    surfaceMaterial(texture),
    solidMaterial(baseColor, { roughness: 0.88 }),
    solidMaterial(shade(baseColor, -16), { roughness: 0.9 }),
  ];

  const mesh = new THREE.Mesh(geo, materials);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = "Plush";
  group.add(mesh);
  group.userData.animate = (t) => {
    group.position.y = Math.sin(t * 1.4) * 0.012;
  };
  group.userData.dispose = () => {
    geo.dispose();
    materials.forEach((m) => m.dispose());
    texture.dispose();
  };
  return group;
}

/** Displaces a plane with the depth map: a photo turned into a shallow relief. */
export function buildRelief({ image, depthImg, options = {}, baseColor = "#9aa4b8" }) {
  const quality = options.quality ?? 200;
  const depthScale = options.depth ?? 0.5;
  const thickness = options.thickness ?? 0.12;

  const { w, h, ratio } = gridSize(image, quality);
  const src = samplePixels(image, w, h);
  const dep = samplePixels(depthImg, w, h);
  const n = w * h;

  const zFront = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = dep.data[i * 4] / 255;
    zFront[i] = 0.015 + depthScale * d;
  }
  boxBlur(zFront, w, h, 1);

  const worldW = WORLD_HEIGHT * ratio;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const px = ((x + 0.5) / w - 0.5) * worldW;
      const py = (0.5 - (y + 0.5) / h) * WORLD_HEIGHT;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = zFront[i];
      uvs[i * 2] = (x + 0.5) / w;
      uvs[i * 2 + 1] = 1 - (y + 0.5) / h;
      const j = i + n;
      positions[j * 3] = px;
      positions[j * 3 + 1] = py;
      positions[j * 3 + 2] = -thickness;
      uvs[j * 2] = 1 - (x + 0.5) / w;
      uvs[j * 2 + 1] = 1 - (y + 0.5) / h;
    }
  }

  const frontIdx = [];
  const backIdx = [];
  for (let y = 0; y < h - 1; y += 1) {
    for (let x = 0; x < w - 1; x += 1) {
      const a = y * w + x;
      const b = a + 1;
      const c = a + w + 1;
      const d = a + w;
      frontIdx.push(a, d, c, a, c, b);
      backIdx.push(a + n, c + n, d + n, a + n, b + n, c + n);
    }
  }

  const rimPos = [];
  const rimUv = [];
  const vec = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const pushQuad = (i0, i1, outward) => {
    const p = [vec(i0), vec(i1), vec(i0 + n), vec(i1 + n)];
    const tris = [
      [p[0], p[2], p[3]],
      [p[0], p[3], p[1]],
    ];
    for (const [q0, q1, q2] of tris) {
      const ax = q1[0] - q0[0];
      const ay = q1[1] - q0[1];
      const az = q1[2] - q0[2];
      const bx = q2[0] - q0[0];
      const by = q2[1] - q0[1];
      const bz = q2[2] - q0[2];
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      const flip = nx * outward[0] + ny * outward[1] + nz * outward[2] < 0;
      const tri = flip ? [q0, q2, q1] : [q0, q1, q2];
      for (const v of tri) {
        rimPos.push(v[0], v[1], v[2]);
        rimUv.push(0.5, 0.5);
      }
    }
  };

  for (let x = 0; x < w - 1; x += 1) {
    pushQuad(x, x + 1, [0, 1, 0]);
    pushQuad((h - 1) * w + x, (h - 1) * w + x + 1, [0, -1, 0]);
  }
  for (let y = 0; y < h - 1; y += 1) {
    pushQuad(y * w, (y + 1) * w, [-1, 0, 0]);
    pushQuad(y * w + w - 1, (y + 1) * w + w - 1, [1, 0, 0]);
  }

  const rimCount = rimPos.length / 3;
  const total = n * 2 + rimCount;
  const pos = new Float32Array(total * 3);
  pos.set(positions, 0);
  pos.set(rimPos, n * 2 * 3);
  const uv = new Float32Array(total * 2);
  uv.set(uvs, 0);
  uv.set(rimUv, n * 2 * 2);
  const index = new Uint32Array(frontIdx.length + backIdx.length + rimCount);
  index.set(frontIdx, 0);
  index.set(backIdx, frontIdx.length);
  for (let k = 0; k < rimCount; k += 1) index[frontIdx.length + backIdx.length + k] = n * 2 + k;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.addGroup(0, frontIdx.length, 0);
  geo.addGroup(frontIdx.length, backIdx.length, 1);
  geo.addGroup(frontIdx.length + backIdx.length, rimCount, 2);
  geo.computeVertexNormals();

  const texture = makeTexture(image);
  const materials = [
    surfaceMaterial(texture),
    solidMaterial(baseColor, { roughness: 0.9 }),
    solidMaterial(shade(baseColor, -20), { roughness: 0.9 }),
  ];
  const mesh = new THREE.Mesh(geo, materials);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = "Relief";
  group.add(mesh);
  group.userData.animate = (t) => {
    group.position.y = Math.sin(t * 1.2) * 0.01;
  };
  group.userData.dispose = () => {
    geo.dispose();
    materials.forEach((m) => m.dispose());
    texture.dispose();
  };
  return group;
}


function headCenterX(data, w, h, bounds) {
  const y0 = Math.floor(bounds.y0 * h);
  const y1 = Math.max(y0 + 1, Math.floor((bounds.y0 + (bounds.y1 - bounds.y0) * 0.3) * h));
  const x0 = Math.floor(bounds.x0 * w);
  const x1 = Math.ceil(bounds.x1 * w);
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (data[(y * w + x) * 4 + 3] < 160) continue;
      sum += x;
      count += 1;
    }
  }
  return count ? sum / count / w : (bounds.x0 + bounds.x1) * 0.5;
}

function faceCropCanvas(img, bounds, centerX) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const bw = (bounds.x1 - bounds.x0) * iw;
  const bh = (bounds.y1 - bounds.y0) * ih;
  const side = Math.max(24, Math.min(bw, bh * 0.5));
  const cx = centerX * iw;
  const top = bounds.y0 * ih + bh * 0.02;
  ctx.drawImage(img, cx - side / 2, top, side, side, 0, 0, size, size);

  ctx.globalCompositeOperation = "destination-in";
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.24,
    size / 2,
    size / 2,
    size * 0.5
  );
  grad.addColorStop(0, "rgba(0,0,0,1)");
  grad.addColorStop(0.72, "rgba(0,0,0,0.95)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}

/** Equirectangular head map: plain skin with the face blended onto the front (+Z). */
function headTexture(skinHex, faceCanvas) {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = skinHex;
  ctx.fillRect(0, 0, w, h);
  if (faceCanvas) {
    const size = Math.round(w * 0.215);
    ctx.drawImage(faceCanvas, w * 0.25 - size / 2, h * 0.5 - size / 2, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Hair shell map: opaque hair with a soft window punched over the face. */
function hairTexture(hex) {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, w, h);

  ctx.globalCompositeOperation = "destination-out";
  const x0 = w * 0.25 - w * 0.108;
  const x1 = w * 0.25 + w * 0.108;
  const yTop = h * 0.36;
  const radius = w * 0.05;
  ctx.beginPath();
  ctx.moveTo(x0, h);
  ctx.lineTo(x0, yTop + radius);
  ctx.quadraticCurveTo(x0, yTop, x0 + radius, yTop);
  ctx.lineTo(x1 - radius, yTop);
  ctx.quadraticCurveTo(x1, yTop, x1, yTop + radius);
  ctx.lineTo(x1, h);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function pickPaletteColor(palette, index, fallback) {
  if (palette && palette[index]) return palette[index].hex;
  if (palette && palette.length) return palette[palette.length - 1].hex;
  return fallback;
}

function mostVivid(palette) {
  let best = null;
  for (const item of palette || []) {
    const lum = relativeLuminance(item.hex);
    if (lum < 0.1 || lum > 0.92) continue;
    const sat = saturation(item.hex);
    if (!best || sat > best.sat) best = { hex: item.hex, sat };
  }
  return best && best.sat > 0.18 ? best.hex : null;
}

/** Builds a stylised humanoid whose colours and face come from the image. */
export function buildChibi({ cutoutImg, options = {}, palette = [] }) {
  const headScale = options.head ?? 1;
  const bodyStretch = options.body ?? 1;
  const useFace = options.face !== false;

  const { w, h } = gridSize(cutoutImg, 240);
  const px = samplePixels(cutoutImg, w, h);
  const bounds = alphaBounds(px.data, w, h);
  const bw = bounds.x1 - bounds.x0;
  const bh = bounds.y1 - bounds.y0;

  const pick = (rx0, ry0, rx1, ry1, opts) => {
    const color = dominantColor(
      px.data,
      w,
      h,
      {
        x0: bounds.x0 + rx0 * bw,
        x1: bounds.x0 + rx1 * bw,
        y0: bounds.y0 + ry0 * bh,
        y1: bounds.y0 + ry1 * bh,
      },
      opts
    );
    return color ? rgbToHex(color) : null;
  };

  let skin =
    pick(0.4, 0.2, 0.6, 0.4, { minLum: 0.2 }) ||
    pick(0.25, 0.15, 0.75, 0.5) ||
    pickPaletteColor(palette, 1, "#f0c8a8");
  let hair =
    pick(0.3, 0, 0.7, 0.14) ||
    pick(0.2, 0, 0.8, 0.22) ||
    pick(0.1, 0, 0.9, 0.3) ||
    pickPaletteColor(palette, 0, "#3a2b28");
  let cloth = pick(0.3, 0.55, 0.7, 0.82) || pickPaletteColor(palette, 0, "#5a7fd6");
  let pants = pick(0.32, 0.86, 0.68, 1) || shade(cloth, -34);

  if (saturation(cloth) < 0.14) cloth = mostVivid(palette) || cloth;
  if (colorDistance(hair, skin) < 40) hair = shade(hair, -72);
  if (saturation(hair) < 0.12 && relativeLuminance(hair) > 0.55) hair = shade(hair, -60);
  if (relativeLuminance(skin) < 0.1) skin = shade(skin, 34);
  if (relativeLuminance(skin) > 0.95) skin = shade(skin, -26);
  if (colorDistance(cloth, skin) < 18) cloth = shade(cloth, -26);
  if (colorDistance(pants, cloth) < 12) pants = shade(cloth, -42);

  const group = new THREE.Group();
  group.name = "Chibi";
  group.userData.debug = { skin, hair, cloth, pants, bounds };

  const headR = 0.47 * headScale;
  const headY = 0.72 + (headScale - 1) * 0.18;
  const torsoR = 0.3;
  const torsoLen = 0.5 * bodyStretch;
  const torsoY = headY - headR * 0.55 - torsoLen * 0.5;

  const faceCanvas = useFace
    ? faceCropCanvas(cutoutImg, bounds, headCenterX(px.data, w, h, bounds))
    : null;
  const headTex = headTexture(skin, faceCanvas);
  const headMat = new THREE.MeshStandardMaterial({
    map: headTex,
    roughness: 0.7,
    metalness: 0.02,
    envMapIntensity: 0.6,
  });
  const skinMat = solidMaterial(skin, { roughness: 0.72 });
  const clothMat = solidMaterial(cloth, { roughness: 0.82 });
  const pantsMat = solidMaterial(pants, { roughness: 0.84 });
  const shoeMat = solidMaterial(shade(pants, -46), { roughness: 0.55 });
  const darkMat = solidMaterial("#241d2a", { roughness: 0.35 });
  const blushMat = new THREE.MeshStandardMaterial({
    color: "#ff8fa6",
    roughness: 0.9,
    transparent: true,
    opacity: 0.5,
  });

  const add = (mesh, parent = group) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const head = add(new THREE.Mesh(new THREE.SphereGeometry(headR, 64, 48), headMat));
  head.position.y = headY;
  head.scale.set(1, 1.02, 0.98);

  const hairTex = hairTexture(hair);
  const hairShellMat = new THREE.MeshStandardMaterial({
    map: hairTex,
    transparent: true,
    alphaTest: 0.5,
    roughness: 0.58,
    metalness: 0.02,
    envMapIntensity: 0.5,
    side: THREE.FrontSide,
  });
  const hairMesh = add(
    new THREE.Mesh(
      new THREE.SphereGeometry(headR * 1.06, 64, 48, 0, Math.PI * 2, 0, Math.PI * 0.66),
      hairShellMat
    )
  );
  hairMesh.position.y = headY;
  hairMesh.scale.set(1.02, 1.01, 1.02);

  const body = add(
    new THREE.Mesh(new THREE.CapsuleGeometry(torsoR, torsoLen, 12, 32), clothMat)
  );
  body.position.y = torsoY;

  const armLen = 0.3 * bodyStretch;
  const arms = [];
  for (const side of [-1, 1]) {
    const shoulderX = side * (torsoR + 0.14);
    const shoulderY = torsoY + torsoLen * 0.34;
    const arm = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.095, armLen, 8, 20), clothMat));
    arm.position.set(shoulderX, shoulderY, 0.01);
    arm.rotation.z = side * 0.18;
    arms.push(arm);

    const dir = new THREE.Vector3(-Math.sin(side * 0.18), -Math.cos(side * 0.18), 0);
    const hand = add(new THREE.Mesh(new THREE.SphereGeometry(0.105, 24, 18), skinMat));
    hand.position.set(
      shoulderX + dir.x * (armLen / 2 + 0.09),
      shoulderY + dir.y * (armLen / 2 + 0.09),
      0
    );
  }

  const legLen = 0.34 * bodyStretch;
  const legTop = torsoY - torsoLen * 0.5 - torsoR * 0.3;
  for (const side of [-1, 1]) {
    const leg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.115, legLen, 8, 20), pantsMat));
    leg.position.set(side * 0.15, legTop - legLen * 0.5 - 0.04, 0);

    const shoe = add(new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 18), shoeMat));
    shoe.position.set(side * 0.15, legTop - legLen - 0.08, 0.045);
    shoe.scale.set(1, 0.6, 1.32);
  }

  if (!useFace) {
    for (const side of [-1, 1]) {
      const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.062, 20, 16), darkMat));
      eye.position.set(side * headR * 0.34, headY + headR * 0.07, headR * 0.93);
      eye.scale.set(1, 1.25, 0.5);

      const blush = add(new THREE.Mesh(new THREE.SphereGeometry(0.075, 18, 14), blushMat));
      blush.position.set(side * headR * 0.55, headY - headR * 0.16, headR * 0.8);
      blush.scale.set(1.2, 0.75, 0.3);
    }
    const mouth = add(new THREE.Mesh(new THREE.SphereGeometry(0.05, 18, 14), darkMat));
    mouth.position.set(0, headY - headR * 0.2, headR * 0.95);
    mouth.scale.set(1.5, 0.65, 0.35);
  }

  const box = new THREE.Box3().setFromObject(group);
  const height = box.max.y - box.min.y || 1;
  const scale = 2.05 / height;
  const centerY = (box.max.y + box.min.y) / 2;
  group.scale.setScalar(scale);
  group.position.y = -centerY * scale;

  group.userData.animate = (t) => {
    group.position.y = -centerY * scale + Math.sin(t * 1.6) * 0.012;
    const tilt = Math.sin(t * 1.1) * 0.03;
    head.rotation.z = tilt;
    hairMesh.rotation.z = tilt;
    arms[0].rotation.x = Math.sin(t * 1.6) * 0.14;
    arms[1].rotation.x = -Math.sin(t * 1.6) * 0.14;
  };

  group.userData.dispose = () => {
    const seen = new Set();
    group.traverse((child) => {
      if (!child.isMesh) return;
      child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m || seen.has(m)) continue;
        seen.add(m);
        if (m.map) m.map.dispose();
        m.dispose();
      }
    });
    headTex.dispose();
    hairTex.dispose();
  };

  return group;
}

export function disposeObject(object) {
  if (!object) return;
  if (object.userData && typeof object.userData.dispose === "function") {
    object.userData.dispose();
  }
  object.traverse((child) => {
    if (!child.isMesh) return;
    child.geometry?.dispose();
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (!m) continue;
      if (m.map) m.map.dispose();
      m.dispose();
    }
  });
}

export function countTriangles(object) {
  let tris = 0;
  object.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const geo = child.geometry;
    const count = geo.index ? geo.index.count : geo.attributes.position.count;
    tris += count / 3;
  });
  return Math.round(tris);
}
