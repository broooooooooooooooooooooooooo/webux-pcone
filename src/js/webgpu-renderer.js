import { VRAM_WIDTH, VRAM_HEIGHT } from './memory-layout.js';

const WGSL_SHADER = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

struct Uniforms {
  crt_enabled: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var uvs = array<vec2<f32>, 3>(
    vec2<f32>(0.0, 1.0),
    vec2<f32>(2.0, 1.0),
    vec2<f32>(0.0, -1.0)
  );
  var out: VsOut;
  out.pos = vec4<f32>(positions[idx], 0.0, 1.0);
  out.uv = uvs[idx];
  return out;
}

@group(0) @binding(0) var fb_tex: texture_2d<f32>;
@group(0) @binding(1) var fb_sampler: sampler;
@group(0) @binding(2) var<uniform> u: Uniforms;

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  var color = textureSample(fb_tex, fb_sampler, in.uv);
  if (u.crt_enabled > 0.5) {
    let scan = 0.90 + 0.10 * sin(in.uv.y * 360.0 * 3.14159);
    color = vec4<f32>(color.rgb * scan, 1.0);
  }
  return color;
}
`;

/**
 * High-Performance WebGPU Framebuffer Presenter
 * Uploads the SharedArrayBuffer VRAM directly to a GPU texture at 60+ FPS.
 * Automatically falls back to Canvas2D if WebGPU is not supported by the browser.
 */
export class WebGPURenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.backend = 'initializing';
    this.device = null;
    this.context = null;
    this.texture = null;
    this.pipeline = null;
    this.bindGroup = null;
    this.uniformBuffer = null;
    this.crtEnabled = false;

    // Fallback Canvas2D state
    this.ctx2d = null;
    this.imageData = null;
  }

  async init() {
    this.canvas.width = VRAM_WIDTH;
    this.canvas.height = VRAM_HEIGHT;

    if (typeof navigator !== 'undefined' && navigator.gpu) {
      try {
        const adapter = await navigator.gpu.requestAdapter({
          powerPreference: 'high-performance',
        });
        if (adapter) {
          this.device = await adapter.requestDevice();
          this.context = this.canvas.getContext('webgpu');
          const format = navigator.gpu.getPreferredCanvasFormat();
          this.context.configure({
            device: this.device,
            format,
            alphaMode: 'opaque',
          });

          this.texture = this.device.createTexture({
            size: [VRAM_WIDTH, VRAM_HEIGHT, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });

          const sampler = this.device.createSampler({
            magFilter: 'nearest',
            minFilter: 'linear',
          });

          this.uniformBuffer = this.device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
          });

          const module = this.device.createShaderModule({ code: WGSL_SHADER });
          this.pipeline = this.device.createRenderPipeline({
            layout: 'auto',
            vertex: { module, entryPoint: 'vs_main' },
            fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
            primitive: { topology: 'triangle-list' },
          });

          this.bindGroup = this.device.createBindGroup({
            layout: this.pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: this.texture.createView() },
              { binding: 1, resource: sampler },
              { binding: 2, resource: { buffer: this.uniformBuffer } },
            ],
          });

          this.backend = 'WebGPU';
          return this.backend;
        }
      } catch (err) {
        console.warn('WebGPU unavailable, falling back to Canvas2D:', err);
      }
    }

    // Graceful Canvas2D fallback
    this.ctx2d = this.canvas.getContext('2d', { alpha: false });
    this.imageData = this.ctx2d.createImageData(VRAM_WIDTH, VRAM_HEIGHT);
    this.backend = 'Canvas2D';
    return this.backend;
  }

  setCrt(enabled) {
    this.crtEnabled = Boolean(enabled);
  }

  present(vramU8) {
    if (this.backend === 'WebGPU' && this.device && this.context) {
      this.device.queue.writeBuffer(
        this.uniformBuffer,
        0,
        new Float32Array([this.crtEnabled ? 1.0 : 0.0, 0, 0, 0])
      );
      this.device.queue.writeTexture(
        { texture: this.texture },
        vramU8,
        { bytesPerRow: VRAM_WIDTH * 4, rowsPerImage: VRAM_HEIGHT },
        [VRAM_WIDTH, VRAM_HEIGHT, 1]
      );

      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.context.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0.05, g: 0.06, b: 0.08, a: 1 },
          },
        ],
      });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bindGroup);
      pass.draw(3);
      pass.end();
      this.device.queue.submit([encoder.finish()]);
    } else if (this.ctx2d && this.imageData) {
      this.imageData.data.set(vramU8);
      this.ctx2d.putImageData(this.imageData, 0, 0);
    }
  }
}
