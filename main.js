/**
 * Personal Website - Main JavaScript
 * Minimal JS - prefers CSS for interactions where possible
 * No innerHTML usage - uses DOM manipulation only
 */

(function () {
  'use strict';

  /**
   * Theme Management
   * Uses Tailwind's class-based dark mode
   */
  const ThemeManager = {
    STORAGE_KEY: 'theme',
    DARK_CLASS: 'dark',

    init() {
      this.applyInitialTheme();
      this.bindToggle();
      this.watchSystemPreference();
    },

    getStoredTheme() {
      try {
        return localStorage.getItem(this.STORAGE_KEY);
      } catch {
        return null;
      }
    },

    setStoredTheme(theme) {
      try {
        localStorage.setItem(this.STORAGE_KEY, theme);
      } catch {
        // localStorage unavailable
      }
    },

    getSystemPreference() {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    },

    applyTheme(theme) {
      if (theme === 'dark') {
        document.documentElement.classList.add(this.DARK_CLASS);
      } else {
        document.documentElement.classList.remove(this.DARK_CLASS);
      }
    },

    applyInitialTheme() {
      const stored = this.getStoredTheme();
      const theme = stored || this.getSystemPreference();
      this.applyTheme(theme);
    },

    toggle() {
      const isDark = document.documentElement.classList.contains(this.DARK_CLASS);
      const newTheme = isDark ? 'light' : 'dark';
      this.applyTheme(newTheme);
      this.setStoredTheme(newTheme);
    },

    bindToggle() {
      const button = document.getElementById('theme-toggle');
      if (button) {
        button.addEventListener('click', () => this.toggle());
      }
    },

    watchSystemPreference() {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      mediaQuery.addEventListener('change', (e) => {
        // Only auto-switch if user hasn't set a preference
        if (!this.getStoredTheme()) {
          this.applyTheme(e.matches ? 'dark' : 'light');
        }
      });
    }
  };

  /**
   * Mobile Menu Management
   */
  const MobileMenu = {
    init() {
      this.toggle = document.getElementById('mobile-menu-toggle');
      this.menu = document.getElementById('mobile-menu');

      if (this.toggle && this.menu) {
        this.bindEvents();
      }
    },

    bindEvents() {
      // Toggle button click
      this.toggle.addEventListener('click', () => this.toggleMenu());

      // Close menu when clicking a link
      const links = this.menu.querySelectorAll('a');
      links.forEach(link => {
        link.addEventListener('click', () => this.closeMenu());
      });

      // Close menu on escape key
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.isOpen()) {
          this.closeMenu();
          this.toggle.focus();
        }
      });

      // Close menu when clicking outside
      document.addEventListener('click', (e) => {
        if (this.isOpen() && !this.menu.contains(e.target) && !this.toggle.contains(e.target)) {
          this.closeMenu();
        }
      });
    },

    isOpen() {
      return !this.menu.classList.contains('hidden');
    },

    toggleMenu() {
      const isCurrentlyOpen = this.isOpen();
      this.menu.classList.toggle('hidden');
      this.toggle.setAttribute('aria-expanded', !isCurrentlyOpen);
    },

    closeMenu() {
      this.menu.classList.add('hidden');
      this.toggle.setAttribute('aria-expanded', 'false');
    }
  };

  /**
   * Dynamic Year Update
   */
  const YearUpdater = {
    init() {
      const yearElement = document.getElementById('current-year');
      if (yearElement) {
        yearElement.textContent = new Date().getFullYear().toString();
      }
    }
  };

  /**
   * Smooth Scroll Enhancement
   * Handles scroll offset for fixed header
   */
  const SmoothScroll = {
    HEADER_OFFSET: 80, // pixels to offset for fixed header

    init() {
      // Handle anchor links with offset for fixed header
      document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', (e) => {
          const href = anchor.getAttribute('href');
          if (href === '#') return;

          const target = document.querySelector(href);
          if (target) {
            e.preventDefault();
            const top = target.getBoundingClientRect().top + window.pageYOffset - this.HEADER_OFFSET;
            window.scrollTo({
              top: top,
              behavior: 'smooth'
            });

            // Update URL without jumping
            history.pushState(null, '', href);
          }
        });
      });
    }
  };

  /**
   * Initialize all modules when DOM is ready
   */
  function init() {
    ThemeManager.init();
    MobileMenu.init();
    YearUpdater.init();
    SmoothScroll.init();
  }

  // Run when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
