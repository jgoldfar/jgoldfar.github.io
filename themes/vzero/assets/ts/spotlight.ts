/**
 * Pointer spotlight on the home page role cards (.hero__cards).
 *
 * While a mouse or pen is over the hero, each card gets --spot-x/--spot-y:
 * the pointer position relative to that card's border box. CSS (the
 * "Pointer spotlight" rules in assets/css/main.css) draws a soft glow on
 * the card and a light ring around it, so cards near the pointer light up
 * too, not just the one under it.
 *
 * Progressive enhancement: the CSS keys off [data-spotlight] (set here) and
 * `@media (hover: hover)`, so without JavaScript, on touch screens, or if
 * this file fails to load, the cards look as they always have.
 *
 * Cost: one passive pointermove listener, coalesced to at most one update
 * per animation frame. Each update reads all card rects first and then
 * writes the custom properties, so it never forces an extra layout.
 * Custom properties are set through the CSSOM (style.setProperty), which
 * the Content-Security-Policy's style-src 'self' allows; style="" in
 * markup would be blocked.
 */

const ACTIVE = "data-spotlight-active";

export function initSpotlight(): void {
  const hero = document.querySelector<HTMLElement>(".hero");
  const cards = hero ? Array.from(hero.querySelectorAll<HTMLElement>(".card")) : [];
  if (!hero || cards.length === 0) return;

  let x = 0;
  let y = 0;
  let frame = 0;

  const paint = (): void => {
    frame = 0;
    const rects = cards.map((card) => card.getBoundingClientRect());
    cards.forEach((card, i) => {
      const rect = rects[i]!;
      card.style.setProperty("--spot-x", `${Math.round(x - rect.left)}px`);
      card.style.setProperty("--spot-y", `${Math.round(y - rect.top)}px`);
    });
  };

  const schedule = (): void => {
    frame ||= requestAnimationFrame(paint);
  };

  // The pointer stays put while the page scrolls under it; repaint so the
  // glow stays under the pointer. Only listened to while active.
  const onScroll = (): void => schedule();

  const activate = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return;
    x = event.clientX;
    y = event.clientY;
    schedule();
    if (!hero.hasAttribute(ACTIVE)) {
      hero.setAttribute(ACTIVE, "");
      window.addEventListener("scroll", onScroll, { passive: true });
    }
  };

  const deactivate = (): void => {
    hero.removeAttribute(ACTIVE);
    window.removeEventListener("scroll", onScroll);
  };

  hero.addEventListener("pointermove", activate, { passive: true });
  hero.addEventListener("pointerleave", deactivate);
  // Switching tabs or windows without leaving the hero.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) deactivate();
  });

  hero.setAttribute("data-spotlight", "");
}
