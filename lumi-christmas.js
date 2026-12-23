/* LUMI Christmas 2026 — decorative-only progressive enhancement.
   No form listeners, network calls, storage, or booking logic. */
(function () {
  'use strict';
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (document.querySelector('.lumi-xmas-layer')) return;
  var layer = document.createElement('div');
  layer.className = 'lumi-xmas-layer';
  layer.setAttribute('aria-hidden', 'true');
  var flakes = ['✧', '❄', '✦'];
  for (var i = 0; i < 13; i++) {
    var flake = document.createElement('span');
    flake.className = 'lumi-xmas-flake';
    flake.textContent = flakes[i % flakes.length];
    flake.style.setProperty('--x', ((i * 37) % 100) + '%');
    flake.style.setProperty('--size', (8 + (i % 4) * 3) + 'px');
    flake.style.setProperty('--duration', (13 + (i % 6) * 2) + 's');
    flake.style.setProperty('--delay', (-1 * (i % 13)) + 's');
    flake.style.setProperty('--drift', ((i % 2 ? 1 : -1) * (12 + i * 2)) + 'px');
    flake.style.setProperty('--opacity', (0.28 + (i % 4) * 0.08).toFixed(2));
    layer.appendChild(flake);
  }
  for (var j = 0; j < 7; j++) {
    var glow = document.createElement('i');
    glow.className = 'lumi-xmas-glow';
    glow.style.setProperty('--x', ((j * 43 + 9) % 100) + '%');
    glow.style.setProperty('--y', (12 + (j * 17) % 72) + '%');
    glow.style.setProperty('--duration', (3.8 + (j % 3) * 1.1) + 's');
    glow.style.setProperty('--delay', (-j * 0.7) + 's');
    layer.appendChild(glow);
  }
  document.body.appendChild(layer);
  document.querySelectorAll('.form-card, .service-card, .google-review-item')
    .forEach(function (el) { el.classList.add('lumi-xmas-accent'); });
})();