// hsl colours from a ready-made table. Building a colour text for thousands of dots
// every frame is slow; the steps here (5 degrees, 5%) are too small to see.

const table = new Map();

export function shade(hue, sat, light) {
  const h = (Math.round(hue / 5) * 5) % 360, l = Math.round(light / 5) * 5;
  const key = h * 1e6 + sat * 1e3 + l;
  let c = table.get(key);
  if (!c) table.set(key, c = `hsl(${h},${sat}%,${l}%)`);
  return c;
}
