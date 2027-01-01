import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load classic-script layout engine cleanly in Node ESM via globalThis.__apdLayoutEngine
await import('../host/inline-layout-engine.js');
const engine = globalThis.__apdLayoutEngine;

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const TIER_WIDTHS = {
  full: 210,
  compact: 160,
  dense: 128,
  'icons-only': 96,
  'minimal-icon': 28,
};

function makeControl({ left, right, width, height = 28, text = '', hasSvg = false, tagName = 'BUTTON', style = {} }) {
  const w = width ?? (right - left);
  return {
    tagName,
    textContent: text,
    hasSvg,
    computedStyle: { display: 'inline-flex', visibility: 'visible', opacity: '1', position: 'static', ...style },
    getBoundingClientRect: () => ({ left, right: left + w, top: 0, bottom: height, width: w, height }),
  };
}

function makeSpacer({ left, right, height = 28 }) {
  return {
    tagName: 'DIV',
    textContent: '   ',
    hasSvg: false,
    computedStyle: { display: 'block', visibility: 'visible', opacity: '1', position: 'static', flexGrow: '1' },
    getBoundingClientRect: () => ({ left, right, top: 0, bottom: height, width: right - left, height }),
  };
}

test('layout-engine: wide composer (250px free gap) while running with animated stop button stays full', () => {
  const containerRect = { left: 0, right: 640, top: 0, bottom: 36, width: 640, height: 36 };
  const modelTrigger = makeControl({ left: 8, right: 178, text: 'Gemini Neon 极高' });
  const rightControls = [
    makeControl({ left: 454, right: 520, text: '极速', hasSvg: true }),
    makeControl({ left: 524, right: 552, hasSvg: true }),
    makeControl({ left: 556, right: 584, hasSvg: true }),
    makeControl({ left: 588, right: 620, hasSvg: true }), // animated stop button [⏹]
  ];

  const gap = engine.computeFreeGap({
    containerRect,
    leftSiblings: [modelTrigger],
    rightControls,
  });

  // 454 - 178 = 276 raw, minus 16px min gap = 260px free gap (>= 250px)
  assert.equal(gap.rawGapPx, 276);
  assert.equal(gap.freeGapPx, 260);
  assert.equal(gap.leftCount, 1);
  assert.equal(gap.rightCount, 4);

  const emptyCompact = engine.resolveEffectiveEmptyCompact({
    hasTelemetry: true,
    hydrated: true,
    isRunning: true,
    conversationChanged: false,
  });
  assert.equal(emptyCompact, false);

  const tier = engine.chooseLayoutTier({
    freeGapPx: gap.freeGapPx,
    tierWidths: TIER_WIDTHS,
    currentTier: 'full',
    emptyCompact,
  });
  assert.equal(tier, 'full');
});

test('layout-engine: empty flex-grow spacer div between left trigger and right controls is ignored and stays full', () => {
  const containerRect = { left: 0, right: 640, top: 0, bottom: 36, width: 640, height: 36 };
  const modelTrigger = makeControl({ left: 8, right: 178, text: 'Gemini Neon 极高' });
  // Empty flex-grow: 1 spacer spanning all the way from 178 to 454!
  const emptySpacer = makeSpacer({ left: 178, right: 454 });
  const hiddenBadge = makeControl({ left: 180, right: 420, text: 'hidden', style: { display: 'none' } });
  const floatingOverlay = makeControl({ left: 200, right: 400, text: 'abs', style: { position: 'absolute' } });
  const rightControls = [
    makeControl({ left: 454, right: 520, text: '极速', hasSvg: true }),
    makeControl({ left: 588, right: 620, hasSvg: true }),
  ];

  assert.equal(engine.isContentBearingElement(emptySpacer), false);
  assert.equal(engine.isContentBearingElement(hiddenBadge), false);
  assert.equal(engine.isContentBearingElement(floatingOverlay), false);
  assert.equal(engine.isContentBearingElement(modelTrigger), true);

  const gap = engine.computeFreeGap({
    containerRect,
    leftSiblings: [modelTrigger, emptySpacer, hiddenBadge, floatingOverlay],
    rightControls,
  });

  // Spacer, hidden node, and absolute overlay must NOT eat the 260px free gap!
  assert.equal(gap.leftEdge, 178);
  assert.equal(gap.rightEdge, 454);
  assert.equal(gap.freeGapPx, 260);
  assert.equal(gap.leftCount, 1);

  const tier = engine.chooseLayoutTier({
    freeGapPx: gap.freeGapPx,
    tierWidths: TIER_WIDTHS,
    currentTier: 'full',
  });
  assert.equal(tier, 'full');
});

test('layout-engine: shrink -> compact -> icons-only -> recover immediately to full at SAME rowWidth (no sticky lock-in)', () => {
  // 1. Start full
  let tier = 'full';

  // 2. Shrink narrow to 170px -> downgrades to compact (160 <= 170 < 210)
  tier = engine.chooseLayoutTier({ freeGapPx: 170, tierWidths: TIER_WIDTHS, currentTier: tier });
  assert.equal(tier, 'compact');

  // 3. Shrink further to 105px -> downgrades to icons-only (96 <= 105 < 128)
  tier = engine.chooseLayoutTier({ freeGapPx: 105, tierWidths: TIER_WIDTHS, currentTier: tier });
  assert.equal(tier, 'icons-only');

  // 4. Shrink extremely narrow to 40px -> downgrades to minimal-icon
  tier = engine.chooseLayoutTier({ freeGapPx: 40, tierWidths: TIER_WIDTHS, currentTier: tier });
  assert.equal(tier, 'minimal-icon');

  // 5. Stop button settles at the SAME rowWidth and freeGapPx is 226 (= 210 + 16 hysteresis)
  //    Must upgrade IMMEDIATELY to full without requiring rowWidth to grow!
  tier = engine.chooseLayoutTier({ freeGapPx: 226, tierWidths: TIER_WIDTHS, currentTier: tier });
  assert.equal(tier, 'full');

  // 6. Also verify direct recovery from icons-only -> full at 250px
  tier = engine.chooseLayoutTier({ freeGapPx: 250, tierWidths: TIER_WIDTHS, currentTier: 'icons-only' });
  assert.equal(tier, 'full');
});

test('layout-engine: hysteresis stability inside 16px deadband prevents flicker', () => {
  // Start at full (210px), drop just below to 205px -> downgrades to compact (160px)
  let tier = engine.chooseLayoutTier({ freeGapPx: 205, tierWidths: TIER_WIDTHS, currentTier: 'full' });
  assert.equal(tier, 'compact');

  // Oscillate inside the 16px deadband [210, 225]: must stay compact (NO flicker!)
  for (const gap of [210, 215, 220, 225]) {
    tier = engine.chooseLayoutTier({ freeGapPx: gap, tierWidths: TIER_WIDTHS, currentTier: tier });
    assert.equal(tier, 'compact', `expected compact inside deadband at ${gap}px`);
  }

  // Cross 210 + 16 = 226px -> upgrades cleanly to full
  tier = engine.chooseLayoutTier({ freeGapPx: 226, tierWidths: TIER_WIDTHS, currentTier: tier });
  assert.equal(tier, 'full');
});

test('layout-engine: streaming & hydration guard prevents transient empty polls from forcing icons-only', () => {
  // Initial unhydrated empty load -> allowed to be emptyCompact
  assert.equal(
    engine.resolveEffectiveEmptyCompact({ hasTelemetry: false, hydrated: false, isRunning: false, conversationChanged: false }),
    true,
  );

  // Hydrated session receives a transient empty poll -> MUST stay false (never collapse!)
  assert.equal(
    engine.resolveEffectiveEmptyCompact({ hasTelemetry: false, hydrated: true, isRunning: false, conversationChanged: false }),
    false,
  );

  // Unhydrated but actively running/streaming -> MUST stay false (never collapse!)
  assert.equal(
    engine.resolveEffectiveEmptyCompact({ hasTelemetry: false, hydrated: false, isRunning: true, conversationChanged: false }),
    false,
  );

  // Conversation switch with no telemetry yet -> resets cleanly to true
  assert.equal(
    engine.resolveEffectiveEmptyCompact({ hasTelemetry: false, hydrated: true, isRunning: false, conversationChanged: true }),
    true,
  );

  // Conversation switch that already has telemetry -> false
  assert.equal(
    engine.resolveEffectiveEmptyCompact({ hasTelemetry: true, hydrated: false, isRunning: false, conversationChanged: true }),
    false,
  );
});

test('layout-engine: weekly single-ring invariant & fork default bar order', () => {
  // Weekly mode MUST ALWAYS be single ring even when both 5h and weekly quotas exist
  assert.equal(
    engine.resolveQuotaRingMode({ quotaDisplay: 'weekly', hasFiveHour: true, hasWeekly: true }),
    'single',
  );
  assert.equal(
    engine.resolveQuotaRingMode({ quotaDisplay: 'weekly', hasFiveHour: true, hasWeekly: false }),
    'single',
  );

  // Non-weekly modes allow dual ring when both 5h and weekly exist, single otherwise
  assert.equal(
    engine.resolveQuotaRingMode({ quotaDisplay: 'both', hasFiveHour: true, hasWeekly: true }),
    'dual',
  );
  assert.equal(
    engine.resolveQuotaRingMode({ quotaDisplay: 'auto', hasFiveHour: true, hasWeekly: false }),
    'single',
  );

  // Fork default bar order
  assert.deepEqual(engine.FORK_DEFAULT_BAR_ORDER, ['speed', 'context', 'cache', 'quota']);

  // Direct overlap check
  assert.equal(engine.checkBarOverlap({ barRect: { left: 180, right: 440, width: 260, height: 26 }, rightEdge: 454, marginPx: 4 }), false);
  assert.equal(engine.checkBarOverlap({ barRect: { left: 180, right: 452, width: 272, height: 26 }, rightEdge: 454, marginPx: 4 }), true);
});

test('host assets: CSS preserves pill aesthetics & weekly single-ring without chat bloat, sidebar-shell is thin', () => {
  const css = readFileSync(join(ROOT, 'host', 'inline-bar.css'), 'utf8');
  assert.ok(css.includes('height: 26px'), 'pill bar height 26px preserved');
  assert.ok(css.includes('border-radius: 999px'), 'pill border-radius 999px preserved');
  assert.ok(css.includes('height: 10px'), '1px x 10px vertical chip dividers preserved');
  assert.ok(css.includes('16%'), '16% foreground opacity divider preserved');
  assert.ok(css.includes('[data-ring-mode="single"] .ring-dual'), 'weekly single-ring CSS rule present');
  assert.ok(!css.includes('composer-glow') && !css.includes('quota-halo') && !css.includes('message-bubble'), 'zero chat visual bloat');

  const sidebarSrc = readFileSync(join(ROOT, 'host', 'sidebar-shell.js'), 'utf8');
  const sidebarLines = sidebarSrc.split(/\r?\n/).length;
  assert.ok(sidebarLines <= 320, `sidebar-shell.js should be thin (~200-300 lines), got ${sidebarLines}`);
  assert.ok(sidebarSrc.includes('sidebar-nav-item-agy-powerdashboard'), 'sidebar nav testid present');
  assert.ok(sidebarSrc.includes('__apdSidebarShell'), 'exposes __apdSidebarShell');
  assert.ok(!sidebarSrc.includes('eval(') && !sidebarSrc.includes('new Function'), 'CSP safe');

  const barSrc = readFileSync(join(ROOT, 'host', 'inline-bar.js'), 'utf8');
  assert.ok(barSrc.includes('data-apd-bar'), 'isolated data-apd-bar namespace');
  assert.ok(barSrc.includes('__apdSidebarShell'), 'wires card buttons to __apdSidebarShell.open');
  assert.ok(barSrc.includes('dubiasContextShortcut'), 'supports optional Dubias shortcut in context card');
  assert.ok(!barSrc.includes('eval(') && !barSrc.includes('new Function'), 'CSP safe');
});
