/**
 * Word-timed captions: segment timings in, burned-in ASS (or SRT) out.
 *
 * Input segments are plain JSON, e.g. from a TTS/Whisper timing pass:
 *
 *   [
 *     { "start": 0.15, "end": 3.69, "text": "This scene was never recorded live" },
 *     { "start": 3.92, "end": 7.58, "words": [
 *         { "word": "Every", "start": 3.92, "end": 4.40 },
 *         { "word": "frame", "start": 4.40, "end": 4.95 }
 *     ] }
 *   ]
 *
 * If a segment has no per-word timings, word timings are distributed
 * across the segment weighted by word length. Words are grouped into
 * short phrases (default max 3) and the active word is highlighted,
 * which is the caption style short-form platforms expect.
 */

const DEFAULTS = {
  width: 1080,
  height: 1920,
  fontName: 'DejaVu Sans',
  fontSize: 74,
  maxWordsPerPhrase: 3,
  marginV: 400, // px from bottom at PlayRes height; keeps captions above platform UI
  marginL: 10,
  marginR: 10,
  primaryColour: '&H00FFFFFF', // white (ASS is &HAABBGGRR)
  highlightColour: '&H0000D7FF', // amber
  outlineColour: '&H00000000',
  outline: 5,
  shadow: 3,
  bold: true,
  highlight: true,
};

/** Safe-area presets: caption margins (px at 1080x1920) that keep text
 * clear of each platform's UI chrome (action rail right, caption/
 * description block bottom). Values are conservative starting points —
 * platforms move their UI, so treat them as safe, not exact. */
export const CAPTION_PRESETS = {
  reels: { marginV: 470, marginL: 48, marginR: 168 },
  tiktok: { marginV: 540, marginL: 48, marginR: 180 },
  shorts: { marginV: 400, marginL: 48, marginR: 156 },
  none: { marginV: 120, marginL: 24, marginR: 24 },
};

/** Resolve a preset name to margins, or throw listing valid names. */
export function resolveCaptionPreset(name) {
  if (name === undefined || name === null) return {};
  const preset = CAPTION_PRESETS[String(name).toLowerCase()];
  if (!preset) {
    throw new Error(
      `unknown caption preset "${name}" (have: ${Object.keys(CAPTION_PRESETS).join(', ')})`,
    );
  }
  return { ...preset };
}

const DEVANAGARI = /[\u0900-\u097F]/;
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

/** Grapheme clusters, so Devanagari conjuncts/matras count as one unit. */
export function graphemes(text) {
  const str = String(text);
  if (segmenter) return [...segmenter.segment(str)].map((g) => g.segment);
  return [...str];
}

/**
 * Rough display width of a word, in Latin-character units. Devanagari
 * graphemes render wider than Latin letters and carry vowel signs that
 * must not be counted as separate characters; using raw .length would
 * both mis-time Hinglish words and overflow caption lines.
 */
export function displayWidth(text) {
  let width = 0;
  for (const g of graphemes(text)) {
    if (DEVANAGARI.test(g)) width += 1.15;
    else if (/[\u0300-\u036F\u200C\u200D]/.test(g)) width += 0; // combining / ZWNJ / ZWJ
    else if (/[A-Z0-9]/.test(g)) width += 0.72;
    else width += 0.55;
  }
  return width;
}

/** True if any segment text contains Devanagari script. */
export function hasDevanagari(segments) {
  return (Array.isArray(segments) ? segments : []).some((seg) => DEVANAGARI.test(
    seg?.text ?? (seg?.words ?? []).map((w) => w.word ?? w.text ?? '').join(' '),
  ));
}

function escapeAssText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

/** Seconds -> ASS timestamp "H:MM:SS.cc". */
export function formatAssTime(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}`;
}

/** Seconds -> SRT timestamp "HH:MM:SS,mmm". */
export function formatSrtTime(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)},${pad(ms, 3)}`;
}

/**
 * Normalise one segment into a word list with timings.
 * Accepts {start,end,text}, {start,end,words:[{word|text,start,end}]},
 * or a bare [start,end] pair plus text via {start,end} arrays is NOT
 * supported on purpose: captions need words.
 */
export function segmentWords(segment) {
  if (segment == null || typeof segment !== 'object') {
    throw new TypeError(`caption segment must be an object, got ${segment}`);
  }
  const { start, end } = segment;
  if (!(Number.isFinite(start) && Number.isFinite(end) && end > start)) {
    throw new RangeError(`caption segment needs end > start, got start=${start} end=${end}`);
  }
  if (Array.isArray(segment.words) && segment.words.length > 0) {
    return segment.words.map((w) => {
      const word = String(w.word ?? w.text ?? '').trim();
      if (!word) throw new TypeError('caption word entry is missing its word/text');
      if (!(Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start)) {
        throw new RangeError(`caption word "${word}" needs end > start`);
      }
      return { word, start: w.start, end: w.end };
    });
  }
  const words = String(segment.text ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) throw new TypeError('caption segment has neither text nor words');
  // Distribute segment duration across words, weighted by length (+1 so
  // short words like "a" still get a visible slice).
  const weights = words.map((w) => displayWidth(w) + 0.55);
  const total = weights.reduce((a, b) => a + b, 0);
  let cursor = start;
  return words.map((word, i) => {
    const dur = ((end - start) * weights[i]) / total;
    const entry = { word, start: cursor, end: i === words.length - 1 ? end : cursor + dur };
    cursor += dur;
    return entry;
  });
}

/** Split a word list into phrases of at most `maxWords`, avoiding a 1-word orphan tail. */
export function chunkPhrases(words, maxWords = DEFAULTS.maxWordsPerPhrase, maxWidth = 16) {
  if (!(maxWords >= 1)) throw new RangeError(`maxWordsPerPhrase must be >= 1, got ${maxWords}`);
  const phrases = [];
  let i = 0;
  while (i < words.length) {
    let n = Math.min(maxWords, words.length - i);
    // Shrink the phrase if it would overflow the caption line
    // (long Devanagari words hit this sooner than Latin ones).
    while (n > 1
      && words.slice(i, i + n).reduce((sum, w) => sum + displayWidth(w.word) + 0.55, 0) > maxWidth) {
      n -= 1;
    }
    // e.g. 4 words with max 3 -> 2+2 instead of 3+1.
    if (words.length - i - n === 1 && n > 1) n -= 1;
    phrases.push(words.slice(i, i + n));
    i += n;
  }
  return phrases;
}

/**
 * Build ASS subtitle text from segments.
 * With highlight on (default), one Dialogue event is emitted per word,
 * showing its phrase with the active word coloured.
 */
export function segmentsToAss(segments, options = {}) {
  const preset = resolveCaptionPreset(options.preset ?? options.captionPreset);
  const o = { ...DEFAULTS, ...preset, ...options };
  delete o.preset; delete o.captionPreset;
  // Font size / margin defaults are tuned for 1080x1920; scale them
  // with the actual PlayRes unless the caller set them explicitly.
  if (options.fontSize === undefined) o.fontSize = Math.round(DEFAULTS.fontSize * (o.width / 1080));
  if (options.marginV === undefined) o.marginV = Math.round(o.marginV * (o.height / 1920));
  if (options.marginL === undefined) o.marginL = Math.round(o.marginL * (o.width / 1080));
  if (options.marginR === undefined) o.marginR = Math.round(o.marginR * (o.width / 1080));
  if (options.outline === undefined) o.outline = Math.max(1, Math.round(DEFAULTS.outline * (o.width / 1080)));
  // Hinglish captions need a Devanagari-capable font or ffmpeg renders
  // tofu boxes. ASS names one font; Noto Sans Devanagari also covers
  // Latin, so it is the safe default when Devanagari is present. The
  // font must be installed on the render machine (see README).
  if (options.fontName === undefined && hasDevanagari(segments)) {
    o.fontName = 'Noto Sans Devanagari';
  }
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError('segments must be a non-empty array');
  }
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${o.width}`,
    `PlayResY: ${o.height}`,
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Cap,${o.fontName},${o.fontSize},${o.primaryColour},${o.primaryColour},${o.outlineColour},&H80000000,${o.bold ? -1 : 0},0,0,0,100,100,0,0,1,${o.outline},${o.shadow},2,${o.marginL},${o.marginR},${o.marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ].join('\n');

  const events = [];
  for (const segment of segments) {
    for (const phrase of chunkPhrases(segmentWords(segment), o.maxWordsPerPhrase)) {
      if (!o.highlight) {
        const text = phrase.map((w) => escapeAssText(w.word)).join(' ');
        events.push(
          `Dialogue: 0,${formatAssTime(phrase[0].start)},${formatAssTime(phrase[phrase.length - 1].end)},Cap,,0,0,0,,${text}`,
        );
        continue;
      }
      phrase.forEach((active, idx) => {
        const text = phrase
          .map((w, j) => (j === idx
            ? `{\\c${o.highlightColour}}${escapeAssText(w.word)}{\\c${o.primaryColour}}`
            : escapeAssText(w.word)))
          .join(' ');
        events.push(
          `Dialogue: 0,${formatAssTime(active.start)},${formatAssTime(active.end)},Cap,,0,0,0,,${text}`,
        );
      });
    }
  }
  return `${header}\n${events.join('\n')}\n`;
}

/** Build SRT subtitle text from segments (one cue per phrase, no highlighting). */
export function segmentsToSrt(segments, options = {}) {
  const o = { ...DEFAULTS, ...options };
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError('segments must be a non-empty array');
  }
  const cues = [];
  for (const segment of segments) {
    for (const phrase of chunkPhrases(segmentWords(segment), o.maxWordsPerPhrase)) {
      cues.push({
        start: phrase[0].start,
        end: phrase[phrase.length - 1].end,
        text: phrase.map((w) => w.word).join(' '),
      });
    }
  }
  return cues
    .map((cue, i) => `${i + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text}\n`)
    .join('\n');
}
