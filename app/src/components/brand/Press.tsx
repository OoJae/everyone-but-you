"use client";

import { useEffect } from "react";

/**
 * The release half of the button press (the held half is CSS, in globals.css): every click on a .btn,
 * by pointer or by keyboard, sends one ring out from its edge. The ring grows by the same few pixels on
 * every side whatever the button's shape, plays once, and is skipped when the visitor asks for less motion.
 */
const RING_PX = 9;

export function Press() {
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    function onClick(event: MouseEvent) {
      if (reduce.matches) return;
      const target = event.target instanceof Element ? event.target.closest(".btn") : null;
      if (!(target instanceof HTMLElement) || target.matches(":disabled, [aria-disabled='true']")) return;
      if (typeof target.animate !== "function") return;
      const { width, height } = target.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      const sx = 1 + (2 * RING_PX) / width;
      const sy = 1 + (2 * RING_PX) / height;
      try {
        target.animate(
          [
            { opacity: 0.9, transform: "scale(1)" },
            { opacity: 0, transform: `scale(${sx}, ${sy})` },
          ],
          { duration: 560, easing: "cubic-bezier(0.16, 1, 0.3, 1)", pseudoElement: "::after" },
        );
      } catch {
        // A browser without pseudo-element animation simply shows no ring.
      }
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
