document.addEventListener('DOMContentLoaded', () => {

  const THEME_KEY = 'rm_theme';
  const themeBtn = document.getElementById('lnThemeToggle');

  function applyLandingTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    document.body.setAttribute('data-theme', next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (e) {}
    if (themeBtn) {
      themeBtn.setAttribute(
        'title',
        next === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'
      );
      themeBtn.setAttribute(
        'aria-label',
        next === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'
      );
    }
  }

  let initialTheme = 'light';
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') initialTheme = saved;
  } catch (e) {}
  applyLandingTheme(initialTheme);

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      applyLandingTheme(current === 'dark' ? 'light' : 'dark');
    });
  }

  const burger = document.getElementById('navBurger');
  const navLinks = document.getElementById('navLinks');
  const navCta = document.querySelector('.ln-navbar__cta');

  if (burger && navLinks) {
    burger.addEventListener('click', () => {
      const isOpen = navLinks.classList.toggle('is-open');
      if (navCta) navCta.classList.toggle('is-open', isOpen);
      burger.classList.toggle('is-open', isOpen);
    });
    navLinks.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        navLinks.classList.remove('is-open');
        if (navCta) navCta.classList.remove('is-open');
        burger.classList.remove('is-open');
      });
    });
  }

  const revealEls = document.querySelectorAll(
    '.ln-bento__card, .ln-benefit, .ln-mockup, .ln-gallery__item, .ln-about__inner, .ln-cta__inner'
  );
  revealEls.forEach(el => el.classList.add('ln-reveal'));

  const io = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });

  revealEls.forEach(el => io.observe(el));

  const navbar = document.getElementById('navbar');
  if (navbar) {
    let ticking = false;
    window.addEventListener('scroll', () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          navbar.classList.toggle('is-scrolled', window.scrollY > 20);
          ticking = false;
        });
        ticking = true;
      }
    });
  }
});
