// Apply the saved theme before first paint.
(function () {
  const root = document.documentElement;
  // Hold lazy SVG requests until the deferred scripts have run, even if one fails to load.
  if (window.WebGL2RenderingContext) {
    root.classList.add('preparing');
    document.addEventListener('DOMContentLoaded', () => root.classList.remove('preparing'));
  }

  const system = matchMedia('(prefers-color-scheme: dark)');
  const notify = () => document.dispatchEvent(new Event('themechange'));

  try {
    const stored = localStorage.getItem('theme');
    if (stored === 'dark' || stored === 'light') root.dataset.theme = stored;
  } catch {
    // Storage can be blocked; the stylesheet follows the system preference.
  }

  window.theme = {
    get dark() {
      return root.dataset.theme ? root.dataset.theme === 'dark' : system.matches;
    },
    toggle() {
      root.dataset.theme = this.dark ? 'light' : 'dark';
      try {
        localStorage.setItem('theme', root.dataset.theme);
      } catch {
        // The choice still applies to this page view.
      }
      notify();
    },
  };

  system.addEventListener('change', notify);
})();
