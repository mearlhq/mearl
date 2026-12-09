// Restrained motion: scripted hero session, sliding tab pills, and a lazily loaded lighthouse scene.

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function initHeroSession() {
  const root = document.querySelector<HTMLElement>('[data-hero-session]');
  if (!root) return;

  const items = Array.from(root.querySelectorAll<HTMLElement>('[data-session-step]'));
  const phases = Array.from(root.querySelectorAll<HTMLElement>('[data-session-phase]'));
  const replay = root.querySelector<HTMLButtonElement>('[data-session-replay]');
  if (items.length === 0) return;

  const setPhase = (phase: string | null) => {
    let reached = true;
    phases.forEach(node => {
      const current = node.dataset.sessionPhase === phase;
      node.classList.toggle('is-current', current);
      node.classList.toggle('is-done', reached && !current && phase !== null);
      if (current) reached = false;
    });
  };

  const showAll = () => {
    items.forEach(item => item.classList.add('is-shown', 'is-done'));
    phases.forEach(node => node.classList.add('is-done'));
    phases.at(-1)?.classList.replace('is-done', 'is-current');
  };

  if (reducedMotion) {
    root.classList.add('is-static');
    showAll();
    return;
  }

  let timers: number[] = [];
  let started = false;
  const clear = () => {
    timers.forEach(id => window.clearTimeout(id));
    timers = [];
  };

  const play = () => {
    clear();
    started = true;
    root.classList.remove('is-complete');
    items.forEach(item => item.classList.remove('is-shown', 'is-done', 'is-running'));
    phases.forEach(node => node.classList.remove('is-current', 'is-done'));

    let at = 360;
    items.forEach(item => {
      const duration = Number(item.dataset.stepMs) || 480;
      const gap = Number(item.dataset.stepGap) || 130;
      timers.push(
        window.setTimeout(() => {
          setPhase(item.dataset.sessionStep ?? null);
          item.classList.add('is-shown', 'is-running');
        }, at),
      );
      at += duration;
      timers.push(
        window.setTimeout(() => {
          item.classList.remove('is-running');
          item.classList.add('is-done');
        }, at),
      );
      at += gap;
    });
    timers.push(
      window.setTimeout(() => {
        setPhase('reuse');
        root.classList.add('is-complete');
      }, at),
    );
  };

  replay?.addEventListener('click', play);

  const io = new IntersectionObserver(
    entries => {
      const visible = entries[0]?.isIntersecting ?? false;
      if (visible && !started) play();
    },
    { threshold: 0.35 },
  );
  io.observe(root);
}

function initSlidingTabs() {
  document.querySelectorAll<HTMLElement>('[data-sliding-tabs]').forEach(bar => {
    const pill = bar.querySelector<HTMLElement>('[data-sliding-pill]');
    const buttons = Array.from(bar.querySelectorAll<HTMLElement>('[data-tab-trigger]'));
    if (!pill || buttons.length === 0) return;

    const sync = () => {
      const active = buttons.find(b => b.classList.contains('is-active')) ?? buttons[0];
      if (!active) return;
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.transform = `translateX(${active.offsetLeft}px)`;
    };

    sync();
    new ResizeObserver(sync).observe(bar);
    buttons.forEach(btn => {
      btn.addEventListener('click', () => requestAnimationFrame(sync));
      btn.addEventListener('keydown', () => requestAnimationFrame(sync));
    });
  });
}

function initDepthInteractions() {
  if (reducedMotion || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  // Subtle 3D tilt + specular sheen on the hero Agent session card.
  const session = document.querySelector<HTMLElement>('[data-hero-session]');
  if (session) {
    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let raf = 0;

    const tick = () => {
      curX += (targetX - curX) * 0.12;
      curY += (targetY - curY) * 0.12;
      session.style.setProperty('--tilt-x', `${curX.toFixed(3)}deg`);
      session.style.setProperty('--tilt-y', `${curY.toFixed(3)}deg`);
      if (Math.abs(targetX - curX) > 0.01 || Math.abs(targetY - curY) > 0.01) {
        raf = requestAnimationFrame(tick);
      } else {
        raf = 0;
      }
    };

    const wake = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };

    session.addEventListener('pointermove', event => {
      const rect = session.getBoundingClientRect();
      const nx = (event.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (event.clientY - rect.top) / Math.max(1, rect.height);
      targetY = (nx - 0.5) * 4.4;
      targetX = (0.5 - ny) * 3.8;
      session.style.setProperty('--sheen-x', `${(nx * 100).toFixed(1)}%`);
      session.style.setProperty('--sheen-y', `${(ny * 100).toFixed(1)}%`);
      wake();
    });

    session.addEventListener('pointerleave', () => {
      targetX = 0;
      targetY = 0;
      wake();
    });
  }

  // Cursor-tracking radial spotlight on Skill ecosystem cards.
  document.querySelectorAll<HTMLElement>('[data-spotlight-grid] > li').forEach(card => {
    card.addEventListener('pointermove', event => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--spot-x', `${(event.clientX - rect.left).toFixed(1)}px`);
      card.style.setProperty('--spot-y', `${(event.clientY - rect.top).toFixed(1)}px`);
    });
  });
}

function initLighthouseScene() {
  const container = document.querySelector<HTMLElement>('[data-lighthouse-scene]');
  if (!container) return;
  const io = new IntersectionObserver(
    entries => {
      if (!entries[0]?.isIntersecting) return;
      io.disconnect();
      import('./lighthouse-scene')
        .then(({ mountLighthouseScene }) => mountLighthouseScene(container))
        .catch(() => container.classList.add('is-unavailable'));
    },
    { rootMargin: '600px 0px' },
  );
  io.observe(container);
}

initHeroSession();
initSlidingTabs();
initDepthInteractions();
initLighthouseScene();
