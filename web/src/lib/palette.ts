export const PAPER = "#F4EEDF";
export const PAPER_SHADE = "#E4DAC3";
export const INK = "#2B2A27";
export const FADED = "#5E584C";
export const PENCIL = "#4A5A6A";
export const BUY = "#1F6F78";
export const SELL = "#B23A2E";
export const RULE = "#8A7A55";

export const LAND_BANDS: { from: number; to: number; colour: string; label: string }[] = [
  { from: 0, to: 40, colour: "#A9BF8A", label: "£0 to 40" },
  { from: 40, to: 80, colour: "#CFCB8C", label: "40 to 80" },
  { from: 80, to: 120, colour: "#E3BE78", label: "80 to 120" },
  { from: 120, to: 180, colour: "#CF9058", label: "120 to 180" },
  { from: 180, to: 300, colour: "#A9603F", label: "180 to 300" },
  { from: 300, to: Infinity, colour: "#F7F3EA", label: "300 and up" },
];
export const SEA = ["#BFDDE0", "#7FB4BF", "#3F7F92"];

export const landColour = (price: number): string => {
  if (price < 0) return price < -50 ? SEA[2] : price < -15 ? SEA[1] : SEA[0];
  return (LAND_BANDS.find((b) => price < b.to) ?? LAND_BANDS[LAND_BANDS.length - 1]).colour;
};

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
