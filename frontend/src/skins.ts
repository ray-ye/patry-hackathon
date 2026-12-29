// Three temporary visual skins over one shared app. The route segment is the skin id.
// Visible labels are neutral on purpose: no third-party brand names appear in the UI.

export type SkinId = "intercom" | "ibm" | "mastercard";

export interface Skin {
  id: SkinId;
  label: string;
  /** canvas: sidebar sits on the page colour; flush: full-height dark rail; floating: inset rounded panel. */
  sidebar: "canvas" | "flush" | "floating";
}

export const SKINS: Skin[] = [
  { id: "intercom", label: "Editorial", sidebar: "canvas" },
  { id: "ibm", label: "Enterprise", sidebar: "flush" },
  { id: "mastercard", label: "Rounded", sidebar: "floating" },
];

export const DEFAULT_SKIN: SkinId = "intercom";
export const findSkin = (id: string | undefined) => SKINS.find((s) => s.id === id);
