/* 照片沿同一条弧线匀速通过屏幕，首尾在画面外衔接。只在尺寸或动效偏好变化时计算路径。 */
(() => {
  "use strict";
  const reel = document.querySelector("[data-photo-reel]");
  const photos = reel ? [...reel.querySelectorAll(".reel-photo")] : [];
  if (!photos.length || !photos[0].animate || !window.ResizeObserver || !window.IntersectionObserver) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const dialog = document.querySelector(".image-dialog");
  let animations = [], duration = 0, size = "", inView = false, hovering = false;
  const stagger = (index) => 1 - (index + .5) / photos.length;
  const sync = () => {
    const keyboardFocus = reel.contains(document.activeElement) && document.activeElement.matches(":focus-visible");
    const playing = inView && !document.hidden && !reduce.matches && !hovering && !dialog?.open && !keyboardFocus;
    for (const animation of animations) {
      if (playing && animation.playState !== "running") animation.play();
      if (!playing && animation.playState !== "paused") animation.pause();
    }
  };
  const layout = () => {
    const width = reel.clientWidth, card = photos[0];
    const next = [width, reel.clientHeight, card.offsetWidth, card.offsetHeight, reduce.matches].join(":");
    if (size === next) return;
    size = next;
    const phase = duration ? ((animations[0]?.currentTime || 0) % duration) / duration : 0;
    animations.forEach(animation => animation.cancel());
    animations = [];
    const useArc = width > 0 && !reduce.matches;
    reel.toggleAttribute("data-arc", useArc);
    if (!useArc) return;
    reel.scrollLeft = 0;
    const cardWidth = card.offsetWidth;
    const sag = Math.max(0, reel.clientHeight - card.offsetHeight - 2 * parseFloat(getComputedStyle(reel).paddingTop));
    const travel = Math.max(width + 1.6 * cardWidth, photos.length * (cardWidth + 4));
    const frames = Array.from({ length: 49 }, (_, step) => {
      const center = width / 2 + travel * (.5 - step / 48);
      const side = Math.min(1, Math.max(-1, center / (width / 2) - 1));
      const depth = 1 - side * side;
      return { transform: `translate3d(${(center - cardWidth / 2).toFixed(2)}px,${(sag * depth).toFixed(2)}px,0) rotate(${(-5 * side).toFixed(2)}deg) scale(${(.92 + .08 * depth).toFixed(4)})` };
    });
    duration = photos.length * 3300;
    animations = photos.map((photo, index) => {
      const animation = photo.animate(frames, { duration, iterations: Infinity, easing: "linear", delay: -stagger(index) * duration });
      animation.currentTime = phase * duration;
      return animation;
    });
    sync();
  };
  reel.addEventListener("pointerover", event => {
    if (event.pointerType === "mouse" && event.target.closest(".reel-photo")) { hovering = true; sync(); }
  });
  reel.addEventListener("pointerout", event => {
    if (hovering && !event.relatedTarget?.closest?.(".reel-photo")) { hovering = false; sync(); }
  });
  reel.addEventListener("focusin", event => {
    sync();
    const photo = event.target.closest(".reel-photo");
    if (!photo?.matches(":focus-visible") || !animations.length) return;
    const area = reel.getBoundingClientRect(), bounds = photo.getBoundingClientRect();
    if (bounds.left >= area.left + area.width * .05 && bounds.right <= area.right - area.width * .05) return;
    const time = ((1.5 - stagger(photos.indexOf(photo))) % 1) * duration;
    animations.forEach(animation => { animation.currentTime = time; });
  });
  reel.addEventListener("focusout", () => queueMicrotask(sync));
  document.addEventListener("visibilitychange", sync);
  if (dialog) new MutationObserver(sync).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  reduce.addEventListener("change", layout);
  new ResizeObserver(layout).observe(reel);
  new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); }).observe(reel);
  layout();
})();
