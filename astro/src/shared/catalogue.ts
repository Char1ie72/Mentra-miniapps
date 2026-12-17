/**
 * Built-in catalogue of popular DWARF 3 deep-sky targets.
 * RA in hours, Dec in degrees (J2000). sizeArcmin = major axis.
 * type drives filter/exposure starting-point hints.
 */

export type TargetType =
  | "galaxy"
  | "emission-nebula"
  | "planetary-nebula"
  | "globular-cluster"
  | "open-cluster"
  | "supernova-remnant"
  | "reflection-nebula"

export interface CatalogueTarget {
  id: string
  name: string
  raHours: number
  decDeg: number
  type: TargetType
  mag: number
  sizeArcmin: number
}

export const CATALOGUE: CatalogueTarget[] = [
  {id: "M31", name: "M31 Andromeda Galaxy", raHours: 0.712, decDeg: 41.27, type: "galaxy", mag: 3.4, sizeArcmin: 178},
  {id: "M33", name: "M33 Triangulum Galaxy", raHours: 1.564, decDeg: 30.66, type: "galaxy", mag: 5.7, sizeArcmin: 71},
  {id: "NGC869", name: "Double Cluster", raHours: 2.32, decDeg: 57.13, type: "open-cluster", mag: 5.3, sizeArcmin: 60},
  {id: "IC1805", name: "IC 1805 Heart Nebula", raHours: 2.553, decDeg: 61.45, type: "emission-nebula", mag: 6.5, sizeArcmin: 60},
  {id: "IC1848", name: "IC 1848 Soul Nebula", raHours: 2.857, decDeg: 60.42, type: "emission-nebula", mag: 6.5, sizeArcmin: 60},
  {id: "M45", name: "M45 Pleiades", raHours: 3.783, decDeg: 24.12, type: "reflection-nebula", mag: 1.6, sizeArcmin: 110},
  {id: "NGC1499", name: "NGC 1499 California Nebula", raHours: 4.06, decDeg: 36.42, type: "emission-nebula", mag: 5.0, sizeArcmin: 160},
  {id: "IC405", name: "IC 405 Flaming Star", raHours: 5.272, decDeg: 34.27, type: "emission-nebula", mag: 6.0, sizeArcmin: 30},
  {id: "IC434", name: "Horsehead & Flame", raHours: 5.683, decDeg: -2.45, type: "emission-nebula", mag: 7.3, sizeArcmin: 60},
  {id: "M42", name: "M42 Orion Nebula", raHours: 5.588, decDeg: -5.39, type: "emission-nebula", mag: 4.0, sizeArcmin: 85},
  {id: "NGC2237", name: "Rosette Nebula", raHours: 6.53, decDeg: 4.93, type: "emission-nebula", mag: 9.0, sizeArcmin: 80},
  {id: "M35", name: "M35 Open Cluster", raHours: 6.147, decDeg: 24.33, type: "open-cluster", mag: 5.3, sizeArcmin: 28},
  {id: "NGC2264", name: "Christmas Tree Cluster", raHours: 6.688, decDeg: 9.88, type: "emission-nebula", mag: 4.1, sizeArcmin: 40},
  {id: "IC443", name: "IC 443 Jellyfish Nebula", raHours: 6.29, decDeg: 22.8, type: "supernova-remnant", mag: 12.0, sizeArcmin: 50},
  {id: "M81", name: "M81 Bode's Galaxy", raHours: 9.926, decDeg: 69.07, type: "galaxy", mag: 6.9, sizeArcmin: 27},
  {id: "M82", name: "M82 Cigar Galaxy", raHours: 9.931, decDeg: 69.68, type: "galaxy", mag: 8.4, sizeArcmin: 11},
  {id: "M51", name: "M51 Whirlpool Galaxy", raHours: 13.498, decDeg: 47.2, type: "galaxy", mag: 8.4, sizeArcmin: 11},
  {id: "M101", name: "M101 Pinwheel Galaxy", raHours: 14.054, decDeg: 54.35, type: "galaxy", mag: 7.9, sizeArcmin: 29},
  {id: "M13", name: "M13 Great Hercules Cluster", raHours: 16.695, decDeg: 36.46, type: "globular-cluster", mag: 5.8, sizeArcmin: 20},
  {id: "IC4604", name: "Rho Ophiuchi Complex", raHours: 16.42, decDeg: -23.4, type: "reflection-nebula", mag: 5.0, sizeArcmin: 240},
  {id: "M8", name: "M8 Lagoon Nebula", raHours: 18.06, decDeg: -24.38, type: "emission-nebula", mag: 6.0, sizeArcmin: 90},
  {id: "M16", name: "M16 Eagle Nebula", raHours: 18.313, decDeg: -13.81, type: "emission-nebula", mag: 6.4, sizeArcmin: 35},
  {id: "M17", name: "M17 Omega Nebula", raHours: 18.347, decDeg: -16.18, type: "emission-nebula", mag: 6.0, sizeArcmin: 46},
  {id: "M27", name: "M27 Dumbbell Nebula", raHours: 19.993, decDeg: 22.72, type: "planetary-nebula", mag: 7.5, sizeArcmin: 8},
  {id: "NGC6960", name: "Veil Nebula (West)", raHours: 20.761, decDeg: 30.71, type: "supernova-remnant", mag: 7.0, sizeArcmin: 70},
  {id: "NGC6992", name: "Veil Nebula (East)", raHours: 20.938, decDeg: 31.72, type: "supernova-remnant", mag: 7.0, sizeArcmin: 60},
  {id: "NGC7000", name: "NGC 7000 North America Nebula", raHours: 20.976, decDeg: 44.53, type: "emission-nebula", mag: 4.0, sizeArcmin: 120},
  {id: "IC5070", name: "IC 5070 Pelican Nebula", raHours: 20.85, decDeg: 44.33, type: "emission-nebula", mag: 8.0, sizeArcmin: 80},
  {id: "NGC6888", name: "NGC 6888 Crescent Nebula", raHours: 20.2, decDeg: 38.35, type: "emission-nebula", mag: 7.4, sizeArcmin: 25},
  {id: "IC1396", name: "IC 1396 Elephant's Trunk", raHours: 21.65, decDeg: 57.5, type: "emission-nebula", mag: 3.5, sizeArcmin: 170},
  {id: "NGC7293", name: "NGC 7293 Helix Nebula", raHours: 22.496, decDeg: -20.84, type: "planetary-nebula", mag: 7.3, sizeArcmin: 25},
  {id: "NGC7635", name: "NGC 7635 Bubble Nebula", raHours: 23.345, decDeg: 61.2, type: "emission-nebula", mag: 10.0, sizeArcmin: 15},
  {id: "M52", name: "M52 Open Cluster", raHours: 23.403, decDeg: 61.59, type: "open-cluster", mag: 6.9, sizeArcmin: 13},
  {id: "NGC281", name: "NGC 281 Pacman Nebula", raHours: 0.877, decDeg: 56.63, type: "emission-nebula", mag: 7.4, sizeArcmin: 35},
  {id: "M1", name: "M1 Crab Nebula", raHours: 5.575, decDeg: 22.01, type: "supernova-remnant", mag: 8.4, sizeArcmin: 7},
  {id: "NGC891", name: "NGC 891 Silver Sliver", raHours: 2.376, decDeg: 42.35, type: "galaxy", mag: 10.0, sizeArcmin: 14},
]

/** DWARF 3 telephoto field of view (150mm, ~2.9° × 1.6°, 3.38° diagonal). */
export const DWARF_FOV = {widthDeg: 2.9, heightDeg: 1.6, diagonalDeg: 3.38}

export interface DwarfHints {
  framing: string
  filter: string
  mode: string
  exposure: string
}

/** Starting-point hints only — labelled as such in the UI. */
export function dwarfHints(t: CatalogueTarget): DwarfHints {
  const sizeDeg = t.sizeArcmin / 60
  let framing: string
  if (sizeDeg > DWARF_FOV.widthDeg) {
    framing = `~${sizeDeg.toFixed(1)}° across — larger than the tele FOV (${DWARF_FOV.widthDeg}°×${DWARF_FOV.heightDeg}°). Use 2×2 astro mosaic, or the wide camera for the whole object.`
  } else if (sizeDeg > DWARF_FOV.heightDeg) {
    framing = `~${sizeDeg.toFixed(1)}° across — fills the tele frame; rotate framing or use mosaic if you want margin.`
  } else if (sizeDeg < 0.25) {
    framing = `Only ~${t.sizeArcmin}′ across — small in the tele frame, lots of surrounding field. Fine for context; crop in processing.`
  } else {
    framing = `~${t.sizeArcmin}′ across — fits comfortably in the tele FOV (${DWARF_FOV.widthDeg}°×${DWARF_FOV.heightDeg}°).`
  }
  const filter =
    t.type === "emission-nebula" || t.type === "planetary-nebula" || t.type === "supernova-remnant"
      ? "Duo-band (Hα+OIII) filter — cuts light pollution, boosts nebula contrast."
      : "Astro / IR-cut filter — broadband target; duo-band would throw away most of its light."
  const mode =
    "EQ mode if you can polar-align (up to 60s subs, no field rotation); alt-az fine for shorter subs."
  let exposure: string
  if (t.mag <= 5) exposure = "Bright target: start ~15s subs, gain ~60; watch the core for blow-out."
  else if (t.mag <= 8) exposure = "Start ~30s subs (EQ) / 15s (alt-az), gain ~80."
  else exposure = "Faint target: longest subs you can track (60s EQ), gain ~100, and plan on hours of integration."
  return {framing, filter, mode, exposure}
}
