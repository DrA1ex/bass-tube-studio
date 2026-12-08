import russianMain, {plurals as russianPlurals} from './locales/ru-main.js';
import russianPanels from './locales/ru-panels.js';
import russianCore from './locales/ru-core.js';

const languageKey = 'bass-tube-studio-language';
const supported = value => value === 'en' || value === 'ru';

function selectedLanguage() {
 const workerLanguage = typeof document === 'undefined' && globalThis.location
  ? new URL(globalThis.location.href).searchParams.get('lang') : null;
 if (supported(workerLanguage)) return workerLanguage;
 try {
  const saved = globalThis.localStorage?.getItem(languageKey);
  if (supported(saved)) return saved;
 } catch {}
 return /^ru(?:-|$)/i.test(globalThis.navigator?.language ?? '') ? 'ru' : 'en';
}

export const locale = selectedLanguage();
const russian = {...russianCore, ...russianPanels, ...russianMain};
const rules = new Intl.PluralRules(locale);

export function t(message, values) {
 const translated = locale === 'ru' && Object.hasOwn(russian, message) ? russian[message] : message;
 return values ? translated.replace(/\{([\w]+)\}/g, (field, key) =>
  Object.hasOwn(values, key) ? String(values[key]) : field) : translated;
}

export function plural(count, singular, other) {
 if (locale === 'ru') {
  const forms = russianPlurals[other];
  if (forms) return forms[rules.select(count)] ?? forms.many;
 }
 return t(count === 1 ? singular : other);
}

export function formatNumber(value, options) {
 return new Intl.NumberFormat(locale, options).format(value);
}

export function withLocale(url) {
 const localized = new URL(url);
 localized.searchParams.set('lang', locale);
 return localized;
}

export function saveLanguage(language) {
 if (!supported(language)) return;
 try { globalThis.localStorage?.setItem(languageKey, language); } catch {}
}

if (typeof document !== 'undefined') document.documentElement.lang = locale;

// Translate the English HTML before the application reads and moves its controls.
export function translatePage(root = document.body) {
 const style = document.documentElement.style;
 style.setProperty('--frequency-unit', JSON.stringify(t(' Hz')));
 style.setProperty('--geometry-only-label', JSON.stringify(t('Geometry model only')));
 if (locale === 'en') return;
 const nodes = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
 for (let node = nodes.currentNode; node; node = nodes.nextNode()) {
  if (node.nodeType === Node.TEXT_NODE) {
   const message = node.data.trim();
   if (message) node.data = node.data.replace(message, () => t(message));
  } else {
   for (const attr of ['aria-label', 'title', 'placeholder', 'alt']) {
    if (node.hasAttribute(attr)) node.setAttribute(attr, t(node.getAttribute(attr)));
   }
  }
 }
}
