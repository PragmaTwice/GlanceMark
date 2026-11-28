import { webUrl } from '../shared/model.js';

// Template content belongs to an inert document and never gets attached to the page.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'parseMetadata' || sender.id !== chrome.runtime.id) return;
  const template = document.createElement('template');
  template.innerHTML = message.html;
  const root = template.content;
  const base =
    webUrl(root.querySelector('base[href]')?.getAttribute('href') || message.url, message.url)
      ?.href || message.url;
  const tags = [...root.querySelectorAll('meta[content]')];
  for (const key of [
    'og:image:secure_url',
    'og:image',
    'og:image:url',
    'twitter:image',
    'twitter:image:src',
  ]) {
    for (const tag of tags) {
      const name = (tag.getAttribute('property') || tag.getAttribute('name') || '').toLowerCase();
      const content = tag.getAttribute('content').trim();
      const image = name === key && content && webUrl(content, base);
      if (image) {
        reply(image.href);
        return;
      }
    }
  }
  reply(null);
});
