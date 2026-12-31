import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Minimal MCP-over-stdio client for tests: real JSON-RPC, no SDK. */
function mcpClient() {
  const proc = spawn(process.execPath, [path.join(root, 'bin/framekatha-mcp.js')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  const pending = new Map();
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let nextId = 1;
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    pending.set(id, resolve);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    setTimeout(() => reject(new Error(`MCP request ${method} timed out`)), 30000).unref();
  });
  const notify = (method, params = {}) => {
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  };
  return { proc, request, notify };
}

test('MCP server: handshake, tools/list, tools/call qc_video + make_captions + list_templates', async () => {
  const { proc, request, notify } = mcpClient();
  try {
    const init = await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'framekatha-test', version: '0.0.1' },
    });
    assert.equal(init.result.serverInfo.name, 'framekatha');
    assert.ok(init.result.capabilities.tools);
    notify('notifications/initialized');

    const listed = await request('tools/list');
    const names = listed.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'doctor', 'list_templates', 'make_captions', 'mux_audio', 'qc_video', 'render_scene',
    ]);
    for (const tool of listed.result.tools) {
      assert.ok(tool.description.length > 20, `${tool.name} needs a real description`);
      assert.equal(tool.inputSchema.type, 'object');
    }

    const qc = await request('tools/call', {
      name: 'qc_video',
      arguments: { file: path.join(root, 'examples/demo.mp4'), duration: 6 },
    });
    assert.ok(!qc.result.isError, JSON.stringify(qc.result));
    const report = qc.result.structuredContent;
    assert.equal(report.pass, true);
    assert.equal(report.video.width, 540);
    assert.equal(report.video.height, 960);
    assert.ok(Math.abs(report.loudnessLufs - (-14)) < 2.5);

    const caps = await request('tools/call', {
      name: 'make_captions',
      arguments: {
        segments: [{ start: 0, end: 2, text: 'Popcorn एक pressure bomb है' }],
        format: 'ass',
      },
    });
    assert.ok(!caps.result.isError);
    assert.match(caps.result.structuredContent.text, /Noto Sans Devanagari/);
    assert.match(caps.result.structuredContent.text, /pressure/);

    const templates = await request('tools/call', {
      name: 'list_templates',
      arguments: {},
    });
    assert.deepEqual(
      templates.result.structuredContent.templates.map((t) => t.id),
      ['explainer', 'kinetic', 'stats', 'before-after'],
    );

    // Bad input is a tool error, not a crash.
    const bad = await request('tools/call', {
      name: 'qc_video',
      arguments: { file: path.join(root, 'examples/does-not-exist.mp4') },
    });
    assert.equal(bad.result.isError, true);
  } finally {
    proc.stdin.end();
    proc.kill();
  }
});
