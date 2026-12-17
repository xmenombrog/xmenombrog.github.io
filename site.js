// Shared by every page. Loaded just inside #top so the saved (or system) theme
// is applied before the page first paints.
(() => {
  const root = document.getElementById('top');
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  let saved = null;
  try {
    saved = window.localStorage.getItem('ombrog-theme');
  } catch (e) {}

  const currentTheme = () =>
    saved === 'light' || saved === 'dark' ? saved : media && media.matches ? 'dark' : 'light';

  const applyTheme = () => {
    const isDark = currentTheme() === 'dark';
    root.classList.toggle('t-night', isDark);
    root.classList.toggle('t-day', !isDark);
    const toggle = document.getElementById('theme-toggle');
    if (toggle) {
      const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
  };

  applyTheme();
  if (media && media.addEventListener) media.addEventListener('change', applyTheme);

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();

    document.getElementById('theme-toggle').addEventListener('click', () => {
      saved = currentTheme() === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem('ombrog-theme', saved);
      } catch (e) {}
      applyTheme();
    });

    // Home page: mark the section being read in the header.
    const links = [...document.querySelectorAll('.nav a[data-spy]')];
    const sections = links.map((a) => document.getElementById(a.dataset.spy));
    if (links.length && sections.every(Boolean)) {
      let queued = false;
      const mark = () => {
        queued = false;
        const line = window.innerHeight * 0.4;
        const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
        let current = -1;
        sections.forEach((s, i) => {
          if (s.getBoundingClientRect().top <= line) current = i;
        });
        if (atEnd) current = links.length - 1;
        links.forEach((a, i) => {
          if (i === current) a.setAttribute('aria-current', 'true');
          else a.removeAttribute('aria-current');
        });
      };
      const queue = () => {
        if (!queued) {
          queued = true;
          requestAnimationFrame(mark);
        }
      };
      window.addEventListener('scroll', queue, { passive: true });
      window.addEventListener('resize', queue);
      mark();
    }

    // Résumé page: print button.
    const print = document.querySelector('[data-print]');
    if (print && window.print) {
      print.hidden = false;
      print.addEventListener('click', () => window.print());
    }

    // Copy buttons appear only where the browser can copy.
    if (navigator.clipboard && navigator.clipboard.writeText) {
      document.querySelectorAll('[data-copy]').forEach((btn) => {
        const name = btn.getAttribute('aria-label');
        let timer;
        btn.hidden = false;
        btn.addEventListener('click', () => {
          const show = (text) => {
            btn.textContent = text;
            btn.setAttribute('aria-label', text);
            clearTimeout(timer);
            timer = setTimeout(() => {
              btn.textContent = 'Copy';
              btn.setAttribute('aria-label', name);
            }, 2000);
          };
          navigator.clipboard.writeText(btn.dataset.copy).then(
            () => show('Copied'),
            () => show('Copy failed')
          );
        });
      });
    }

    // Project filter (home page only).
    const chips = document.querySelectorAll('.tab[data-filter]');
    const cards = document.querySelectorAll('#projects [data-cats]');
    const empty = document.getElementById('no-projects');
    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const filter = chip.dataset.filter;
        let shown = 0;
        chips.forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
        cards.forEach((card) => {
          const match = filter === 'all' || card.dataset.cats.split(' ').includes(filter);
          card.hidden = !match;
          if (match) shown += 1;
        });
        if (empty) empty.hidden = shown > 0;
      });
    });
  });
})();
