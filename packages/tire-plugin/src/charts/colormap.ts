// Colormaps shared by the heat map and the 3D mesh: RdBu_r (blue → white → red)
// and viridis, as anchor tables with linear interpolation.

export type Rgb = [number, number, number];

export const RDBU: Rgb[] = [
  [5, 48, 97], [33, 102, 172], [67, 147, 195], [146, 197, 222], [209, 229, 240],
  [247, 247, 247], [253, 219, 199], [244, 165, 130], [214, 96, 77], [178, 24, 43], [103, 0, 31],
];
export const VIRIDIS: Rgb[] = [
  [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142],
  [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37],
];

export function lerpMap(map: Rgb[], t: number): Rgb {
  const u = Math.min(1, Math.max(0, t)) * (map.length - 1);
  const i = Math.min(map.length - 2, Math.floor(u));
  const f = u - i;
  const a = map[i];
  const b = map[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

export const mapOf = (colormap: "diverging" | "sequential"): Rgb[] => (colormap === "diverging" ? RDBU : VIRIDIS);
