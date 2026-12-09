import { MotionPreset, SceneMood } from '../types/manga';

export interface CameraTransform {
  scale: number;
  panXNorm: number; // -1..1 relative pan offset
  panYNorm: number; // -1..1 relative pan offset (or 0..1 vertical strip travel)
  shakeX: number; // pixels
  shakeY: number; // pixels
  verticalTravelProgress?: number; // 0 (top) -> 1 (bottom) for tall webtoons
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Computes non-static cinematic camera motion for a given scene progress [0..1].
 * Guarantees movement on every frame (no static frames allowed).
 */
export function computeMotionTransform(
  preset: MotionPreset,
  progress: number,
  mood: SceneMood,
  timeMs: number
): CameraTransform {
  const t = Math.max(0, Math.min(1, progress));
  const smoothT = easeInOutSine(t);

  switch (preset) {
    case MotionPreset.VERTICAL_PAN_ZOOM: {
      // Tall Webtoon: smooth scroll from top (0) to bottom (1) + subtle 1.03x -> 1.12x zoom
      return {
        scale: 1.03 + 0.09 * smoothT,
        panXNorm: 0,
        panYNorm: smoothT,
        verticalTravelProgress: smoothT,
        shakeX: mood === SceneMood.ACTION_CLIMAX ? Math.sin(timeMs * 0.045) * 3.5 : 0,
        shakeY: mood === SceneMood.ACTION_CLIMAX ? Math.cos(timeMs * 0.055) * 2.5 : 0,
      };
    }

    case MotionPreset.IMPACT_ZOOM_SHAKE: {
      // Fast punch-in + subtle decaying impact vibration
      const punch = easeOutCubic(Math.min(1, t * 1.4));
      const decay = Math.max(0.25, 1 - t * 0.7);
      return {
        scale: 1.04 + 0.14 * punch,
        panXNorm: Math.sin(t * Math.PI) * 0.08,
        panYNorm: -0.04 * punch,
        shakeX: Math.sin(timeMs * 0.065) * 5.5 * decay,
        shakeY: Math.cos(timeMs * 0.08) * 4.5 * decay,
      };
    }

    case MotionPreset.KEN_BURNS_IN: {
      return {
        scale: 1.02 + 0.12 * smoothT,
        panXNorm: -0.15 + 0.3 * smoothT,
        panYNorm: -0.1 + 0.15 * smoothT,
        shakeX: 0,
        shakeY: 0,
      };
    }

    case MotionPreset.KEN_BURNS_OUT: {
      return {
        scale: 1.15 - 0.11 * smoothT,
        panXNorm: 0.18 - 0.32 * smoothT,
        panYNorm: 0.12 - 0.2 * smoothT,
        shakeX: 0,
        shakeY: 0,
      };
    }

    case MotionPreset.PAN_LTR: {
      return {
        scale: 1.1,
        panXNorm: -0.45 + 0.9 * smoothT,
        panYNorm: Math.sin(t * Math.PI) * 0.06,
        shakeX: 0,
        shakeY: 0,
      };
    }

    case MotionPreset.PAN_RTL:
    default: {
      return {
        scale: 1.1,
        panXNorm: 0.45 - 0.9 * smoothT,
        panYNorm: -Math.sin(t * Math.PI) * 0.06,
        shakeX: 0,
        shakeY: 0,
      };
    }
  }
}

const backdropCache = new Map<string, HTMLCanvasElement>();

function getOrCreateBlurredBackdrop(
  cacheKey: string,
  img: CanvasImageSource,
  imgWidth: number,
  imgHeight: number
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const existing = backdropCache.get(cacheKey);
  if (existing) return existing;

  const bw = 320;
  const bh = 180;
  const off = document.createElement('canvas');
  off.width = bw;
  off.height = bh;
  const octx = off.getContext('2d');
  if (!octx) return null;

  const coverScale = Math.max(bw / imgWidth, bh / imgHeight) * 1.15;
  const drawW = imgWidth * coverScale;
  const drawH = imgHeight * coverScale;
  const drawX = (bw - drawW) / 2;
  const drawY = (bh - drawH) / 2;

  octx.filter = 'blur(10px) brightness(0.28) saturate(1.1)';
  octx.drawImage(img, drawX, drawY, drawW, drawH);

  // Cap backdrop cache to 3 entries matching our 3-image RAM window
  if (backdropCache.size >= 3) {
    const oldestKey = backdropCache.keys().next().value;
    if (oldestKey) backdropCache.delete(oldestKey);
  }
  backdropCache.set(cacheKey, off);
  return off;
}

/**
 * Draws a single manga/webtoon panel onto a 16:9 2D/OffscreenCanvas context
 * with cached ambient backdrop, crisp foreground motion, and cinematic vignette.
 */
export function drawMotionFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  img: CanvasImageSource,
  imgWidth: number,
  imgHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  transform: CameraTransform,
  alpha = 1,
  cacheKey = 'default'
): void {
  if (imgWidth <= 0 || imgHeight <= 0) return;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  // 1. Lightweight cached ambient backdrop fill
  const backdrop = getOrCreateBlurredBackdrop(cacheKey, img, imgWidth, imgHeight);
  if (backdrop) {
    ctx.drawImage(backdrop, 0, 0, canvasWidth, canvasHeight);
  } else {
    ctx.fillStyle = '#090C12';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }

  // 2. Foreground moving panel
  const isTallWebtoon = imgHeight / imgWidth >= 1.32;

  if (isTallWebtoon && transform.verticalTravelProgress !== undefined) {
    // Fit width comfortably (~56% of 16:9 width or proportional), pan vertically from top to bottom
    const targetDrawWidth = Math.min(canvasWidth * 0.62, canvasHeight * 0.95);
    const baseScale = targetDrawWidth / imgWidth;
    const scaledW = imgWidth * baseScale * transform.scale;
    const scaledH = imgHeight * baseScale * transform.scale;

    const overflowY = Math.max(0, scaledH - canvasHeight);
    const travel = transform.verticalTravelProgress;
    const drawX = (canvasWidth - scaledW) / 2 + transform.shakeX;
    const drawY =
      overflowY > 0
        ? -overflowY * travel + transform.shakeY
        : (canvasHeight - scaledH) / 2 + (0.5 - travel) * 60 + transform.shakeY;

    // Subtle drop shadow behind panel strip
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 40;
    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
    ctx.shadowBlur = 0;
  } else {
    // Wide / Square manga panel: full-frame Ken Burns / Pan
    const fitScale = Math.max(canvasWidth / imgWidth, canvasHeight / imgHeight);
    const scaledW = imgWidth * fitScale * transform.scale;
    const scaledH = imgHeight * fitScale * transform.scale;
    const maxOffsetX = Math.max(0, (scaledW - canvasWidth) / 2);
    const maxOffsetY = Math.max(0, (scaledH - canvasHeight) / 2);

    const drawX =
      (canvasWidth - scaledW) / 2 -
      transform.panXNorm * maxOffsetX +
      transform.shakeX;
    const drawY =
      (canvasHeight - scaledH) / 2 -
      transform.panYNorm * maxOffsetY +
      transform.shakeY;

    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
  }

  // Subtle cinematic vignette
  const grad = ctx.createRadialGradient(
    canvasWidth / 2,
    canvasHeight / 2,
    canvasHeight * 0.3,
    canvasWidth / 2,
    canvasHeight / 2,
    canvasWidth * 0.72
  );
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(5,7,11,0.52)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  ctx.restore();
}

export interface WhitePanelInput {
  imageId: string;
  img: CanvasImageSource | null;
  imgWidth: number;
  imgHeight: number;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPanelInsideRoundedSlot(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  panel: WhitePanelInput,
  slot: { x: number; y: number; width: number; height: number },
  options: {
    state: 'spoken' | 'active' | 'upcoming';
    localProgress: number;
    panelIndex: number;
    radius?: number;
  }
): void {
  const { x, y, width, height } = slot;
  const r = options.radius ?? 16;
  const isActive = options.state === 'active';
  const isUpcoming = options.state === 'upcoming';

  // Smooth pop-in entrance + gentle spotlight emphasis on the active narrated panel
  const entrance = isActive ? easeOutCubic(Math.min(1, options.localProgress / 0.28)) : 1;
  const popScale = isActive
    ? 0.96 + 0.065 * entrance
    : 1;
  const drawW = width * popScale;
  const drawH = height * popScale;
  const drawX = x - (drawW - width) / 2;
  const drawY = y - (drawH - height) / 2;

  ctx.save();

  if (isActive) {
    ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
  } else if (!isUpcoming) {
    ctx.shadowColor = 'rgba(15, 23, 42, 0.09)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
  }

  traceRoundedRect(ctx, drawX, drawY, drawW, drawH, r);
  ctx.fillStyle = isUpcoming ? '#F8FAFC' : '#FFFFFF';
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  if (isUpcoming || !panel.img || panel.imgWidth <= 0 || panel.imgHeight <= 0) {
    // Unspoken panel stays veiled cleanly on white canvas until voice reaches it
    traceRoundedRect(ctx, drawX, drawY, drawW, drawH, r);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Clip image inside rounded frame
  ctx.save();
  traceRoundedRect(ctx, drawX, drawY, drawW, drawH, r);
  ctx.clip();

  ctx.globalAlpha = isActive ? Math.max(0.35, entrance) : 0.84;

  // Smart aspect fit inside frame with smooth dynamic reading motion
  const coverScale = Math.max(drawW / panel.imgWidth, drawH / panel.imgHeight);
  const containScale = Math.min(drawW / panel.imgWidth, drawH / panel.imgHeight);
  const isTall = panel.imgHeight / panel.imgWidth >= 1.35;
  const baseScale = isTall ? Math.max(containScale, coverScale * 0.86) : coverScale;
  const activeZoom = isActive ? 1.02 + 0.07 * easeInOutSine(options.localProgress) : 1.0;

  const imgDrawW = panel.imgWidth * baseScale * activeZoom;
  const imgDrawH = panel.imgHeight * baseScale * activeZoom;
  const overflowX = Math.max(0, imgDrawW - drawW);
  const overflowY = Math.max(0, imgDrawH - drawH);

  const panT = easeInOutSine(options.localProgress);
  const imgX =
    drawX +
    (drawW - imgDrawW) / 2 +
    (isActive && !isTall ? (0.5 - panT) * overflowX * 0.65 : 0);
  const imgY =
    isTall && overflowY > 0
      ? drawY - overflowY * (isActive ? panT : 0.35)
      : drawY + (drawH - imgDrawH) / 2;

  ctx.drawImage(panel.img, imgX, imgY, imgDrawW, imgDrawH);
  ctx.restore();

  // Crisp comic frame border
  traceRoundedRect(ctx, drawX, drawY, drawW, drawH, r);
  ctx.strokeStyle = isActive ? '#E11D48' : '#CBD5E1';
  ctx.lineWidth = isActive ? 4.5 : 2;
  ctx.stroke();

  if (isActive) {
    const badgeSize = Math.max(28, Math.round(Math.min(drawW, drawH) * 0.075));
    ctx.fillStyle = '#E11D48';
    traceRoundedRect(ctx, drawX + 12, drawY + 12, badgeSize, badgeSize, 9);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(badgeSize * 0.52)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      String(options.panelIndex + 1),
      drawX + 12 + badgeSize / 2,
      drawY + 12 + badgeSize / 2 + 1
    );
  }

  ctx.restore();
}

/**
 * Kiểu 2 (`spotlight_grid`): 4-5 manga panels arranged cleanly on #FFFFFF white
 * canvas. Only spoken/active panels are revealed & spotlight-zoomed in exact voice order.
 */
export function drawWhiteSpotlightGridFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  panels: WhitePanelInput[],
  slots: Array<{ x: number; y: number; width: number; height: number }>,
  activeIndex: number,
  localProgress: number,
  canvasWidth: number,
  canvasHeight: number
): void {
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  for (let i = 0; i < panels.length && i < slots.length; i++) {
    if (i === activeIndex) continue;
    drawPanelInsideRoundedSlot(ctx, panels[i], slots[i], {
      state: i < activeIndex ? 'spoken' : 'upcoming',
      localProgress: 1,
      panelIndex: i,
    });
  }

  if (activeIndex >= 0 && activeIndex < panels.length && activeIndex < slots.length) {
    drawPanelInsideRoundedSlot(ctx, panels[activeIndex], slots[activeIndex], {
      state: 'active',
      localProgress,
      panelIndex: activeIndex,
    });
  }

  ctx.restore();
}

/**
 * Kiểu 1 (`vertical_cascade`): 4-5 manga panels arranged top-to-bottom on #FFFFFF
 * white canvas with subtle staggered alignment, smoothly revealing and scrolling
 * downward strictly as the voice reaches each panel.
 */
export function drawWhiteVerticalCascadeFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  panels: WhitePanelInput[],
  activeIndex: number,
  localProgress: number,
  canvasWidth: number,
  canvasHeight: number
): void {
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (panels.length === 0) {
    ctx.restore();
    return;
  }

  const cardW = Math.min(Math.round(canvasWidth * 0.52), 960);
  const cardGap = Math.round(canvasHeight * 0.036);
  const topMargin = Math.round(canvasHeight * 0.08);
  const bottomReserve = Math.round(canvasHeight * 0.16);
  const visibleCenterY = (canvasHeight - bottomReserve) * 0.48;
  const staggerOffset = Math.round(canvasWidth * 0.022);

  const cardMetrics = panels.map((p, idx) => {
    const aspect =
      p.imgWidth > 0 && p.imgHeight > 0 ? p.imgHeight / p.imgWidth : 1.15;
    const clampedAspect = Math.max(0.56, Math.min(1.42, aspect));
    const cardH = Math.round(
      Math.min(canvasHeight * 0.64, Math.max(280, cardW * clampedAspect * 0.7))
    );
    const staggerX = idx % 2 === 0 ? -staggerOffset : staggerOffset;
    return {
      width: cardW,
      height: cardH,
      x: (canvasWidth - cardW) / 2 + staggerX,
      y: 0,
    };
  });

  let cursorY = topMargin;
  for (let i = 0; i < cardMetrics.length; i++) {
    cardMetrics[i].y = cursorY;
    cursorY += cardMetrics[i].height + cardGap;
  }

  const clampedActive = Math.max(0, Math.min(panels.length - 1, activeIndex));
  const activeCard = cardMetrics[clampedActive];
  const prevCard = clampedActive > 0 ? cardMetrics[clampedActive - 1] : activeCard;
  const activeCenterY = activeCard.y + activeCard.height / 2;
  const prevCenterY = prevCard.y + prevCard.height / 2;

  const glideT = easeOutCubic(Math.min(1, localProgress / 0.35));
  const targetFocusY =
    clampedActive === 0
      ? activeCenterY
      : prevCenterY + (activeCenterY - prevCenterY) * glideT;
  const scrollOffsetY = visibleCenterY - targetFocusY;

  for (let i = 0; i < panels.length; i++) {
    const m = cardMetrics[i];
    const scrolledSlot = {
      x: m.x,
      y: m.y + scrollOffsetY,
      width: m.width,
      height: m.height,
    };

    if (
      scrolledSlot.y + scrolledSlot.height < -60 ||
      scrolledSlot.y > canvasHeight + 60
    ) {
      continue;
    }

    drawPanelInsideRoundedSlot(ctx, panels[i], scrolledSlot, {
      state:
        i < clampedActive
          ? 'spoken'
          : i === clampedActive
            ? 'active'
            : 'upcoming',
      localProgress: i === clampedActive ? localProgress : 1,
      panelIndex: i,
      radius: 18,
    });
  }

  ctx.restore();
}
