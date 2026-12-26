(function () {
  'use strict';

  const invert = document.getElementById('invert');
  if (invert) {
    invert.hidden = false;
    invert.addEventListener('click', () => window.theme.toggle());
  }

  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  // The current section is the last one that crosses a band just below the sticky header.
  const links = [...document.querySelectorAll('nav a[href^="#"]')];
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const seen = new Set();
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) seen.add(`#${target.id}`);
      else seen.delete(`#${target.id}`);
    }
    const current = links.filter((link) => seen.has(link.hash)).pop();
    for (const link of links) {
      if (link === current) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }, { rootMargin: `${-5 * rem}px 0px -75% 0px` });
  document.querySelectorAll('section[id]').forEach((section) => observer.observe(section));
})();
