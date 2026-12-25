(function () {
  'use strict';

  const invert = document.getElementById('invert');
  if (invert) {
    invert.hidden = false;
    invert.addEventListener('click', () => window.theme.toggle());
  }

  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  // The observed band is a thin strip just below the sticky header.
  const links = document.querySelectorAll('nav a[href^="#"]');
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      for (const link of links) {
        if (link.hash !== `#${target.id}`) continue;
        if (isIntersecting) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      }
    }
  }, { rootMargin: '-110px 0px -80% 0px' });
  document.querySelectorAll('section[id]').forEach((section) => observer.observe(section));
})();
