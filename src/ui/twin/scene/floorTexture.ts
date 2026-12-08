import * as THREE from 'three'

/**
 * RGBA DataTexture laid on the floor, indexed in kitchen cells (c along X,
 * r along Y). Handles the row flip between kitchen Y and texture V.
 */
export function makeFloorTexture(cols: number, rows: number, fill: (c: number, r: number) => [number, number, number, number] | null): THREE.DataTexture {
  const data = new Uint8Array(cols * rows * 4)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = fill(c, r)
      if (!px) continue
      // floor plane is rotated so texture v=1 lies at the back wall (y = 0)
      const i = ((rows - 1 - r) * cols + c) * 4
      data[i] = px[0]
      data[i + 1] = px[1]
      data[i + 2] = px[2]
      data[i + 3] = px[3]
    }
  }
  const tex = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat)
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.needsUpdate = true
  return tex
}

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
