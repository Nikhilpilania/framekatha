#!/usr/bin/env node
/**
 * framekatha MCP server (stdio).
 *
 * Exposes the reel studio to AI agents (Claude Code, Claude Desktop,
 * any MCP client) as tools: render_scene, make_captions, mux_audio,
 * qc_video, list_templates. An agent can go script -> scene -> render
 * -> QC without a human touching ffmpeg.
 *
 * Run:  npx framekatha-mcp        (or: framekatha mcp)
 * The server speaks MCP over stdio; logs go to stderr only.
 */
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { renderReel } from './render.js';
import { segmentsToAss, segmentsToSrt } from './captions.js';
import { muxAudio } from './mux.js';
import { qcVideo } from './qc.js';
import { listTemplates, getTemplate } from './templates.js';
import { parseSegmentsJson, missingFileError } from './errors.js';
import { runDoctor } from './doctor.js';

export const SERVER_INFO = { name: 'framekatha', version: '0.3.0' };

const segmentSchema = z.object({
  start: z.number().min(0),
  end: z.number().positive(),
  text: z.string().optional(),
  words: z.array(z.object({
    word: z.string().optional(),
    text: z.string().optional(),
    start: z.number().min(0),
    end: z.number().positive(),
  })).optional(),
}).refine((s) => s.end > s.start, { message: 'segment end must be > start' })
  .refine((s) => s.text || (s.words && s.words.length > 0),
    { message: 'segment needs text or words' });

function result(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function failure(err) {
  return {
    content: [{ type: 'text', text: `framekatha error: ${err.message}` }],
    isError: true,
  };
}

async function readSegmentsFile(file) {
  const text = await readFile(file, 'utf8').catch(() => {
    throw missingFileError('captions file', file);
  });
  return parseSegmentsJson(text, file);
}

export function createMcpServer() {
  const server = new McpServer(SERVER_INFO);

  server.registerTool('render_scene', {
    title: 'Render a scene to vertical MP4',
    description: 'Deterministically render an HTML scene (Three.js/WebGL/canvas) that '
      + 'exposes window.__ready and window.__seek(t) to a vertical MP4, frame by frame. '
      + 'Optional word-highlighted captions (segments, Hinglish/Devanagari supported), '
      + 'voice + music muxing with -14 LUFS loudnorm, supersampling and parallel workers. '
      + 'Use list_templates for starter scenes. Returns output path, frame count and QC report.',
    inputSchema: {
      scene: z.string().describe('Scene HTML file path or URL. Or a template id from list_templates.'),
      output: z.string().describe('Output MP4 path'),
      duration: z.number().positive().max(600).describe('Clip length in seconds'),
      width: z.number().int().min(144).max(2160).optional(),
      height: z.number().int().min(144).max(3840).optional(),
      fps: z.number().min(1).max(60).optional(),
      scale: z.number().min(0.25).max(3).optional().describe('Supersampling factor, e.g. 1.5'),
      workers: z.number().int().min(1).max(16).optional()
        .describe('Parallel pages rendering frame ranges; output is identical'),
      captions: z.array(segmentSchema).optional()
        .describe('Caption segments to burn in: [{start,end,text}] or per-word timings'),
      captionsFile: z.string().optional().describe('JSON file of caption segments (alternative to captions)'),
      voice: z.string().optional().describe('Voiceover audio file path'),
      music: z.string().optional().describe('Background music file path'),
      musicVolume: z.number().min(0).max(2).optional(),
      loudnorm: z.boolean().optional(),
      crf: z.number().int().min(0).max(51).optional(),
      captionPreset: z.enum(['reels', 'tiktok', 'shorts', 'none']).optional()
        .describe('Caption safe-area margins for the target platform'),
    },
  }, async (args) => {
    try {
      let scene = args.scene;
      let template = null;
      if (!/^(https?|file):\/\//.test(scene)) {
        const exists = await access(scene).then(() => true, () => false);
        if (!exists) {
          template = getTemplate(scene); // throws with the list of ids
          scene = template.scenePath;
        }
      }
      const captions = args.captions
        ?? (args.captionsFile ? await readSegmentsFile(args.captionsFile) : undefined);
      const audio = [
        ...(args.voice ? [{ path: args.voice, volume: 1 }] : []),
        ...(args.music ? [{ path: args.music, volume: args.musicVolume ?? 0.35 }] : []),
      ];
      const rendered = await renderReel({
        input: scene,
        output: args.output,
        duration: args.duration,
        width: args.width ?? template?.width ?? 1080,
        height: args.height ?? template?.height ?? 1920,
        fps: args.fps ?? template?.fps ?? 30,
        scale: args.scale ?? 1,
        workers: args.workers ?? 1,
        captions,
        captionOptions: args.captionPreset ? { preset: args.captionPreset } : undefined,
        audio,
        loudnorm: args.loudnorm ?? true,
        crf: args.crf ?? 17,
      });
      const qc = await qcVideo(rendered.output, {
        duration: args.duration,
        fps: args.fps ?? template?.fps ?? 30,
        requireAudio: audio.length > 0,
      }).catch((err) => ({ pass: false, error: err.message }));
      return result({ ...rendered, template: template?.id ?? null, qc });
    } catch (err) {
      return failure(err);
    }
  });

  server.registerTool('make_captions', {
    title: 'Make word-highlighted captions (ASS/SRT)',
    description: 'Turn caption segments [{start,end,text}] (or per-word timings) into '
      + 'ASS with active-word highlighting — the short-form style — or SRT. Hinglish '
      + '(Devanagari + Latin mixed) is handled: grapheme-aware timing/width and a '
      + 'Devanagari font is selected automatically. Writes to output if given, '
      + 'otherwise returns the subtitle text.',
    inputSchema: {
      segments: z.array(segmentSchema).min(1).optional(),
      segmentsFile: z.string().optional(),
      format: z.enum(['ass', 'srt']).optional(),
      output: z.string().optional().describe('Write subtitle file here'),
      width: z.number().int().optional(),
      height: z.number().int().optional(),
      highlight: z.boolean().optional(),
      fontName: z.string().optional()
        .describe('Override caption font (must be installed on the render machine)'),
      captionPreset: z.enum(['reels', 'tiktok', 'shorts', 'none']).optional()
        .describe('Caption safe-area margins for the target platform'),
    },
  }, async (args) => {
    try {
      const segments = args.segments
        ?? (args.segmentsFile ? await readSegmentsFile(args.segmentsFile) : null);
      if (!segments) throw new Error('provide segments or segmentsFile');
      const format = args.format ?? (args.output?.endsWith('.srt') ? 'srt' : 'ass');
      const text = format === 'srt'
        ? segmentsToSrt(segments)
        : segmentsToAss(segments, {
          width: args.width ?? 1080,
          height: args.height ?? 1920,
          highlight: args.highlight ?? true,
          ...(args.fontName ? { fontName: args.fontName } : {}),
          ...(args.captionPreset ? { preset: args.captionPreset } : {}),
        });
      if (args.output) {
        await mkdir(path.dirname(path.resolve(args.output)), { recursive: true });
        await writeFile(args.output, text);
        return result({ output: path.resolve(args.output), format, segments: segments.length });
      }
      return result({ format, segments: segments.length, text });
    } catch (err) {
      return failure(err);
    }
  });

  server.registerTool('mux_audio', {
    title: 'Mux voice/music onto a video',
    description: 'Add or replace voiceover/music on an existing MP4 without re-encoding '
      + 'the picture (stream copy), with per-track volume and -14 LUFS loudnorm.',
    inputSchema: {
      video: z.string(),
      output: z.string(),
      voice: z.string().optional(),
      music: z.string().optional(),
      voiceVolume: z.number().min(0).max(2).optional(),
      musicVolume: z.number().min(0).max(2).optional(),
      duration: z.number().positive().optional(),
      loudnorm: z.boolean().optional(),
    },
  }, async (args) => {
    try {
      return result(await muxAudio(args));
    } catch (err) {
      return failure(err);
    }
  });

  server.registerTool('qc_video', {
    title: 'QC a rendered reel',
    description: 'Probe a video and check it against vertical-reel delivery specs: '
      + 'resolution, vertical aspect, fps, duration, codec, pixel format, audio '
      + 'presence and loudness (LUFS). Returns pass/fail per check. Run this after '
      + 'every render before posting.',
    inputSchema: {
      file: z.string(),
      duration: z.number().positive().optional().describe('Expected duration in seconds'),
      fps: z.number().positive().optional(),
      minWidth: z.number().int().optional(),
      minHeight: z.number().int().optional(),
      requireAudio: z.boolean().optional(),
    },
  }, async (args) => {
    try {
      const { file, ...spec } = args;
      return result(await qcVideo(file, spec));
    } catch (err) {
      return failure(err);
    }
  });

  server.registerTool('doctor', {
    title: 'Check the render environment',
    description: 'Check Node, ffmpeg/ffprobe, Chromium and caption fonts, with a fix '
      + 'for each failure. Run this first when a render fails or on a new machine.',
    inputSchema: {},
  }, async () => {
    try {
      return result(await runDoctor());
    } catch (err) {
      return failure(err);
    }
  });

  server.registerTool('list_templates', {
    title: 'List starter reel templates',
    description: 'Bundled original procedural templates (explainer, kinetic typography, '
      + 'stats, before/after split-screen) with scene + captions paths and suggested render settings. Copy a '
      + 'scene, edit the words/numbers, then render_scene it.',
    inputSchema: {},
  }, async () => result({ templates: listTemplates() }));

  return server;
}

export async function startMcpServer() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`framekatha MCP server ${SERVER_INFO.version} listening on stdio`);
}
