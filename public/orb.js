/** Build a Jarvis orb with HTML radial bars spaced evenly through 360°. */
(function (global) {
  "use strict";

  const BAR_COUNT = 36;

  function barsMarkup() {
    const parts = [];
    for (let i = 0; i < BAR_COUNT; i++) {
      const deg = (360 / BAR_COUNT) * i;
      const delay = (-(i % 6) * 0.07).toFixed(2);
      parts.push(
        '<i class="vb" style="--deg:' + deg + 'deg;animation-delay:' + delay + 's"></i>',
      );
    }
    return '<div class="vbars" aria-hidden="true">' + parts.join("") + "</div>";
  }

  function orbSvg(gradId) {
    return (
      '<svg viewBox="0 0 200 200" aria-hidden="true">' +
        "<defs>" +
          '<radialGradient id="' + gradId + '" cx="50%" cy="45%" r="55%">' +
            '<stop offset="0" stop-color="#e0f7ff"/>' +
            '<stop offset=".35" stop-color="#38bdf8"/>' +
            '<stop offset=".8" stop-color="#0b3a5c"/>' +
            '<stop offset="1" stop-color="#06121f"/>' +
          "</radialGradient>" +
        "</defs>" +
        '<circle class="halo" cx="100" cy="100" r="92"/>' +
        '<circle class="pulse p1" cx="100" cy="100" r="70"/>' +
        '<circle class="pulse p2" cx="100" cy="100" r="70"/>' +
        '<g class="ring r-outer"><circle cx="100" cy="100" r="90" stroke-dasharray="3 9"/>' +
          '<circle cx="100" cy="100" r="90" stroke-dasharray="40 100" stroke-width="3"/></g>' +
        '<g class="ring r-mid"><circle cx="100" cy="100" r="78" stroke-dasharray="60 18 8 18"/>' +
          '<path d="M100 22 A78 78 0 0 1 168 62" stroke-width="4" class="seg"/></g>' +
        '<g class="ring r-inner"><circle cx="100" cy="100" r="66" stroke-dasharray="2 6"/>' +
          '<path d="M34 100 A66 66 0 0 1 100 34" stroke-width="3" class="seg green"/>' +
          '<path d="M166 100 A66 66 0 0 1 100 166" stroke-width="3" class="seg green"/></g>' +
        '<circle class="core" cx="100" cy="100" r="46" fill="url(#' + gradId + ')"/>' +
        '<circle class="core-ring" cx="100" cy="100" r="46"/>' +
        '<text class="mono" x="100" y="101" text-anchor="middle" dominant-baseline="central">JJ</text>' +
      "</svg>"
    );
  }

  let seq = 0;
  function mountOrb(el) {
    if (!el || el.dataset.mounted === "1") return el;
    seq += 1;
    el.innerHTML = orbSvg("jjg" + seq) + barsMarkup();
    el.dataset.mounted = "1";
    return el;
  }

  function mountAll(root) {
    (root || document).querySelectorAll(".jj-orb").forEach(mountOrb);
  }

  global.JJOrb = { BAR_COUNT, barsMarkup, orbSvg, mountOrb, mountAll };
})(window);
