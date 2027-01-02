import { getPreferenceForTheme, normalizeThemePreference, resolveThemePreference } from '../lib/theme.mjs';

const header = document.querySelector('.site-header');
const navToggle = document.querySelector('.nav-toggle');
const navLinks = document.querySelector('.nav-links');
const themeToggle = document.querySelector('.theme-toggle');
const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
const themeStorageKey = 'mearl-website-theme';
const labels = document.documentElement.dataset;

function getStoredThemePreference() {
  try {
    return normalizeThemePreference(localStorage.getItem(themeStorageKey));
  } catch {
    return 'system';
  }
}

function getSystemTheme() {
  return themeMedia.matches ? 'dark' : 'light';
}

let themePreference = document.documentElement.dataset.themePreference
  ? normalizeThemePreference(document.documentElement.dataset.themePreference)
  : getStoredThemePreference();

function applyTheme(theme) {
  const dark = theme === 'dark';
  const label = dark ? labels.themeLightLabel : labels.themeDarkLabel;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  themeToggle?.setAttribute('aria-label', label);
  themeToggle?.setAttribute('title', label);
}

applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

let themeChange = 0;
async function switchTheme(event) {
  const change = ++themeChange;
  const theme = resolveThemePreference(themePreference, getSystemTheme());
  if (document.documentElement.dataset.theme === theme) return;

  // Keep the current artwork visible while the new ink loads. Offscreen art stays lazy.
  const pending = [];
  for (const image of document.querySelectorAll(`img[data-ink-theme="${theme}"]`)) {
    if (image.naturalWidth) continue;
    const current = image.parentElement.querySelector(`img[data-ink-theme]:not([data-ink-theme="${theme}"])`);
    const rect = current?.getBoundingClientRect();
    if (!rect || rect.bottom <= 0 || rect.top >= innerHeight) continue;
    image.loading = 'eager';
    pending.push(image.decode());
  }
  if (pending.length) {
    await Promise.race([Promise.allSettled(pending), new Promise(resolve => setTimeout(resolve, 1000))]);
    if (change !== themeChange) return;
  }

  if (!event || !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    applyTheme(theme);
    return;
  }

  const root = document.documentElement;
  const toggleRect = themeToggle.getBoundingClientRect();
  const fromPointer = event instanceof MouseEvent && event.detail > 0;
  const x = fromPointer ? event.clientX : toggleRect.left + toggleRect.width / 2;
  const y = fromPointer ? event.clientY : toggleRect.top + toggleRect.height / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const returnsToSystemTheme = theme === getSystemTheme();
  const directionClass = returnsToSystemTheme ? 'theme-transition-in' : 'theme-transition-out';
  const clipPath = returnsToSystemTheme
    ? [`circle(${radius}px at ${x}px ${y}px)`, `circle(0 at ${x}px ${y}px)`]
    : [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`];

  root.classList.add('theme-transition', directionClass);
  const transition = document.startViewTransition(() => {
    if (change === themeChange) applyTheme(theme);
  });
  let maskAnimation;
  transition.ready
    .then(() => {
      maskAnimation = root.animate(
        { clipPath },
        {
          duration: returnsToSystemTheme ? 360 : 420,
          easing: 'cubic-bezier(.22, .76, .2, 1)',
          fill: 'forwards',
          pseudoElement: returnsToSystemTheme
            ? '::view-transition-old(root)'
            : '::view-transition-new(root)',
        },
      );
    })
    .catch(() => {});
  transition.finished.finally(() => {
    maskAnimation?.cancel();
    root.classList.remove('theme-transition', directionClass);
  });
}

themeToggle?.addEventListener('click', event => {
  const theme = resolveThemePreference(themePreference, getSystemTheme()) === 'dark' ? 'light' : 'dark';
  themePreference = getPreferenceForTheme(theme, getSystemTheme());
  document.documentElement.dataset.themePreference = themePreference;
  try {
    localStorage.setItem(themeStorageKey, themePreference);
  } catch {
    // The active page still switches theme when persistent storage is unavailable.
  }
  switchTheme(event);
});

themeMedia.addEventListener?.('change', () => {
  if (themePreference !== 'system') return;
  switchTheme();
});

window.addEventListener('storage', event => {
  if (event.key === themeStorageKey) {
    themePreference = normalizeThemePreference(event.newValue);
    document.documentElement.dataset.themePreference = themePreference;
    switchTheme();
  }
});

function updateHeader() {
  header?.classList.toggle('is-scrolled', window.scrollY > 8);
}

updateHeader();
window.addEventListener('scroll', updateHeader, { passive: true });

navToggle?.addEventListener('click', () => {
  const open = navLinks?.classList.toggle('is-open') ?? false;
  navToggle.setAttribute('aria-expanded', String(open));
});

navLinks?.addEventListener('click', event => {
  if (!(event.target instanceof Element) || !event.target.closest('a')) return;
  navLinks.classList.remove('is-open');
  navToggle?.setAttribute('aria-expanded', 'false');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && navLinks?.classList.contains('is-open')) {
    navLinks.classList.remove('is-open');
    navToggle?.setAttribute('aria-expanded', 'false');
    if (navToggle instanceof HTMLElement) navToggle.focus();
  }
});

document.querySelectorAll('a[data-locale-link="section"]').forEach(link => {
  link.addEventListener('click', () => {
    if (link instanceof HTMLAnchorElement) link.hash = window.location.hash;
  });
});

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const input = document.createElement('textarea');
  input.value = value;
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.select();
  // Legacy browsers without the Clipboard API still require the synchronous copy command.
  const legacyDocument = /** @type {{ execCommand(commandId: string): boolean }} */ (document);
  try {
    if (!legacyDocument.execCommand('copy')) throw new Error('Copy failed');
  } finally {
    input.remove();
  }
}

document.querySelectorAll('[data-copy-target]').forEach(button => {
  const labelNode = button.querySelector('span') ?? button;
  const original = labelNode.textContent;
  const originalAriaLabel = button.getAttribute('aria-label');
  let resetTimer;
  button.addEventListener('click', async () => {
    const selector = button.getAttribute('data-copy-target');
    const target = selector ? document.querySelector(selector) : null;
    if (!target) return;

    window.clearTimeout(resetTimer);
    button.classList.remove('is-copied', 'copy-error');
    labelNode.textContent = original;
    try {
      const text =
        target instanceof HTMLTemplateElement
          ? (target.content.textContent ?? '')
          : (target.textContent ?? '');
      await copyText(text.trim());
      // Success shows only a check mark in place of the label, so the button keeps its width.
      button.setAttribute('aria-label', labels.copied ?? '');
      button.classList.add('is-copied');
    } catch {
      button.classList.add('copy-error');
      button.setAttribute('aria-label', labels.copyFailed ?? '');
      labelNode.textContent = labels.copyFailed;
    }
    resetTimer = window.setTimeout(() => {
      labelNode.textContent = original;
      if (originalAriaLabel === null) button.removeAttribute('aria-label');
      else button.setAttribute('aria-label', originalAriaLabel);
      button.classList.remove('is-copied', 'copy-error');
    }, 1600);
  });
});

document.querySelectorAll('[data-tab-group]').forEach(group => {
  const triggers = Array.from(group.querySelectorAll('[data-tab-trigger]')).filter(
    el => el.closest('[data-tab-group]') === group,
  );
  const panels = Array.from(group.querySelectorAll('[data-tab-panel]')).filter(
    el => el.closest('[data-tab-group]') === group,
  );
  if (triggers.length === 0 || panels.length === 0) return;

  function activate(id, focusTrigger = false) {
    triggers.forEach(trigger => {
      const selected = trigger.getAttribute('data-tab-trigger') === id;
      trigger.setAttribute('aria-selected', String(selected));
      trigger.setAttribute('tabindex', selected ? '0' : '-1');
      if (selected && focusTrigger && trigger instanceof HTMLElement) {
        trigger.focus();
      }
    });
    panels.forEach(panel => {
      const selected = panel.getAttribute('data-tab-panel') === id;
      panel.toggleAttribute('hidden', !selected);
    });
  }

  triggers.forEach((trigger, index) => {
    trigger.addEventListener('click', () => {
      const id = trigger.getAttribute('data-tab-trigger');
      if (id) activate(id);
    });

    trigger.addEventListener('keydown', event => {
      if (!(event instanceof KeyboardEvent)) return;
      let nextIndex = -1;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % triggers.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + triggers.length) % triggers.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = triggers.length - 1;
      if (nextIndex === -1) return;

      event.preventDefault();
      const nextId = triggers[nextIndex]?.getAttribute('data-tab-trigger');
      if (nextId) activate(nextId, true);
    });
  });
});

function openHashDisclosure(hash = window.location.hash) {
  const raw = hash.replace(/^#/, '');
  if (!raw) return;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    id = raw;
  }
  const target = document.getElementById(id);
  if (!target) return;
  let opened = false;
  let details = target instanceof HTMLDetailsElement ? target : target.closest('details');
  while (details) {
    if (!details.open) {
      details.open = true;
      opened = true;
    }
    details = details.parentElement?.closest('details') ?? null;
  }
  if (opened) target.scrollIntoView();
}

openHashDisclosure();
window.addEventListener('hashchange', () => openHashDisclosure());
document.addEventListener('click', event => {
  const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
  const href = link?.getAttribute('href');
  if (href && href.length > 1 && href === window.location.hash) {
    openHashDisclosure(href);
  }
});
