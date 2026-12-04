/* Keep booking functional without JS; pass only campaign attribution, never form or customer data. */
(function () {
  'use strict';
  const allowed = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
  const incoming = new URLSearchParams(location.search);
  const variant = document.body.dataset.page;
  document.querySelectorAll('a[data-book]').forEach(function (link) {
    const target = new URL(link.href);
    allowed.forEach(function (key) {
      const value = incoming.get(key);
      if (value && value.length <= 200) target.searchParams.set(key, value);
    });
    if (!target.searchParams.has('utm_source')) target.searchParams.set('utm_source','vbog');
    if (!target.searchParams.has('utm_medium')) target.searchParams.set('utm_medium','landing_page');
    if (!target.searchParams.has('utm_campaign')) target.searchParams.set('utm_campaign',variant);
    if (!target.searchParams.has('utm_content')) target.searchParams.set('utm_content',link.dataset.book);
    link.href=target.href;
    link.addEventListener('click',function () {
      const params={page_variant:variant,cta_position:link.dataset.book};
      if (typeof window.gtag === 'function') window.gtag('event','booking_click',params);
      else if (Array.isArray(window.dataLayer)) window.dataLayer.push({event:'booking_click',...params});
    });
  });
})();