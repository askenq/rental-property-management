/* Landing page – interactions */
document.addEventListener('DOMContentLoaded', () => {

  /* ── Mobile burger menu ── */
  const burger = document.getElementById('navBurger');
  const navLinks = document.getElementById('navLinks');
  const navCta = document.querySelector('.ln-navbar__cta');

  if (burger && navLinks) {
    burger.addEventListener('click', () => {
      const isOpen = navLinks.classList.toggle('is-open');
      if (navCta) navCta.classList.toggle('is-open', isOpen);
      // animate burger → X
      burger.classList.toggle('is-open', isOpen);
    });
    // close on link click
    navLinks.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        navLinks.classList.remove('is-open');
        if (navCta) navCta.classList.remove('is-open');
        burger.classList.remove('is-open');
      });
    });
  }

  /* ── Scroll‑reveal ── */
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

  /* ── Navbar background on scroll ── */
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
