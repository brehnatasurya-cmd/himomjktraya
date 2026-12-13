(function () {
  'use strict';

  const text = (element, value) => {
    if (element && value !== undefined && value !== null) element.textContent = value;
  };

  async function getJson(path) {
    const response = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error('Request failed');
    const result = await response.json();
    if (!result.success) throw new Error(result.message || 'Request failed');
    return result.data;
  }

  function trustedHttpsUrl(value, hosts) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && hosts.includes(url.hostname) ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  async function syncContacts() {
    const data = await getJson('api/contacts/index.php');
    const contacts = data.keyed || {};
    const people = [1, 2].map((number) => ({
      name: contacts[`contact_person_${number}_name`]?.value,
      role: contacts[`contact_person_${number}_role`]?.value,
      phone: contacts[`contact_person_${number}_phone`]?.value
    }));
    const list = document.querySelector('.cp-list');
    if (list) {
      list.replaceChildren(...people.filter((person) => person.name || person.phone).map((person) => {
        const item = document.createElement('li');
        item.className = 'cp-item';
        const avatar = document.createElement('div');
        avatar.className = 'cp-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = (person.name || '?').trim().charAt(0).toUpperCase();
        const info = document.createElement('div');
        info.className = 'cp-info';
        const name = document.createElement('span');
        name.className = 'cp-name';
        text(name, person.name);
        const role = document.createElement('span');
        role.className = 'cp-jabatan';
        text(role, person.role);
        info.append(name, role);
        const link = document.createElement('a');
        link.className = 'btn--wa';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'WhatsApp';
        const digits = (person.phone || '').replace(/\D/g, '');
        if (digits) {
          link.href = `https://wa.me/${digits}`;
        } else {
          link.removeAttribute('href');
          link.setAttribute('aria-disabled', 'true');
        }
        item.append(avatar, info, link);
        return item;
      }));
    }

    const address = document.querySelector('.address-block .address-item:first-child .address-item__text');
    text(address, contacts.secretariat_address?.value);
    const email = document.querySelector('.address-block .address-item:nth-child(2) a');
    if (email && contacts.official_email?.value) {
      email.href = `mailto:${contacts.official_email.value}`;
      text(email, contacts.official_email.value);
    }
    const map = document.querySelector('.map-frame iframe');
    const mapUrl = trustedHttpsUrl(contacts.google_maps_embed_url?.value, ['www.google.com', 'maps.google.com']);
    if (map && mapUrl.startsWith('https://www.google.com/maps/embed')) map.src = mapUrl;

    const socialKeys = ['social_instagram_url', 'social_tiktok_url', 'social_youtube_url'];
    const socials = document.querySelectorAll('.social-card');
    socialKeys.forEach((key, index) => {
      const hosts = [['instagram.com', 'www.instagram.com'], ['tiktok.com', 'www.tiktok.com'], ['youtube.com', 'www.youtube.com']][index];
      const url = trustedHttpsUrl(contacts[key]?.value, hosts);
      const card = socials[index];
      if (!card || !url) return;
      const link = card.querySelector('a');
      if (link) link.href = url;
      const handle = card.querySelector('.social-card__handle');
      if (handle) {
        try {
          const parsed = new URL(url);
          text(handle, `@${parsed.pathname.split('/').filter(Boolean).pop().replace(/^@/, '')}`);
        } catch (_) {}
      }
    });
    document.querySelectorAll('.footer-social a').forEach((link, index) => {
      const hosts = [['instagram.com', 'www.instagram.com'], ['tiktok.com', 'www.tiktok.com'], ['youtube.com', 'www.youtube.com']][index];
      const url = trustedHttpsUrl(contacts[socialKeys[index]]?.value, hosts);
      if (url) link.href = url;
    });
  }

  async function syncSettings() {
    const data = await getJson('api/settings/index.php');
    const settings = data.keyed || {};
    document.querySelectorAll('.footer-brand-name').forEach((el) => text(el, settings.site_name));
    document.querySelectorAll('.brand-text strong').forEach((el) => text(el, settings.site_name));
    document.querySelectorAll('.footer-brand-tagline').forEach((el) => text(el, settings.site_tagline));
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const value = settings[el.dataset.setting];
      if (value !== undefined) text(el, value);
    });
    document.querySelectorAll('[data-stat-setting]').forEach((el) => {
      const value = settings[el.dataset.statSetting];
      if (value !== undefined) {
        el.dataset.countup = value;
        el.setAttribute('aria-label', `${value} ${el.parentElement?.querySelector('.stat-label')?.textContent || ''}`.trim());
        el.textContent = `${value}${el.dataset.suffix || ''}`;
      }
    });
    if (settings.site_logo_path && !settings.site_logo_path.includes('..')) {
      document.querySelectorAll('.brand-logo, .footer-logo').forEach((image) => image.src = settings.site_logo_path);
    }
    if (settings.hero_background_path) {
      const hero = document.querySelector('[data-hero-background]');
      if (hero) hero.style.backgroundImage = `url("${settings.hero_background_path.replace(/["\\]/g, '')}")`;
    }
  }

  async function syncCoreMembers() {
    const cards = [...document.querySelectorAll('.org-card')];
    if (!cards.length) return;
    const members = await getJson('api/members/index.php');
    const delegationNames = [];
    members.filter((member) => !member.department_id).forEach((member) => {
      const role = (member.position_name || '').toLowerCase();
      const card = cards.find((candidate) => {
        const label = candidate.querySelector('.org-card__position')?.textContent.toLowerCase() || '';
        return label.includes(role) || role.includes(label);
      });
      if (card) {
        text(card.querySelector('.org-card__name'), member.name);
      } else if (role.startsWith('delegasi')) {
        delegationNames.push(member.name);
      }
    });
    const delegationCard = cards.find((card) => /delegasi kabupaten dan kota/i.test(card.querySelector('.org-card__position')?.textContent || ''));
    if (delegationCard && delegationNames.length) text(delegationCard.querySelector('.org-card__name'), delegationNames.join(' / '));
  }

  async function syncNews() {
    const grids = [
      { element: document.querySelector('#news-grid'), limit: 50, detail: false },
      { element: document.querySelector('#kegiatan .grid-3'), limit: 3, detail: true }
    ].filter((item) => item.element);
    await Promise.all(grids.map(async ({ element, limit, detail }) => {
      const data = await getJson(`api/news/index.php?limit=${limit}`);
      const items = data.items || [];
      const emptyState = element.querySelector('#empty-state');
      element.replaceChildren(...items.map((item) => {
        const article = document.createElement('article');
        article.className = 'news-card';
        article.dataset.category = item.category_slug || '';
        article.dataset.title = (item.title || '').toLowerCase();
        const image = document.createElement('img');
        image.className = 'news-card__img';
        image.src = item.featured_image || 'Logo Himo Mojokerto.PNG';
        image.alt = item.title || '';
        image.loading = 'lazy';
        const body = document.createElement('div');
        body.className = 'news-card__body';
        const meta = document.createElement('div');
        meta.className = 'news-card__meta';
        const category = document.createElement('span');
        category.className = 'news-card__category';
        text(category, item.category_name || 'Informasi');
        meta.append(category);
        if (item.published_at) {
          const date = document.createElement('time');
          date.className = 'news-card__date';
          date.dateTime = item.published_at;
          text(date, new Date(item.published_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }));
          meta.append(date);
        }
        const title = document.createElement(detail ? 'h2' : 'h3');
        title.className = 'news-card__title';
        text(title, item.title);
        const excerpt = document.createElement('p');
        excerpt.className = 'news-card__excerpt';
        text(excerpt, item.excerpt);
        const link = document.createElement('a');
        link.className = 'news-card__link';
        link.href = `informasi.html?slug=${encodeURIComponent(item.slug)}`;
        text(link, 'Baca selengkapnya');
        body.append(meta, title, excerpt, link);
        article.append(image, body);
        return article;
      }));
      if (emptyState && !items.length) element.append(emptyState);
      if (emptyState && items.length) element.append(emptyState);
      if (element.id === 'news-grid') document.dispatchEvent(new Event('cms:news-loaded'));
    }));
  }

  async function showNewsDetail() {
    const slug = new URLSearchParams(window.location.search).get('slug');
    const grid = document.querySelector('#news-grid');
    if (!slug || !grid) return;
    const data = await getJson(`api/news/show.php?slug=${encodeURIComponent(slug)}`);
    const item = data;
    const article = document.createElement('article');
    article.className = 'news-card';
    const heading = document.createElement('h2');
    heading.className = 'news-card__title';
    text(heading, item.title);
    const body = document.createElement('div');
    body.className = 'news-card__excerpt';
    body.style.whiteSpace = 'pre-line';
    text(body, item.body);
    article.append(heading, body);
    grid.replaceChildren(article);
    const controls = document.querySelector('.news-controls, .news-filter, .filter-bar');
    if (controls) controls.hidden = true;
  }

  document.addEventListener('DOMContentLoaded', () => {
    syncContacts().catch(() => {});
    syncSettings().catch(() => {});
    if (new URLSearchParams(window.location.search).has('slug')) {
      showNewsDetail().catch(() => {});
    } else {
      syncNews().catch(() => {});
    }
    syncCoreMembers().catch(() => {});
  });
})();
