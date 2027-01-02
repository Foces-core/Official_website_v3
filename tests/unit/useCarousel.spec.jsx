import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useRef } from 'react';
import PropTypes from 'prop-types';
import useCarousel from '../../src/hooks/useCarousel.js';
import { AUTOPLAY_RESUME_MS } from '../../src/utils/carouselTiming.js';
import { createHarness } from './harness.jsx';

const PointerEventCtor =
  globalThis.PointerEvent ||
  class PointerEvent extends MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'touch';
    }
  };

let harness;

function TrackProbe({
  total = 4,
  mode = 'flat',
  slidesPerView = 1,
  spaceBetween = 0,
  onActiveChange,
  autoplayDelay = 0,
  initialIndex,
  faceWidth,
  rerenderKey,
}) {
  const elRef = useRef(null);
  const { trackRef } = useCarousel({
    elRef,
    total,
    mode,
    slidesPerView,
    spaceBetween,
    autoplayDelay,
    initialIndex,
    onActiveChange,
  });
  return (
    <div ref={elRef} className="probe-root">
      <div
        ref={(node) => {
          trackRef.current = node;
          if (node && faceWidth) {
            Object.defineProperty(node, 'clientWidth', { configurable: true, value: faceWidth });
          }
        }}
        className={`swiper-wrapper ${rerenderKey}`}
      >
        {Array.from({ length: total * 3 }, (_, i) => (
          <div key={i} className="swiper-slide">
            slide {i % total}
          </div>
        ))}
      </div>
    </div>
  );
}

TrackProbe.propTypes = {
  total: PropTypes.number,
  mode: PropTypes.oneOf(['flat', 'cube']),
  slidesPerView: PropTypes.number,
  spaceBetween: PropTypes.number,
  onActiveChange: PropTypes.func,
  autoplayDelay: PropTypes.number,
  initialIndex: PropTypes.number,
  faceWidth: PropTypes.number,
  rerenderKey: PropTypes.number,
};

const slideEls = (root) => [...root.querySelectorAll('.swiper-slide')];
const activeEl = (root) => slideEls(root).find((el) => el.hasAttribute('data-slide-active'));

const inst = (harness) => harness.container.querySelector('.probe-root').__carouselEngine__;
const enableVisibilityObservation = () =>
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );

beforeEach(() => {
  harness = createHarness();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  harness.unmount();
});

describe('useCarousel — instance contract', () => {
  it('starts in the middle copy', () => {
    harness.render(<TrackProbe total={4} />);
    expect(inst(harness).activeIndex).toBe(4);
    expect(activeEl(harness.container)).toBe(slideEls(harness.container)[4]);
  });

  it('preserves an explicit zero initial index and clamps out-of-range navigation', () => {
    harness.render(<TrackProbe total={4} initialIndex={0} />);
    expect(inst(harness).activeIndex).toBe(0);
    inst(harness).slideTo(-5, 0);
    expect(inst(harness).activeIndex).toBe(0);
    inst(harness).slideTo(99, 0);
    expect(inst(harness).activeIndex).toBe(11);
  });

  it('slideNext / slidePrev move by one', () => {
    harness.render(<TrackProbe total={4} />);
    inst(harness).slideNext();
    expect(inst(harness).activeIndex).toBe(5);
    expect(activeEl(harness.container)).toBe(slideEls(harness.container)[5]);
    inst(harness).slidePrev();
    expect(inst(harness).activeIndex).toBe(4);
  });

  it('retargets rapid arrows from the in-flight position without restarting motion', () => {
    vi.spyOn(performance, 'now').mockReturnValue(100);
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    inst(harness).slideNext();
    track.style.transform = 'rotateY(-405deg)';
    vi.spyOn(performance, 'now').mockReturnValue(150);

    inst(harness).slideNext();

    expect(inst(harness).activeIndex).toBe(6);
    expect(track.style.transition).toContain('transform 630ms linear');
    expect(track.style.getPropertyValue('--manual-motion-duration')).toBe('630ms');
    expect(track.getAttribute('data-manual-motion')).toBe('true');
  });

  it('keeps rapid arrow transitions moving forward across the seamless wrap', () => {
    vi.spyOn(performance, 'now').mockReturnValue(100);
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    inst(harness).slideTo(8);
    track.style.transform = 'rotateY(-783deg)';
    vi.spyOn(performance, 'now').mockReturnValue(150);

    inst(harness).slideNext();

    expect(inst(harness).activeIndex).toBe(5);
    expect(track.style.transform).toBe('rotateY(-450deg)');
    expect(track.style.transition).toContain('transform 126ms linear');
    expect(track.getAttribute('data-manual-motion')).toBe('true');
  });

  it('starts a fresh eased move once the previous transition has finished', () => {
    vi.spyOn(performance, 'now').mockReturnValue(100);
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    expect(track.style.transition).toBe('none');
    inst(harness).slideNext();
    track.style.transform = 'rotateY(-405deg)';
    vi.spyOn(performance, 'now').mockReturnValue(520);

    inst(harness).slideNext();

    expect(track.style.transition).toBe('transform 420ms cubic-bezier(0.25, 1, 0.5, 1)');
  });

  it('clears the manual-motion opt-in when the transform transition settles', () => {
    vi.spyOn(performance, 'now').mockReturnValue(100);
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    inst(harness).slideTo(6);
    expect(track.getAttribute('data-manual-motion')).toBe('true');

    const opacityEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(opacityEnd, 'propertyName', { value: 'opacity' });
    track.dispatchEvent(opacityEnd);
    expect(track.getAttribute('data-manual-motion')).toBe('true');

    track.dispatchEvent(new Event('transitionend', { bubbles: true }));
    expect(track.hasAttribute('data-manual-motion')).toBe(false);
    expect(track.style.getPropertyValue('--manual-motion-duration')).toBe('');

    inst(harness).slideNext();
    expect(track.style.transition).toBe('transform 420ms cubic-bezier(0.25, 1, 0.5, 1)');
  });

  it('rebases as a fresh eased move on a press that lands after the transition ends', () => {
    vi.spyOn(performance, 'now').mockReturnValue(100);
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    inst(harness).slideTo(8);
    vi.spyOn(performance, 'now').mockReturnValue(520);

    inst(harness).slideNext();

    expect(inst(harness).activeIndex).toBe(5);
    expect(track.style.transition).toBe('transform 420ms cubic-bezier(0.25, 1, 0.5, 1)');
  });

  it('keeps autoplay moves out of the manual-motion opt-in', () => {
    vi.useFakeTimers();
    enableVisibilityObservation();
    harness.render(<TrackProbe total={4} autoplayDelay={100} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    inst(harness).startAutoplay();

    vi.advanceTimersByTime(100);

    expect(inst(harness).activeIndex).toBe(5);
    expect(track.hasAttribute('data-manual-motion')).toBe(false);
  });

  it('slideTo jumps to an explicit raw index', () => {
    harness.render(<TrackProbe total={4} />);
    inst(harness).slideTo(7, 0);
    expect(inst(harness).activeIndex).toBe(7);
    expect(activeEl(harness.container)).toBe(slideEls(harness.container)[7]);
  });

  it('preserves an explicit zero transition duration', () => {
    harness.render(<TrackProbe total={4} />);
    const track = harness.container.querySelector('.swiper-wrapper');
    inst(harness).slideTo(5, 0);
    expect(track.style.transition).toContain('transform 0ms');
  });

  it('fires onActiveChange with NORMALIZED index', () => {
    const seen = [];
    harness.render(<TrackProbe total={4} onActiveChange={(i) => seen.push(i)} />);
    expect(seen).toEqual([0]);
    inst(harness).slideNext();
    inst(harness).slideNext();
    expect(seen).toEqual([0, 1, 2]);
  });

  it('enableKeyboard listens for arrows; disableKeyboard stops it', () => {
    harness.render(<TrackProbe total={4} />);
    inst(harness).enableKeyboard();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    expect(inst(harness).activeIndex).toBe(5);
    inst(harness).disableKeyboard();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    expect(inst(harness).activeIndex).toBe(5);
  });

  it('disableKeyboard removes the EXACT registered listener after re-render', () => {
    harness.render(<TrackProbe total={4} rerenderKey={1} />);
    inst(harness).enableKeyboard();
    harness.render(<TrackProbe total={4} rerenderKey={2} />);
    inst(harness).disableKeyboard();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    expect(inst(harness).activeIndex).toBe(4);
  });

  it('startAutoplay advances; stopAutoplay halts', () => {
    vi.useFakeTimers();
    enableVisibilityObservation();
    harness.render(<TrackProbe total={4} autoplayDelay={100} />);
    inst(harness).startAutoplay();
    vi.advanceTimersByTime(100);
    expect(inst(harness).activeIndex).toBe(5);
    vi.advanceTimersByTime(100);
    expect(inst(harness).activeIndex).toBe(6);
    inst(harness).stopAutoplay();
    vi.advanceTimersByTime(300);
    expect(inst(harness).activeIndex).toBe(6);
  });

  it('setAutoplayPaused makes the user pause sticky until resumed', () => {
    vi.useFakeTimers();
    enableVisibilityObservation();
    harness.render(<TrackProbe total={4} autoplayDelay={100} />);
    const carousel = inst(harness);
    carousel.startAutoplay();
    vi.advanceTimersByTime(100);
    expect(carousel.activeIndex).toBe(5);

    carousel.setAutoplayPaused(true);
    carousel.startAutoplay(); // direct start must not override a user pause
    vi.advanceTimersByTime(500);
    expect(carousel.activeIndex).toBe(5);

    carousel.setAutoplayPaused(false);
    vi.advanceTimersByTime(100);
    expect(carousel.activeIndex).toBe(6);
  });

  it('keeps autoplay disabled when visibility cannot be observed', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.useFakeTimers();
    harness.render(<TrackProbe total={4} autoplayDelay={100} />);
    inst(harness).startAutoplay();

    vi.advanceTimersByTime(500);

    expect(inst(harness).activeIndex).toBe(4);
  });

  it('pauses autoplay during drag and resumes on release', () => {
    vi.useFakeTimers();
    enableVisibilityObservation();
    harness.render(<TrackProbe total={4} autoplayDelay={100} />);
    const root = harness.container.querySelector('.probe-root');
    const track = root.querySelector('.swiper-wrapper');
    inst(harness).startAutoplay();
    const pointer = (type, x) =>
      new PointerEventCtor(type, {
        pointerId: 1,
        pointerType: 'touch',
        clientX: x,
        bubbles: true,
        cancelable: true,
      });
    track.dispatchEvent(pointer('pointerdown', 400));
    vi.advanceTimersByTime(300);
    expect(inst(harness).activeIndex).toBe(4);
    track.dispatchEvent(pointer('pointermove', 350));
    track.dispatchEvent(pointer('pointerup', 350));
    expect(inst(harness).activeIndex).toBe(5);
    // Quiet window: the release parks autoplay for AUTOPLAY_RESUME_MS.
    vi.advanceTimersByTime(AUTOPLAY_RESUME_MS - 50);
    expect(inst(harness).activeIndex).toBe(5);
    vi.advanceTimersByTime(150);
    expect(inst(harness).activeIndex).toBe(6);
  });
});

describe('useCarousel — cube mode', () => {
  it('sets 3D scaffolding', () => {
    harness.render(<TrackProbe total={4} mode="cube" />);
    const root = harness.container.querySelector('.probe-root');
    expect(root.style.perspective).toBe('1200px');
    const track = root.querySelector('.swiper-wrapper');
    expect(track.style.transformStyle).toBe('preserve-3d');
    const face = track.querySelector('.swiper-slide');
    expect(face.style.position).toBe('absolute');
    expect(face.style.backfaceVisibility).toBe('hidden');
  });

  it('gates face-hiding behind data-carousel-ready', () => {
    harness.render(<TrackProbe total={4} mode="cube" />);
    const root = harness.container.querySelector('.probe-root');
    expect(root.getAttribute('data-carousel-mode')).toBe('cube');
    expect(root.hasAttribute('data-carousel-ready')).toBe(true);
    expect(root.querySelector('[data-slide-active]')).toBe(slideEls(root)[4]);
  });

  it('rotates the track by -90° per face', () => {
    harness.render(<TrackProbe total={4} mode="cube" />);
    const root = harness.container.querySelector('.probe-root');
    const track = root.querySelector('.swiper-wrapper');
    expect(track.style.transform).toContain('rotateY(-360deg)');
    inst(harness).slideNext();
    expect(track.style.transform).toContain('rotateY(-450deg)');
  });

  it('flat mode never applies cube face transforms to its slides', () => {
    harness.render(<TrackProbe total={4} mode="flat" />);
    const root = harness.container.querySelector('.probe-root');
    const faces = slideEls(root);
    expect(faces.every((slide) => slide.style.transform === '')).toBe(true);
    inst(harness).slideNext();
    expect(faces.every((slide) => slide.style.transform === '')).toBe(true);
  });

  it('reconfigures track styling when the mode and flat layout props change', () => {
    harness.render(<TrackProbe total={4} mode="flat" slidesPerView={1} spaceBetween={0} />);
    const root = harness.container.querySelector('.probe-root');
    const track = root.querySelector('.swiper-wrapper');
    const firstSlide = slideEls(root)[0];
    Object.defineProperty(firstSlide, 'offsetParent', { configurable: true, value: {} });
    firstSlide.getBoundingClientRect = () => ({ width: 100 });

    harness.render(<TrackProbe total={4} mode="flat" slidesPerView={2} spaceBetween={20} />);
    expect(track.style.columnGap).toBe('20px');
    expect(firstSlide.style.flex).toBe('0 0 calc(0.5*(100% - 20px))');

    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    expect(root.getAttribute('data-carousel-mode')).toBe('cube');
    expect(root.style.perspective).toBe('1200px');
    expect(track.style.transformStyle).toBe('preserve-3d');
    expect(firstSlide.style.position).toBe('absolute');
  });
});

describe('useCarousel — pointer drag', () => {
  const dragStart = (root, fromX, toX) => {
    const track = root.querySelector('.swiper-wrapper');
    const pointer = (type, x) =>
      new PointerEventCtor(type, {
        pointerId: 1,
        pointerType: 'touch',
        clientX: x,
        bubbles: true,
        cancelable: true,
      });
    track.dispatchEvent(pointer('pointerdown', fromX));
    const move = pointer('pointermove', toX);
    track.dispatchEvent(move);
    return {
      track,
      move,
      finish: () => track.dispatchEvent(pointer('pointerup', toX)),
      cancel: () => track.dispatchEvent(pointer('pointercancel', toX)),
    };
  };

  it('flat: drag previews offset, prevents default, settles on next index', () => {
    harness.render(<TrackProbe total={4} mode="flat" />);
    const root = harness.container.querySelector('.probe-root');
    const { track, move, finish } = dragStart(root, 400, 320);
    expect(track.style.transform).toContain('translate3d(-80px, 0, 0)');
    expect(move.defaultPrevented).toBe(true);
    finish();
    expect(inst(harness).activeIndex).toBe(5);
    expect(track.getAttribute('data-manual-motion')).toBe('true');
  });

  it('a new drag drops the in-flight manual-motion opt-in', () => {
    harness.render(<TrackProbe total={4} mode="flat" />);
    const root = harness.container.querySelector('.probe-root');
    const track = root.querySelector('.swiper-wrapper');
    inst(harness).slideNext();
    expect(track.getAttribute('data-manual-motion')).toBe('true');

    dragStart(root, 400, 320);

    expect(track.hasAttribute('data-manual-motion')).toBe(false);
    expect(track.style.getPropertyValue('--manual-motion-timing')).toBe('');
  });

  it('cube: drag previews toward NEXT face and settles there', () => {
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const root = harness.container.querySelector('.probe-root');
    const { track, move, finish } = dragStart(root, 400, 320);
    expect(track.style.transform).toContain('rotateY(-384deg)');
    expect(move.defaultPrevented).toBe(true);
    finish();
    expect(inst(harness).activeIndex).toBe(5);
  });

  it('pointer cancellation restores the starting slide without settling the drag', () => {
    harness.render(<TrackProbe total={4} mode="flat" />);
    const root = harness.container.querySelector('.probe-root');
    const { track, cancel } = dragStart(root, 400, 320);

    cancel();

    expect(inst(harness).activeIndex).toBe(4);
    expect(track.style.transform).toContain('translate3d(0px, 0, 0)');
    expect(track.getAttribute('data-manual-motion')).toBe('true');
  });

  it('pointer cancellation resumes autoplay without advancing the slide', () => {
    vi.useFakeTimers();
    enableVisibilityObservation();
    harness.render(<TrackProbe total={4} mode="flat" autoplayDelay={100} />);
    inst(harness).startAutoplay();
    const root = harness.container.querySelector('.probe-root');
    const { cancel } = dragStart(root, 400, 320);

    cancel();
    expect(inst(harness).activeIndex).toBe(4);
    // Parked in the quiet window — no tick inside it, resumes after.
    vi.advanceTimersByTime(100);
    expect(inst(harness).activeIndex).toBe(4);
    vi.advanceTimersByTime(AUTOPLAY_RESUME_MS);
    expect(inst(harness).activeIndex).toBe(5);
  });

  it('ignores a second pointer and a cancellation from a different pointer id', () => {
    harness.render(<TrackProbe total={4} mode="flat" />);
    const root = harness.container.querySelector('.probe-root');
    const track = root.querySelector('.swiper-wrapper');
    const pointer = (type, pointerId, x) =>
      new PointerEventCtor(type, {
        pointerId,
        pointerType: 'touch',
        clientX: x,
        bubbles: true,
        cancelable: true,
      });

    track.dispatchEvent(pointer('pointerdown', 1, 400));
    track.dispatchEvent(pointer('pointermove', 1, 320));
    track.dispatchEvent(pointer('pointerdown', 2, 200));
    track.dispatchEvent(pointer('pointercancel', 2, 200));
    expect(inst(harness).activeIndex).toBe(4);
    track.dispatchEvent(pointer('pointerup', 1, 320));
    expect(inst(harness).activeIndex).toBe(5);
  });

  it('vertical drag releases to page scroll, settles nowhere', () => {
    harness.render(<TrackProbe total={4} mode="flat" />);
    const root = harness.container.querySelector('.probe-root');
    const track = root.querySelector('.swiper-wrapper');
    const pointer = (type, x, y) =>
      new PointerEventCtor(type, {
        pointerId: 1,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      });
    track.dispatchEvent(pointer('pointerdown', 400, 400));
    const move = pointer('pointermove', 405, 480);
    track.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(false);
    track.dispatchEvent(pointer('pointerup', 405, 480));
    expect(inst(harness).activeIndex).toBe(4);
  });

  it('flat: marks only the middle visible slide as center', () => {
    harness.render(<TrackProbe total={4} mode="flat" slidesPerView={3} />);
    const root = harness.container.querySelector('.probe-root');
    const els = slideEls(root);
    const centerEls = () => els.filter((el) => el.hasAttribute('data-slide-center'));
    // Starts at raw 4 (middle copy): visible 4, 5, 6 — center is 5.
    expect(centerEls()).toEqual([els[5]]);
    inst(harness).slideNext();
    expect(centerEls()).toEqual([els[6]]);
    inst(harness).slidePrev();
    inst(harness).slidePrev();
    expect(centerEls()).toEqual([els[4]]);
  });

  it('cube: center matches active', () => {
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const root = harness.container.querySelector('.probe-root');
    const els = slideEls(root);
    expect(els.filter((el) => el.hasAttribute('data-slide-center'))).toEqual([els[4]]);
    inst(harness).slideNext();
    expect(els.filter((el) => el.hasAttribute('data-slide-center'))).toEqual([els[5]]);
  });
});

describe('useCarousel — cube face gating across 3-copy wrap', () => {
  it('marks exactly active/next/prev on every raw position', () => {
    harness.render(<TrackProbe total={4} mode="cube" faceWidth={300} />);
    const root = harness.container.querySelector('.probe-root');
    const els = slideEls(root);
    for (let raw = 0; raw < 12; raw++) {
      inst(harness).slideTo(raw, 0);
      const withAttr = (name) => els.filter((el) => el.hasAttribute(name));
      expect(withAttr('data-slide-active')).toEqual([els[raw]]);
      expect(withAttr('data-slide-next')).toEqual(raw + 1 < els.length ? [els[raw + 1]] : []);
      expect(withAttr('data-slide-prev')).toEqual(raw - 1 >= 0 ? [els[raw - 1]] : []);
    }
  });
});

describe('useCarousel — seamless 3-copy wrap', () => {
  it('jumps back one copy when advancing past the last', () => {
    vi.useFakeTimers();
    enableVisibilityObservation();
    harness.render(<TrackProbe total={4} autoplayDelay={100} />);
    const root = harness.container.querySelector('.probe-root');
    inst(harness).startAutoplay();
    vi.advanceTimersByTime(100 * 4);
    expect(inst(harness).activeIndex).toBe(8);
    vi.advanceTimersByTime(100);
    expect(inst(harness).activeIndex).toBe(9);
    root
      .querySelector('.swiper-wrapper')
      .dispatchEvent(new Event('transitionend', { bubbles: true }));
    expect(inst(harness).activeIndex).toBe(5);
  });

  it('jumps forward one copy when going before the first', () => {
    harness.render(<TrackProbe total={4} initialIndex={4} />);
    const root = harness.container.querySelector('.probe-root');
    inst(harness).slideTo(0, 0);
    expect(inst(harness).activeIndex).toBe(0);
    root
      .querySelector('.swiper-wrapper')
      .dispatchEvent(new Event('transitionend', { bubbles: true }));
    expect(inst(harness).activeIndex).toBe(4);
  });
});
