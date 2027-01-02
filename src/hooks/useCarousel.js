import { useRef, useLayoutEffect, useEffect } from 'react';
import {
  cubeDragAngle,
  dragSnap,
  trackPosition,
  transitionPlan,
} from '../utils/carouselGeometry.js';
import { normalizeIndex, wrapTarget } from '../utils/carouselWrap.js';
import { getAdapter } from '../utils/carouselAdapters.js';
import { clearManualMotion, setManualMotion } from '../utils/manualMotion.js';
import { AUTOPLAY_RESUME_MS } from '../utils/carouselTiming.js';
import { shouldUseVisibilityGatedAutoplay } from './carouselAutoplayPolicy.js';

/**
 * Hand-rolled carousel engine — replaces Swiper for the two carousels on the
 * site (Featuring's flat slider and Execom's 3D cube). The instance IS the
 * engine — no compat seam. Consumers call the real interface:
 * `slideTo/slidePrev/slideNext`, `enableKeyboard/disableKeyboard`,
 * `startAutoplay/stopAutoplay`. Slide states live on data attributes
 * (`data-slide-active`, `data-slide-next`, `data-slide-prev`). The root
 * carries `__carouselEngine__`.
 *
 * Autoplay owns its own visibility gating (IntersectionObserver on wrapperRef),
 * parks for AUTOPLAY_RESUME_MS after every user-driven move (carouselTiming),
 * and the seamless 3-copy wrap is shared (carouselWrap).
 *
 * Geometry (pure math in carouselGeometry.js):
 *   flat — track translate3d(-activeIndex * step); slides flex-sized
 *   cube — each face `rotateY(i * 90deg) translateZ(radius)`; track rotates
 *          `-activeIndex * 90deg` around the face-center origin
 *
 * @param {object} opts
 * @param {React.RefObject<HTMLElement>} opts.elRef — the carousel root
 * @param {React.RefObject<HTMLElement>} [opts.wrapperRef] — outer wrapper for
 *   autoplay visibility gating (IntersectionObserver, threshold 0.1)
 * @param {number} opts.total — logical slide count (before the 3-copy wrap)
 * @param {'flat' | 'cube'} opts.mode
 * @param {number} [opts.slidesPerView=1] — flat mode visible slides
 * @param {number} [opts.spaceBetween=0] — flat mode gap between slides (px)
 * @param {number} [opts.autoplayDelay=0] — ms between autoplay turns (0 = off)
 * @param {number} [opts.initialIndex] — raw index to start at
 * @param {number} [opts.speed=420] — transition ms for animated moves
 * @param {(normalizedIndex: number) => void} [opts.onActiveChange] — fired
 *   with the normalized (0..total-1) index on every settle
 * @returns {{ instanceRef: React.RefObject<object>, trackRef: React.RefObject<HTMLElement> }}
 */
export default function useCarousel({
  elRef,
  wrapperRef,
  total,
  mode,
  slidesPerView = 1,
  spaceBetween = 0,
  autoplayDelay = 0,
  initialIndex,
  speed = 420,
  onActiveChange,
}) {
  const trackRef = useRef(null);
  const instanceRef = useRef(null);

  const propsRef = useRef({ total, mode, slidesPerView, spaceBetween, autoplayDelay, speed });
  propsRef.current = { total, mode, slidesPerView, spaceBetween, autoplayDelay, speed };
  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;

  const s = useRef({
    raw: initialIndex ?? total,
    dragging: false,
    pointerId: null,
    dragStartX: 0,
    dragStartY: 0,
    dragAxis: null,
    dragOffset: 0,
    lastMoveX: 0,
    lastMoveT: 0,
    velocity: 0,
    autoplayTimer: null,
    autoplayResumeTimer: null,
    autoplayWanted: false,
    userPaused: false,
    // null = no IntersectionObserver callback yet (treated as allowed).
    isIntersecting: null,
    keyboardOn: false,
    transitioning: false,
    transitionEndsAt: 0,
    animFrom: null,
    faceWidth: 0,
    slideWidth: 0,
    step: 0,
  }).current;

  const track = () => trackRef.current;
  const root = () => elRef.current;
  const p = () => propsRef.current;

  // --- measurement ---------------------------------------------------------

  function measure() {
    const t = track();
    if (!t) return;
    const { mode: m, spaceBetween: gap } = p();
    const adapter = getAdapter(m);
    if (m === 'cube') {
      const res = adapter.measure(t, root());
      if (!res) return;
      s.faceWidth = res.faceWidth;
      applyFaceTransforms();
    } else {
      const res = adapter.measure(t, gap);
      if (!res) return;
      s.slideWidth = res.slideWidth;
      s.step = res.step;
    }
  }

  // --- transforms ----------------------------------------------------------

  function syncActiveClasses() {
    const t = track();
    if (!t) return;
    const children = Array.from(t.children);
    const raw = s.raw;
    // Center owns the color state: cube shows one face (center = active);
    // flat shows slidesPerView cards with only the middle one colored.
    const { mode: m, slidesPerView: spv } = p();
    const center =
      m === 'cube' ? raw : Math.min(raw + Math.floor((spv - 1) / 2), children.length - 1);
    // Painted span for the cube: while a transition is in flight, every face
    // the rotation actually sweeps through must stay painted, not just the
    // target ±1. Rapid chained moves otherwise hide faces still on screen —
    // the visible mid-rotation pop. Marked with data-slide-live so only the
    // real neighbors stay interactive.
    const spanLo = m === 'cube' && s.animFrom != null ? Math.min(s.animFrom, raw) - 1 : raw;
    const spanHi = m === 'cube' && s.animFrom != null ? Math.max(s.animFrom, raw) + 1 : raw;
    children.forEach((slide, i) => {
      slide.toggleAttribute('data-slide-active', i === raw);
      slide.toggleAttribute('data-slide-next', i === raw + 1);
      slide.toggleAttribute('data-slide-prev', i === raw - 1);
      slide.toggleAttribute('data-slide-center', i === center);
      slide.toggleAttribute('data-slide-live', i >= spanLo && i <= spanHi);
    });
  }

  function applyFaceTransforms() {
    const t = track();
    if (!t || p().mode !== 'cube') return;
    const adapter = getAdapter('cube');
    Array.from(t.children).forEach((slide, i) => {
      slide.style.transform = adapter.getFaceTransform(i, s.faceWidth / 2);
    });
  }

  function applyTransforms(position = s.raw) {
    const t = track();
    if (!t) return;
    const { mode: m } = p();
    const adapter = getAdapter(m);
    if (m === 'cube') {
      const dragAngle = s.dragging ? cubeDragAngle(s.dragOffset, s.faceWidth) : 0;
      t.style.transform = adapter.getTransform(position, s.faceWidth, dragAngle);
    } else {
      t.style.transform = adapter.getTransform(position, s.step, s.dragging ? s.dragOffset : 0);
    }
    syncActiveClasses();
    root()?.setAttribute('data-carousel-ready', '');
  }

  function readTrackPosition(t) {
    const { mode: m, total: n } = p();
    return trackPosition(getComputedStyle(t).transform, {
      mode: m,
      step: s.step,
      total: n,
      raw: s.raw,
    });
  }

  function isTransitioning(now = performance.now()) {
    return s.transitioning && now < s.transitionEndsAt;
  }

  function settleMotion(t) {
    s.transitioning = false;
    s.transitionEndsAt = 0;
    s.animFrom = null;
    clearManualMotion(t);
  }

  // --- navigation ----------------------------------------------------------

  function animateTrack(t, to, { msSpeed, manual, from, retarget }) {
    const now = performance.now();
    const continuing = retarget || isTransitioning(now);
    const start = from ?? (continuing ? readTrackPosition(t) : s.raw);
    const { duration, timing } = transitionPlan({
      continuing,
      from: start,
      to,
      speed: msSpeed ?? p().speed,
    });
    setManualMotion(t, duration, timing, manual);
    s.transitioning = duration > 0;
    s.transitionEndsAt = now + duration;
    s.animFrom = duration > 0 ? start : null;
  }

  function goTo(
    rawIndex,
    animate = true,
    { msSpeed, manual = false, from, retarget = false } = {},
  ) {
    const t = track();
    if (!t) return;
    if (manual) pauseAutoplayForInteraction();
    const n = p().total;
    const clamped = Math.max(0, Math.min(rawIndex, n * 3 - 1));
    if (animate) {
      animateTrack(t, clamped, { msSpeed, manual, from, retarget });
    } else {
      t.style.transition = 'none';
      settleMotion(t);
    }
    s.raw = clamped;
    applyTransforms();
    onActiveChangeRef.current?.(normalizeIndex(clamped, n));
  }

  function slideTo(rawIndex, msSpeed) {
    goTo(rawIndex, true, { msSpeed, manual: true });
  }

  function slideBy(delta) {
    const t = track();
    if (!t) return;
    const continuing = isTransitioning();
    const wrapped = wrapTarget(s.raw, p().total);
    if (wrapped == null) {
      goTo(s.raw + delta, true, { manual: true, retarget: continuing });
      return;
    }
    // Rebase only after the previous move has crossed out of the middle
    // copy. A transition from its first/last slide into a neighboring copy
    // is valid and must stay animated; jumping early makes rapid reversals
    // feel like a jerk.
    const from = (continuing ? readTrackPosition(t) : s.raw) + wrapped - s.raw;
    s.raw = wrapped;
    t.style.transition = 'none';
    settleMotion(t);
    applyTransforms(from);
    void t.offsetWidth;
    goTo(s.raw + delta, true, { manual: true, from, retarget: continuing });
  }

  function slidePrev() {
    slideBy(-1);
  }

  function slideNext() {
    slideBy(1);
  }

  // --- autoplay ------------------------------------------------------------

  function suspendAutoplay() {
    if (s.autoplayTimer) {
      clearInterval(s.autoplayTimer);
      s.autoplayTimer = null;
    }
  }

  function cancelAutoplayResume() {
    if (s.autoplayResumeTimer) {
      clearTimeout(s.autoplayResumeTimer);
      s.autoplayResumeTimer = null;
    }
  }

  function startAutoplay() {
    // A user pause (WCAG 2.2.2) is sticky: even a direct startAutoplay()
    // caller must not override it until setAutoplayPaused(false) runs.
    if (s.userPaused) return;
    suspendAutoplay();
    cancelAutoplayResume();
    const autoplayDelay = p().autoplayDelay;
    if (
      !shouldUseVisibilityGatedAutoplay({
        autoplayDelay,
        canObserveVisibility: typeof IntersectionObserver !== 'undefined',
      })
    ) {
      s.autoplayWanted = false;
      return;
    }
    s.autoplayWanted = true;
    s.autoplayTimer = setInterval(() => goTo(s.raw + 1, true), autoplayDelay);
  }

  function stopAutoplay() {
    s.autoplayWanted = false;
    suspendAutoplay();
    cancelAutoplayResume();
  }

  // Persistent user pause (WCAG 2.2.2): unlike the quiet-window suspension,
  // this survives viewport visibility changes until the user resumes.
  function setAutoplayPaused(paused) {
    s.userPaused = Boolean(paused);
    if (s.userPaused) {
      stopAutoplay();
    } else if (s.isIntersecting !== false) {
      startAutoplay();
    }
  }

  // IntersectionObserver entry point (kept off the effect closure so the
  // effect deps stay [wrapperRef, autoplayDelay]).
  function handleVisibilityChange(intersecting) {
    s.isIntersecting = intersecting;
    if (intersecting) {
      if (!s.userPaused) startAutoplay();
    } else {
      stopAutoplay();
    }
  }

  // Quiet window: a user-driven move (button, keyboard, drag release) parks
  // autoplay for AUTOPLAY_RESUME_MS; each new interaction re-extends the
  // window. autoplayWanted survives the suspension — only visibility
  // gating or an explicit stop clears it.
  function scheduleAutoplayResume() {
    cancelAutoplayResume();
    s.autoplayResumeTimer = setTimeout(() => {
      s.autoplayResumeTimer = null;
      if (s.autoplayWanted) startAutoplay();
    }, AUTOPLAY_RESUME_MS);
  }

  function pauseAutoplayForInteraction() {
    if (!s.autoplayWanted) return;
    suspendAutoplay();
    scheduleAutoplayResume();
  }

  // --- keyboard ------------------------------------------------------------

  const keydownHandler = useRef(null);

  function onKeyDown(e) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      slidePrev();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      slideNext();
    }
  }

  function enableKeyboard() {
    if (s.keyboardOn) return;
    s.keyboardOn = true;
    keydownHandler.current = onKeyDown;
    window.addEventListener('keydown', keydownHandler.current);
  }

  function disableKeyboard() {
    if (!s.keyboardOn) return;
    s.keyboardOn = false;
    if (keydownHandler.current) {
      window.removeEventListener('keydown', keydownHandler.current);
      keydownHandler.current = null;
    }
  }

  // --- drag ----------------------------------------------------------------

  function onPointerDown(e) {
    if (s.dragging) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    s.dragging = true;
    settleMotion(track());
    suspendAutoplay();
    cancelAutoplayResume();
    s.pointerId = e.pointerId;
    s.dragStartX = e.clientX;
    s.dragStartY = e.clientY ?? 0;
    s.dragAxis = null;
    s.dragOffset = 0;
    s.lastMoveX = e.clientX;
    s.lastMoveT = performance.now();
    s.velocity = 0;
    try {
      track()?.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  function onPointerMove(e) {
    if (!s.dragging || e.pointerId !== s.pointerId) return;
    // Gesture ownership: the carousel claims only horizontal drags. A
    // vertical-dominant move is a page scroll — release it back to the
    // browser (touch-action: pan-y) instead of preventDefault-ing it.
    const dx = e.clientX - s.dragStartX;
    const dy = (e.clientY ?? 0) - s.dragStartY;
    if (!s.dragAxis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        s.dragging = false;
        const pid = s.pointerId;
        try {
          track()?.releasePointerCapture?.(pid);
        } catch {
          /* ignore */
        }
        s.pointerId = null;
        s.dragOffset = 0;
        pauseAutoplayForInteraction();
        return;
      }
      s.dragAxis = 'x';
    }
    e.preventDefault();
    const now = performance.now();
    s.velocity = (e.clientX - s.lastMoveX) / Math.max(1, now - s.lastMoveT);
    s.lastMoveX = e.clientX;
    s.lastMoveT = now;
    s.dragOffset = dx;
    const t = track();
    if (t) t.style.transition = 'none';
    applyTransforms();
  }

  function onPointerUp(e) {
    if (!s.dragging || e.pointerId !== s.pointerId) return;
    s.dragging = false;
    s.dragAxis = null;
    const pid = s.pointerId;
    try {
      track()?.releasePointerCapture?.(pid);
    } catch {
      /* ignore */
    }
    s.pointerId = null;
    const { mode: m } = p();
    const step = m === 'cube' ? s.faceWidth : s.step;
    const snap = dragSnap(s.dragOffset, step, s.velocity);
    s.dragOffset = 0;
    s.velocity = 0;
    goTo(s.raw + snap, true, { manual: true });
  }

  function onPointerCancel(e) {
    if (!s.dragging || e.pointerId !== s.pointerId) return;
    s.dragging = false;
    s.dragAxis = null;
    const pid = s.pointerId;
    try {
      track()?.releasePointerCapture?.(pid);
    } catch {
      /* ignore */
    }
    s.pointerId = null;
    s.dragOffset = 0;
    s.velocity = 0;
    goTo(s.raw, true, { manual: true });
  }

  function onTransitionEnd(e) {
    const t = track();
    if (e.target !== t || (e.propertyName && e.propertyName !== 'transform')) return;
    settleMotion(t);
    const target = wrapTarget(s.raw, p().total);
    if (target == null) return;
    s.raw = target;
    t.style.transition = 'none';
    applyTransforms();
  }

  // Handlers live in a ref so both the once-mounted listeners and the stable
  // instance methods call the current closure.
  const handlersRef = useRef({});
  handlersRef.current = {
    measure,
    applyTransforms,
    goTo,
    slideTo,
    slidePrev,
    slideNext,
    startAutoplay,
    stopAutoplay,
    setAutoplayPaused,
    handleVisibilityChange,
    enableKeyboard,
    disableKeyboard,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onTransitionEnd,
  };

  // The engine instance — created once, delegates through handlersRef.
  if (!instanceRef.current) {
    instanceRef.current = {
      get el() {
        return root();
      },
      get slides() {
        return track() ? Array.from(track().children) : [];
      },
      get activeIndex() {
        return s.raw;
      },
      slideTo: (i, ms) => handlersRef.current.slideTo(i, ms),
      slidePrev: () => handlersRef.current.slidePrev(),
      slideNext: () => handlersRef.current.slideNext(),
      enableKeyboard: () => handlersRef.current.enableKeyboard(),
      disableKeyboard: () => handlersRef.current.disableKeyboard(),
      startAutoplay: () => handlersRef.current.startAutoplay(),
      stopAutoplay: () => handlersRef.current.stopAutoplay(),
      setAutoplayPaused: (paused) => handlersRef.current.setAutoplayPaused(paused),
    };
  }

  function styleTrack() {
    const t = track();
    const r = root();
    if (!t || !r) return;
    const { mode: m, slidesPerView: spv, spaceBetween: gap } = p();
    r.setAttribute('data-carousel-mode', m);
    r.__carouselEngine__ = instanceRef.current;
    const adapter = getAdapter(m);
    if (m === 'cube') {
      adapter.styleTrack(t, r);
      applyFaceTransforms();
    } else {
      adapter.styleTrack(t, r, spv, gap);
    }
  }

  handlersRef.current.styleTrack = styleTrack;

  // Mount
  useLayoutEffect(() => {
    const t = track();
    const r = root();
    if (!t || !r) return;

    styleTrack();
    measure();
    goTo(s.raw, false);
    applyTransforms();

    t.addEventListener('pointerdown', handlersRef.current.onPointerDown);
    t.addEventListener('pointermove', handlersRef.current.onPointerMove, { passive: false });
    t.addEventListener('pointerup', handlersRef.current.onPointerUp);
    t.addEventListener('pointercancel', handlersRef.current.onPointerCancel);
    t.addEventListener('transitionend', handlersRef.current.onTransitionEnd);
    let resizeRaf = 0;
    const onResize = () => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        handlersRef.current.measure();
        handlersRef.current.applyTransforms();
      });
    };
    window.addEventListener('resize', onResize);

    return () => {
      stopAutoplay();
      disableKeyboard();
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      t.removeEventListener('pointerdown', handlersRef.current.onPointerDown);
      t.removeEventListener('pointermove', handlersRef.current.onPointerMove);
      t.removeEventListener('pointerup', handlersRef.current.onPointerUp);
      t.removeEventListener('pointercancel', handlersRef.current.onPointerCancel);
      t.removeEventListener('transitionend', handlersRef.current.onTransitionEnd);
      window.removeEventListener('resize', onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-style when layout-affecting props change
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    handlersRef.current.styleTrack();
    handlersRef.current.measure();
    handlersRef.current.applyTransforms();
  }, [slidesPerView, spaceBetween, mode, total]);

  // Autoplay visibility gating: observe wrapperRef and start/stop autoplay
  // as the carousel enters/leaves the viewport. Only active when
  // autoplayDelay > 0. Replaces the external useAutoplayOnScreen hook.
  useEffect(() => {
    if (
      !shouldUseVisibilityGatedAutoplay({
        autoplayDelay: p().autoplayDelay,
        canObserveVisibility: typeof IntersectionObserver !== 'undefined',
      })
    ) {
      // Without visibility information, hidden responsive copies and offscreen
      // carousels would also advance. Keep manual navigation available but do
      // not run an unbounded background timer.
      handlersRef.current.stopAutoplay();
      return;
    }
    const el = wrapperRef?.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => handlersRef.current.handleVisibilityChange(entry.isIntersecting),
      { threshold: 0.1 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [wrapperRef, autoplayDelay]);

  return { instanceRef, trackRef };
}
