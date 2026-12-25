module.exports = {
  content: { relative: true, files: ['../index.html', '../404.html', '../main.js'] },
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter Variable', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        // Nature Modern - Light mode (sage-tinted)
        'light': {
          'base': '#f7f9f7',
          'surface': '#ffffff',
          'muted': '#f0f4f1',
          'border': '#d4ddd6',
        },
        // Nature Modern - Dark mode (deep forest)
        'dark': {
          'base': '#0b1210',
          'surface': '#131c19',
          'elevated': '#1a2622',
          'border': '#2a3b35',
        },
        // Text colors - Light mode (sage-tinted darks)
        'ink': {
          'primary': '#1a2e1a',      // Deep forest for headings
          'secondary': '#3d5a3d',    // Muted forest for body
          'tertiary': '#5c7a5c',     // Soft sage for captions
          'muted': '#7a9a7a',        // Light sage for subtle text
        },
        // Text colors - Dark mode (warm lights)
        'chalk': {
          'primary': '#f0f5f0',      // Warm white for headings
          'secondary': '#c5d5c5',    // Soft sage-white for body
          'tertiary': '#9ab59a',     // Muted sage for captions
          'muted': '#6a8a6a',        // Dimmed sage for subtle text
        },
        // Accent: Emerald (primary)
        'accent': {
          '50': '#ecfdf5',
          '100': '#d1fae5',
          '200': '#a7f3d0',
          '300': '#6ee7b7',
          '400': '#34d399',
          '500': '#10b981',
          '600': '#059669',
          '700': '#047857',
          '800': '#065f46',
          '900': '#064e3b',
        },
        // Accent: Coral (secondary - for CTAs)
        'coral': {
          '50': '#fff5f5',
          '100': '#ffe0e0',
          '200': '#ffc7c7',
          '300': '#ffa3a3',
          '400': '#f87171',
          '500': '#ef5350',
          '600': '#dc2626',
          '700': '#b91c1c',
        },
        // Accent: Golden (tertiary - for highlights)
        'golden': {
          '50': '#fffbeb',
          '100': '#fef3c7',
          '200': '#fde68a',
          '300': '#fcd34d',
          '400': '#fbbf24',
          '500': '#f59e0b',
          '600': '#d97706',
        },
      }
    },
  },
};
