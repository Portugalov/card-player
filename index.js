// index.js
import React, { useState, useEffect, useRef } from 'react';
import {
  Text,
  View,
  Image,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  Platform,
  Dimensions,
  ScrollView
} from 'react-native';

import MaterialIcons from 'react-native-vector-icons/MaterialIcons';

const isWeb = Platform.OS === 'web';

// ===============================
// Debug / Trace Logging (Stage 1)
// Enable on Web: window.__CARDPLAYER_DEBUG__ = true
// ===============================
const CP_DEBUG_DEFAULT = false;
const cpIsDebug = () => {
  try {
    return (typeof window !== 'undefined' && window && window.__CARDPLAYER_DEBUG__ === true) || CP_DEBUG_DEFAULT;
  } catch (e) {
    return CP_DEBUG_DEFAULT;
  }
};
const cpLog = (...args) => {
  if (!cpIsDebug()) return;
  try {
    // eslint-disable-next-line no-console
    console.log('[CardPlayer]', ...args);
  } catch (e) {}
};
const cpWarn = (...args) => {
  if (!cpIsDebug()) return;
  try {
    // eslint-disable-next-line no-console
    console.warn('[CardPlayer]', ...args);
  } catch (e) {}
};


// Shared Web Audio (singleton) to allow seamless playback across screens (Web/PWA only)
const getSharedWebAudio = () => {
  if (!isWeb) return null;
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    if (window.__CARDPLAYER_SHARED_AUDIO__ && window.__CARDPLAYER_SHARED_AUDIO__.tagName === 'AUDIO') {
      return window.__CARDPLAYER_SHARED_AUDIO__;
    }
    const a = document.createElement('audio');
    a.setAttribute('preload', 'metadata');
    a.setAttribute('playsinline', '');
    a.autoplay = false;
    a.style.display = 'none';
    document.body.appendChild(a);
    window.__CARDPLAYER_SHARED_AUDIO__ = a;
    return a;
  } catch (e) {
    return null;
  }
};

const getSharedNowPlaying = () => {
  try {
    if (typeof window === 'undefined') return null;
    return window.__CARDPLAYER_NOWPLAYING__ || null;
  } catch (e) {
    return null;
  }
};

const setSharedNowPlaying = (payload) => {
  try {
    if (typeof window === 'undefined') return;
    window.__CARDPLAYER_NOWPLAYING__ = payload || null;
  } catch (e) {}
};


// Normalize a track URL for "same logical track" comparison on Web.
// We ignore query/hash so signed URLs or cache-busters don't cause track resets.
const canonicalTrackKeyWeb = (u) => {
  try {
    if (!u) return '';
    const href = new URL(String(u), typeof window !== 'undefined' ? window.location.href : 'http://localhost').href;
    const url = new URL(href);
    return `${url.origin}${url.pathname}`;
  } catch (e) {
    try {
      const s = String(u || '');
      const q = s.split('#')[0].split('?')[0];
      return q;
    } catch (e2) {
      return '';
    }
  }
};
// Disable all existing logs; keep only [EXIT_PAUSE]
const _cpConsole = {
  log: () => {},
  warn: () => {},
  error: () => {},
  info: () => {},
  debug: () => {},
  group: () => {},
  groupCollapsed: () => {},
  groupEnd: () => {},
};
let sequentialIndex = 0;

const seededRandom = (seed) => {
  const s = (Number(seed) || 0) >>> 0;
  const x = (s * 1664525 + 1013904223) >>> 0;
  return x / 4294967296;
};

const triggerAdaloAction = async (action) => {
  try {
    if (!action) return;
    if (typeof action === 'function') {
      return await action();
    }
    if (typeof action.trigger === 'function') {
      return await action.trigger();
    }
  } catch (e) {
    _cpConsole.warn('[ACTION] trigger error', e);
  }
};


// Neumorphism base
const NEO_BG = '##EEF2F7';
const NEO_SHADOW_WEB =
  '10px 12px 22px rgba(17,24,39,0.16), -10px -12px 22px rgba(255,255,255,0.90)';

// A tiny silent WAV fallback (so the player always has something valid)
// You can override via prop fallbackAudioBase64 in Adalo editor.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';



// =========================
// Equalizer (SIMULATED) CONFIG
// =========================
// Shared default presets (one JSON/object for the whole component).
// The animation is simulated, but can be "smart-bound" to the track time (no real FFT).
const EQUALIZER_DEFAULTS = {
  enabled: true,
  smartBind: true,
  debug: false,
  bars: 12,
  barWidth: 4,
  barGap: 3,
  maxHeight: 32,
  minHeight: 6,
  opacity: 85, // %
  barColor: '#FFFFFF',
  updateMs: 110,
  bottomOffset: 10,
  cornerRadius: 2,
  // Motion/shape (simulated)
  inertiaLerp: 0.18,          // 0.12–0.25 feels good
  stereoSymmetry: true,       // mirror bars around center
  hillProfile: true,          // "горка" в центре
  hillK: 2.0,                 // exp(-k*x^2), higher = narrower peak
  beatEnvelope: false,        // fake "бит" without audio analysis
  bpmLike: null,              // number or null (derive from seed)
  beatAttackMs: 30,          // envelope attack on each beat
  beatDecayMs: 260,          // envelope decay after beat
  beatStrength: 0.55,        // 0..1 how much beat influences bars
  beatAccentEvery: 4,        // accent every N beats (1 = every beat)
  beatAccentBoost: 0.25,     // extra strength on accented beats
  beatJitter: 0.10,          // randomize beat strength slightly (0..0.3)
  // Peak hold
  peakHold: false,
  peakFallPerSec: 0.6,        // fraction of maxHeight per second
  // Play/Pause envelope
  playRampMs: 320,
  pauseDecayMs: 200,
  // Subtle parallax
  parallax: 0.12              // 0..0.35
};

// Fast deterministic hash -> int (for stable per-track animation seed)
const hashStringToInt = (str) => {
  try {
    const s = String(str ?? '');
    let h = 2166136261; // FNV-1a
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  } catch (e) {
    return 1;
  }
};

const normalizeAudioInputToDataUri = (value) => {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return '';

  // Full URL or full data URI already
  if (/^https?:\/\//i.test(v)) return v;
  if (/^data:audio\//i.test(v)) return v;

  // If it looks like a filename/hash with an extension (e.g. *.mp3, *.wav),
  // it's NOT base64. We'll resolve it as an Adalo upload URL elsewhere.
  if (/\.[a-z0-9]{2,6}(?:$|\?)/i.test(v)) return '';

  // Heuristic: raw base64 is usually long and contains only base64 chars
  const looksLikeBase64 = /^[A-Za-z0-9+/=\s]+$/.test(v) && v.replace(/\s+/g, '').length >= 80;
  if (!looksLikeBase64) return '';

  // Raw base64 provided -> assume audio/mpeg (mp3)
  // (If you use wav/ogg, paste full data:audio/...;base64,...)
  return `data:audio/mpeg;base64,${v.replace(/\s+/g, '')}`;
};

// Extract URL from Adalo File/Image field (can be string or object with { url })
const extractUrlFromAdaloFileField = (field) => {
  if (!field) return '';
  if (typeof field === 'string') return field.trim();
  if (typeof field === 'object') {
    if (typeof field.url === 'string') return field.url.trim();
    if (typeof field.uri === 'string') return field.uri.trim();
  }
  return '';
};

// Mobile apps often block plain HTTP media. Prefer HTTPS when possible.
const preferHttpsUrl = (maybeUrl) => {
  const u = typeof maybeUrl === 'string' ? maybeUrl.trim() : '';
  if (!u) return '';
  if (/^http:\/\//i.test(u)) return u.replace(/^http:\/\//i, 'https://');
  return u;
};

// Adalo File/Image fields often return only a filename/hash (not a full URL).
// For Adalo uploads, prefix with Imgix base URL when missing protocol.
const resolveAdaloUploadsUrl = (maybeUrl) => {
  const u = typeof maybeUrl === 'string' ? maybeUrl.trim() : '';
  if (!u) return '';
  if (/^data:audio\//i.test(u)) return u;
  if (/^https?:\/\//i.test(u)) return u;

  const base = 'https://adalo-uploads.imgix.net/';
  const cleaned = u
    .replace(/^https?:\/\/adalo-uploads\.imgix\.net\//i, '')
    .replace(/^\/+/, '');
  return base + cleaned;
};

// SAFE: editor Adalo sometimes returns null on first tick
const getSafeWindowDims = () => {
  try {
    const w = Dimensions?.get?.('window');
    if (w && typeof w.width === 'number' && typeof w.height === 'number') return w;
  } catch (e) {}
  return { width: 375, height: 667 };
};

const parsePercentage = (value, total) => {
  if (typeof value === 'string' && value.trim().endsWith('%')) {
    const num = parseFloat(value);
    return (num / 100) * total;
  }
  return value;
};

// Normalize Adalo list to array of records
const normalizeList = (input) => {
  if (Array.isArray(input)) return input;

  if (typeof input === 'string') {
    const s = input.trim();
    if (!s) return [];
    try {
      const parsed = JSON.parse(s);
      return normalizeList(parsed);
    } catch (e) {
      return [];
    }
  }

  if (!input || typeof input !== 'object') return [];

  if (Array.isArray(input.items)) return input.items;
  if (Array.isArray(input.data)) return input.data;
  if (Array.isArray(input.records)) return input.records;
  if (Array.isArray(input.results)) return input.results;
  if (Array.isArray(input.list)) return input.list;

  if (input._meta && Array.isArray(input._meta.items)) return input._meta.items;

  return [];
};

// Safe preview without crashes
const safePreview = (obj, maxLen = 700) => {
  try {
    const s = JSON.stringify(
      obj,
      (k, v) => (typeof v === 'function' ? '[Function]' : v),
      2
    );
    return s.length > maxLen ? s.slice(0, maxLen) + ' ...(trimmed)' : s;
  } catch (e) {
    return String(obj);
  }
};

// =========================
// DEBUG: log ALL values by ALL keys of the picked record
// ============
// UI helpers
// ============
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const formatTime = (secs) => {
  const s = Number.isFinite(secs) ? Math.max(0, Math.floor(secs)) : 0;
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
};

const CardPlayer = ({
  itemBox,
  equalizer,
  clickActions,
  listOfDataSource,
  startItemId = '',
  // Component Data outputs (Magic Text)
  outTrackId,
  outTime,
  outPaused,
  countdownTime,
  active,
  URLname = '',
  KeysBD,
  fallbackAudioBase64 = '',

  // Settings groups
  RunningLine,
  SettingsPicture,
  Layout,

  // IVR_Root marquee
  marqueeAlwaysRun: marqueeAlwaysRunLegacy = true,
  marqueeSpeed: marqueeSpeedLegacy = 60,

  // Shared player across screens (Web/PWA): keeps the same Audio instance
  sharedWebPlayer = true,

  // Pause on screen exit (OFF => pause, ON => keep playing)
  pauseOnScreenExit = true,

  // Editor preview
  previewMode = 'values',

  // Picture controls
  showPicture: showPictureLegacy = true,
  picturePosition: picturePositionLegacy = 'top',
  pictureWidth: pictureWidthLegacy = 220,
  pictureHeight: pictureHeightLegacy = 220,
  pictureRadius: pictureRadiusLegacy = 16,
  pictureKey = '',
  pictureKey2 = '',
  viewMode = 'big',
  playerButtonOptions,
  progressBar,
  progressBarOptions,
  ...legacyFlatProps
}) => {
  const { width: screenWidth, height: screenHeight } = getSafeWindowDims();
  const safeProgressBar = progressBar || {};
  const safeProgressBarLegacy = progressBarOptions || {};
  const safeProgressBarOptions = {
    ...safeProgressBarLegacy,
    ...safeProgressBar,
  };
  const safePlayerButtonOptions = playerButtonOptions || {};
  const mergedButtonStyleOptions = {
    ...safePlayerButtonOptions,
  };

  const mainButtonDefaults = {
    text: 'Click Me',
    textColor: '#FFFFFF',
    textSize: 16,
    fontWeight: 'bold',
    backgroundColor: '#007BFF',
    buttonWidth: 160,
    buttonHeight: 45,
  };


  // Independent axes normalizers
  const normalizeViewModeInput = (value) => {
    const v = String(value ?? '').trim().toLowerCase();
    if (['small', 'compact', 'small (compact)', 'small/compact'].includes(v)) return 'small';
    return 'big';
  };

  const normalizeThemeSizeInput = (value) => {
    const v = String(value ?? '').trim().toLowerCase();

    // Canonical
    if (v === 'slim') return 'slim';
    if (v === 'small') return 'small';

    // Legacy aliases (back-compat)
    if (['big', 'large', 'normal', 'default', 'full'].includes(v)) return 'small';

    return 'small';
  };
  const safeItemBox = itemBox || {};
  const safeKeysBD = KeysBD || {};
  const safeEqualizer = equalizer || {};
  // Back-compat: Adalo editor may expose the toggle as "eqEnabled".
  // Internally we also accept the legacy key "enabled".
  const safeEqualizerNormalized = (() => {
    const e = safeEqualizer && typeof safeEqualizer === 'object' ? { ...safeEqualizer } : {};
    if (typeof e.eqEnabled === 'boolean' && typeof e.enabled !== 'boolean') e.enabled = e.eqEnabled;
    return e;
  })();

  // ======================
  // Settings groups (RunningLine + SettingsPicture)
  // NOTE: keep legacy top-level props as fallback for backward compatibility.
  // ======================
  const safeRunningLine = RunningLine && typeof RunningLine === 'object' ? RunningLine : {};
  const marqueeAlwaysRun =
    typeof safeRunningLine.marqueeAlwaysRun === 'boolean'
      ? safeRunningLine.marqueeAlwaysRun
      : typeof marqueeAlwaysRunLegacy === 'boolean'
      ? marqueeAlwaysRunLegacy
      : true;
  const marqueeSpeed = (() => {
    const n = Number(safeRunningLine.marqueeSpeed ?? marqueeSpeedLegacy);
    return Number.isFinite(n) ? n : 60;
  })();
  const runningLineTextColor =
    typeof safeRunningLine.textColor === 'string' && safeRunningLine.textColor.trim()
      ? safeRunningLine.textColor.trim()
      : '#263238';
  const runningLineBackgroundColor =
    typeof safeRunningLine.backgroundColor === 'string' && safeRunningLine.backgroundColor.trim()
      ? safeRunningLine.backgroundColor.trim()
      : 'rgba(255,255,255,0.55)';
  const runningLineRadius = (() => {
    const n = Number(safeRunningLine.runningLineRadius ?? legacyFlatProps.runningLineRadius ?? 12);
    return Number.isFinite(n) ? n : 12;
  })();

  const marqueeStopSeconds = (() => {
    const n = Number(safeRunningLine.Stop ?? safeRunningLine.stop ?? legacyFlatProps.Stop ?? legacyFlatProps.stop ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  })();
const safeSettingsPicture = SettingsPicture && typeof SettingsPicture === 'object' ? SettingsPicture : {};
  const showPicture =
    typeof safeSettingsPicture.showPicture === 'boolean'
      ? safeSettingsPicture.showPicture
      : typeof showPictureLegacy === 'boolean'
      ? showPictureLegacy
      : true;
  const picturePosition = String(safeSettingsPicture.picturePosition ?? picturePositionLegacy ?? 'top');
  const pictureWidth = (() => {
    const n = Number(safeSettingsPicture.pictureWidth ?? pictureWidthLegacy);
    return Number.isFinite(n) ? n : 220;
  })();
  const pictureHeight = (() => {
    const n = Number(safeSettingsPicture.pictureHeight ?? pictureHeightLegacy);
    return Number.isFinite(n) ? n : 220;
  })();
  const pictureRadius = (() => {
    const n = Number(safeSettingsPicture.pictureRadius ?? pictureRadiusLegacy);
    return Number.isFinite(n) ? n : 16;
  })()

  // Picture Position (top/middle/bottom) -> vertical alignment inside the stage area
  const pictureStageJustify = (() => {
    const p = String(picturePosition || 'top').trim().toLowerCase();
    if (p === 'bottom') return 'flex-end';
    if (p === 'middle') return 'center';
    return 'flex-start';
  })();
;

  // ======================
  // Layout Engine (Phase 1)
  // Keep all visual/color props intact. Geometry only.
  // New group: Layout (with legacy fallbacks to itemBox)
  // ======================
  // Layout group can arrive either as nested childComponent object (Layout/layout)
  // or flattened top-level props in some Adalo editor/runtime contexts.
  const safeLayoutNestedA = Layout && typeof Layout === 'object' ? Layout : null;
  const safeLayoutNestedB =
    legacyFlatProps && legacyFlatProps.layout && typeof legacyFlatProps.layout === 'object'
      ? legacyFlatProps.layout
      : null;
  const safeLayoutNestedC =
    legacyFlatProps && legacyFlatProps.Layout && typeof legacyFlatProps.Layout === 'object'
      ? legacyFlatProps.Layout
      : null;
  const safeLayout = safeLayoutNestedA || safeLayoutNestedB || safeLayoutNestedC || {};

  const normalizeLayoutModeInput = (value) => {
    const v = String(value ?? '').trim().toLowerCase();
    if (['fit', 'fit_to_design', 'fit-to-design', 'fittodesign', 'design'].includes(v)) return 'fit';
    if (['custom', 'box', 'custombox', 'custom-box'].includes(v)) return 'custom';
    return 'fill';
  };

  const layoutMode = normalizeLayoutModeInput(safeLayout.layoutMode ?? legacyFlatProps.layoutMode);

  const toFinitePositive = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  const toFiniteNumber = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };

  const layoutDesignWidth = toFinitePositive(safeLayout.designWidth ?? legacyFlatProps.designWidth, 390);
  const layoutDesignHeight = toFinitePositive(safeLayout.designHeight ?? legacyFlatProps.designHeight, 700);
  const layoutBoxWidth = toFinitePositive(safeLayout.boxWidth ?? legacyFlatProps.boxWidth, layoutDesignWidth);
  const layoutBoxHeight = toFinitePositive(safeLayout.boxHeight ?? legacyFlatProps.boxHeight, layoutDesignHeight);

  const layoutPictureOffsetY = toFiniteNumber(safeLayout.pictureOffsetY ?? legacyFlatProps.pictureOffsetY, 0);

  const layoutTextOffsetY = toFiniteNumber(safeLayout.textOffsetY ?? legacyFlatProps.textOffsetY, 0);

  const layoutCapsuleOffsetY = toFiniteNumber(safeLayout.capsuleOffsetY ?? legacyFlatProps.capsuleOffsetY, 0);

  const rawLayoutCapsuleWidth = Number(safeLayout.capsuleWidth ?? legacyFlatProps.capsuleWidth);
  const layoutCapsuleWidth =
    Number.isFinite(rawLayoutCapsuleWidth) && rawLayoutCapsuleWidth > 0
      ? rawLayoutCapsuleWidth
      : null;

  const [frameRootMeasured, setFrameRootMeasured] = useState({ width: 0, height: 0 });

  const onFrameRootLayout = (e) => {
    const w = Number(e?.nativeEvent?.layout?.width) || 0;
    const h = Number(e?.nativeEvent?.layout?.height) || 0;
    if (w <= 0 && h <= 0) return;
    setFrameRootMeasured((prev) => {
      const pw = Number(prev?.width) || 0;
      const ph = Number(prev?.height) || 0;
      if (Math.abs(pw - w) < 0.5 && Math.abs(ph - h) < 0.5) return prev;
      return { width: w, height: h };
    });
  };

  // In runner Web active can be false even when visible
  const resolvedActive = isWeb && active === false ? true : active !== false;

// ==========================
// DEBUG/TRACE (Stage 1)
// ==========================
const cpInstanceIdRef = useRef(null);
if (cpInstanceIdRef.current == null) {
  cpInstanceIdRef.current = `cp_${Math.random().toString(36).slice(2, 8)}_${Date.now().toString(36)}`;
}

const __cpMark = (tag, payload) => {
  if (!cpIsDebug()) return;
  const t =
    typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
      ? performance.now().toFixed(1)
      : String(Date.now());
  try {
    // eslint-disable-next-line no-console
    console.log(`[CP][${cpInstanceIdRef.current}][${t}] ${tag}`, payload != null ? payload : '');
  } catch (e) {
    // ignore
  }
};

useEffect(() => {
  __cpMark('mount', { isWeb, sharedWebPlayer, resolvedActive });
  return () => {
    __cpMark('unmount', { isWeb, sharedWebPlayer, resolvedActive });
  };
  }, [isWeb, sharedWebPlayer, resolvedActive]);

  // ==========================
  // Adalo Web context detection
  // ==========================
  // In Adalo editor iframes, window.location can be "about:blank".
  // In Adalo runtime previews, URLs can include "runtime-dev".
  // We want:
  // - Editor UI: show debug/keys placeholders
  // - Runtime (including runtime-dev): NO debug text; only real UI
  const adaloWebContext = (() => {
    if (!isWeb) {
      return { href: '', referrer: '', parentHref: '', isRuntimeDev: false, isEditorUI: false };
    }
    let href = '';
    let referrer = '';
    let parentHref = '';
    try {
      href = String(window?.location?.href || '');
    } catch (e) {}
    try {
      referrer = String(document?.referrer || '');
    } catch (e) {}
    try {
      parentHref = String(window?.parent?.location?.href || '');
    } catch (e) {}

    const hay = `${href}\n${referrer}\n${parentHref}`;
    const isRuntimeDev = /runtime-dev/i.test(hay);
    // Editor UI detection: intentionally EXCLUDES runtime-dev
    const isEditorUI = /foundry|editor-dev|\/libraries\//i.test(hay);

    return { href, referrer, parentHref, isRuntimeDev, isEditorUI };
  })();

  // Visibility fix for Web: keep layout visible.
  // (Not an editor flag — just a web/runner stability flag.)
  const isEditorLike = isWeb;

  // True ONLY inside Adalo Editor UI.
  const isAdaloEditor = adaloWebContext.isEditorUI;

  // Local pick mode
  const [playMode, setPlayMode] = useState('repeatAll'); // 'random' | 'sequential'

  // UI view switcher (same screen): small = compact layout, big = full layout
  // - Initialized from manifest prop `viewMode`
  // - Can be toggled inside the component (tap capsule / collapse button)
  const [uiViewMode, setUiViewMode] = useState(() => {
    const rawVm = String(viewMode ?? '').trim();
    if (rawVm) return normalizeViewModeInput(rawVm);

    // If viewMode isn't provided, infer initial layout from themeSize (legacy behavior),
    // but do NOT lock the layout to themeSize after mount.
    const inferredThemeSize = normalizeThemeSizeInput(
      playerButtonOptions?.themeSize ?? legacyFlatProps?.themeSize ?? 'small'
    );
    return inferredThemeSize === 'slim' ? 'small' : 'big';
  });
  useEffect(() => {
    // If user controls viewMode from Adalo (Magic Text), keep in sync.
    setUiViewMode(normalizeViewModeInput(viewMode));
  }, [viewMode]);

  const goBigView = () => setUiViewMode('big');
  const goSmallView = () => setUiViewMode('small');


  // Content toggle (BIG view): picture-only vs text-only (default: picture-only)
  const [isPictureOnly, setIsPictureOnly] = useState(() => !!showPicture);
  const togglePictureTextMode = () => setIsPictureOnly((v) => !v);

  // Refs for latest mode inside intervals
  const playModeRef = useRef(playMode);
  useEffect(() => {
    playModeRef.current = playMode;
    _cpConsole.log(`[MODE] playMode changed -> ${playMode}`);
  }, [playMode]);

  const togglePlayMode = () => {
  setPlayMode(prev => {
    const modes = ["repeatAll", "repeatOne", "shuffle"];
    const i = modes.indexOf(prev);
    return modes[(i + 1) % modes.length];
  });
};

  // Hover/press state for mode button
  const [isHover, setIsHover] = useState(false);
  const [isPressed, setIsPressed] = useState(false);

  const normalizedList = normalizeList(listOfDataSource);

  // Warn only if empty stays empty
  const emptyWarnTimerRef = useRef(null);
  useEffect(() => {
    if (emptyWarnTimerRef.current) {
      clearTimeout(emptyWarnTimerRef.current);
      emptyWarnTimerRef.current = null;
    }

    if (!normalizedList || normalizedList.length === 0) {
      emptyWarnTimerRef.current = setTimeout(() => {
        const now = normalizeList(listOfDataSource);
        if (!now || now.length === 0) {
          _cpConsole.warn('[WARN] listOfDataSource empty (stable 400ms)', now);
        }
      }, 400);
    }

    return () => {
      if (emptyWarnTimerRef.current) {
        clearTimeout(emptyWarnTimerRef.current);
        emptyWarnTimerRef.current = null;
      }
    };
  }, [listOfDataSource, normalizedList?.length]);

  // One-time-ish debug signature
  const debugOnceRef = useRef({ lastSig: '' });
  useEffect(() => {
    const rawType = Array.isArray(listOfDataSource) ? 'array' : typeof listOfDataSource;
    const rawKeys =
      listOfDataSource && typeof listOfDataSource === 'object' && !Array.isArray(listOfDataSource)
        ? Object.keys(listOfDataSource)
        : [];
    const sig = `${rawType}|${rawKeys.join(',')}|len:${
      Array.isArray(listOfDataSource) ? listOfDataSource.length : 'na'
    }|norm:${normalizedList.length}|active:${String(active)}`;

    if (debugOnceRef.current.lastSig !== sig) {
      debugOnceRef.current.lastSig = sig;

      _cpConsole.log('[PROPS] raw type:', rawType);
      if (rawKeys.length) _cpConsole.log('[PROPS] raw keys:', rawKeys);
      _cpConsole.log('[PROPS] active(raw):', active, '=> resolvedActive:', resolvedActive);

      if (Array.isArray(listOfDataSource)) {
        _cpConsole.log('[PROPS] listOfDataSource raw length:', listOfDataSource.length);
      } else {
        _cpConsole.log('[PROPS] listOfDataSource raw preview:\n', safePreview(listOfDataSource));
      }

      _cpConsole.log('[PROPS] normalized length:', normalizedList.length);
      if (normalizedList.length > 0) {
        _cpConsole.log('[PROPS] normalized[0] preview:\n', safePreview(normalizedList[0]));
      }
    }
  }, [listOfDataSource, normalizedList.length, active, resolvedActive]);

  const [selectedItem, setSelectedItem] = useState(null);
  const [timeLeft, setTimeLeft] = useState(Number(countdownTime) || 10);
  const [isFirstLoad, setIsFirstLoad] = useState(true);

  const timerRef = useRef(null);
  const audioRef = useRef(null);

  // Stage 1 trace: observe shared Web audio element snapshot per instance
  useEffect(() => {
    if (!isWeb || !sharedWebPlayer) return;
    try {
      const a = audioRef && audioRef.current ? audioRef.current : null;
      __cpMark('WEB_AUDIO_SNAPSHOT', {
        hasAudio: !!a,
        src: a ? (a.currentSrc || a.src || null) : null,
        currentTime: a && typeof a.currentTime === 'number' ? a.currentTime : null,
        paused: a ? !!a.paused : null,
        readyState: a ? a.readyState : null,
      });
    } catch (e) {
      __cpMark('WEB_AUDIO_SNAPSHOT_ERR', { message: String(e && e.message ? e.message : e) });
    }
  }, [isWeb, sharedWebPlayer]);


  // Web: optionally use a shared singleton <audio> so playback continues seamlessly across screens
  if (isWeb && sharedWebPlayer) {
    const shared = getSharedWebAudio();
    if (shared && audioRef.current !== shared) {
      audioRef.current = shared;
    }
  }

  // =========================
  // Pause on navigation away (Web SPA): OFF => pause, ON => keep playing
  // =========================
  useEffect(() => {
    if (!isWeb) return;

    const getSwitch = () => (pauseOnScreenExit ? 'ON' : 'OFF');

    // Owner token: only the latest mounted instance should be allowed to pause the shared web audio.
    const ownerToken = `cp_${Math.random().toString(16).slice(2)}_${Date.now()}`;
    if (sharedWebPlayer) {
      try {
        window.__CARDPLAYER_SHARED_OWNER__ = ownerToken;
      } catch (e) {}
    }

    const attemptPause = (reason) => {
      // Inverted semantics (as requested):
      // OFF (false) => pause on exit
      // ON (true)  => do nothing
      if (pauseOnScreenExit !== false) return;

      try {
        // In shared mode, avoid pausing from a stale screen instance.
        if (sharedWebPlayer) {
          try {
            if (window.__CARDPLAYER_SHARED_OWNER__ && window.__CARDPLAYER_SHARED_OWNER__ !== ownerToken) {
              return;
            }
          } catch (e) {}
        }

        // stop timer (safe on all platforms, but we are in web branch)
        pauseTimer(`exit:${reason}`);

        const a = audioRef.current;
        const wasPlaying = !!(a && typeof a.paused === 'boolean' && !a.paused && !a.ended);

        if (a && wasPlaying && typeof a.pause === 'function') {
          a.pause();
        }

        const nowPaused = a && typeof a.paused === 'boolean' ? a.paused : 'na';
        const href = typeof window !== 'undefined' && window.location ? window.location.href : '';
        console.log(
          `[EXIT_PAUSE] reason=${reason} switch=${getSwitch()} wasPlaying=${wasPlaying} nowPaused=${nowPaused} href=${href}`
        );
      } catch (e) {
        const href = typeof window !== 'undefined' && window.location ? window.location.href : '';
        console.log(`[EXIT_PAUSE] reason=${reason} switch=${getSwitch()} error=1 href=${href}`);
      }
    };

    // Emit a custom event on SPA route changes
    const emitLocationChange = () => {
      try {
        window.dispatchEvent(new Event('locationchange'));
      } catch (e) {
        // no-op
      }
    };

    // Patch history only once per mount
    const historyRef = window.history;
    const origPushState = historyRef && historyRef.pushState ? historyRef.pushState.bind(historyRef) : null;
    const origReplaceState = historyRef && historyRef.replaceState ? historyRef.replaceState.bind(historyRef) : null;

    if (origPushState) {
      historyRef.pushState = (...args) => {
        const ret = origPushState(...args);
        emitLocationChange();
        return ret;
      };
    }
    if (origReplaceState) {
      historyRef.replaceState = (...args) => {
        const ret = origReplaceState(...args);
        emitLocationChange();
        return ret;
      };
    }

    const onLocation = () => attemptPause('locationchange');
    const onPop = () => attemptPause('popstate');
    const onHash = () => attemptPause('hashchange');
    const onPageHide = () => attemptPause('pagehide');
    const onBeforeUnload = () => attemptPause('beforeunload');
    const onVisibility = () => {
      // In shared web mode we never pause on visibility changes (PWA/tab switching causes "jerks").
      if (sharedWebPlayer) return;
      if (document && document.visibilityState === 'hidden') attemptPause('visibility:hidden');
    };

    window.addEventListener('locationchange', onLocation);
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibility);

    // Also pause on component unmount (covers cases where Adalo does unmount)
    return () => {
      // restore history
      try {
        if (origPushState) historyRef.pushState = origPushState;
        if (origReplaceState) historyRef.replaceState = origReplaceState;
      } catch (e) {
        // no-op
      }

      try {
        window.removeEventListener('locationchange', onLocation);
        window.removeEventListener('popstate', onPop);
        window.removeEventListener('hashchange', onHash);
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onBeforeUnload);
        document.removeEventListener('visibilitychange', onVisibility);
      } catch (e) {
        // no-op
      }

      attemptPause('unmount');
    };
  }, [pauseOnScreenExit]);

  // =========================
  // Web: persist the currently playing item id so another screen can rehydrate UI without restarting audio
  // =========================
  const persistNowPlaying = (pickedId) => {
    if (!isWeb || !sharedWebPlayer) return;
    try {
      const a = audioRef.current;
      setSharedNowPlaying({
        pickedId: pickedId || null,
        src: a && typeof a.currentSrc === 'string' && a.currentSrc ? a.currentSrc : a && typeof a.src === 'string' ? a.src : null,
        srcKey: canonicalTrackKeyWeb(a && typeof a.currentSrc === 'string' && a.currentSrc ? a.currentSrc : a && typeof a.src === 'string' ? a.src : null),
        t: a && Number.isFinite(a.currentTime) ? a.currentTime : null,
        paused: a && typeof a.paused === 'boolean' ? a.paused : null,
        ended: a && typeof a.ended === 'boolean' ? a.ended : null,
        at: Date.now(),
      });
    } catch (e) {}
  };

  const rehydrateNowPlaying = () => {
    if (!isWeb || !sharedWebPlayer) return false;
    const saved = getSharedNowPlaying();
    if (!saved || !saved.pickedId) return false;

    const getId = (it) => it?.id ?? it?._meta?.id ?? it?._meta?.record?.id ?? null;

    // If we already have a selection but it's not the saved one, resync UI to the saved item.
    const currentId = getId(selectedItem);
    if (currentId && String(currentId) === String(saved.pickedId)) return true;

    const found = normalizedList.find((it) => String(getId(it) ?? '') === String(saved.pickedId));
    if (found) {
      setSelectedItem(found);
      setIsFirstLoad(false);
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!isWeb || !sharedWebPlayer) return;

    // On cold app start, there may be stale "now playing" data stored while the shared <audio> does not exist anymore.
    // In that case we must NOT rehydrate UI to an old track (the first user action must be a tap on Screen 1).
    let a = null;
    try {
      a = getSharedWebAudio();
    } catch (e) {}
    const hasLiveAudio =
      !!(a && (typeof a.currentSrc === 'string' ? a.currentSrc : a.src) && String((typeof a.currentSrc === 'string' ? a.currentSrc : a.src) || '').trim());

    if (!hasLiveAudio) {
      try {
        setSharedNowPlaying(null);
      } catch (e) {}
      return;
    }

    // On screen transitions within the same session: rehydrate selection from the shared now-playing store
    rehydrateNowPlaying();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWeb, sharedWebPlayer, normalizedList.length]);

  // Rehydrate countdown timer from the shared <audio> position after screen transitions (Web/PWA).
  // Goal: the timer shown above NEXT should represent "remaining playback time (+ pause)" even after navigation.
  const didRehydrateTimerRef = useRef(false);

  const computeRemainingFromAudio = (durSec, currentSec) => {
    const pauseSec = Number(countdownTime) || 10;
    const d = Number.isFinite(durSec) ? durSec : 0;
    const ct = Number.isFinite(currentSec) ? currentSec : 0;
    if (d <= 0) return pauseSec;
    const rem = Math.ceil(Math.max(0, d - Math.max(0, ct)) + pauseSec);
    return rem;
  };

  useEffect(() => {
    if (!isWeb || !sharedWebPlayer) return;
    if (isAdaloEditor) return;
    if (!resolvedActive) return;

    const saved = getSharedNowPlaying();
    if (!saved || !saved.pickedId) return;

    const currentId =
      selectedItem?.id ?? selectedItem?._meta?.id ?? selectedItem?._meta?.record?.id ?? null;
    if (!currentId || String(currentId) !== String(saved.pickedId)) return;

    // Prefer a real duration when available (state may lag right after navigation)
    let dur = Number.isFinite(webDuration) ? webDuration : 0;
    if (dur <= 0) {
      try {
        let a = audioRef.current;
        if (!a) {
          a = getSharedWebAudio();
          if (a && audioRef.current !== a) audioRef.current = a;
        }
        if (a && Number.isFinite(a.duration)) dur = a.duration;
      } catch (e) {}
    }
    if (dur <= 0) return;

    // Prefer live audio position when available (more reliable on fast transitions)
    let ct = Number.isFinite(webCurrentTime) ? webCurrentTime : 0;
    try {
      let a = audioRef.current;
      if (!a) {
        a = getSharedWebAudio();
        if (a && audioRef.current !== a) audioRef.current = a;
      }
      if (a && Number.isFinite(a.currentTime)) ct = a.currentTime;
    } catch (e) {}

    const rem = computeRemainingFromAudio(dur, ct);

    // Apply once on mount / first sync for this screen.
    if (!didRehydrateTimerRef.current) {
      didRehydrateTimerRef.current = true;

      // Keep timer in sync with the shared <audio>.
      let a = audioRef.current;
      if (!a) {
        try {
          a = getSharedWebAudio();
          if (a && audioRef.current !== a) audioRef.current = a;
        } catch (e) {}
      }
      const isPlayingNow = Boolean(a && typeof a.paused === 'boolean' && !a.paused && !a.ended);

      if (isPlayingNow) {
        startTimer(rem, 'rehydrate-screen');
      } else {
        // Paused: show remaining, but do not tick.
        clearTimer();
        isTimerPausedRef.current = true;
        setTimeLeft(rem);
        _cpConsole.log(`[TIMER] rehydrate-screen paused | timeLeft=${rem}`);
      }
    }
  }, [isWeb, sharedWebPlayer, isAdaloEditor, resolvedActive, selectedItem, webDuration, webCurrentTime, countdownTime]);



  // User gesture flag for PWA
  const hasUserGestureRef = useRef(false);

  // Initial pick once list available
  const didInitialPickRef = useRef(false);
  // Start-from-item support (navigation from List screen OR same-screen tap via Text Input)
  // NOTE: Adalo reliably passes Magic Text into "text" props, so we accept an ID (text/number/string).
  // Tip (optional): if you ever want to force-replay the same item, you can write "ID|<anything>" into Text Input.
  // We will parse and use only the first token before separators.
  const normalizeStartItemId = (raw) => {
    if (raw === null || raw === undefined) return { rawStr: '', idStr: '' };

    let s = String(raw);
    const rawStr = s.trim();
    if (!rawStr) return { rawStr: '', idStr: '' };

    // If someone passed JSON like {"id":"123"}, accept it.
    try {
      const j = JSON.parse(rawStr);
      if (j && (j.id !== undefined || j.ID !== undefined)) {
        s = String(j.id !== undefined ? j.id : j.ID);
      } else {
        s = rawStr;
      }
    } catch (e) {
      s = rawStr;
    }

    // Accept "123|nonce", "123 nonce", "123,nonce", etc. Keep only the first token as the actual record id.
    const first = String(s).trim().split(/[\|\s,;]+/)[0];
    const idStr = String(first || '').trim();
    return { rawStr, idStr };
  };

  // Remember the last RAW value too, so a forced replay like "ID|<nonce>" will still trigger.
  // IMPORTANT: "Start From Item (ID)" must be *start-only* (edge-triggered by a tap on Screen 1),
  // not "always enforce this item". When returning from another screen, Adalo will still pass the
  // last Text Input value, so we MUST NOT auto-apply it again on remount.
  // Solution: initialize the "last seen" value from the current prop on first render, so the effect
  // will fire only on subsequent changes (i.e., when the user taps a list item and the Text Input changes).
  const _startInitParsed = normalizeStartItemId(startItemId);
  const didStartItemPickRef = useRef({
    lastId: _startInitParsed.idStr || null,
    lastRaw: _startInitParsed.rawStr || null
  });

  useEffect(() => {
    try {
      const list = normalizedList;
      if (!Array.isArray(list) || list.length === 0) return;

      const raw = startItemId;
      const parsed = normalizeStartItemId(raw);
      if (!parsed.idStr) return;

      const startIdStr = parsed.idStr;
      const rawStr = parsed.rawStr;

      // Dedupe: skip only if BOTH id and raw are the same.
      // This avoids missing updates caused by Text Input timing and also allows "ID|nonce" to force a replay.
      const last = didStartItemPickRef.current || {};
      if (last.lastId === startIdStr && last.lastRaw === rawStr) return;
      didStartItemPickRef.current = { lastId: startIdStr, lastRaw: rawStr };

      _cpConsole.log(`[NAV] startItemId received -> raw="${rawStr}" -> id=${startIdStr}`);

      // Anchor the queue at this item
      const built = buildPlayQueueIds(playModeRef.current, list, startIdStr);
      historyRef.current.ids = built.ids.slice();
      historyRef.current.index = built.index;
      setHistoryUi({ ids: built.ids.slice(), index: built.index });

      // Apply without triggering clickActions (we are just arriving to the screen)
      applyItemByIdNoAction(startIdStr, 'navStart');

      // Prevent the generic initial auto-pick from overriding immediately after
      didInitialPickRef.current = true;
    } catch (e) {
      _cpConsole.warn('[NAV] startItemId apply failed:', e);
    }
  }, [startItemId, normalizedList?.length]);


  // Timer state refs
  const timeLeftRef = useRef(timeLeft);
  useEffect(() => {
    timeLeftRef.current = timeLeft;
  }, [timeLeft]);


  const isTimerPausedRef = useRef(false);

  // Ignore play/pause while swapping src programmatically
  const ignoreAudioSyncEventsRef = useRef(false);

  // Ref to latest handleAction for interval callbacks
  const handleActionRef = useRef(null);

  // ===========
  // Web audio UI state
  // ===========
  const [webIsPlaying, setWebIsPlaying] = useState(false);
  const [webDuration, setWebDuration] = useState(0);
  const [webCurrentTime, setWebCurrentTime] = useState(0);
  const [webIsMuted, setWebIsMuted] = useState(false);
  const [webIsReady, setWebIsReady] = useState(false);

  // ==============
  // Soft UI sync for shared Web audio
  // - When using sharedWebPlayer, the <audio> instance can continue playing while screens change.
  // - This loop keeps UI (progress / play state) smoothly in sync on the "next" screen,
  //   without waiting for the next 'timeupdate' event.
  // ==============
  const webUiRafIdRef = useRef(null);
  const webUiLastCtRef = useRef(0);
  const webUiLastDurRef = useRef(0);

  const stopWebUiSync = () => {
    if (!isWeb) return;
    try {
      const id = webUiRafIdRef.current;
      if (id != null) {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(id);
        }
        if (typeof clearTimeout === 'function') {
          clearTimeout(id);
        }
      }
    } catch (e) {}
    webUiRafIdRef.current = null;
  };

  const startWebUiSync = () => {
    if (!isWeb) return;
    if (!sharedWebPlayer) return;

    const tick = () => {
      const a = audioRef.current;
      if (!a) {
        webUiRafIdRef.current = null;
        return;
      }

      // If paused/ended -> stop the loop
      if (a.paused || a.ended) {
        webUiRafIdRef.current = null;
        return;
      }

      try {
        const dur = Number.isFinite(a.duration) ? a.duration : 0;
        const ct = Number.isFinite(a.currentTime) ? a.currentTime : 0;

        // Update duration if it changed (rare)
        if (dur > 0 && Math.abs(dur - (webUiLastDurRef.current || 0)) > 0.05) {
          webUiLastDurRef.current = dur;
          setWebDuration(dur);
          setWebIsReady(true);
        }

        // "Soft" current time updates: avoid re-rendering too often
        const lastCt = webUiLastCtRef.current || 0;
        if (ct >= 0 && Math.abs(ct - lastCt) > 0.06) {
          webUiLastCtRef.current = ct;
          setWebCurrentTime(ct);
        }

        // Keep play state consistent
        setWebIsPlaying(true);
      } catch (e) {}

      if (typeof requestAnimationFrame === 'function') {
        webUiRafIdRef.current = requestAnimationFrame(tick);
      } else {
        // Fallback if RAF not available
        webUiRafIdRef.current = setTimeout(tick, 250);
      }
    };

    stopWebUiSync();

    if (typeof requestAnimationFrame === 'function') {
      webUiRafIdRef.current = requestAnimationFrame(tick);
    } else {
      webUiRafIdRef.current = setTimeout(tick, 0);
    }
  };


  // seek bar width for ratio calc
  const seekBarWidthRef = useRef(1);
  // Seek coords: use screen-space measurement to avoid transform/scale mismatches (Web/RNW + fit layouts).
  const seekTrackRef = useRef(null);
  const seekRectRef = useRef({ x: 0, w: 1 });

  const seekRecalcTimeoutRef = useRef(null);
  const SEEK_INSET = 10; // должно совпадать с left/right у seekTrackInset и seekFill

  // cleanup seek recalculation debounce
  useEffect(() => {
    return () => {
      try {
        if (seekRecalcTimeoutRef.current) {
          clearTimeout(seekRecalcTimeoutRef.current);
          seekRecalcTimeoutRef.current = null;
        }
      } catch (e) {}
    };
  }, []);

  useEffect(() => {
    const runMeasure = () => {
      try { measureSeekRect(); } catch (e) {}
    };

    runMeasure();

    let raf1 = null;
    let raf2 = null;
    let t1 = null;

    try {
      if (typeof requestAnimationFrame === 'function') {
        raf1 = requestAnimationFrame(() => {
          runMeasure();
          raf2 = requestAnimationFrame(runMeasure);
        });
      } else {
        t1 = setTimeout(runMeasure, 0);
      }
    } catch (e) {}

    return () => {
      try { if (raf1 != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf1); } catch (e) {}
      try { if (raf2 != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf2); } catch (e) {}
      try { if (t1 != null) clearTimeout(t1); } catch (e) {}
    };
  }, [uiViewMode, viewMode, isWeb]);

  // Styles for each field
  const fieldStyles = {
    IVR_Root: { fontSize: 18, color: '#333', marginVertical: 5 },
    RUS: { fontSize: 36, color: '#333', marginVertical: 20 },
    RUS_PS: { fontSize: 18, color: '#555', marginVertical: -25 },
    Trans: { fontSize: 28, color: '#444', marginVertical: 20 },
    Trans_PS: { fontSize: 18, color: '#666', marginVertical: -25 },
    IVR: { fontSize: 36, color: '#157DEC', marginVertical: 20 },
    IVR_PS: { fontSize: 18, color: '#157DEC', marginVertical: -25 }
  };

  const defaultItemBoxStyle = {
    marginTop: 16,
    marginBottom: 40,
    width: screenWidth * 0.9,
    height: screenHeight * 0.7,
    padding: 12,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    backgroundColor: '#f9f9f9',
    flexDirection: 'column'
  };

  // Adalo provides the component frame size via the `style` prop.
  // Apply it to the root so we can dock UI to the frame edges.
  const adaloFrameStyle = legacyFlatProps && legacyFlatProps.style ? legacyFlatProps.style : null;
  const adaloFrameStyleFlat = (() => {
    try {
      return adaloFrameStyle ? StyleSheet.flatten(adaloFrameStyle) : null;
    } catch (e) {
      return null;
    }
  })();

  const frameRootW = toFinitePositive(frameRootMeasured?.width, screenWidth);
  const frameRootH = toFinitePositive(frameRootMeasured?.height, screenHeight);

  const layoutCanvasBaseW = layoutMode === 'custom' ? layoutBoxWidth : layoutDesignWidth;
  const layoutCanvasBaseH = layoutMode === 'custom' ? layoutBoxHeight : layoutDesignHeight;

  const layoutScale =
    layoutMode === 'fit' && layoutCanvasBaseW > 0 && layoutCanvasBaseH > 0
      ? Math.min(frameRootW / layoutCanvasBaseW, frameRootH / layoutCanvasBaseH)
      : 1;

  const frameRootLayoutStyle =
    layoutMode === 'fit' || layoutMode === 'custom'
      ? { justifyContent: 'center' }
      : null;

  const frameFillLayoutStyle =
    layoutMode === 'fit'
      ? {
          width: layoutCanvasBaseW,
          height: layoutCanvasBaseH,
          minHeight: layoutCanvasBaseH,
          alignSelf: 'center',
          transform: [{ scale: Number.isFinite(layoutScale) && layoutScale > 0 ? layoutScale : 1 }],
        }
      : layoutMode === 'custom'
      ? {
          width: layoutCanvasBaseW,
          height: layoutCanvasBaseH,
          minHeight: layoutCanvasBaseH,
          alignSelf: 'center',
        }
      : null;

  const pictureStageLayoutStyle =
    layoutPictureOffsetY
      ? { transform: [{ translateY: layoutPictureOffsetY }] }
      : null;

  const textScrollContentLayoutStyle =
    layoutTextOffsetY
      ? {
          paddingTop: Math.max(0, layoutTextOffsetY),
          transform: [{ translateY: layoutTextOffsetY }],
        }
      : null;

  const frameWidthForPercent =
    adaloFrameStyleFlat && typeof adaloFrameStyleFlat.width === 'number' ? adaloFrameStyleFlat.width : screenWidth;
  const frameHeightForPercent =
    adaloFrameStyleFlat && typeof adaloFrameStyleFlat.height === 'number' ? adaloFrameStyleFlat.height : screenHeight;

  // Settings Box semantics:
  // - Box itself fills the Adalo frame.
  // - marginTop/marginBottom control inner content offsets (top picture/text, bottom capsule gap).
  // - width controls the audio capsule width.
  const boxContentMarginTop = (() => {
    const n = Number(safeItemBox?.marginTop);
    return Number.isFinite(n) ? n : defaultItemBoxStyle.marginTop;
  })();

  const boxCapsuleBottomGap = (() => {
    const n = Number(safeItemBox?.marginBottom);
    return Number.isFinite(n) ? n : defaultItemBoxStyle.marginBottom;
  })();

  const capsuleWidthSetting =
    layoutCapsuleWidth != null
      ? layoutCapsuleWidth
      : typeof safeItemBox?.width === 'number'
      ? safeItemBox.width
      : parsePercentage(safeItemBox?.width || defaultItemBoxStyle.width, frameWidthForPercent);

  const mergedItemBoxStyle = {
    ...defaultItemBoxStyle,
    ...safeItemBox,

    // LAW: internal BOX always matches the Adalo Frame.
    width: '100%',
    height: '100%',

    // marginTop/marginBottom no longer move the box itself.
    marginTop: 0,
    marginBottom: 0,

    // Ensure stretching even if parent centers children.
    alignSelf: 'stretch',
  };
const clearTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const pauseTimer = (tag = '') => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    isTimerPausedRef.current = true;
    if (tag) _cpConsole.log(`[TIMER] pauseTimer(${tag}) at timeLeft=${timeLeftRef.current}`);
  };

  const resumeTimer = (tag = '') => {
    if (!resolvedActive) return;
    if (timerRef.current) return;
    if (timeLeftRef.current <= 0) return;

    isTimerPausedRef.current = false;

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearTimer();
          _cpConsole.log(`[TIMER] reached 0 -> handleActionRef(auto) | modeNow=${playModeRef.current}`);
          if (handleActionRef.current) handleActionRef.current('auto');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    if (tag) _cpConsole.log(`[TIMER] resumeTimer(${tag}) from timeLeft=${timeLeftRef.current}`);
  };

  const startTimer = (duration, tag = '') => {
    clearTimer();
    const d = Number(duration) || 10;

    isTimerPausedRef.current = false;
    setTimeLeft(d);

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearTimer();
          _cpConsole.log(`[TIMER] reached 0 -> handleActionRef(auto) | modeNow=${playModeRef.current}`);
          if (handleActionRef.current) handleActionRef.current('auto');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    if (tag) {
      _cpConsole.log(
        `[TIMER] startTimer(${tag}) duration=${d} | countdownTime=${Number(countdownTime) || 10} | playMode(now)=${playModeRef.current} | listLen=${normalizedList.length}`
      );
    }
  };

  
const tryPlayAudioWeb = async (audioUrl) => {
  if (!isWeb) return;
  if (!audioUrl) return;
  if (!audioRef.current) return;

  ignoreAudioSyncEventsRef.current = true;

  try {
    const a = audioRef.current;

    const resolveHref = (u) => {
      try {
        if (!u) return '';
        return new URL(String(u), window.location.href).href;
      } catch (e) {
        return String(u || '');
      }
    };

    const pickedId =
      selectedItem?.id ?? selectedItem?._meta?.id ?? selectedItem?._meta?.record?.id ?? null;

    const saved = sharedWebPlayer ? getSharedNowPlaying() : null;

    const targetHref = resolveHref(audioUrl);
    const targetKey = canonicalTrackKeyWeb(targetHref);

    // Anti-src-flap: sometimes currentSrc is briefly empty during fast transitions.
    // Fall back to a.src, then saved.src from shared now-playing.
    const currentHref = resolveHref(a.currentSrc || a.src || (saved && saved.src) || '');
    const currentKey = canonicalTrackKeyWeb(currentHref);

    const sameByKey = Boolean(sharedWebPlayer && targetKey && currentKey && targetKey === currentKey);
    const sameByPicked = Boolean(
      sharedWebPlayer && saved && saved.pickedId && pickedId && String(saved.pickedId) === String(pickedId)
    );
    const isLogicalSame = sameByKey || sameByPicked;

    // If shared Web player and this is logically the same track, preserve currentTime.
    if (isLogicalSame) {
      const shouldSwapSrc = Boolean(targetHref && currentHref && targetHref !== currentHref);
      const resumeTime = saved && Number.isFinite(saved.t) ? saved.t : null;
      const wasPlaying = !!(a && typeof a.paused === 'boolean' && !a.paused && !a.ended);

      if (shouldSwapSrc) {
        // We allow swapping src (e.g., tokenized URL refreshed), then restore position.
        let restored = false;

        const restore = () => {
          if (restored) return;
          restored = true;

          if (resumeTime != null && a && Number.isFinite(a.duration) && a.duration > 0) {
            const clamped = Math.max(0, Math.min(resumeTime, Math.max(0, a.duration - 0.25)));
            try {
              a.currentTime = clamped;
            } catch (e) {}
          } else if (resumeTime != null) {
            try {
              a.currentTime = Math.max(0, resumeTime);
            } catch (e) {}
          }
        };

        const onMeta = () => {
          restore();
          try {
            a.removeEventListener('loadedmetadata', onMeta);
            a.removeEventListener('canplay', onMeta);
          } catch (e) {}
        };

        try {
          a.addEventListener('loadedmetadata', onMeta);
          a.addEventListener('canplay', onMeta);
        } catch (e) {}

        // Swap without resetting currentTime intentionally.
        try {
          a.pause();
        } catch (e) {}
        a.src = audioUrl;
        persistNowPlaying(pickedId);

        if (wasPlaying) {
          const p = a.play();
          if (p && typeof p.catch === 'function') {
            await p.catch((err) => {
              _cpConsole.warn('[AUDIO] play failed after src swap:', err);
            });
          }
        }
      } else {
        // Same src => keep position, just persist and resume if paused.
        persistNowPlaying(pickedId);

        if (a.paused) {
          const p = a.play();
          if (p && typeof p.catch === 'function') {
            await p.catch((err) => {
              _cpConsole.warn('[AUDIO] play failed:', err);
            });
          }
        }
      }
      return;
    }

    // New track => reset and play from start
    try {
      a.pause();
    } catch (e) {}
    try {
      a.currentTime = 0;
    } catch (e) {}
    a.src = audioUrl;
    persistNowPlaying(pickedId);

    const p = a.play();
    if (p && typeof p.catch === 'function') {
      await p.catch((err) => {
        _cpConsole.warn('[AUDIO] autoplay blocked / failed:', err);
      });
    }
  } catch (e) {
    _cpConsole.warn('[AUDIO] tryPlayAudioWeb failed:', e);
  } finally {
    setTimeout(() => {
      ignoreAudioSyncEventsRef.current = false;
    }, 200);
  }
};


  const getAudioDurationWeb = (source) => {
    return new Promise((resolve) => {
      if (!isWeb) return resolve(null);
      if (!source) return resolve(null);

      try {
        const audio = new Audio(source);
        audio.onloadedmetadata = () => {
          const dur = Math.ceil(audio.duration);
          resolve(Number.isFinite(dur) ? dur : null);
        };
        audio.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  };

  // Timer lives only when active
  useEffect(() => {
    // In Adalo editor, keep a static preview (no ticking timers / auto actions)
    if (isAdaloEditor) {
      clearTimer();
      return;
    }
    if (!resolvedActive) {
      clearTimer();
      return;
    }

    // IMPORTANT:
    // When using sharedWebPlayer, screen navigation will remount this component while the shared <audio>
    // may continue playing in the background. In that case we MUST NOT reset the countdown to `countdownTime`,
    // otherwise the "NEXT" timer will jump.
    if (isWeb && sharedWebPlayer) {
      const saved = getSharedNowPlaying();
      if (saved && saved.pickedId) {
        clearTimer();
        return () => clearTimer();
      }
    }

    startTimer(Number(countdownTime) || 10, 'init');
    return () => clearTimer();
  }, [resolvedActive, countdownTime, isWeb, sharedWebPlayer]);

  // Pick first item once list available
  // IMPORTANT: Disabled. The player must stay neutral until the user explicitly selects a track
  // (i.e., Start From Item (ID) changes due to a tap on the list).
  useEffect(() => {
    if (isAdaloEditor) return;
    // No auto-pick here.
    return;
  }, [resolvedActive, normalizedList.length, selectedItem]);

  // Record helpers
  const record = selectedItem?._meta?.record || {};
  const formatValue = (value) => (value === 'нет данных' ? ' ' : value);

  // Keys from KeysBD
  const audioKey = safeKeysBD.audioKey || 'c_c54g0xlkjswjknkn65a3suuhl';

  // Optional audio sources stored directly in record fields
  // (User provided keys live inside the record: URL text field + Base64 text field)
  const fileBase64Key = safeKeysBD.File_Base64 || '';
  const fileUrlAddressKey = safeKeysBD.File_URL_address || '';

  const getAudioRawFromRecord = (rec) => {
    const r = rec && typeof rec === 'object' ? rec : {};

    // 1) URL address text field (preferred)
    const rawUrl = fileUrlAddressKey ? extractUrlFromAdaloFileField(r?.[fileUrlAddressKey]) : '';
    const urlPreferredHttps = preferHttpsUrl(rawUrl);
    if (urlPreferredHttps) return urlPreferredHttps;

    // 2) Base64 text field (raw base64 or data:audio/...)
    const rawB64 = fileBase64Key ? extractUrlFromAdaloFileField(r?.[fileBase64Key]) : '';
    if (rawB64) return rawB64;

    // 3) Adalo File/Image field (audioKey)
    const rawFromFileField = audioKey ? extractUrlFromAdaloFileField(r?.[audioKey]) : '';
    if (rawFromFileField) return rawFromFileField;

    return '';
  };

  const IVR_RootKey = safeKeysBD.IVR_Root;
  const RUSKey = safeKeysBD.RUS;
  const RUS_PSKey = safeKeysBD.RUS_PS;
  const TransKey = safeKeysBD.Trans;
  const Trans_PSKey = safeKeysBD.Trans_PS;
  const IVRKey = safeKeysBD.IVR;
  const IVR_PSKey = safeKeysBD.IVR_PS;

  const IVR_RootValue = formatValue(record?.[IVR_RootKey] || 'нет данных');
  const RUSValue = formatValue(record?.[RUSKey] || 'нет данных');
  const RUS_PSValue = formatValue(record?.[RUS_PSKey] || 'нет данных');
  const TransValue = formatValue(record?.[TransKey] || 'нет данных');
  const Trans_PSValue = formatValue(record?.[Trans_PSKey] || 'нет данных');
  const IVRValue = formatValue(record?.[IVRKey] || 'нет данных');
  const IVR_PSValue = formatValue(record?.[IVR_PSKey] || 'нет данных');

  const hasSelection = Boolean(selectedItem);

  const slimTitle = hasSelection
    ? ((RUSValue && RUSValue !== 'нет данных') ? RUSValue : (IVRValue && IVRValue !== 'нет данных') ? IVRValue : IVR_RootValue)
    : 'Select a track';

  // =========================
  // IVR_Root ticker (Web)
  // =========================
  const ivrTickerWrapRef = useRef(null);
  const ivrTickerTextRef = useRef(null);
  const ivrTickerRafRef = useRef(null);
  const ivrTickerOffsetRef = useRef(0);

  const slimTickerWrapRef = useRef(null);
  const slimTickerTextRef = useRef(null);
  const slimTickerRafRef = useRef(null);
  const slimTickerOffsetRef = useRef(0);

  const cancelTickerRaf = (refObj) => {
    try {
      if (refObj && refObj.current != null) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(refObj.current);
        else clearTimeout(refObj.current);
      }
    } catch (e) {}
    if (refObj) refObj.current = null;
  };

  const setTickerTransform = (wrapRef, textRef, offset) => {
    try {
      const wrapEl = wrapRef?.current;
      const textEl = textRef?.current;
      if (!wrapEl || !textEl) return;
      textEl.style.transform = `translateX(${Math.round(offset)}px)`;
      textEl.style.webkitTransform = `translateX(${Math.round(offset)}px)`;
    } catch (e) {}
  };

  const resetTickerLeft = (wrapRef, textRef, offsetRef, rafRef) => {
    cancelTickerRaf(rafRef);
    if (offsetRef) offsetRef.current = 0;
    setTickerTransform(wrapRef, textRef, 0);
  };

  const startTickerLoop = ({ wrapRef, textRef, rafRef, offsetRef, pxPerSec, holdAtLeftMs = 0 }) => {
    cancelTickerRaf(rafRef);

    let lastTs = null;
    let holdUntilTs = null;
    let hasWrappedFromRight = false;

    const beginLeftHold = (ts) => {
      if ((Number(holdAtLeftMs) || 0) > 0) {
        holdUntilTs = Number(ts) + Math.max(0, Number(holdAtLeftMs) || 0);
      } else {
        holdUntilTs = null;
      }
      if (offsetRef) offsetRef.current = 0;
      setTickerTransform(wrapRef, textRef, 0);
    };

    const tick = (ts) => {
      const wrapEl = wrapRef?.current;
      const textEl = textRef?.current;
      if (!wrapEl || !textEl) {
        rafRef.current = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : setTimeout(() => tick(Date.now()), 16);
        return;
      }

      const wrapW = Number(wrapEl.clientWidth) || 0;
      const textW = Number(textEl.scrollWidth) || Number(textEl.offsetWidth) || 0;
      if (wrapW <= 0 || textW <= 0) {
        rafRef.current = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : setTimeout(() => tick(Date.now()), 16);
        return;
      }

      if (lastTs == null) {
        lastTs = ts;
        beginLeftHold(ts);
      }

      if (holdUntilTs != null && Number(ts) < holdUntilTs) {
        if (offsetRef) offsetRef.current = 0;
        setTickerTransform(wrapRef, textRef, 0);
        lastTs = ts;
        rafRef.current = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : setTimeout(() => tick(Date.now()), 16);
        return;
      }

      const dt = Math.max(0, Number(ts) - Number(lastTs || ts));
      lastTs = ts;
      holdUntilTs = null;

      const prev = Number(offsetRef?.current || 0);
      let next = prev - (Number(pxPerSec) || 60) * (dt / 1000);

      // After full disappearance, immediately re-enter from the extreme right.
      if (next <= -textW) {
        next = wrapW;
        hasWrappedFromRight = true;
      }

      // On every cycle, when the text reaches the extreme left position again,
      // stop there for Stop (sec.) before continuing left.
      if (hasWrappedFromRight && prev > 0 && next <= 0) {
        next = 0;
        hasWrappedFromRight = false;
        beginLeftHold(ts);
        rafRef.current = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : setTimeout(() => tick(Date.now()), 16);
        return;
      }

      if (offsetRef) offsetRef.current = next;
      setTickerTransform(wrapRef, textRef, next);

      rafRef.current = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : setTimeout(() => tick(Date.now()), 16);
    };

    // Every new run starts exactly from the left edge.
    if (offsetRef) offsetRef.current = 0;
    setTickerTransform(wrapRef, textRef, 0);
    rafRef.current = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : setTimeout(() => tick(Date.now()), 16);
  };

  const getTickerShouldScroll = (value) => {
    const raw = typeof value === 'string' ? value : String(value ?? '');
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text || text === 'нет данных') return { text: '', shouldRender: false, shouldScroll: false };

    const isLong = text.length > 18;
    const allowByMode = marqueeAlwaysRun ? true : isLong;
    const stopBecausePaused = webIsReady && !webIsPlaying;
    const shouldScroll = allowByMode && !stopBecausePaused;
    return { text, shouldRender: true, shouldScroll };
  };

  useEffect(() => {
    if (!isWeb) return;
    const state = getTickerShouldScroll(IVR_RootValue);
    if (!state.shouldRender) {
      resetTickerLeft(ivrTickerWrapRef, ivrTickerTextRef, ivrTickerOffsetRef, ivrTickerRafRef);
      return;
    }
    if (!state.shouldScroll) {
      resetTickerLeft(ivrTickerWrapRef, ivrTickerTextRef, ivrTickerOffsetRef, ivrTickerRafRef);
      return;
    }
    const speedNum = Number(marqueeSpeed);
    const pxPerSec = Number.isFinite(speedNum) ? speedNum : 60;
    startTickerLoop({ wrapRef: ivrTickerWrapRef, textRef: ivrTickerTextRef, rafRef: ivrTickerRafRef, offsetRef: ivrTickerOffsetRef, pxPerSec, holdAtLeftMs: Math.max(0, Number(marqueeStopSeconds) || 0) * 1000 });
    return () => cancelTickerRaf(ivrTickerRafRef);
  }, [isWeb, IVR_RootValue, marqueeAlwaysRun, marqueeSpeed, webIsReady, webIsPlaying]);

  useEffect(() => {
    if (!isWeb) return;
    const state = getTickerShouldScroll(slimTitle);
    if (!state.shouldRender) {
      resetTickerLeft(slimTickerWrapRef, slimTickerTextRef, slimTickerOffsetRef, slimTickerRafRef);
      return;
    }
    if (!state.shouldScroll) {
      resetTickerLeft(slimTickerWrapRef, slimTickerTextRef, slimTickerOffsetRef, slimTickerRafRef);
      return;
    }
    const speedNum = Number(marqueeSpeed);
    const pxPerSec = Number.isFinite(speedNum) ? speedNum : 60;
    startTickerLoop({ wrapRef: slimTickerWrapRef, textRef: slimTickerTextRef, rafRef: slimTickerRafRef, offsetRef: slimTickerOffsetRef, pxPerSec, holdAtLeftMs: Math.max(0, Number(marqueeStopSeconds) || 0) * 1000 });
    return () => cancelTickerRaf(slimTickerRafRef);
  }, [isWeb, slimTitle, marqueeAlwaysRun, marqueeSpeed, webIsReady, webIsPlaying]);

  const renderIVRRootTickerWeb = (opts = {}) => {
    const compact = !!opts.compact;
    if (!isWeb) return null;

    const state = getTickerShouldScroll(IVR_RootValue);
    if (!state.shouldRender) return null;

    const baseBox = {
      width: '100%',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      padding: compact ? '0px' : '6px 10px',
      borderRadius: compact ? 0 : runningLineRadius,
      background: compact ? 'transparent' : runningLineBackgroundColor,
      boxSizing: 'border-box',
      fontSize: compact ? 14 : 16,
      lineHeight: compact ? '16px' : '18px',
      color: runningLineTextColor,
      display: 'flex',
      alignItems: 'center',
      height: compact ? '16px' : '30px',
      position: 'relative',
    };

    const textStyle = {
      display: 'inline-block',
      whiteSpace: 'nowrap',
      willChange: state.shouldScroll ? 'transform' : 'auto',
      transform: 'translateX(0px)',
      WebkitTransform: 'translateX(0px)',
    };

    return (
      <View style={[styles.ivrRootTickerWrap, opts.wrapStyle || null]}>
        <div ref={ivrTickerWrapRef} style={baseBox}>
          <span ref={ivrTickerTextRef} style={textStyle}>{state.text}</span>
        </div>
      </View>
    );
  };

  // =========================
  // SLIM title ticker (Web)
  // =========================
  const renderSlimTitleTickerWeb = () => {
    if (!isWeb) return null;
    const state = getTickerShouldScroll(slimTitle);
    if (!state.shouldRender) return null;

    const baseBox = {
      width: '100%',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      padding: '0px 0px',
      borderRadius: 0,
      background: 'transparent',
      boxSizing: 'border-box',
      fontSize: 16,
      lineHeight: '18px',
      color: runningLineTextColor,
      display: 'flex',
      alignItems: 'center',
      height: '18px',
      position: 'relative',
    };

    const textStyle = {
      display: 'inline-block',
      whiteSpace: 'nowrap',
      willChange: state.shouldScroll ? 'transform' : 'auto',
      transform: 'translateX(0px)',
      WebkitTransform: 'translateX(0px)',
    };

    return (
      <View style={styles.slimTitleTickerWrap}>
        <div ref={slimTickerWrapRef} style={baseBox}>
          <span ref={slimTickerTextRef} style={textStyle}>{state.text}</span>
        </div>
      </View>
    );
  };

// Picture (try key from props first; if empty, fall back to known candidate keys)
  const pictureFieldKey =
    (typeof pictureKey === 'string' && pictureKey.trim()) ||
    (typeof pictureKey2 === 'string' && pictureKey2.trim()) ||
    'c_dlyycrj8rpxnhd51bw04midn6';

  const pictureField = selectedItem?._meta?.record?.[pictureFieldKey];
  const rawPictureUrl = extractUrlFromAdaloFileField(pictureField);
  const pictureUrl = rawPictureUrl ? resolveAdaloUploadsUrl(rawPictureUrl) : '';

  // Fallback source (data URI or URL)
  const fallbackSource = normalizeAudioInputToDataUri(fallbackAudioBase64) || SILENT_WAV_DATA_URI;

  // Sync play/pause -> timer pause/resume
  const onAudioPlay = () => {
    if (ignoreAudioSyncEventsRef.current) return;
    resumeTimer('audio.play(user)');
  };

  const onAudioPause = () => {
    if (ignoreAudioSyncEventsRef.current) return;

    const a = audioRef.current;
    if (a && a.ended) {
      return;
    }

    pauseTimer('audio.pause(user)');
  };

  // ===== HISTORY (always enabled) =====
  const historyRef = useRef({ ids: [], index: -1 });
  const [historyUi, setHistoryUi] = useState({ ids: [], index: -1 });

  const getIdOfItem = (item) =>
    item?.id ?? item?._meta?.id ?? item?._meta?.record?.id ?? null;

  // ---------------------------------------------------------------------------
  // Component Data (Magic Text) via formValue props
  // Adalo exposes formValue props as objects: { value, onChange, initial }.
  // We push current track/time/paused so external Adalo buttons can pass them
  // to Screen Params when navigating between screens.
  // ---------------------------------------------------------------------------
  const _cpSetFormValue = (fv, v) => {
    try {
      if (!fv) return;
      const next = String(v ?? '');
      const cur = String(fv.value ?? '');
      if (cur === next) return; // avoid render loops / redundant dispatches
      if (typeof fv.onChange === 'function') fv.onChange(next);
    } catch (e) {
      // no-op
    }
  };

  const _cpFmtTime = (t) => {
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) return '0';
    // 0.01s precision by default (string with dot)
    return (Math.round(n * 100) / 100).toFixed(2);
  };

  // Avoid infinite update loops: do NOT depend on out* props in effects.
  // Keep last pushed values in refs and only push when they actually change.
  const _cpOutLastRef = useRef({ id: null, time: null, paused: null });

  useEffect(() => {
    const nextId = String(getIdOfItem(selectedItem) ?? '');
    const nextTime = _cpFmtTime(webCurrentTime);
    const nextPaused = webIsPlaying ? '0' : '1';

    const last = _cpOutLastRef.current;

    if (last.id !== nextId) {
      _cpSetFormValue(outTrackId, nextId);
      last.id = nextId;
    }
    if (last.time !== nextTime) {
      _cpSetFormValue(outTime, nextTime);
      last.time = nextTime;
    }
    if (last.paused !== nextPaused) {
      _cpSetFormValue(outPaused, nextPaused);
      last.paused = nextPaused;
    }
  }, [selectedItem, webCurrentTime, webIsPlaying]);

  const getCurrentListIdSet = () => {
    const set = new Set();
    const list = normalizedList;
    if (Array.isArray(list)) {
      list.forEach((it) => {
        const id = getIdOfItem(it);
        if (id !== null && id !== undefined) set.add(String(id));
      });
    }
    return set;
  };

  const applyItemByIdNoAction = async (id, reasonTag = 'history') => {
    const list = normalizedList;
    if (!Array.isArray(list) || list.length === 0) return false;

    const idStr = String(id);
    const found = list.find((it) => String(getIdOfItem(it)) === idStr);
    if (!found) return false;

    const pickedId = idStr;

    _cpConsole.log(`[APPLY] reason=${reasonTag} | item id=${pickedId}`);
    setSelectedItem(found);
    persistNowPlaying(pickedId);
    setIsFirstLoad(false);

    const rec = found?._meta?.record || {};
    const pickedAudioRaw = getAudioRawFromRecord(rec);

    // Keep legacy fallbacks (do NOT remove existing behavior)
    const newAudioUrlRaw = pickedAudioRaw || found?.audioBase64 || found?.URLname || '';
    const newAudioDataUri = normalizeAudioInputToDataUri(newAudioUrlRaw);
    const newAudioResolvedUrl = resolveAdaloUploadsUrl(newAudioUrlRaw);
    const newAudioUrl = newAudioDataUri || newAudioResolvedUrl;
    const audioToPlay = newAudioUrl ? newAudioUrl : fallbackSource;

    _cpConsole.log('[AUDIO] raw=', newAudioUrlRaw, '| resolved=', newAudioUrl);

    let totalTime = Number(countdownTime) || 10;
    if (isWeb && newAudioUrl) {
      const dur = await getAudioDurationWeb(newAudioUrl);
      if (dur) {
        _cpConsole.log(`[AUDIO] duration=${dur} sec`);
        totalTime = dur + (Number(countdownTime) || 10);
      }
    }

    _cpConsole.log(`[TIMER] totalTime=${totalTime}`);
    startTimer(totalTime, reasonTag);

    if (isWeb && audioToPlay) {
      setTimeout(() => {
        tryPlayAudioWeb(audioToPlay);
      }, 0);
    }

    // IMPORTANT: no clickActions here (history back)
    return true;
  };

  const historyPush = (id) => {
    if (id === null || id === undefined) return;

    const idStr = String(id);
    const h = historyRef.current;

    const nextIds = h.ids.slice(0, h.index + 1);
    nextIds.push(idStr);
    const nextIndex = nextIds.length - 1;

    h.ids = nextIds;
    h.index = nextIndex;

    setHistoryUi({ ids: nextIds, index: nextIndex });
    _cpConsole.log(`[HISTORY] push id=${idStr} | len=${nextIds.length} | index=${nextIndex}`);
  };

  const historyBack = async () => {
    const h = historyRef.current;
    if (!h || h.index <= 0) return;

    const availableIds = getCurrentListIdSet();
    let nextIndex = h.index - 1;

    while (nextIndex >= 0) {
      const candidateId = h.ids[nextIndex];
      if (availableIds.has(String(candidateId))) {
        const ok = await applyItemByIdNoAction(candidateId, 'prev');
        if (ok) {
          h.index = nextIndex;
          setHistoryUi({ ids: h.ids.slice(), index: nextIndex });
          _cpConsole.log(`[HISTORY] back -> id=${candidateId} | index=${nextIndex}`);
        }
        return;
      }
      nextIndex -= 1;
    }

    // No available items backwards
    _cpConsole.log('[HISTORY] back: no available item found');
  };

  const historyForward = async () => {
    const h = historyRef.current;
    if (!h || h.index < 0) return false;

    const availableIds = getCurrentListIdSet();
    let nextIndex = h.index + 1;

    while (nextIndex < h.ids.length) {
      const candidateId = h.ids[nextIndex];
      if (availableIds.has(String(candidateId))) {
        const ok = await applyItemByIdNoAction(candidateId, 'forward');
        if (ok) {
          h.index = nextIndex;
          setHistoryUi({ ids: h.ids.slice(), index: nextIndex });
          _cpConsole.log(`[HISTORY] forward -> id=${candidateId} | index=${nextIndex}`);
          return true;
        }
        return false;
      }
      nextIndex += 1;
    }

    return false;
  };

  const shuffleArray = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  };

  // Spotify-like shuffle queue:
  // - Keep the current item as the first element of the queue (no sudden jump).
  // - Shuffle the remaining items once, then Next/Prev just move inside the queue.
  const buildPlayQueueIds = (mode, list, currentId) => {
    const ids = Array.isArray(list)
      ? list
          .map((it) => getIdOfItem(it))
          .filter((id) => id !== null && id !== undefined)
          .map((id) => String(id))
      : [];

    if (ids.length === 0) return { ids: [], index: -1 };

    const cur = currentId !== null && currentId !== undefined ? String(currentId) : null;

    if (mode === 'random') {
      const rest = cur ? ids.filter((x) => x !== cur) : ids.slice();
      const shuffled = shuffleArray(rest);
      const queue = cur ? [cur, ...shuffled] : shuffled;
      return { ids: queue, index: 0 };
    }

    // Sequential queue: natural order.
// index points to the CURRENT item when known.
// If current is unknown (first run), use index = -1 so that NEXT starts from ids[0].
    let index = -1;
    if (cur) {
      const found = ids.indexOf(cur);
      index = found >= 0 ? found : -1;
    }
    return { ids, index };
  };

  const syncPlayQueueFromCurrent = (tag = 'sync') => {
    const list = normalizedList;
    const mode = playModeRef.current;

    // Anchor queue to the best-known "current" item.
    // selectedItem can lag behind right after setSelectedItem(), so we also fall back to historyRef.
    const currentIdFromSelected = getIdOfItem(selectedItem);

    const h = historyRef.current;
    const currentIdFromHistory =
      h && Array.isArray(h.ids) && h.index >= 0 && h.index < h.ids.length ? h.ids[h.index] : null;

    const anchorId = currentIdFromSelected ?? currentIdFromHistory;

    const built = buildPlayQueueIds(mode, list, anchorId);

historyRef.current.ids = built.ids;
    historyRef.current.index = built.index;
    setHistoryUi({ ids: built.ids.slice(), index: built.index });

    _cpConsole.log(
      `[QUEUE] ${tag} | mode=${mode} | len=${built.ids.length} | index=${built.index} | currentId=${anchorId}`
    );
  };

  // Refresh canonical play queue when mode toggles or when list content changes.
  // NOTE: intentionally NOT depending on selectedItem to keep the queue stable while playing.
  const queueSigRef = useRef('');
  useEffect(() => {
    if (isAdaloEditor) return;

    const list = normalizedList;
    const ids = Array.isArray(list)
      ? list
          .map((it) => getIdOfItem(it))
          .filter((id) => id !== null && id !== undefined)
          .map((id) => String(id))
      : [];

    const sig = `${playModeRef.current}::${ids.join('|')}`;
    if (queueSigRef.current !== sig) {
      queueSigRef.current = sig;
      syncPlayQueueFromCurrent('effect');
    }
  }, [playMode, listOfDataSource]);



  const handleAction = async (reason = 'manual') => {
    // In Adalo editor, keep a static preview (no data mutation / actions)
    if (isAdaloEditor) {
      _cpConsole.log('[EDITOR_PREVIEW] handleAction suppressed');
      return;
    }
    if (reason === 'manual') {
      hasUserGestureRef.current = true;
    }

    const list = normalizedList;
    const modeNow = playModeRef.current;

    // Repeat-one mode: replay current track when it ends
    if (modeNow === 'repeatOne' && reason !== 'manual') {
      const a = audioRef?.current;
      if (a) {
        try {
          a.currentTime = 0;
          a.play();
        } catch (e) {}
      }
      return;
    }


    _cpConsole.log(
      `[ACTION] handleAction(${reason}) | playMode(now)=${modeNow} | listLen=${
        Array.isArray(list) ? list.length : 0
      } | seqIndex=${sequentialIndex}`
    );

    if (!Array.isArray(list) || list.length === 0) {
      startTimer(Number(countdownTime) || 10, 'emptyList');
      return;
    }

    // =========================
    // Spotify-like canonical playback queue
    // - SEQUENTIAL: playQueue is the list order
    // - SHUFFLE: playQueue is a one-time shuffled order (current first)
    // Next/Timer: move forward inside playQueue (no re-random each step)
    // Previous: handled by historyBack() (moves backward inside the same playQueue)
    // =========================

    const h = historyRef.current;
    if (!h || !Array.isArray(h.ids) || h.ids.length === 0 || h.index < 0) {
      // First run (or after list/mode change) -> build queue anchored at current item.
      syncPlayQueueFromCurrent('handleAction.init');
    }

    const h2 = historyRef.current;
    const ids = Array.isArray(h2?.ids) ? h2.ids : [];

    if (!ids.length) {
      startTimer(Number(countdownTime) || 10, 'emptyQueue');
      return;
    }

    // Move forward inside queue (wrap to start like the previous sequentialIndex modulo behavior)
    // IMPORTANT: allow index = -1 so that the first NEXT picks ids[0].
    const baseIndex = Number.isFinite(h2.index) ? h2.index : -1;
    const nextIndex = baseIndex + 1;
    const wrappedIndex = ((nextIndex % ids.length) + ids.length) % ids.length;
    const nextId = ids[wrappedIndex];

    // Resolve item by id from current list
    let newItem = list.find((it) => String(getIdOfItem(it)) === String(nextId));

    if (!newItem) {
      // List changed unexpectedly -> rebuild queue and try once more
      syncPlayQueueFromCurrent('handleAction.rebuild');
      const idsRetry = historyRef.current?.ids || [];
      const idxRetry = historyRef.current?.index ?? -1;
      const nextIndexRetry = (idxRetry + 1);
      const nextIndexRetryWrapped =
        ((nextIndexRetry % (idsRetry.length || 1)) + (idsRetry.length || 1)) % (idsRetry.length || 1);
      const nextIdRetry = idsRetry[nextIndexRetryWrapped];
      newItem = list.find((it) => String(getIdOfItem(it)) === String(nextIdRetry)) || list[0];

      // Update index after rebuild
      historyRef.current.index = nextIndexRetry;
      setHistoryUi({ ids: idsRetry.slice(), index: nextIndexRetry });
    } else {
      // Update queue index (this is the canonical "current track" pointer)
      historyRef.current.index = wrappedIndex;
      setHistoryUi({ ids: ids.slice(), index: wrappedIndex });
    }

    const pickedId =
      newItem?.id ?? newItem?._meta?.id ?? newItem?._meta?.record?.id ?? '(no id)';

    _cpConsole.log(`[QUEUE] next -> id=${pickedId} | index=${historyRef.current.index} / ${ids.length - 1}`);

    // ✅ DEBUG: log all keys/values of the picked record
    setSelectedItem(newItem);
    persistNowPlaying(newItem && newItem.id);
    setIsFirstLoad(false);

    const rec = newItem?._meta?.record || {};
    const pickedAudioRaw = getAudioRawFromRecord(rec);

    const newAudioUrlRaw = pickedAudioRaw || newItem?.audioBase64 || newItem?.URLname || '';
    const newAudioDataUri = normalizeAudioInputToDataUri(newAudioUrlRaw);
    const newAudioResolvedUrl = resolveAdaloUploadsUrl(newAudioUrlRaw);
    const newAudioUrl = newAudioDataUri || newAudioResolvedUrl; // keep old naming
    const audioToPlay = newAudioUrl ? newAudioUrl : fallbackSource;

    _cpConsole.log('[AUDIO] raw=', newAudioUrlRaw, '| resolved=', newAudioUrl);

    _cpConsole.log(
      `[AUDIO] newAudioUrl exists=${Boolean(newAudioUrl)} | usingFallback=${!Boolean(
        newAudioUrl
      )} | audioKey=${audioKey}`
    );

    let totalTime = Number(countdownTime) || 10;
    if (isWeb && newAudioUrl) {
      const dur = await getAudioDurationWeb(newAudioUrl);
      if (dur) {
        _cpConsole.log(`[AUDIO] duration=${dur} sec`);
        totalTime = dur + (Number(countdownTime) || 10);
      }
    }

    _cpConsole.log(`[TIMER] totalTime=${totalTime}`);
    startTimer(totalTime, reason === 'manual' ? 'manual' : 'auto');

    // Always attempt to play something on web (real audio or fallback)
    if (isWeb && audioToPlay) {
      setTimeout(() => {
        tryPlayAudioWeb(audioToPlay);
      }, 0);
    }

    // clickActions (Adalo action prop)
    await triggerAdaloAction(clickActions);
  };

  // Keep latest handleAction in ref
  handleActionRef.current = handleAction;

  useEffect(() => {
    handleActionRef.current = handleAction;
  });

  const shadowStyle = mergedButtonStyleOptions.enableShadow
    ? isWeb
      ? {
          boxShadow: `${mergedButtonStyleOptions.shadowOffsetX || 2}px ${
            mergedButtonStyleOptions.shadowOffsetY || 2
          }px ${mergedButtonStyleOptions.shadowRadius || 4}px ${
            mergedButtonStyleOptions.shadowColor || '#000000'
          }`
        }
      : Platform.OS === 'ios'
      ? {
          shadowColor: mergedButtonStyleOptions.shadowColor || '#000000',
          shadowOffset: {
            width: mergedButtonStyleOptions.shadowOffsetX || 2,
            height: mergedButtonStyleOptions.shadowOffsetY || 2
          },
          shadowOpacity: 0.5,
          shadowRadius: mergedButtonStyleOptions.shadowRadius || 4
        }
      : { elevation: mergedButtonStyleOptions.shadowRadius || 4 }
    : {};

  const currentRec = selectedItem?._meta?.record || {};
  const currentPickedAudioRaw = getAudioRawFromRecord(currentRec);

  const currentAudioUrlRaw =
    currentPickedAudioRaw || selectedItem?.audioBase64 || selectedItem?.URLname || URLname || '';

  const currentAudioDataUri = normalizeAudioInputToDataUri(currentAudioUrlRaw);
  const currentAudioResolvedUrl = resolveAdaloUploadsUrl(currentAudioUrlRaw);
  const currentAudioUrl = currentAudioDataUri || currentAudioResolvedUrl;

  _cpConsole.log('[AUDIO] current raw=', currentAudioUrlRaw, '| current resolved=', currentAudioUrl);
  const effectiveAudioUrl = currentAudioUrl || fallbackSource;
  const usingFallbackNow = !Boolean(currentAudioUrl);

  // Keep a controlled src for the <audio>, so we can swap to fallback on error
  const [webAudioSrc, setWebAudioSrc] = useState(effectiveAudioUrl);

  useEffect(() => {
    if (!isWeb) return;
    // For shared Web player, do not clobber the singleton's current src when we don't have a new URL
    if (sharedWebPlayer && !effectiveAudioUrl) return;
    setWebAudioSrc(effectiveAudioUrl);
  }, [isWeb, effectiveAudioUrl, sharedWebPlayer]);



  // ===========
  // Equalizer (simulated bars) — shown ONLY when pictureUrl exists
  // ===========
  const eqCfg = {
    ...EQUALIZER_DEFAULTS,
    ...(safeEqualizerNormalized || {})
  };

  const eqEnabled =
    Boolean(eqCfg.enabled) &&
    Boolean(showPicture) &&
    Boolean(pictureUrl) &&
    // In Adalo editor keep it static (no ticking / no CPU)
    !isAdaloEditor;

  const eqBars = clamp(Number(eqCfg.bars) || EQUALIZER_DEFAULTS.bars, 4, 32);
  const eqBarWidth = clamp(Number(eqCfg.barWidth) || EQUALIZER_DEFAULTS.barWidth, 1, 20);
  const eqBarGap = clamp(Number(eqCfg.barGap) || EQUALIZER_DEFAULTS.barGap, 0, 24);
  const eqMaxH = clamp(Number(eqCfg.maxHeight) || EQUALIZER_DEFAULTS.maxHeight, 4, 160);
  const eqMinH = clamp(Number(eqCfg.minHeight) || EQUALIZER_DEFAULTS.minHeight, 0, 80);
  const eqOpacity = clamp(Number(eqCfg.opacity) || EQUALIZER_DEFAULTS.opacity, 0, 100) / 100;
  const eqUpdateMs = clamp(Number(eqCfg.updateMs) || EQUALIZER_DEFAULTS.updateMs, 40, 500);
  const eqBottomOffset = clamp(Number(eqCfg.bottomOffset) || EQUALIZER_DEFAULTS.bottomOffset, 0, 100);
  const eqCornerRadius = clamp(Number(eqCfg.cornerRadius) || EQUALIZER_DEFAULTS.cornerRadius, 0, 20);
  const eqSmartBind = Boolean(eqCfg.smartBind);
  const eqDebug = Boolean(eqCfg.debug);
  const [eqDebugSource, setEqDebugSource] = useState('clock');
  const eqDebugSourceRef = useRef('clock');
  const eqLastAudioTimeRef = useRef(null);
  const eqLastAudioMoveAtRef = useRef(0);


  const [eqHeights, setEqHeights] = useState(() => Array.from({ length: eqBars }, () => eqMinH));
  const eqIntervalRef = useRef(null);

  // Smoothed "current" heights (inertia) + optional peak-hold
  const eqCurrentHeightsRef = useRef(Array.from({ length: eqBars }, () => eqMinH));
  const [eqPeaks, setEqPeaks] = useState(() => Array.from({ length: eqBars }, () => eqMinH));
  const eqPeaksRef = useRef(Array.from({ length: eqBars }, () => eqMinH));

  // Play/Pause envelope (0..1)
  const eqAmpRef = useRef(0);

  // Beat-envelope state (for "thump" feeling without real audio analysis)
  const eqBeatEnvRef = useRef(0);        // 0..1
  const eqBeatPrevPhaseRef = useRef(0);  // previous beat phase
  const eqBeatCountRef = useRef(0);      // beat counter for accents
  const eqBeatLastTRef = useRef(0);      // last tSeconds to compute dt
  const eqLastTickAtRef = useRef(Date.now());

  // Keep array length in sync with bars count
  useEffect(() => {
    setEqHeights((prev) => Array.from({ length: eqBars }, (_, i) => prev[i] ?? eqMinH));
    eqCurrentHeightsRef.current = Array.from(
      { length: eqBars },
      (_, i) => eqCurrentHeightsRef.current[i] ?? eqMinH
    );
    eqPeaksRef.current = Array.from({ length: eqBars }, (_, i) => eqPeaksRef.current[i] ?? eqMinH);
    setEqPeaks((prev) => Array.from({ length: eqBars }, (_, i) => prev[i] ?? eqMinH));
  }, [eqBars, eqMinH]);

  const stopEqualizer = () => {
    if (eqIntervalRef.current) {
      clearInterval(eqIntervalRef.current);
      eqIntervalRef.current = null;
    }
  };

    const lerp = (a, b, t) => a + (b - a) * t;

  // Compute "target" (unsmoothed) heights. We then apply inertia each tick.
  const computeEqTargets = (tSeconds, seed, beatMulOverride) => {
    const t = Number.isFinite(tSeconds) ? tSeconds : 0;
    const baseSeed = Number.isFinite(seed) ? seed : 1;

    const stereo = Boolean(eqCfg.stereoSymmetry ?? EQUALIZER_DEFAULTS.stereoSymmetry);
    const useHill = Boolean(eqCfg.hillProfile ?? EQUALIZER_DEFAULTS.hillProfile);
    const hillK = clamp(Number(eqCfg.hillK ?? EQUALIZER_DEFAULTS.hillK), 0.2, 8);
    const useBeat = Boolean(eqCfg.beatEnvelope ?? EQUALIZER_DEFAULTS.beatEnvelope);

    // bpmLike is "beats per second-ish" (not true BPM). We keep the seed-based fallback.
    const bpmLikeFromSeed = () => {
      const min = 1.2;
      const max = 2.2;
      const r = (baseSeed % 1000) / 1000;
      return min + (max - min) * r;
    };
    const bpmLike = (() => {
      const v = eqCfg.bpmLike ?? EQUALIZER_DEFAULTS.bpmLike;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? clamp(n, 0.5, 4.0) : bpmLikeFromSeed();
    })();

    // Beat multiplier comes from a proper "envelope" computed in the animation loop.
    // But keep a safe fallback if beatMulOverride isn't provided.
    let beatMul = 1;
    if (useBeat) {
      if (Number.isFinite(beatMulOverride)) {
        beatMul = beatMulOverride;
      } else {
        const beat = Math.abs(Math.sin(2 * Math.PI * t * bpmLike));
        beatMul = 0.65 + 0.35 * beat;
      }
    }
    const makeBar = (i, barCount, phaseJitter = 0) => {
      // Small per-bar phase/frequency differences so it feels "alive"
      const s1 = Math.sin(t * (1.7 + (i % 5) * 0.23) + (baseSeed % 97) * 0.017 + i * 0.41 + phaseJitter);
      const s2 = Math.sin(t * (2.9 + (i % 3) * 0.19) + (baseSeed % 53) * 0.031 + i * 0.77 + phaseJitter * 0.7);
      const s3 = Math.sin(t * (4.6 + (i % 7) * 0.11) + (baseSeed % 29) * 0.049 + i * 0.29 + phaseJitter * 1.3);

      const mix = (0.55 * s1 + 0.30 * s2 + 0.15 * s3 + 1) / 2; // ~0..1
      const eased = Math.pow(clamp(mix, 0, 1), 0.65);

      // Hill profile: center higher, edges lower
      let profileMul = 1;
      if (useHill && barCount > 1) {
        const x = (i / (barCount - 1)) * 2 - 1; // -1..1
        const shape = Math.exp(-hillK * (x * x)); // 0..1
        profileMul = 0.35 + 0.65 * shape;
      }

      const amp = eased * beatMul * profileMul;
      const h = eqMinH + clamp(amp, 0, 1) * Math.max(0, eqMaxH - eqMinH);
      return h;
    };

    // Parallax: center bars move a touch differently than edges
    const parallax = clamp(Number(eqCfg.parallax ?? EQUALIZER_DEFAULTS.parallax), 0, 0.35);

    if (stereo) {
      const half = Math.ceil(eqBars / 2);
      const left = [];
      for (let i = 0; i < half; i++) {
        const x = half > 1 ? i / (half - 1) : 0.5; // 0..1
        const centerBias = 1 - Math.abs(x - 0.5) * 2; // 0 center-ish, 1 at edges? actually 1 at center
        const phaseJitter = (1 - centerBias) * parallax * 0.9;
        left.push(makeBar(i, half, phaseJitter));
      }

      const out = new Array(eqBars);
      for (let i = 0; i < eqBars; i++) {
        const j = i < half ? i : (eqBars - 1 - i);
        out[i] = left[j];
      }
      return out;
    }

    const heights = [];
    for (let i = 0; i < eqBars; i++) {
      const x = eqBars > 1 ? i / (eqBars - 1) : 0.5;
      const centerBias = 1 - Math.abs(x - 0.5) * 2;
      const phaseJitter = (1 - centerBias) * parallax;
      heights.push(makeBar(i, eqBars, phaseJitter));
    }
    return heights;
  };

  const startEqualizer = (seedSource) => {
    stopEqualizer();
    if (!eqEnabled) return;

    const seed = hashStringToInt(seedSource || webAudioSrc || effectiveAudioUrl || pictureUrl || 'eq');

    // Keep last tick time
    eqLastTickAtRef.current = Date.now();

    eqIntervalRef.current = setInterval(() => {
      let sourceUsed = 'clock';
      const nowT = (() => {
        // Smart bind tries to sync bars to the *real* playing <audio> time.
        // Using state-only (webCurrentTime) is unreliable in some runners, so we also read from audioRef.
        if (eqSmartBind && isWeb && webIsPlaying) {
          const rawCt =
            (audioRef && audioRef.current && typeof audioRef.current.currentTime === 'number')
              ? audioRef.current.currentTime
              : Number(webCurrentTime);

          const ct = Number.isFinite(rawCt) ? rawCt : 0;

          // If time is not moving, fall back to clock (e.g. Safari / iOS autoplay locked)
          const lastCt = eqLastAudioTimeRef.current;
          const now = Date.now();
          if (typeof lastCt === 'number') {
            if (Math.abs(ct - lastCt) > 0.02) {
              eqLastAudioMoveAtRef.current = now;
            } else if (now - eqLastAudioMoveAtRef.current > 700) {
              sourceUsed = 'clock';
              return now / 1000;
            }
          } else {
            eqLastAudioMoveAtRef.current = now;
          }

          eqLastAudioTimeRef.current = ct;
          sourceUsed = 'audio';
          return ct;
        }

        // Default: clock
        return Date.now() / 1000;
      })();

      // Tick dt for envelope / peak decay
      const nowMs = Date.now();
      const dtSec = clamp((nowMs - (eqLastTickAtRef.current || nowMs)) / 1000, 0.01, 0.5);
      eqLastTickAtRef.current = nowMs;

      // Play/Pause envelope
      const playRampMs = clamp(Number(eqCfg.playRampMs ?? EQUALIZER_DEFAULTS.playRampMs), 80, 1200);
      const pauseDecayMs = clamp(Number(eqCfg.pauseDecayMs ?? EQUALIZER_DEFAULTS.pauseDecayMs), 80, 1200);

      const isActiveNow = isWeb ? Boolean(webIsPlaying) : Boolean(resolvedActive);
      const targetAmp = isActiveNow ? 1 : 0;
      const tau = (targetAmp > (eqAmpRef.current || 0)) ? playRampMs : pauseDecayMs;
      const rampLerp = clamp(dtSec / (tau / 1000), 0.02, 0.35);
      eqAmpRef.current = lerp(eqAmpRef.current || 0, targetAmp, rampLerp);

      // Targets + inertia
      // Beat-envelope: adds a "thump" feel without analyzing the audio.
      let beatMulOverride = 1;
      if (Boolean(eqCfg.beatEnvelope ?? EQUALIZER_DEFAULTS.beatEnvelope)) {
        const bpmLikeRaw = eqCfg.bpmLike ?? EQUALIZER_DEFAULTS.bpmLike;
        const bpmLikeNum = Number(bpmLikeRaw);
        const bpmLike =
          Number.isFinite(bpmLikeNum) && bpmLikeNum > 0
            ? clamp(bpmLikeNum, 0.5, 4.0)
            : (() => {
                const min = 1.2;
                const max = 2.2;
                const r = (seed % 1000) / 1000;
                return min + (max - min) * r;
              })();

        const lastT = Number.isFinite(eqBeatLastTRef.current) ? eqBeatLastTRef.current : nowT;
        const dt = clamp(nowT - lastT, 0, 0.25);
        eqBeatLastTRef.current = nowT;

        const phase = (nowT * bpmLike) % 1;
        const prevPhase = Number.isFinite(eqBeatPrevPhaseRef.current) ? eqBeatPrevPhaseRef.current : phase;
        const crossed = phase < prevPhase; // new beat
        eqBeatPrevPhaseRef.current = phase;

        // decay
        const decayMs = clamp(Number(eqCfg.beatDecayMs ?? EQUALIZER_DEFAULTS.beatDecayMs), 60, 1200);
        const decaySec = decayMs / 1000;
        const decayMul = Math.exp(-dt / decaySec);
        eqBeatEnvRef.current = clamp((eqBeatEnvRef.current || 0) * decayMul, 0, 1);

        if (crossed) {
          const attackMs = clamp(Number(eqCfg.beatAttackMs ?? EQUALIZER_DEFAULTS.beatAttackMs), 0, 200);
          const attackSec = Math.max(attackMs / 1000, 0.0001);

          // count + accent
          const accentEvery = Math.max(1, Math.round(Number(eqCfg.beatAccentEvery ?? EQUALIZER_DEFAULTS.beatAccentEvery) || 1));
          eqBeatCountRef.current = (eqBeatCountRef.current || 0) + 1;
          const isAccent = accentEvery > 1 ? (eqBeatCountRef.current % accentEvery === 0) : true;

          const baseStrength = clamp(Number(eqCfg.beatStrength ?? EQUALIZER_DEFAULTS.beatStrength), 0, 1);
          const accentBoost = clamp(Number(eqCfg.beatAccentBoost ?? EQUALIZER_DEFAULTS.beatAccentBoost), 0, 1);
          const jitter = clamp(Number(eqCfg.beatJitter ?? EQUALIZER_DEFAULTS.beatJitter), 0, 0.35);

          // deterministic jitter per beat
          const j = (seededRandom(seed + eqBeatCountRef.current * 997) - 0.5) * 2 * jitter;
          const hit = clamp(baseStrength * (1 + (isAccent ? accentBoost : 0)) * (1 + j), 0, 1);

          // simple attack: ramp up a bit (but most UIs feel best with near-instant hit)
          const attacked = clamp(eqBeatEnvRef.current + hit, 0, 1);
          eqBeatEnvRef.current = attacked;

          // small smoothing (attack time)
          if (attackSec > 0.02) {
            // If attack is slow, blend towards 1 quickly without jumping
            eqBeatEnvRef.current = lerp(eqBeatEnvRef.current, 1, clamp(dt / attackSec, 0, 1));
          }
        }

        // map env -> multiplier (keep within a pleasant range)
        beatMulOverride = clamp(0.85 + (eqBeatEnvRef.current || 0) * 0.9, 0.85, 1.65);
      }

      const targets = computeEqTargets(nowT, seed, beatMulOverride);
      const inertia = clamp(Number(eqCfg.inertiaLerp ?? EQUALIZER_DEFAULTS.inertiaLerp), 0.06, 0.35);

      const curr = eqCurrentHeightsRef.current || [];
      const next = new Array(eqBars);

      for (let i = 0; i < eqBars; i++) {
        const target = (targets[i] ?? eqMinH) * clamp(eqAmpRef.current, 0, 1);
        const prev = Number.isFinite(curr[i]) ? curr[i] : eqMinH;
        next[i] = lerp(prev, target, inertia);
      }

      eqCurrentHeightsRef.current = next;
      setEqHeights(next);

      // Peak hold (optional)
      const doPeak = Boolean(eqCfg.peakHold ?? EQUALIZER_DEFAULTS.peakHold);
      if (doPeak) {
        const fallFrac = clamp(Number(eqCfg.peakFallPerSec ?? EQUALIZER_DEFAULTS.peakFallPerSec), 0.05, 3.0);
        const fallPx = fallFrac * Math.max(1, eqMaxH) * dtSec;

        const prevPeaks = eqPeaksRef.current || [];
        const peaks = new Array(eqBars);

        for (let i = 0; i < eqBars; i++) {
          const pPrev = Number.isFinite(prevPeaks[i]) ? prevPeaks[i] : eqMinH;
          const v = next[i] ?? eqMinH;
          const p = Math.max(v, pPrev - fallPx);
          peaks[i] = clamp(p, 0, eqMaxH);
        }

        eqPeaksRef.current = peaks;
        setEqPeaks(peaks);
      } else {
        // Keep peaks in sync without re-rendering markers
        eqPeaksRef.current = next;
      }

      if (eqDebug && eqDebugSourceRef.current !== sourceUsed) {
        eqDebugSourceRef.current = sourceUsed;
        setEqDebugSource(sourceUsed);
      }
    }, eqUpdateMs);
  };

  useEffect(() => {
    if (isAdaloEditor) {
      stopEqualizer();
      setEqHeights(Array.from({ length: eqBars }, () => eqMinH));
      return;
    }

    if (!eqEnabled) {
      stopEqualizer();
      setEqHeights(Array.from({ length: eqBars }, () => eqMinH));
      return;
    }

    // Web: run only while playing (pause -> stop)
    if (isWeb) {
      if (webIsPlaying) startEqualizer(webAudioSrc || effectiveAudioUrl);
      else stopEqualizer();
      return;
    }

    // Native: keep a light animation while active
    if (resolvedActive) startEqualizer(effectiveAudioUrl);
    return () => stopEqualizer();
  }, [eqEnabled, eqBars, eqMinH, isAdaloEditor, isWeb, webIsPlaying, resolvedActive, webAudioSrc, effectiveAudioUrl, pictureUrl, eqSmartBind, eqUpdateMs]);

  const onAudioErrorWeb = (e) => {
    _cpConsole.error('Audio load error:', e);

    // If main audio fails, switch to fallback once
    if (isWeb && webAudioSrc !== fallbackSource) {
      _cpConsole.warn('[AUDIO] switching to fallbackSource due to load error');
      setWebAudioSrc(fallbackSource);
      setTimeout(() => tryPlayAudioWeb(fallbackSource), 0);
    }
  };

  // ===========
  // Bind <audio> events to custom UI state (Web)
  // ===========
  useEffect(() => {
    if (!isWeb) return;

    const a = audioRef.current;
    if (!a) return;

    const syncAll = () => {
      try {
        const dur = Number.isFinite(a.duration) ? a.duration : 0;
        const ct = Number.isFinite(a.currentTime) ? a.currentTime : 0;
        setWebDuration(dur > 0 ? dur : 0);
        setWebCurrentTime(ct >= 0 ? ct : 0);
        setWebIsMuted(Boolean(a.muted));
        setWebIsPlaying(!a.paused && !a.ended);
        setWebIsReady(dur > 0 || a.readyState >= 1);
      } catch (e) {}
    };

    const onPlayEv = () => {
      syncAll();
      onAudioPlay();
    };
    const onPauseEv = () => {
      syncAll();
      onAudioPause();
    };
    const onTimeEv = () => syncAll();
    const onLoadedEv = () => syncAll();
    const onEndedEv = () => syncAll();
    const onVolumeEv = () => syncAll();

    a.addEventListener('play', onPlayEv);
    a.addEventListener('pause', onPauseEv);
    a.addEventListener('timeupdate', onTimeEv);
    a.addEventListener('loadedmetadata', onLoadedEv);
    a.addEventListener('durationchange', onLoadedEv);
    a.addEventListener('ended', onEndedEv);
    a.addEventListener('volumechange', onVolumeEv);
    a.addEventListener('error', onAudioErrorWeb);

    syncAll();

    return () => {
      try {
        a.removeEventListener('play', onPlayEv);
        a.removeEventListener('pause', onPauseEv);
        a.removeEventListener('timeupdate', onTimeEv);
        a.removeEventListener('loadedmetadata', onLoadedEv);
        a.removeEventListener('durationchange', onLoadedEv);
        a.removeEventListener('ended', onEndedEv);
        a.removeEventListener('volumechange', onVolumeEv);
        a.removeEventListener('error', onAudioErrorWeb);
      } catch (e) {}
    };
  }, [isWeb, webAudioSrc]);

  // Soft UI sync: while shared audio is playing, keep the UI in sync (especially after navigating to another screen)
  useEffect(() => {
    if (!isWeb) return;
    if (!sharedWebPlayer) return;

    if (webIsPlaying) {
      startWebUiSync();
    } else {
      stopWebUiSync();
    }

    return () => {
      stopWebUiSync();
    };
  }, [isWeb, sharedWebPlayer, webIsPlaying]);



  // Native: keep previous behavior
  if (!isWeb && !selectedItem) {
    return null;
  }

  // ===========
  // Custom controls actions (Web)
  // ===========
  const webTogglePlayPause = async () => {
    if (!isWeb) return;
    hasUserGestureRef.current = true;

    const a = audioRef.current;
    if (!a) return;

    try {
      if (a.paused || a.ended) {
        const p = a.play();
        if (p && typeof p.catch === 'function') {
          await p.catch((err) => _cpConsole.warn('[AUDIO] play blocked / failed:', err));
        }
      } else {
        a.pause();
      }
    } catch (e) {
      _cpConsole.warn('[AUDIO] toggle play/pause failed:', e);
    }
  };


  // Recalculate the countdown timer after user seeks on the progress bar.
  // New formula: (remaining audio time from current position) + (pause from editor countdownTime).
  const recalcAutoTimerFromAudioPosition = (tag = 'seek', overrideCurrentTime = null) => {
    if (!isWeb) return;
    if (!resolvedActive) return;

    const a = audioRef.current;
    if (!a) return;

    const dur = Number.isFinite(a.duration) ? a.duration : 0;
    if (!dur || dur <= 0) return;

    const ctRaw =
      Number.isFinite(overrideCurrentTime)
        ? overrideCurrentTime
        : Number.isFinite(a.currentTime)
        ? a.currentTime
        : 0;

    const ct = clamp(ctRaw, 0, dur);
    const pauseSeconds = Number(countdownTime) || 10;
    const remainingAudio = Math.max(0, dur - ct);
    const newTotal = Math.ceil(remainingAudio + pauseSeconds);

    const isAudioPaused = Boolean(a.paused) || Boolean(isTimerPausedRef.current);

    if (isAudioPaused) {
      // Keep timer paused if audio is paused; only update the displayed value.
      clearTimer();
      isTimerPausedRef.current = true;
      setTimeLeft(newTotal);
      _cpConsole.log(
        `[TIMER] recalibrate(${tag}) paused | ct=${ct.toFixed(2)} dur=${dur.toFixed(2)} remaining=${remainingAudio.toFixed(2)} + pause=${pauseSeconds} => timeLeft=${newTotal}`
      );
      return;
    }

    // Audio is playing -> restart countdown from recalculated value.
    _cpConsole.log(
      `[TIMER] recalibrate(${tag}) playing | ct=${ct.toFixed(2)} dur=${dur.toFixed(2)} remaining=${remainingAudio.toFixed(2)} + pause=${pauseSeconds} => timeLeft=${newTotal}`
    );
    startTimer(newTotal, tag);
  };

  const scheduleRecalcAfterSeek = (targetSeconds, tag = 'seek') => {
    try {
      if (seekRecalcTimeoutRef.current) {
        clearTimeout(seekRecalcTimeoutRef.current);
        seekRecalcTimeoutRef.current = null;
      }
      seekRecalcTimeoutRef.current = setTimeout(() => {
        seekRecalcTimeoutRef.current = null;
        recalcAutoTimerFromAudioPosition(tag, targetSeconds);
      }, 60);
    } catch (e) {}
  };

  // ==========================================
  // IDEAL: auto-correct countdown after seek/scrub (WEB)
  // - When user drags the seek bar (or currentTime changes programmatically),
  //   recompute timeLeft = remainingAudioSeconds + pauseSeconds.
  // - This keeps the "time left above NEXT" always truthful across screens.
  // ==========================================
  const lastSeekSyncCtRef = useRef(null);
  const lastSeekSyncTsRef = useRef(0);

  // Primary: listen to seeking/seeked events
  useEffect(() => {
    if (!isWeb) return;
    if (!sharedWebPlayer) return;
    if (!resolvedActive) return;

    const a = audioRef.current;
    if (!a || typeof a.addEventListener !== 'function') return;

    const onSeeking = () => {
      // marker only (we recalc on seeked)
      lastSeekSyncCtRef.current =
        Number.isFinite(a.currentTime) ? a.currentTime : (Number(webCurrentTime) || 0);
    };

    const onSeeked = () => {
      const ct = Number.isFinite(a.currentTime) ? a.currentTime : (Number(webCurrentTime) || 0);
      // Persist the new position so the next screen can rehydrate immediately.
      try {
        const pickedId = selectedItem?.id ?? selectedItem?._meta?.id ?? selectedItem?._meta?.record?.id ?? null;
        if (pickedId) persistNowPlaying(pickedId);
      } catch (e) {}
      // Recalibrate the countdown based on the actual audio position.
      scheduleRecalcAfterSeek(ct, 'seeked');
    };

    try {
      a.addEventListener('seeking', onSeeking);
      a.addEventListener('seeked', onSeeked);
    } catch (e) {}

    return () => {
      try {
        a.removeEventListener('seeking', onSeeking);
        a.removeEventListener('seeked', onSeeked);
      } catch (e) {}
    };
  }, [isWeb, sharedWebPlayer, resolvedActive, webAudioSrc, countdownTime, webCurrentTime, selectedItem]);

  // Fallback: detect big currentTime jumps (some browsers / situations)
  useEffect(() => {
    if (!isWeb) return;
    if (!sharedWebPlayer) return;
    if (!resolvedActive) return;

    const a = audioRef.current;
    if (!a) return;

    const ct = Number.isFinite(a.currentTime) ? a.currentTime : (Number(webCurrentTime) || 0);
    const prev = lastSeekSyncCtRef.current;

    if (prev == null) {
      lastSeekSyncCtRef.current = ct;
      return;
    }

    const delta = Math.abs(ct - prev);
    lastSeekSyncCtRef.current = ct;

    // Natural playback increments are small (<~0.5s between renders).
    // Large jumps usually mean seek/scrub or programmatic set currentTime.
    if (delta > 1.2) {
      const now = Date.now();
      const last = Number(lastSeekSyncTsRef.current) || 0;
      if (now - last > 200) {
        lastSeekSyncTsRef.current = now;
        try {
        const pickedId = selectedItem?.id ?? selectedItem?._meta?.id ?? selectedItem?._meta?.record?.id ?? null;
        if (pickedId) persistNowPlaying(pickedId);
      } catch (e) {}
      scheduleRecalcAfterSeek(ct, 'seek-detect');
      }
    }
  }, [isWeb, sharedWebPlayer, resolvedActive, webCurrentTime, webAudioSrc, countdownTime, selectedItem]);



  const webSeekToRatio = (ratio) => {
    if (!isWeb) return;
    const a = audioRef.current;
    if (!a) return;
    const dur = Number.isFinite(a.duration) ? a.duration : 0;
    if (!dur || dur <= 0) return;

    const target = clamp(ratio, 0, 1) * dur;
    try {
      a.currentTime = target;
    } catch (e) {}

    // ✅ IMPORTANT: user moved the progress slider -> recalc countdown.
    try {
      const pickedId = selectedItem?.id ?? selectedItem?._meta?.id ?? selectedItem?._meta?.record?.id ?? null;
      if (pickedId) persistNowPlaying(pickedId);
    } catch (e) {}
    scheduleRecalcAfterSeek(target, 'seek');
  };

  const measureSeekRect = (e) => {
    const node = seekTrackRef.current;
    if (!node) return;

    // RNW/Web: ref may be a DOM node. Prefer getBoundingClientRect (viewport coords).
    try {
      if (typeof node.getBoundingClientRect === 'function') {
        const r = node.getBoundingClientRect();
        if (r && typeof r.left === 'number' && typeof r.width === 'number' && r.width > 1) {
          seekRectRef.current = { left: r.left, w: r.width };
          return;
        }
      }
    } catch (err) {}

    // RN: fallback
    if (typeof node.measureInWindow !== 'function') return;
    try {
      node.measureInWindow((x, y, w, h) => {
        if (typeof x === 'number' && typeof w === 'number' && w > 1) {
          // measureInWindow uses screen coords; treat x as "left"
          seekRectRef.current = { left: x, w };
        }
      });
    } catch (err) {}
  };

  const onSeekResponder = (e) => {
    // One coordinate system for Web/PWA:
    // use clientX (viewport coords) together with getBoundingClientRect().left (viewport coords).
    const ev = e?.nativeEvent || {};
    const rect = seekRectRef.current || {};
    const w = rect?.w || seekBarWidthRef.current || 1;
    if (w <= 1) return;

    const innerW = Math.max(1, w - seekInsetX * 2);

    // RNW: clientX is viewport-based; pageX includes scroll. Prefer clientX.
    let clientX = ev.clientX;
    if (typeof clientX !== 'number') {
      // Fallback: derive from pageX if available
      const pageX = ev.pageX;
      if (typeof pageX === 'number') {
        try {
          const sx = typeof window !== 'undefined' && typeof window.scrollX === 'number' ? window.scrollX : 0;
          clientX = pageX - sx;
        } catch (err) {
          clientX = pageX;
        }
      }
    }
    if (typeof clientX !== 'number') {
      // Final fallback: local locationX (can be wrong under transforms, but better than nothing)
      const xRaw = ev.locationX;
      const wLocal = seekBarWidthRef.current || 1;
      if (typeof xRaw !== 'number' || wLocal <= 1) return;
      const innerW2 = Math.max(1, wLocal - seekInsetX * 2);
      const xInner2 = clamp(xRaw - seekInsetX, 0, innerW2);
      webSeekToRatio(xInner2 / innerW2);
      return;
    }

    const left = typeof rect.left === 'number' ? rect.left : 0;
    const xInner = clamp(clientX - left - seekInsetX, 0, innerW);
    webSeekToRatio(xInner / innerW);
  };

  const webToggleMute = () => {
    if (!isWeb) return;
    const a = audioRef.current;
    if (!a) return;
    try {
      a.muted = !a.muted;
      setWebIsMuted(Boolean(a.muted));
    } catch (e) {}
  };

  // Button Theme (unified for ALL player buttons)
  // - No "inactive" state (per project decision)
  // - Only PREV can be disabled
  // Independent axes:
  // - viewMode controls layout only
  // - themeSize controls styles only
  const rawThemeSize =
    mergedButtonStyleOptions.themeSize ??
    safePlayerButtonOptions.themeSize ??
    mergedButtonStyleOptions.themeSize ??
    'small';

  // UI view switcher (same screen): small = compact layout, big = full layout
  const normalizedViewMode = normalizeViewModeInput(uiViewMode || viewMode);
  const isSmallView = normalizedViewMode === 'small';
  const isBigView = !isSmallView;

  // Effective visibility in BIG (Full) view:
  // The top-right toggle MUST override any other options (including "Show Picture").
  // OFF => hide picture, show text. ON => show picture, hide text.
  const effectiveShowPicture = isBigView ? Boolean(isPictureOnly) : Boolean(showPicture);
  const effectiveShowText = isBigView ? !Boolean(isPictureOnly) : true;

  // Layout compact/full must be driven ONLY by viewMode.
  // themeSize ('slim') is a STYLE preset and must NOT lock the layout; otherwise starting in compact could block expanding.
  const isCompactView = isSmallView;

  // Progress-bar horizontal geometry:
  // - BIG view: align to the visual outer edges of the 5 transport buttons.
  // - SMALL/compact view: keep the legacy inner inset.
  const seekInsetX = isCompactView ? SEEK_INSET : 0;
  const progressRatio = webDuration > 0 ? clamp(webCurrentTime / webDuration, 0, 1) : 0;
  const seekW = seekBarWidthRef.current || 1;
  const innerW = Math.max(1, seekW - seekInsetX * 2);
  const fillPx = Math.round(progressRatio * innerW);
  const thumbLeftPx = seekInsetX + fillPx;

  // Progress-Bar vertical alignment:
  // Keep the center of the thumb locked to the center of the track in ANY mode and ANY settings.
  // IMPORTANT: base heights must stay in sync with styles.seekTrack (22) and styles.seekTrackSlim (10).
  const seekTrackBoxHeightBase = isCompactView ? 10 : 22;
  const seekTrackBoxHeight = Math.max(seekTrackBoxHeightBase, progressHeight, progressThumbSizeClamped);
  const progressTrackTop = Math.round((seekTrackBoxHeight - progressHeight) / 2);
  const progressThumbTop = Math.round((seekTrackBoxHeight - progressThumbSizeClamped) / 2);
  const progressThumbTranslateX = -Math.round(progressThumbSizeClamped / 2);

  const normalizedThemeSize = normalizeThemeSizeInput(rawThemeSize);
  const effectiveThemeSize = normalizedThemeSize;

  const AudioCapsuleWrapper = View;
  const audioCapsuleWrapperProps = {};


  const themeScale = isCompactView ? 0.75 : 0.9;

const ICON_COLOR_DARK = mergedButtonStyleOptions.iconColorActive || mergedButtonStyleOptions.iconColor || mergedButtonStyleOptions.iconColorActive || mergedButtonStyleOptions.iconColor || '#425466';
const ICON_COLOR_DISABLED = mergedButtonStyleOptions.iconColorInactive || mergedButtonStyleOptions.iconColorInactive || 'rgba(66,84,102,0.25)';

const SURFACE_BG = mergedButtonStyleOptions.surfaceBgActive || mergedButtonStyleOptions.surfaceBgActive || NEO_BG;
const PLAYER_BTN_RADIUS = Number(
  mergedButtonStyleOptions.borderRadius ?? mergedButtonStyleOptions.borderRadius ?? 999
);
const PLAYER_BTN_BORDER_ENABLED = !!(mergedButtonStyleOptions.enableBorder ?? mergedButtonStyleOptions.enableBorder);
const PLAYER_BTN_BORDER_WIDTH = PLAYER_BTN_BORDER_ENABLED
  ? Number(mergedButtonStyleOptions.borderWidth ?? mergedButtonStyleOptions.borderWidth ?? 0)
  : 0;
const PLAYER_BTN_BORDER_COLOR = String(
  mergedButtonStyleOptions.borderColor || mergedButtonStyleOptions.borderColor || 'transparent'
);
const PLAYER_BTN_SHADOW_ENABLED = !!(mergedButtonStyleOptions.enableShadow ?? mergedButtonStyleOptions.enableShadow);
const PLAYER_BTN_SHADOW_COLOR = String(
  mergedButtonStyleOptions.shadowColor || mergedButtonStyleOptions.shadowColor || '#000000'
);
const PLAYER_BTN_SHADOW_OFFSET_X = Number(
  mergedButtonStyleOptions.shadowOffsetX ?? mergedButtonStyleOptions.shadowOffsetX ?? 0
);
const PLAYER_BTN_SHADOW_OFFSET_Y = Number(
  mergedButtonStyleOptions.shadowOffsetY ?? mergedButtonStyleOptions.shadowOffsetY ?? 2
);
const PLAYER_BTN_SHADOW_RADIUS = Number(
  mergedButtonStyleOptions.shadowRadius ?? mergedButtonStyleOptions.shadowRadius ?? 6
);
const playerBtnFrameStyle = {
  borderRadius: PLAYER_BTN_RADIUS,
  borderWidth: PLAYER_BTN_BORDER_WIDTH,
  borderColor: PLAYER_BTN_BORDER_COLOR
};
const playerBtnShadowStyle = PLAYER_BTN_SHADOW_ENABLED
  ? (Platform.OS === 'web'
      ? {
          boxShadow: `${PLAYER_BTN_SHADOW_OFFSET_X}px ${PLAYER_BTN_SHADOW_OFFSET_Y}px ${PLAYER_BTN_SHADOW_RADIUS}px ${PLAYER_BTN_SHADOW_COLOR}`
        }
      : {
          shadowColor: PLAYER_BTN_SHADOW_COLOR,
          shadowOffset: { width: PLAYER_BTN_SHADOW_OFFSET_X, height: PLAYER_BTN_SHADOW_OFFSET_Y },
          shadowOpacity: 0.35,
          shadowRadius: PLAYER_BTN_SHADOW_RADIUS,
          elevation: Math.max(1, Math.round(PLAYER_BTN_SHADOW_RADIUS))
        })
  : (Platform.OS === 'web' ? { boxShadow: 'none' } : {
      shadowColor: 'transparent',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0
    });

const SURFACE_BG_DISABLED = mergedButtonStyleOptions.surfaceBgActive || mergedButtonStyleOptions.surfaceBgActive || SURFACE_BG;

const ICON_SMALL_SIZE = Math.max(12, Math.round(18 * themeScale));
const ICON_MED_SIZE = Math.max(14, Math.round(26 * themeScale));
const ICON_BIG_SIZE = Math.max(18, Math.round(34 * themeScale));
const SLIM_PLAY_SIZE = Math.round(34 * themeScale);

const smallDim = {
  width: Math.max(28, Math.round(36 * themeScale)),
  height: Math.max(28, Math.round(36 * themeScale)),
  borderRadius: Math.max(18, Math.round(27 * themeScale))
};
const medDim = {
  width: Math.max(40, Math.round(54 * themeScale)),
  height: Math.max(40, Math.round(54 * themeScale)),
  borderRadius: Math.max(24, Math.round(36 * themeScale))
};
const bigDim = {
  width: Math.max(52, Math.round(72 * themeScale)),
  height: Math.max(52, Math.round(72 * themeScale)),
  borderRadius: Math.max(30, Math.round(46 * themeScale))
};

const nextTimerStyle = {
  top: Math.round(-16 * themeScale),
  fontSize: Math.max(9, Math.round(10 * themeScale))
};

// Progress-Bar: stable read from
// 1) progressBar (current group)
// 2) progressBarOptions (legacy group)
// 3) legacy flat keys (root)
// NOTE: no fallback to generic backgroundColor to avoid style bleed from Button Style Options (removed).
const progressSources = [
  safeProgressBar,
  safeProgressBarLegacy,
  (legacyFlatProps && typeof legacyFlatProps === 'object') ? legacyFlatProps : {},
];

const pickProgressValue = (keys, fallback, { allowEmptyString = false } = {}) => {
  for (const src of progressSources) {
    if (!src || typeof src !== 'object') continue;
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
      const value = src[key];
      if (value == null) continue;
      if (!allowEmptyString && typeof value === 'string' && value.trim() === '') continue;
      return value;
    }
  }
  return fallback;
};

const toNumberOr = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const toBooleanOr = (value, fallback) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(s)) return true;
    if (['false', '0', 'no', 'off'].includes(s)) return false;
  }
  return fallback;
};

const progressTrackHeightRaw = pickProgressValue(
  ['trackHeight', 'progressTrackHeight', 'seekTrackHeight'],
  8
);

const progressTrackRadiusRaw = pickProgressValue(
  ['trackRadius', 'progressTrackRadius', 'seekTrackRadius'],
  2
);

const progressTrackBackgroundColor = pickProgressValue(
  [
    'trackBackgroundColor',
    'progressTrackBackgroundColor',
    'progressTrackColor',
    'seekTrackBackgroundColor',
    'seekTrackColor'
  ],
  'rgba(120,140,160,0.18)'
);

const progressFillColor = pickProgressValue(
  ['fillColor', 'progressFillColor', 'seekFillColor'],
  'rgba(21,126,236,0.85)'
);

const progressBorderWidth = toNumberOr(
  pickProgressValue(['trackBorder', 'border', 'progressBorder', 'seekTrackBorder'], 2),
  2
);

const progressBorderColor = pickProgressValue(
  ['trackBorderColor', 'borderColor', 'progressBorderColor', 'seekTrackBorderColor'],
  'rgba(128,128,128,1)'
);

const progressBorderRadius = toNumberOr(
  pickProgressValue(['trackBorderRadius', 'borderRadius', 'progressBorderRadius', 'seekTrackBorderRadius'], 2),
  2
);

const progressThumbEnabled = toBooleanOr(
  pickProgressValue(['thumbEnabled', 'progressThumbEnabled', 'seekThumbEnabled'], true),
  true
);

const progressThumbSize = toNumberOr(
  pickProgressValue(['thumbSize', 'progressThumbSize', 'seekThumbSize'], 12),
  12
);

const progressThumbColor = pickProgressValue(
  ['thumbColor', 'progressThumbColor', 'seekThumbColor'],
  '#FFFFFF'
);

const progressTrackShadowEnabled = toBooleanOr(
  pickProgressValue(['trackShadowEnabled', 'progressTrackShadowEnabled', 'seekTrackShadowEnabled'], false),
  false
);

const progressTrackShadowSize = toNumberOr(
  pickProgressValue(['trackShadowSize', 'progressTrackShadowSize', 'seekTrackShadowSize'], 8),
  8
);

const progressUseGradientFill = toBooleanOr(
  pickProgressValue(['useGradientFill', 'progressUseGradientFill', 'seekUseGradientFill'], false),
  false
);

const progressFillGradientStart = pickProgressValue(
  ['fillGradientStart', 'progressFillGradientStart', 'seekFillGradientStart'],
  '#4FACFE'
);

const progressFillGradientEnd = pickProgressValue(
  ['fillGradientEnd', 'progressFillGradientEnd', 'seekFillGradientEnd'],
  '#00F2FE'
);

const progressHeight = clamp(Number(progressTrackHeightRaw), 2, 16);
const progressCornerRadius = clamp(Number(progressTrackRadiusRaw), 0, 6);
const progressThumbSizeClamped = clamp(Number(progressThumbSize), 6, 48);
  // NOTE: vertical positioning (top) for Track/Fill/Thumb is computed later after viewMode is known,
  // so the THUMB CENTER stays locked to the TRACK CENTER for any sizes and modes.

const progressTrackInactive = progressTrackBackgroundColor;

const progressShadowStyle = progressTrackShadowEnabled
  ? {
      shadowColor: '#000000',
      shadowOpacity: 0.2,
      shadowRadius: clamp(progressTrackShadowSize, 0, 40) / 2,
      shadowOffset: { width: 0, height: Math.max(1, clamp(progressTrackShadowSize, 0, 40) / 6) },
      elevation: Math.max(0, Math.round(clamp(progressTrackShadowSize, 0, 40) / 4))
    }
  : null;

const progressBorderStyle = {
  borderWidth: clamp(progressBorderWidth, 0, 16),
  borderColor: progressBorderColor,
  borderRadius: clamp(progressBorderRadius, 0, 24)
};

const progressFillBaseStyle = progressUseGradientFill
  ? ({
      backgroundColor: progressFillGradientStart,
      ...(Platform.OS === 'web'
        ? { backgroundImage: `linear-gradient(90deg, ${progressFillGradientStart}, ${progressFillGradientEnd})` }
        : {})
    })
  : { backgroundColor: progressFillColor };

const progressThumbBaseStyle = { backgroundColor: progressThumbColor };

// Neumorphism hover/pressed bg (uses unified surface bg as base)
const modeBtnBg = isPressed ? '#E2E7F0' : isHover ? '#E8EDF5' : SURFACE_BG;

  const iconScale = 0.70;
  const iconPercent = `${Math.round(iconScale * 100)}%`;
  const iconMargin = `${Math.round((100 - iconScale * 100) / 2)}%`;

  const isPrevDisabled = historyUi.index <= 0;

  // ✅ Neumorphic “inset” picture
  // Runtime (including runtime-dev): if pictureUrl is empty, show an EMPTY capsule (no debug labels)
  // Editor UI: if pictureUrl is empty, show preview placeholder (optionally with keys)
  const renderPictureEmptyCapsule = () => {
    const w = Number(pictureWidth) || 220;
    const h = Number(pictureHeight) || 220;

    return (
      <View style={styles.pictureWrap}>
        <View style={styles.pictureNeomorphWrap}>
          <View style={styles.pictureInset}>
            <View
              style={{
                width: w,
                height: h,
                borderRadius: Number(pictureRadius) || 0
              }}
            />
          </View>
        </View>
        {eqDebug ? (
          <View style={styles.eqDebugPill}>
            <Text style={styles.eqDebugText}>
              SB:{eqSmartBind ? eqDebugSource : 'off'}
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

  

  const renderEqualizerOverlay = (w, h) => {
    if (!eqEnabled) return null;

    // Center-bottom inside the picture capsule
    const totalBarsWidth = eqBars * eqBarWidth + Math.max(0, eqBars - 1) * eqBarGap;

    const showPeaks = Boolean(eqCfg.peakHold ?? EQUALIZER_DEFAULTS.peakHold);
    const barColor = eqCfg.barColor || EQUALIZER_DEFAULTS.barColor;

    return (
      <View
        pointerEvents="none"
        style={[
          styles.eqOverlay,
          {
            width: w,
            height: h,
            opacity: eqOpacity,
          },
        ]}
      >
        <View
          style={{
            position: 'absolute',
            left: Math.max(0, Math.round((w - totalBarsWidth) / 2)),
            bottom: eqBottomOffset,
            width: totalBarsWidth,
            height: eqMaxH,
            flexDirection: 'row',
            alignItems: 'flex-end',
          }}
        >
        {eqHeights.map((barH, idx) => {
            const barHpx = Math.max(1, Math.round(barH));
            const peak = showPeaks ? (eqPeaks[idx] ?? barH) : null;
            const peakBottom = showPeaks ? Math.max(0, Math.round(peak) - 1) : 0;

            return (
              <View
                key={`eq_${idx}`}
                style={{
                  width: eqBarWidth,
                  height: eqMaxH,
                  marginRight: idx === eqHeights.length - 1 ? 0 : eqBarGap,
                  justifyContent: 'flex-end',
                  alignItems: 'center',
                  position: 'relative'
                }}
              >
                {showPeaks ? (
                  <View
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: peakBottom,
                      height: 2,
                      borderRadius: 1,
                      backgroundColor: barColor,
                      opacity: 0.75
                    }}
                  />
                ) : null}

                <View
                  style={{
                    width: eqBarWidth,
                    height: barHpx,
                    borderRadius: eqCornerRadius,
                    backgroundColor: barColor
                  }}
                />
              </View>
            );
          })}
        </View>
        {eqDebug ? (
          <View style={styles.eqDebugPill}>
            <Text style={styles.eqDebugText}>
              SB:{eqSmartBind ? eqDebugSource : 'off'}
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

const renderPicture = () => {
    if (!effectiveShowPicture) return null;
    // In Adalo editor preview, keep picture block visible even if URL is missing
    if (!pictureUrl) {
      return isAdaloEditor ? renderPicturePreview() : renderPictureEmptyCapsule();
    }

    const w = Number(pictureWidth) || 220;
    const h = Number(pictureHeight) || 220;

    return (
      <View style={styles.pictureWrap}>
        <View style={styles.pictureNeomorphWrap}>
          <View style={styles.pictureInset}>
            <Image
              source={{ uri: pictureUrl }}
              style={{
                width: w,
                height: h,
                borderRadius: Number(pictureRadius) || 0
              }}
              resizeMode="cover"
            />
            {renderEqualizerOverlay(w, h)}
          </View>
        </View>
      </View>
    );
  };

  // Runtime empty state (no selected item yet): show ONLY layout placeholders,
  // without debug labels/keys.
  const renderRuntimeEmptyState = () => (
    <>
      {/* Picture */}
      {effectiveShowPicture && picturePosition === 'top' ? renderPictureEmptyCapsule() : null}
      {effectiveShowPicture && picturePosition === 'middle' ? renderPictureEmptyCapsule() : null}
      {effectiveShowPicture && picturePosition === 'bottom' ? renderPictureEmptyCapsule() : null}
    </>
  );



  // ======================
  // Editor preview helpers
  // ======================
  const normalizedPreviewMode = String(previewMode || 'values').toLowerCase();
  const isPreviewKeys = normalizedPreviewMode === 'keys';
  const isPreviewLayout = normalizedPreviewMode === 'layout';

  const previewText = (label, key, sample) => {
    if (isPreviewLayout) return '';
    if (isPreviewKeys) return key || `(key: ${label} not set)`;
    return sample;
  };

  const renderPicturePreview = () => {
    if (!effectiveShowPicture) return null;

    const w = Number(pictureWidth) || 220;
    const h = Number(pictureHeight) || 220;

    const posLabel = String(picturePosition || 'top').toUpperCase();
    const r = Number(pictureRadius) || 0;

    return (
      <View style={styles.pictureWrap}>
        <View style={styles.pictureNeomorphWrap}>
          <View style={styles.pictureInset}>
            <View
              style={[
                styles.previewPicturePlaceholder,
                {
                  width: w,
                  height: h,
                  borderRadius: Number(pictureRadius) || 0
                }
              ]}
            >
              {!isPreviewLayout && (
                <>
                  <Text style={styles.previewPictureLabel}>
                    {previewText('picture', pictureFieldKey, 'Picture preview')}
                  </Text>
                  <Text style={styles.previewPictureMeta}>{`${posLabel}  •  ${w}×${h}  •  r=${r}`}</Text>
                </>
              )}
            </View>
          </View>
        </View>
      </View>
    );
  };



  const renderRunningLinePreview = () => {
    const compact = !!isCompactView;
    const radius = compact ? Math.max(0, Number(runningLineRadius) || 0) : runningLineRadius;
    const previewBg =
      typeof runningLineBackgroundColor === 'string' && runningLineBackgroundColor.trim()
        ? runningLineBackgroundColor
        : 'rgba(24,28,34,0.92)';
    const previewColor =
      typeof runningLineTextColor === 'string' && runningLineTextColor.trim()
        ? runningLineTextColor
        : '#FFFFFF';
    const previewSample = 'Running Line — test text';

    return (
      <View
        style={{
          width: capsuleWidthSetting,
          maxWidth: '100%',
          alignSelf: 'center',
          marginTop: 12,
          marginBottom: 10,
          paddingHorizontal: 6,
        }}
      >
        <View
          style={{
            width: '100%',
            paddingHorizontal: 12,
            paddingVertical: 7,
            borderRadius: radius,
            backgroundColor: previewBg,
            minHeight: 34,
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: previewColor,
              fontSize: compact ? 14 : 16,
              lineHeight: compact ? 16 : 18,
            }}
          >
            {previewSample}
          </Text>
        </View>
      </View>
    );
  };

  const renderFieldsPreview = () => (
    <ScrollView style={{ flex: 1, width: capsuleWidthSetting, maxWidth: '100%', alignSelf: 'center' }} contentContainerStyle={[{ flexGrow: 1, paddingVertical: 10 }, textScrollContentLayoutStyle]}>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.IVR_Root]}>
          {previewText('IVR_Root', IVR_RootKey, 'IVR_Root')}
        </Text>
      </View>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.RUS]}>{previewText('RUS', RUSKey, 'RUS')}</Text>
      </View>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.RUS_PS]}>
          {previewText('RUS_PS', RUS_PSKey, 'RUS_PS')}
        </Text>
      </View>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.Trans]}>{previewText('Trans', TransKey, 'Trans')}</Text>
      </View>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.Trans_PS]}>
          {previewText('Trans_PS', Trans_PSKey, 'Trans_PS')}
        </Text>
      </View>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.IVR]}>{previewText('IVR', IVRKey, 'IVR')}</Text>
      </View>
      <View style={styles.fieldBlock}>
        <Text style={[styles.fieldText, fieldStyles.IVR_PS]}>
          {previewText('IVR_PS', IVR_PSKey, 'IVR_PS')}
        </Text>
      </View>
    </ScrollView>
  );

  const renderEditorPreview = () => {
    const editorPreviewBottomReserve = isSmallView ? 128 : 320;

    return (
      <View style={{ flex: 1, width: '100%', paddingBottom: editorPreviewBottomReserve }}>
        {isSmallView ? null : (
          effectiveShowPicture ? (
            <View style={[styles.pictureStage, pictureStageLayoutStyle, { justifyContent: pictureStageJustify }]}>
              {renderPicturePreview()}
            </View>
          ) : (
            renderFieldsPreview()
          )
        )}
        {!isSmallView ? <View style={{ marginTop: 'auto', paddingBottom: 8 }}>{renderRunningLinePreview()}</View> : null}
      </View>
    );
  };

  const renderEditorPlayerShellPreview = () => (
    <>
      {/* Keep player shell for layout */}
      {isWeb && (
        <View style={styles.audioBox}>
          <AudioCapsuleWrapper style={[styles.audioCapsule, { width: capsuleWidthSetting, maxWidth: '100%' }]} {...audioCapsuleWrapperProps}>
            <View
              style={[
                styles.audioCapsuleInner,
                isCompactView ? styles.audioCapsuleInnerSlim : null,
                !isCompactView ? { paddingTop: 22, minHeight: 272 } : null,
              ]}
            >
              <View style={[styles.ivrRootTickerWrap, { width: '100%', marginBottom: isCompactView ? 6 : 16, minHeight: isCompactView ? 20 : 44 }]}> 
                <View
                  style={{
                    width: '100%',
                    paddingHorizontal: isCompactView ? 0 : 10,
                    paddingVertical: isCompactView ? 0 : 10,
                    borderRadius: isCompactView ? 0 : runningLineRadius,
                    backgroundColor: isCompactView ? 'transparent' : runningLineBackgroundColor,
                    minHeight: isCompactView ? 16 : 40,
                    justifyContent: 'center',
                    overflow: 'hidden',
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: runningLineTextColor,
                      fontSize: isCompactView ? 14 : 17,
                      lineHeight: isCompactView ? 16 : 20,
                    }}
                  >
                    {previewText('Running Line', IVR_RootKey, 'Running Line')}
                  </Text>
                </View>
              </View>

              <View style={[styles.seekTrack, { height: seekTrackBoxHeight }]}>
                <View style={[styles.seekTrackInset, { left: seekInsetX, right: seekInsetX, top: progressTrackTop, height: progressHeight, borderRadius: progressCornerRadius, backgroundColor: progressTrackInactive }]} />
                <View
                  style={[
                    styles.seekFill,
                    {
                      width: 120,
                      left: seekInsetX,
                      top: progressTrackTop,
                      height: progressHeight,
                      borderRadius: progressCornerRadius,
                      ...(progressFillBaseStyle || { backgroundColor: progressFillColor }),
                    },
                  ]}
                />
                {progressThumbEnabled ? (
                  <View style={[styles.seekThumb, { left: (120) - Math.round(progressThumbSizeClamped / 2), top: progressThumbTop, width: progressThumbSizeClamped, height: progressThumbSizeClamped, borderRadius: Math.round(progressThumbSizeClamped / 2), transform: [{ translateX: progressThumbTranslateX }], ...(progressThumbBaseStyle || { backgroundColor: progressThumbColor }) }]} />
                ) : null}
              </View>

        <View style={styles.progressHeaderRow}>
                <Text style={styles.timeTopText}>0:00</Text>
                <View style={styles.seekHeaderSpacer} />
                <Text style={styles.timeTopText}>0:30</Text>
              </View>

              

              <View style={styles.buttonsRow}>
                <View style={[styles.neoCircle, styles.btnSmall, playerBtnFrameStyle, playerBtnShadowStyle, styles.disabledBtn]}>
                  <MaterialIcons name={'volume-up'} size={ICON_SMALL_SIZE} color={'rgba(66,84,102,0.25)'} />
                </View>

                <View style={[styles.neoCircle, styles.btnMed, playerBtnFrameStyle, playerBtnShadowStyle, styles.disabledBtn]}>
                  <MaterialIcons
                    name={'skip-previous'}
                    size={ICON_MED_SIZE}
                    color={'rgba(66,84,102,0.25)'}
                  />
                </View>

                <View style={[styles.neoCircle, styles.btnBig, playerBtnFrameStyle, playerBtnShadowStyle, styles.disabledBtn]}>
                  <MaterialIcons name={'play-arrow'} size={ICON_BIG_SIZE} color={'rgba(66,84,102,0.25)'} />
                </View>

                <View
                  style={[
                    styles.neoCircle,
                    styles.btnMed,
                    { backgroundColor: mainButtonDefaults.backgroundColor || '#007BFF', opacity: 0.75 }
                  ]}
                >
                  <Text style={styles.nextTimerText}>{formatTime(Number(countdownTime) || 0)}</Text>
                  <MaterialIcons name="skip-next" size={ICON_MED_SIZE} color={ICON_COLOR_DARK} />
                </View>

                <View style={[styles.neoCircle, styles.btnSmall, playerBtnFrameStyle, playerBtnShadowStyle, styles.disabledBtn]}>
                  <MaterialIcons
                    name={playMode === 'random' ? 'shuffle' : 'repeat'}
                    size={ICON_SMALL_SIZE}
                    color={'rgba(66,84,102,0.25)'}
                  />
                </View>
              </View>
            </View>
          </AudioCapsuleWrapper>
        </View>
      )}
    </>
  );
  return (
    <View style={[styles.frameRoot, adaloFrameStyle, styles.frameRootSanitize, frameRootLayoutStyle]} onLayout={onFrameRootLayout}>
      <View style={[styles.frameFill, mergedItemBoxStyle, (layoutMode === 'fit' || layoutMode === 'custom') ? { justifyContent: 'center', alignItems: 'center' } : null]}>
      <View style={frameFillLayoutStyle}>
        <View style={[styles.stageArea, { paddingTop: boxContentMarginTop }]}>

          {!isAdaloEditor && selectedItem && !isSmallView && isBigView ? (
            <View style={[styles.bigTopControlsOuter, { width: capsuleWidthSetting, maxWidth: '100%' }]}>
              <View style={styles.bigTopControlsRow}>
                <TouchableOpacity
                  style={[
                    styles.neoCircle,
                    styles.btnSmall,
                    smallDim,
                    playerBtnFrameStyle,
                    playerBtnShadowStyle,
                    styles.bigTopIconBtn,
                    { backgroundColor: SURFACE_BG }
                  ]}
                  onPress={goSmallView}
                  activeOpacity={0.9}
                  accessibilityRole="button"
                  accessibilityLabel="Collapse to compact player"
                >
                  <MaterialIcons name="keyboard-arrow-down" size={ICON_SMALL_SIZE} color={ICON_COLOR_DARK} />
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.neoCircle,
                    styles.btnSmall,
                    smallDim,
                    playerBtnFrameStyle,
                    playerBtnShadowStyle,
                    styles.bigTopIconBtn,
                    { backgroundColor: isPictureOnly ? modeBtnBg : SURFACE_BG }
                  ]}
                  onPress={togglePictureTextMode}
                  activeOpacity={0.9}
                  accessibilityRole="button"
                  accessibilityLabel={isPictureOnly ? 'Show text (hide picture)' : 'Show picture (hide text)'}
                >
                  <MaterialIcons
                    name={isPictureOnly ? 'image' : 'text-fields'}
                    size={ICON_SMALL_SIZE}
                    color={ICON_COLOR_DARK}
                  />
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {isAdaloEditor ? (
            <View style={styles.placeholderContainer}>{renderEditorPreview()}</View>
          ) : selectedItem ? (
            <>
              {!isSmallView && (
                <>
                  {effectiveShowPicture ? (
                    <View style={[styles.pictureStage, pictureStageLayoutStyle, { justifyContent: pictureStageJustify }]}>
                      {renderPicture()}
                    </View>
                  ) : (
                    <ScrollView style={{ flex: 1, width: capsuleWidthSetting, maxWidth: '100%', alignSelf: 'center' }} contentContainerStyle={[{ flexGrow: 1, paddingVertical: 10 }, textScrollContentLayoutStyle]}>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.IVR_Root]}>{IVR_RootValue}</Text>
                                  </View>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.RUS]}>{RUSValue}</Text>
                                  </View>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.RUS_PS]}>{RUS_PSValue}</Text>
                                  </View>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.Trans]}>{TransValue}</Text>
                                  </View>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.Trans_PS]}>{Trans_PSValue}</Text>
                                  </View>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.IVR]}>{IVRValue}</Text>
                                  </View>
                                  <View style={styles.fieldBlock}>
                                    <Text style={[styles.fieldText, fieldStyles.IVR_PS]}>{IVR_PSValue}</Text>
                                  </View>
                                </ScrollView>
                  )}
                </>
              )}
            </>
          ) : (
            <View style={styles.placeholderContainer}>{renderRuntimeEmptyState()}</View>
          )}
        </View>

        {isWeb && (isAdaloEditor || selectedItem) ? (
          <View style={[styles.bottomDock, { paddingBottom: boxCapsuleBottomGap + (layoutCapsuleOffsetY || 0) }]}>

            {isAdaloEditor ? (
              renderEditorPlayerShellPreview()
            ) : (
              <>
                            {/* ===== Web/PWA: Custom Neumorphic Player (HTML5 audio engine hidden) ===== */}
                            {isWeb && (
                              <View style={styles.audioBox}>
                                <AudioCapsuleWrapper style={[styles.audioCapsule, { width: capsuleWidthSetting, maxWidth: '100%' }]} {...audioCapsuleWrapperProps}>
                                  <View style={styles.audioCapsuleInner}>
                                    {/* Hidden audio engine: use shared singleton on Web to keep playback across screens */}

                                    {isWeb && !sharedWebPlayer && (

                                      <audio

                                        ref={audioRef}

                                        src={webAudioSrc}

                                        autoPlay

                                        playsInline

                                        preload="metadata"

                                        style={styles.audioEngineHidden}

                                        onError={onAudioErrorWeb}

                                      />

                                    )}
                                    {isCompactView ? (
                                    <>
                                      <View style={styles.smallControlsLayer}>
                <View style={styles.slimTopRow}>
                                        <View style={styles.slimLeftBlock}>
                                          {/* Expand to BIG when tapping picture (but NOT play/seek controls) */}
                                          {pictureUrl ? (
                                            <Pressable onPress={goBigView} hitSlop={8} style={styles.slimThumbPress}>
                                              <Image source={{ uri: pictureUrl }} style={styles.slimThumb} resizeMode="cover" />
                                            </Pressable>
                                          ) : (
                                            <Pressable onPress={goBigView} hitSlop={8} style={styles.slimThumbPress}>
                                              <View style={styles.slimThumbPlaceholder} />
                                            </Pressable>
                                          )}

                                          <View style={styles.slimInfoBlock}>
                                            {renderIVRRootTickerWeb({ compact: true, wrapStyle: styles.slimTickerWrap })}

                                            <View style={styles.slimTimePress}>
                                              <View style={styles.slimTimeRow}>
                                                <Text style={[styles.slimTimeText, !webIsPlaying ? styles.slimTimeTextPaused : null]}>
                                                  {formatTime(webCurrentTime)} - {formatTime(webDuration)}
                                                </Text>
                                              </View>
                                            </View>
                                          </View>
                                        </View>

                                        <TouchableOpacity
                                          style={[styles.slimPlayBtn, { backgroundColor: SURFACE_BG }]}
                                          onPress={webTogglePlayPause}
                                          activeOpacity={0.9}
                                        >
                                          <MaterialIcons
                                            name={webIsPlaying ? 'pause' : 'play-arrow'}
                                            size={SLIM_PLAY_SIZE}
                                            color={ICON_COLOR_DARK}
                                          />
                                        </TouchableOpacity>
                                      </View>

                                      <View
                                      ref={seekTrackRef}
                                      style={[styles.seekTrack, styles.seekTrackSlim, { height: seekTrackBoxHeight }]}
                                      onLayout={(e) => {
                                        const w = e?.nativeEvent?.layout?.width;
                                        if (typeof w === 'number' && w > 1) seekBarWidthRef.current = w;
                                         measureSeekRect();
                                      }}
                                      onStartShouldSetResponder={() => true}
                                      onResponderGrant={(e) => { measureSeekRect(e); onSeekResponder(e); }}
                                      onResponderMove={onSeekResponder}
                                    >
                                      <View style={[styles.seekTrackInset, { left: seekInsetX, right: seekInsetX, top: progressTrackTop, height: progressHeight, borderRadius: progressCornerRadius, backgroundColor: progressTrackInactive }]} />
                                      <View
                                        style={[
                                          styles.seekFill,
                                          {
                                            width: fillPx,
                                            left: seekInsetX,
                                            top: progressTrackTop,
                                      height: progressHeight,
                                            borderRadius: progressCornerRadius,
                                            ...(progressFillBaseStyle || { backgroundColor: progressFillColor }),
                                          },
                                        ]}
                                      />
                                      {progressThumbEnabled ? (
                                        <View style={[styles.seekThumb, { left: (thumbLeftPx) - Math.round(progressThumbSizeClamped / 2), top: progressThumbTop, width: progressThumbSizeClamped, height: progressThumbSizeClamped, borderRadius: Math.round(progressThumbSizeClamped / 2), transform: [{ translateX: progressThumbTranslateX }], ...(progressThumbBaseStyle || { backgroundColor: progressThumbColor }) }]} />
                                      ) : null}

                                    </View>
                                      </View>



                                    </>
                                  ) : (
                                    <>
                                      {isBigView ? renderIVRRootTickerWeb() : null}

                {/* TOP: time left / duration + progress bar */}
                                    <View
                                      ref={seekTrackRef}
                                      style={[styles.seekTrack, { height: seekTrackBoxHeight }]}
                                      onLayout={(e) => {
                                        const w = e?.nativeEvent?.layout?.width;
                                        if (typeof w === 'number' && w > 1) seekBarWidthRef.current = w;
                                         measureSeekRect();
                                      }}
                                      onStartShouldSetResponder={() => true}
                                      onResponderGrant={(e) => { measureSeekRect(e); onSeekResponder(e); }}
                                      onResponderMove={onSeekResponder}
                                    >
                                      <View style={[styles.seekTrackInset, { left: seekInsetX, right: seekInsetX, top: progressTrackTop, height: progressHeight, borderRadius: progressCornerRadius, backgroundColor: progressTrackInactive }]} />
                                      <View
                                      style={[
                                        styles.seekFill,
                                        {
                                          width: fillPx,
                                          left: seekInsetX,
                                          top: progressTrackTop,
                                      height: progressHeight,
                                          borderRadius: progressCornerRadius,
                                          ...(progressFillBaseStyle || { backgroundColor: progressFillColor }),
                                        },
                                      ]}
                                    />
                                      {progressThumbEnabled ? (
                                        <View style={[styles.seekThumb, { left: (thumbLeftPx) - Math.round(progressThumbSizeClamped / 2), top: progressThumbTop, width: progressThumbSizeClamped, height: progressThumbSizeClamped, borderRadius: Math.round(progressThumbSizeClamped / 2), transform: [{ translateX: progressThumbTranslateX }], ...(progressThumbBaseStyle || { backgroundColor: progressThumbColor }) }]} />
                                      ) : null}

                                    </View>


                        <View style={styles.progressHeaderRow}>
                                      <Text style={styles.timeTopText}>
                                        {webDuration > 0 ? `${formatTime(webCurrentTime)} - ${formatTime(timeLeft)}` : `--:-- - ${formatTime(timeLeft)}`}
                                      </Text>

                                      <View style={styles.seekHeaderSpacer} />

                                      <Text style={styles.timeTopText}>
                                        {webDuration > 0 ? formatTime(webDuration) : '--:--'}
                                      </Text>
                                    </View>

                                    {/* BUTTONS ROW */}
                                    <View style={styles.buttonsRow}>
                                      {/* MUTE */}
                                      <TouchableOpacity
                                        style={[styles.neoCircle, styles.btnSmall, smallDim, playerBtnFrameStyle, playerBtnShadowStyle, { backgroundColor: SURFACE_BG }]}
                                        onPress={webToggleMute}
                                        activeOpacity={0.9}
                                      >
                                        <MaterialIcons
                                          name={webIsMuted ? 'volume-off' : 'volume-up'}
                                          size={ICON_SMALL_SIZE}
                                          color={ICON_COLOR_DARK}
                                        />
                                      </TouchableOpacity>

                                      {/* PREV (history back) */}
                                      <TouchableOpacity
                                        style={[
                                          styles.neoCircle,
                                          styles.btnMed,
                                          medDim,
                                          playerBtnFrameStyle,
                                          playerBtnShadowStyle,
                                          { backgroundColor: isPrevDisabled ? SURFACE_BG_DISABLED : SURFACE_BG },
                                          isPrevDisabled ? styles.disabledBtn : null
                                        ]}
                                        onPress={() => {
                                          if (isPrevDisabled) return;
                                          historyBack();
                                        }}
                                        activeOpacity={0.9}
                                      >
                                        <MaterialIcons
                                          name="skip-previous"
                                          size={ICON_MED_SIZE}
                                          color={isPrevDisabled ? ICON_COLOR_DISABLED : ICON_COLOR_DARK}
                                        />
                                      </TouchableOpacity>

                                      {/* PLAY/PAUSE */}
                                      <TouchableOpacity
                                        style={[styles.neoCircle, styles.btnBig, bigDim, playerBtnFrameStyle, playerBtnShadowStyle, { backgroundColor: SURFACE_BG }]}
                                        onPress={webTogglePlayPause}
                                        activeOpacity={0.9}
                                      >
                                        <MaterialIcons
                                          name={webIsPlaying ? 'pause' : 'play-arrow'}
                                          size={ICON_BIG_SIZE}
                                          color={ICON_COLOR_DARK}
                                        />
                                      </TouchableOpacity>

                                      {/* NEXT (blue) */}
                                      <TouchableOpacity
                                        style={[
                                          styles.neoCircle,
                                          styles.btnMed,
                                          medDim,
                                          playerBtnFrameStyle,
                                          playerBtnShadowStyle,
                                          { backgroundColor: SURFACE_BG }
                                        ]}
                                        onPress={() => {
                                          _cpConsole.log(`[NEXT_CLICK] handleAction(manual) | modeNow=${playModeRef.current}`);
                                          handleAction('manual');
                                        }}
                                        activeOpacity={0.92}
                                      >
                                        <MaterialIcons name="skip-next" size={ICON_MED_SIZE} color={ICON_COLOR_DARK} />
                                      </TouchableOpacity>

                                      {/* SHUFFLE/SEQUENTIAL */}
                                      <TouchableOpacity
                                        style={[styles.neoCircle, styles.btnSmall, smallDim, playerBtnFrameStyle, playerBtnShadowStyle, { backgroundColor: modeBtnBg }]}
                                        onPress={togglePlayMode}
                                        activeOpacity={0.9}
                                        onMouseEnter={() => setIsHover(true)}
                                        onMouseLeave={() => setIsHover(false)}
                                        onPressIn={() => setIsPressed(true)}
                                        onPressOut={() => setIsPressed(false)}
                                      >
                                        <MaterialIcons
                                          name={
								  playMode === "shuffle"
									? "shuffle"
									: playMode === "repeatOne"
									? "repeat-one"
									: "repeat"
								}
                                          size={ICON_SMALL_SIZE}
                                          color={ICON_COLOR_DARK}
                                        />
                                      </TouchableOpacity>
                                    </View>


                                    </>
                                  )}{usingFallbackNow && <Text style={styles.fallbackHint}>{''}</Text>}
                                  </View>
                                </AudioCapsuleWrapper>
                              </View>
                            )}
              </>
            )}
          </View>
        ) : null}
      </View>
      </View>

      {/* Native fallback */}
      {!isWeb && (isEditorLike || selectedItem) && (
        <TouchableOpacity
          style={[
            styles.button,
            {
              backgroundColor: mainButtonDefaults.backgroundColor || '#007BFF',
              borderRadius: mergedButtonStyleOptions.borderRadius || 8,
              width: mainButtonDefaults.buttonWidth || 160,
              height: mainButtonDefaults.buttonHeight || 45,
              borderWidth: mergedButtonStyleOptions.enableBorder ? mergedButtonStyleOptions.borderWidth || 2 : 0,
              borderColor: mergedButtonStyleOptions.enableBorder
                ? mergedButtonStyleOptions.borderColor || '#000000'
                : 'transparent'
            },
            shadowStyle
          ]}
          onPress={() => {
            _cpConsole.log(`[MAIN_CLICK] handleAction(manual) | modeNow=${playModeRef.current}`);
            handleAction('manual');
          }}
        >
          <Text
            style={{
              color: mainButtonDefaults.textColor || '#FFFFFF',
              fontSize: mainButtonDefaults.textSize || 16,
              fontWeight: mainButtonDefaults.fontWeight || 'bold'
            }}
          >
            {`${mainButtonDefaults.text || 'Click Me'} (${formatTime(timeLeft)})`}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  fieldBlock: { marginVertical: 5, alignItems: 'center', width: '100%', alignSelf: 'stretch' },
  fieldText: { fontSize: 20, color: '#333', width: '100%', alignSelf: 'stretch' },

  // Layout docking: keep the player capsule docked to the bottom edge of the Adalo frame
  frameRoot: {
    flex: 1,
    width: '100%',
    height: '100%',
    alignItems: 'center',
  },
  frameRootSanitize: {
    padding: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    paddingLeft: 0,
    paddingRight: 0,
    paddingTop: 0,
    paddingBottom: 0,
    margin: 0,
    marginHorizontal: 0,
    marginVertical: 0,
    marginLeft: 0,
    marginRight: 0,
    marginTop: 0,
    marginBottom: 0,
  },
  frameFill: {
    width: '100%',
    height: '100%',
    minWidth: 0,
    minHeight: 0,
    alignSelf: 'stretch',
    marginTop: 0,
    marginBottom: 0,
  },
  stageArea: {
    flex: 1,
    minHeight: 0,
    width: '100%',
    alignSelf: 'stretch',
  },
  bottomDock: {
    width: '100%',
    alignSelf: 'stretch',
  },
  pictureStage: {
    flex: 1,
    width: '100%',
    alignSelf: 'stretch',
    alignItems: 'center',
  },


  pictureWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 10
  },

  // Neumorphic inset frame for picture ("pressed" look)
  pictureNeomorphWrap: {
    backgroundColor: '#E9EDF3',
    borderRadius: 18,
    padding: 6,

    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.65)',

    shadowColor: '#000',
    shadowOpacity: 0.10,
    shadowRadius: 12,
    shadowOffset: { width: 7, height: 9 },
    elevation: 2,

    // RN Web
    boxShadow: '8px 10px 16px rgba(17,24,39,0.14), -8px -10px 16px rgba(255,255,255,0.92)'
  },

  pictureInset: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#DDE3EA',

    borderWidth: 1,
    borderColor: 'rgba(200,210,225,0.9)',

    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 6, height: 8 },
    elevation: 1,

    // RN Web
    boxShadow:
      'inset 6px 7px 12px rgba(17,24,39,0.12), inset -6px -7px 12px rgba(255,255,255,0.80)'
  },

  // Equalizer overlay (center-bottom of the picture)
  eqOverlay: {
    position: 'absolute',
    zIndex: 10,
    elevation: 10,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end'
  },
  eqDebugPill: {
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.35)'
  },
  eqDebugText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#FFFFFF'
  },

  audioBox: { alignItems: 'center', width: '100%' },

  // Capsule
  audioCapsule: {
    width: '100%',
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: NEO_BG,

    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.65)',

    shadowColor: '#000',
    shadowOpacity: 0.10,
    shadowRadius: 14,
    shadowOffset: { width: 8, height: 10 },
    elevation: 4,

    boxShadow: NEO_SHADOW_WEB
  },
  audioCapsuleInner: {
    paddingHorizontal: 16,
    paddingVertical: 14
  },

    audioCapsuleInnerSlim: {
      paddingVertical: 8,
      paddingHorizontal: 12
    },

    seekTrackSlim: {
      height: 10
    },

    slimTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8
    },
    slimLeftBlock: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      minWidth: 0,
	  paddingRight: 12, // ← оставляет место под кнопку
    },
    slimThumb: {
      width: 44,
      height: 44,
      borderRadius: 10,
      marginRight: 12
    },
    slimThumbPlaceholder: {
      width: 44,
      height: 44,
      borderRadius: 10,
      marginRight: 12,
      backgroundColor: '#999',
      opacity: 0.25
    },
    slimTitle: {
      flex: 1,
      color: '#FFFFFF',
      fontSize: 20,
      fontWeight: '600'
    },
    slimPlayBtn: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center'
    },


  audioEngineHidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    pointerEvents: 'none'
  },

  // BIG header controls (collapse arrow + picture/text toggle)
  bigTopControlsOuter: {
    alignSelf: 'center',
    marginBottom: 12,
    zIndex: 20
  },
  bigTopControlsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6
  },
  bigTopIconBtn: {
    alignItems: 'center',
    justifyContent: 'center'
  },

  ivrRootTickerWrap: {
    width: '100%',
    marginBottom: 10
  },


  // Progress header
  progressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 0
	
  },
  timeTopText: {
	marginTop: 12,
    fontSize: 12,
    fontWeight: '500',
    color: '#425466'
  },
  seekHeaderSpacer: { flex: 1 },

  // Seek track
  seekTrack: {
    width: '100%',
    height: 22,
    borderRadius: 12,
    backgroundColor: 'transparent',
    justifyContent: 'center',
    borderWidth: 0,
    borderColor: 'transparent',
    shadowColor: 'transparent',
    shadowOpacity: 0,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 0 },
    elevation: 0,
    boxShadow: 'none'
  },
  seekTrackInset: {
    position: 'absolute',
    left: 10,
    right: 10,
    height: 7,
    borderRadius: 7,
    backgroundColor: 'rgba(120,140,160,0.18)'
  },
  seekFill: {
    position: 'absolute',
    left: 10,
    height: 7,
    borderRadius: 7,
    backgroundColor: 'rgba(21,126,236,0.85)'
  },
  seekThumb: {
    position: 'absolute',
    top: 2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    transform: [{ translateX: -9 }],



    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 6, height: 10 },
    elevation: 3,

    borderWidth: 0,
    borderColor: 'rgba(200,210,225,0.9)'
  },

  // Buttons row
  buttonsRow: {
    marginTop: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },

  neoCircle: {
    backgroundColor: NEO_BG,
    alignItems: 'center',
    justifyContent: 'center',

    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.6)',

    shadowColor: '#000',
    shadowOpacity: 0.10,
    shadowRadius: 12,
    shadowOffset: { width: 7, height: 9 },
    elevation: 3,

    boxShadow: '10px 11px 18px rgba(17,24,39,0.16), -10px -11px 18px rgba(255,255,255,0.92)'
  },

  // Sizes
  btnSmall: { width: 36, height: 36, borderRadius: 27 },
  btnMed: { width: 54, height: 54, borderRadius: 36 },
  btnBig: { width: 72, height: 72, borderRadius: 46 },

  disabledBtn: {
    opacity: 0.45
  },

  // Next blue circle
  nextCircle: {
    alignItems: 'center',
    justifyContent: 'center',

    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 8, height: 10 },
    elevation: 5
  },
  nextTimerText: {
    position: 'absolute',
    top: -16,
    fontSize: 10,
    fontWeight: '500',
    color: '#666',
    opacity: 0.95
  },

  fallbackHint: {
    marginTop: 8,
    fontSize: 12,
    color: '#666',
    textAlign: 'center'
  },

  button: { alignItems: 'center', justifyContent: 'center' },
  placeholderContainer: { flex: 1 },

  // Editor preview
  previewPicturePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EEF2F7',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.08)'
  },
  previewPictureLabel: {
    fontSize: 12,
    color: '#777',
    textAlign: 'center',
    paddingHorizontal: 12
  },

  // Slim: make ticker take remaining space in row
  slimTickerWrap: {
    flex: 1,
    minWidth: 0,
    marginBottom: 0,
    width: 'auto'
  },
  slimInfoBlock: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    justifyContent: 'center'
  },
  slimTimeRow: {
    marginTop: 4
  },
  // Small -> Big tap targets (requirements-driven)
  // -  marquee, time values, free zone
  // - Not allowed: seek/progress bar, play/pause
  slimThumbPress: {
    // keep layout identical to Image/View inside
  },
  slimTickerPress: {
    // keep layout identical to marquee wrapper
  },
  slimTimePress: {
    // keep layout identical to time row wrapper
  },
  slimTimeText: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '500',
    color: '#6B7280'
  },
  slimTimeTextPaused: {
    color: '#9CA3AF'
  },

  // Small -> Big tap zone behind controls
  smallExpandTapZone: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 0
  },
  smallControlsLayer: {
    zIndex: 1
  }

});

export default CardPlayer;