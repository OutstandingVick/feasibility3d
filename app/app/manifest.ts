import type { MetadataRoute } from "next";

export const THEME_COLOR = "#f1efea";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Feasibility3D",
    short_name: "Feasibility3D",
    description: "Every spill found, measured and recorded.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f1efea",
    theme_color: THEME_COLOR,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Screenshots enable Chrome's richer install dialog, which shows the app name instead of the origin.
    screenshots: [
      { src: "/screenshots/wide.png", sizes: "1280x800", type: "image/png", form_factor: "wide", label: "Spill dashboard" },
      { src: "/screenshots/narrow.png", sizes: "540x1170", type: "image/png", form_factor: "narrow", label: "Spill dashboard on mobile" },
    ],
  };
}
