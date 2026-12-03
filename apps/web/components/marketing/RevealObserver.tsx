"use client";
import { useEffect } from "react";

export function RevealObserver() {
  useEffect(() => {
    const revealEls = document.querySelectorAll<HTMLElement>(".hm-reveal");
    if (!("IntersectionObserver" in window)) {
      revealEls.forEach((el) => el.classList.add("is-in"));
      return;
    }

    const revealIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            revealIo.unobserve(e.target);
          }
        }
      },
      { threshold: 0.12 }
    );
    revealEls.forEach((el) => revealIo.observe(el));

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return () => revealIo.disconnect();
    }

    const animEls = document.querySelectorAll<HTMLElement>(
      ".hp-chip, .hm-chip, .hp-live, .hp-glass-live, .hm-live-dot, .hm-film-section"
    );
    const animIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          e.target.classList.toggle("is-visible", e.isIntersecting);
        }
      },
      { threshold: 0.01 }
    );
    animEls.forEach((el) => animIo.observe(el));

    return () => {
      revealIo.disconnect();
      animIo.disconnect();
    };
  }, []);

  return null;
}
