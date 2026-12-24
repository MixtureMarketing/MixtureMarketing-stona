export function poWejsciuWWidok(element, akcja) {
  const obserwator = new IntersectionObserver(
    (wpisy) => {
      if (!wpisy.some((w) => w.isIntersecting)) return;
      obserwator.disconnect();
      akcja();
    },
    { rootMargin: '200px' },
  );
  obserwator.observe(element);
}

export function oznaczGotowe(co) {
  performance.mark(`gotowe-${co}`);
  document.documentElement.dataset.gotowe = co;
}
