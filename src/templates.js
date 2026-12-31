/**
 * Bundled starter templates: original, procedural, zero external
 * assets. Each is a self-contained HTML scene honouring the __seek(t)
 * contract plus a captions.json an agent can edit. Copy one, change the
 * words/numbers, render — that is the intended starting point for both
 * humans and agents.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const TEMPLATES = [
  {
    id: 'explainer',
    name: 'Explainer reel',
    description: 'Big hook, animated pressure-gauge diagram, fact counter. '
      + 'Built for "why does X happen" science explainers; captions are Hinglish '
      + '(Devanagari + Latin) to show mixed-script caption handling.',
    duration: 8,
    width: 1080,
    height: 1920,
    fps: 30,
    scene: 'examples/templates/explainer/scene.html',
    captions: 'examples/templates/explainer/captions.json',
  },
  {
    id: 'kinetic',
    name: 'Kinetic typography',
    description: 'Word-by-word punchy type on colour blocks, timed to the caption '
      + 'segments. The fastest path from a script to a postable reel.',
    duration: 6,
    width: 1080,
    height: 1920,
    fps: 30,
    scene: 'examples/templates/kinetic/scene.html',
    captions: 'examples/templates/kinetic/captions.json',
  },
  {
    id: 'stats',
    name: 'Product / stats reel',
    description: 'Animated bars and count-up numbers for results, comparisons and '
      + 'product metrics. Numbers are sample data — replace with your own.',
    duration: 7,
    width: 1080,
    height: 1920,
    fps: 30,
    scene: 'examples/templates/stats/scene.html',
    captions: 'examples/templates/stats/captions.json',
  },
  {
    id: 'before-after',
    name: 'Before/after split-screen',
    description: 'Animated divider wipes between a dull before and a vivid '
      + 'after of the same composition. For edits, grades, makeovers and '
      + 'product transformations; swap in your own two states.',
    duration: 6,
    width: 1080,
    height: 1920,
    fps: 30,
    scene: 'examples/templates/before-after/scene.html',
    captions: 'examples/templates/before-after/captions.json',
  },
];

/** Templates with absolute scene/captions paths resolved. */
export function listTemplates() {
  return TEMPLATES.map((t) => ({
    ...t,
    scenePath: path.join(root, t.scene),
    captionsPath: path.join(root, t.captions),
  }));
}

export function getTemplate(id) {
  const found = listTemplates().find((t) => t.id === id);
  if (!found) {
    throw new Error(`unknown template "${id}" (have: ${TEMPLATES.map((t) => t.id).join(', ')})`);
  }
  return found;
}
