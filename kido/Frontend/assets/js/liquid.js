/* ============================================================
   LIQUID GLASS runtime — living background, pointer-tracked
   specular highlight, staggered page entrances.
   ============================================================ */
(function () {
  "use strict";
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // 1) living colour field behind all glass
  function mountBg() {
    if (document.querySelector(".lg-bg")) return;
    const bg = document.createElement("div"); bg.className = "lg-bg"; bg.setAttribute("aria-hidden", "true");
    bg.innerHTML = '<i class="lg-blob b1"></i><i class="lg-blob b2"></i><i class="lg-blob b3"></i><i class="lg-blob b4"></i>';
    document.body.prepend(bg);
  }

  // 2) pointer-tracked specular highlight on whichever glass surface is under the cursor
  const GLASS = ".fs-card,.fs-kpi,.card,.kpi,.fs-bar,.fs-note,.fs-drop,.sidebar,.topbar,.m-box,.sr-panel,.d-panel,.dd,.toast,.login-card,.bi-hero,.bi-kpi,.glass-panel,.health-tile";
  let last = null, raf = 0, px = 0, py = 0, target = null;
  function paint() {
    raf = 0; if (!target) return;
    const r = target.getBoundingClientRect();
    target.style.setProperty("--mx", (px - r.left) + "px"); target.style.setProperty("--my", (py - r.top) + "px");
  }
  function onMove(e) {
    const t = e.target.closest ? e.target.closest(GLASS) : null;
    if (last && last !== t) { last.style.removeProperty("--mx"); last.style.removeProperty("--my"); }
    last = t; target = t; px = e.clientX; py = e.clientY;
    if (t && !raf) raf = requestAnimationFrame(paint);
  }
  function onLeave() { if (last) { last.style.removeProperty("--mx"); last.style.removeProperty("--my"); last = null; } }

  // 3) stagger entrance order for whatever page was just rendered
  function stagger(root) {
    if (!root) return;
    let i = 0;
    root.querySelectorAll(".fs-head,.fs-note,.fs-bar,.fs-seg-row,.fs-kpi,.fs-card,.card,.kpi").forEach(el => { el.style.setProperty("--i", Math.min(i++, 16)); });
  }

  function init() {
    mountBg();
    if (reduce) return;
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    const content = document.getElementById("content");
    if (content) { new MutationObserver(() => stagger(content)).observe(content, { childList: true, subtree: false }); stagger(content); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
