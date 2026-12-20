(() => {
  document.documentElement.classList.add('has-js');

  if ('IntersectionObserver' in window && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        entry.target.classList.add('enter-section');
      }
    });
    document.querySelectorAll('main .media-stage, main .section-heading, main .release-entry').forEach(section => {
      if (section.getBoundingClientRect().top >= innerHeight) observer.observe(section);
    });
  }

  const menuToggle = document.querySelector('[data-menu-toggle]');
  const navPanel = document.querySelector('[data-nav-panel]');

  if (menuToggle && navPanel) {
    const closeMenu = () => {
      navPanel.classList.remove('is-open');
      menuToggle.setAttribute('aria-expanded', 'false');
    };

    menuToggle.addEventListener('click', () => {
      const open = navPanel.classList.toggle('is-open');
      menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && navPanel.classList.contains('is-open')) {
        closeMenu();
        menuToggle.focus();
      }
    });

    navPanel.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('a')) {
        closeMenu();
      }
    });
  }

  // Close open language switcher <details> on Escape or outside click
  const langSwitchers = document.querySelectorAll('details.lang-switcher');
  if (langSwitchers.length > 0) {
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      langSwitchers.forEach((details) => {
        if (details.hasAttribute('open')) {
          details.removeAttribute('open');
          const summary = details.querySelector('summary');
          if (summary) summary.focus();
        }
      });
    });

    document.addEventListener('click', (event) => {
      langSwitchers.forEach((details) => {
        if (details.hasAttribute('open') && event.target instanceof Node && !details.contains(event.target)) {
          details.removeAttribute('open');
        }
      });
    });
  }

  // Fast WebP-first static posters with explicit play/pause for real animated GIF recordings
  document.querySelectorAll('[data-media-toggle]').forEach((button) => {
    const stage = button.closest('[data-media-stage]');
    const picture = stage ? stage.querySelector('picture') : null;
    const img = stage ? stage.querySelector('img[data-animated][data-still]') : null;
    if (!img) return;

    const animatedSrc = img.getAttribute('data-animated');
    const stillSrc = img.getAttribute('data-still');
    const sources = Array.from(picture?.querySelectorAll('source') || [], (source) => ({
      source,
      media: source.getAttribute('media'),
    }));
    if (!animatedSrc || !stillSrc) return;

    const playLabel = button.getAttribute('data-label-play') || 'Play recording';
    const stillLabel = button.getAttribute('data-label-still') || 'Show still image';

    let playing = false;

    const syncState = () => {
      for (const { source, media } of sources) {
        if (playing) source.setAttribute('media', 'not all');
        else if (media === null) source.removeAttribute('media');
        else source.setAttribute('media', media);
      }
      img.setAttribute('src', playing ? animatedSrc : stillSrc);
      button.setAttribute('aria-pressed', playing ? 'true' : 'false');
      button.textContent = playing ? stillLabel : playLabel;
    };

    // Static HTML already renders the WebP still poster and initial play label;
    // avoid redundant DOM mutations on load and update only when toggled.
    button.addEventListener('click', () => {
      playing = !playing;
      syncState();
    });
  });

  // Privacy-safe optional click hook (no third-party network call unless explicitly configured later)
  document.querySelectorAll('[data-track]').forEach((el) => {
    el.addEventListener('click', () => {
      const kind = el.getAttribute('data-track');
      if (!kind) return;
      const hook = window.__branchloomTrack;
      if (typeof hook === 'function') {
        hook({ event: kind, path: window.location.pathname });
      }
    });
  });
})();
