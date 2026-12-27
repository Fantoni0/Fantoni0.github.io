(function () {
  'use strict';

  const root = document.documentElement;

  function initTheme() {
    const button = document.getElementById('theme-toggle');
    const stored = () => {
      try {
        return localStorage.getItem('theme');
      } catch {
        return null;
      }
    };

    button?.addEventListener('click', () => {
      const dark = root.classList.toggle('dark');
      try {
        localStorage.setItem('theme', dark ? 'dark' : 'light');
      } catch {
        // The choice still applies to this page view.
      }
    });

    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!stored()) root.classList.toggle('dark', e.matches);
    });
  }

  function initMobileMenu() {
    const toggle = document.getElementById('mobile-menu-toggle');
    const menu = document.getElementById('mobile-menu');
    if (!toggle || !menu) return;

    const isOpen = () => !menu.classList.contains('hidden');
    const setOpen = (open) => {
      menu.classList.toggle('hidden', !open);
      toggle.setAttribute('aria-expanded', String(open));
    };

    toggle.addEventListener('click', () => setOpen(!isOpen()));
    document.addEventListener('click', (e) => {
      const onLink = e.target.closest('#mobile-menu a');
      const outside = !menu.contains(e.target) && !toggle.contains(e.target);
      if (isOpen() && (onLink || outside)) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  function initScrollSpy() {
    const active = ['text-accent-600', 'dark:text-accent-400', 'font-medium'];
    const inactive = ['text-ink-secondary', 'dark:text-chalk-tertiary'];
    const links = document.querySelectorAll('nav a[href^="#"]');

    const highlight = (id) => links.forEach((link) => {
      const current = link.getAttribute('href') === `#${id}`;
      link.classList.remove(...(current ? inactive : active));
      link.classList.add(...(current ? active : inactive));
    });

    // The observed band is a thin strip just below the sticky header.
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.find((entry) => entry.isIntersecting);
      if (visible) highlight(visible.target.id);
    }, { rootMargin: '-100px 0px -85% 0px' });

    document.querySelectorAll('section[id]').forEach((section) => observer.observe(section));
  }

  function initYear() {
    const year = document.getElementById('current-year');
    if (year) year.textContent = String(new Date().getFullYear());
  }

  initTheme();
  initMobileMenu();
  initScrollSpy();
  initYear();
})();
