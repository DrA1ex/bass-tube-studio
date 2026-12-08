import {t} from './i18n.js';
// A single set of live controls. Moving existing DOM nodes preserves their
// listeners and the preview's WebGL context across all wizard stages.
const descriptions = {
 notes: t('Set the root note, sound source and instrument mode.'),
 holes: t('Choose a scale or individual notes. Use the diagram to adjust their holes.'),
 sound: t('Pick a note and select Hold to adjust settings as it plays. Keys 1–9 and 0 play notes. Esc stops playback.'),
 body: t('Choose a body preset, tube diameter, extrusion width and wall perimeters for printing.'),
 layout: t('Set the layout, straight section count and printer build volume.'),
 finishing: t('Adjust the fitting, head, individual bend offsets and tuning calibration.'),
 review: t('Listen to the instrument, check its tuning and download the STL files for the body and head parts.')
};

export function mountWizard({groups, onTheme, onStep}) {
 const doc = document;
 const $ = id => doc.getElementById(id);
 const main = doc.querySelector('main');
 const root = $('controls');
 const aside = doc.querySelector('.parameters');
 const workspace = doc.querySelector('.workspace');
 const preview = workspace.firstElementChild;

 main.classList.add('wizard');
 preview.classList.add('preview-panel');
 aside.querySelector('.heading').remove();

 const make = (tag, cls, text, parent) => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.append(e);
  return e;
 };

 const nav = doc.querySelector('.wizard-nav');
 const stages = Array.from(nav.querySelectorAll('.wizard-tab'), button => ({
  button,
  key: button.dataset.stage,
  title: button.querySelector('.step-name').textContent,
  meta: button.querySelector('.step-meta')
 }));

 const mobileBar = make('div', 'mobile-switcher', '', null);
 mobileBar.setAttribute('role', 'tablist');
 mobileBar.setAttribute('aria-label', t('Switch between settings and the 3D model'));
 const mobileParamsBtn = make('button', '', t('Parameters'), mobileBar);
 mobileParamsBtn.type = 'button';
 mobileParamsBtn.setAttribute('role', 'tab');
 const mobilePreviewBtn = make('button', '', t('3D Model'), mobileBar);
 mobilePreviewBtn.type = 'button';
 mobilePreviewBtn.setAttribute('role', 'tab');
 nav.after(mobileBar);

 function syncMobileSwitcherHeight() {
  const h = mobileBar.offsetHeight;
  if (h > 0) doc.documentElement.style.setProperty('--mobile-switcher-h', `${h}px`);
 }
 if (typeof ResizeObserver === 'function') {
  new ResizeObserver(syncMobileSwitcherHeight).observe(mobileBar);
 }
 window.addEventListener('resize', syncMobileSwitcherHeight);

 function setMobilePane(pane) {
  main.dataset.mobilePane = pane;
  mobileParamsBtn.setAttribute('aria-selected', String(pane === 'params'));
  mobilePreviewBtn.setAttribute('aria-selected', String(pane === 'preview'));
  if (pane === 'preview') {
   requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
 }
 mobileParamsBtn.onclick = () => {
  setMobilePane('params');
  aside.scrollIntoView({block: 'start'});
 };
 mobilePreviewBtn.onclick = () => {
  setMobilePane('preview');
  preview.scrollIntoView({block: 'start'});
 };
 setMobilePane('params');

 const pages = stages.map(({key, title}, i) => {
  const page = make('section', 'wizard-page', '', root);
  page.dataset.stage = key;
  make('span', 'step-kicker', t('Stage {value1} of {value2}', {value1: i + 1, value2: stages.length}), page);
  make('h2', 'step-title', title, page).tabIndex = -1;
  make('p', 'step-description', descriptions[key], page);
  const previewLink = make('a', 'preview-link', t('Open 3D model ↓'), page);
  previewLink.href = '#model-preview';
  previewLink.onclick = e => {
   e.preventDefault();
   setMobilePane('preview');
   preview.scrollIntoView({block: 'start'});
  };
  for (const node of groups[key]) if (node) page.append(node);
  return page;
 });

 const footer = make('div', 'wizard-footer', '', aside);
 const back = make('button', '', t('← Back'), footer);
 back.type = 'button';
 const next = make('button', 'primary', t('Next →'), footer);
 next.type = 'button';

 // Browser focus scrolling treats controls behind sticky bars as visible.
 root.addEventListener('focusin', ({target}) => {
  if (!target.matches(':focus-visible')) return;
  requestAnimationFrame(() => {
   if (doc.activeElement !== target) return;
   const mobile = mobileBar.offsetHeight > 0;
   const bounds = root.getBoundingClientRect();
   let top = mobile ? mobileBar.getBoundingClientRect().bottom : bounds.top;
   const bottom = mobile
    ? Math.min(window.innerHeight, footer.getBoundingClientRect().top)
    : bounds.bottom;
   const dock = root.querySelector('.wizard-page:not([hidden]) .note-dock');
   if (dock && !dock.contains(target) && getComputedStyle(dock).position === 'sticky') {
    const dockBounds = dock.getBoundingClientRect();
    if (dockBounds.top <= top + 1) top = Math.max(top, dockBounds.bottom);
   }
   const control = target.getBoundingClientRect();
   const gap = 6;
   if (control.height + 2 * gap > bottom - top) return;
   const distance = control.top < top + gap ? control.top - top - gap
    : Math.max(0, control.bottom - bottom + gap);
   if (distance) (mobile ? window : root).scrollBy(0, distance);
  });
 });

 let step = 0;
 for (const {button, key} of stages) button.onclick = () => show(key);

 function show(key, focus = true) {
  const index = stages.findIndex(stage => stage.key === key);
  if (index < 0) return;
  step = index;
  main.dataset.stage = key;
  pages.forEach((p, i) => { p.hidden = i !== step; });
  stages.forEach(({button}, i) => {
   button.setAttribute('aria-current', i === step ? 'step' : 'false');
   button.classList.toggle('completed', i < step);
  });
  back.disabled = step === 0;
  back.textContent = step > 0 ? `← ${stages[step - 1].title}` : t('← Back');
  next.hidden = step === stages.length - 1;
  if (step < stages.length - 1) next.textContent = t('Next: {value1} →', {value1: stages[step + 1].title});
  onStep?.(key);
  root.scrollTop = 0;
  aside.classList.toggle('review-stage', step === stages.length - 1);
  setMobilePane('params');
  syncMobileSwitcherHeight();
  if (focus) {
   const heading = pages[step].querySelector('.step-title');
   heading.focus({preventScroll: true});
   const {top, bottom} = heading.getBoundingClientRect();
   if (top < 0 || bottom > window.innerHeight) aside.scrollIntoView({block: 'start'});
  }
 }

 function setMeta(key, text, state = '') {
  const {button, meta} = stages.find(stage => stage.key === key);
  meta.textContent = text;
  if (state) button.dataset.state = state;
  else delete button.dataset.state;
 }

 back.onclick = () => show(stages[step - 1]?.key);
 next.onclick = () => show(stages[step + 1]?.key);
 show(stages[0].key, false);

 const theme = make('button', 'theme-toggle', '', null);
 theme.id = 'theme-toggle';
 theme.type = 'button';
 doc.querySelector('header .actions').append(theme);

 let mode = 'dark';
 try {
  mode = localStorage.getItem('bass-tube-theme')
   || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
 } catch {}

 function apply(value) {
  mode = value === 'light' ? 'light' : 'dark';
  doc.documentElement.dataset.theme = mode;
  theme.textContent = mode === 'light' ? t('☾ Dark') : t('☀ Light');
  theme.setAttribute('aria-label', mode === 'light' ? t('Dark theme') : t('Light theme'));
  try { localStorage.setItem('bass-tube-theme', mode); } catch {}
  onTheme?.(mode);
 }

 theme.onclick = () => apply(mode === 'light' ? 'dark' : 'light');
 apply(mode);
 return {show, setMeta, get step() { return stages[step].key; }};
}
