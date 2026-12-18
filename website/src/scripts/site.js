(() => {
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

  // Fast WebP-first static posters with explicit play/pause for real animated GIF recordings
  document.querySelectorAll('[data-media-toggle]').forEach((button) => {
    const stage = button.closest('[data-media-stage]');
    const picture = stage ? stage.querySelector('picture') : null;
    const img = stage ? stage.querySelector('img[data-animated][data-still]') : null;
    if (!img) return;

    const animatedSrc = img.getAttribute('data-animated');
    const stillSrc = img.getAttribute('data-still');
    const stillWebp = img.getAttribute('data-still-webp');
    if (!animatedSrc || !stillSrc) return;

    let playing = false;

    const syncState = () => {
      if (picture) {
        const webpSource = picture.querySelector('source[type="image/webp"]');
        if (webpSource) {
          if (playing) {
            webpSource.setAttribute('media', 'not all');
          } else {
            webpSource.removeAttribute('media');
            if (stillWebp) webpSource.setAttribute('srcset', stillWebp);
          }
        }
      }
      img.setAttribute('src', playing ? animatedSrc : stillSrc);
      button.setAttribute('aria-pressed', playing ? 'true' : 'false');
      button.textContent = playing ? 'Show still image' : 'Play recording';
    };

    syncState();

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
